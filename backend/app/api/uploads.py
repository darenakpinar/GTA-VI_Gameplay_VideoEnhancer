"""Upload endpoints."""

from __future__ import annotations

import logging
import uuid
from datetime import timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request, Response
from sqlalchemy import select
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.core.errors import ApiError, not_found
from app.core.security import sanitize_display_name
from app.db.base import utcnow
from app.db.models import AssetKind, MediaAsset
from app.db.session import session_scope
from app.processing.probe import ProbeError, probe_video
from app.schemas.api import UploadOut
from app.services.quota import fits_storage_quota
from app.services.sessions import lock_owner
from app.services.storage import StorageError, new_storage_key
from app.services.upload_stream import receive_upload
from app.services.validation import ValidationFailure, validate_media

from .deps import DbDep, FactoryDep, OptionalOwner, RequiredOwner, SettingsDep, StorageDep, client_ip, limit
from .media import authorize_media, media_response
from .serializers import upload_out

logger = logging.getLogger("forge.uploads")
router = APIRouter(prefix="/uploads", tags=["uploads"])


def _check_upload_quota(session: Session, owner_id: uuid.UUID, incoming_bytes: int, limit_bytes: int) -> None:
    if not fits_storage_quota(session, owner_id, incoming_bytes, limit_bytes):
        raise ApiError(
            429,
            "STORAGE_QUOTA_EXCEEDED",
            "You have reached the storage limit. Remove finished jobs from your dashboard, or wait for older files to expire.",
        )


@router.post("", status_code=201, response_model=UploadOut)
async def create_upload(
    request: Request,
    owner_id: RequiredOwner,
    settings: SettingsDep,
    storage: StorageDep,
    factory: FactoryDep,
    mode: Literal["standard", "gameplay"] = "standard",
) -> UploadOut:
    """Upload one MP4 as ``multipart/form-data`` (field ``file``).

    The file is streamed to private storage, inspected with FFprobe and
    rejected unless it is an H.264 MP4 within the size, duration and
    resolution limits.
    """
    limit(request, "upload", str(owner_id), settings.upload_rate_limit)
    limit(request, "upload-ip", client_ip(request), settings.upload_rate_limit * 3)

    with session_scope(factory) as session:
        _check_upload_quota(session, owner_id, 1, settings.max_owner_storage_bytes)

    received = await receive_upload(request, settings.work_dir / "incoming", settings.max_upload_bytes)
    key: str | None = None
    try:
        try:
            info = await run_in_threadpool(
                probe_video,
                received.path,
                ffprobe_path=settings.ffprobe_path,
                timeout_seconds=settings.ffprobe_timeout_seconds,
            )
        except ProbeError as exc:
            raise ApiError(
                422, "MALFORMED_VIDEO", "This file could not be read as an MP4 video. It may be damaged."
            ) from exc
        try:
            validate_media(info, settings, gameplay=mode == "gameplay")
        except ValidationFailure as failure:
            raise ApiError(failure.status_code, failure.code, failure.message, details=failure.details) from failure

        key = new_storage_key(AssetKind.ORIGINAL.value)
        try:
            await run_in_threadpool(storage.put_file, key, received.path)
        except StorageError as exc:
            key = None
            raise ApiError(503, "STORAGE_UNAVAILABLE", "The video could not be stored. Please try again.", retryable=True) from exc

        now = utcnow()
        asset = MediaAsset(
            id=uuid.uuid4(),
            owner_id=owner_id,
            kind=AssetKind.ORIGINAL.value,
            storage_backend=storage.backend,
            storage_key=key,
            display_name=sanitize_display_name(received.client_filename),
            content_type="video/mp4",
            size_bytes=received.size_bytes,
            sha256=received.sha256,
            duration_seconds=info.duration_seconds,
            width=info.width,
            height=info.height,
            frame_rate=info.frame_rate,
            video_codec=info.video_codec,
            audio_codec=info.audio.codec if info.audio else None,
            audio_channels=info.audio.channels if info.audio else None,
            audio_sample_rate=info.audio.sample_rate if info.audio else None,
            created_at=now,
            expires_at=now + timedelta(hours=settings.asset_retention_hours),
        )
        with session_scope(factory) as session:
            lock_owner(session, owner_id)
            _check_upload_quota(session, owner_id, asset.size_bytes, settings.max_owner_storage_bytes)
            session.add(asset)
        key = None  # The row owns the object now.
    except DBAPIError as exc:
        if exc.connection_invalidated:
            # COMMIT may have succeeded. Orphan reconciliation checks durable ownership later.
            key = None
        raise
    finally:
        received.path.unlink(missing_ok=True)
        if key is not None:
            # Stored but not recorded: remove it rather than leave an untracked private file.
            try:
                await run_in_threadpool(storage.delete, key)
            except StorageError:
                logger.warning("could not remove unrecorded upload")

    # Identifiers and measurements only: no file names in logs.
    logger.info(
        "upload accepted",
        extra={
            "upload_id": str(asset.id),
            "request_id": request.state.request_id,
            "size_bytes": asset.size_bytes,
            "duration_seconds": round(asset.duration_seconds, 3),
            "width": asset.width,
            "height": asset.height,
        },
    )
    return upload_out(asset, settings)


def _owned_upload(db, owner_id: uuid.UUID | None, upload_id: uuid.UUID) -> MediaAsset:
    asset = None
    if owner_id is not None:
        asset = db.scalars(
            select(MediaAsset).where(
                MediaAsset.id == upload_id,
                MediaAsset.owner_id == owner_id,
                MediaAsset.kind == AssetKind.ORIGINAL.value,
            )
        ).first()
    if asset is None:
        raise not_found("upload")
    return asset


@router.get("", response_model=list[UploadOut])
def list_uploads(owner_id: OptionalOwner, db: DbDep, settings: SettingsDep) -> list[UploadOut]:
    """The caller's uploads, newest first."""
    if owner_id is None:
        return []
    assets = db.scalars(
        select(MediaAsset)
        .where(MediaAsset.owner_id == owner_id, MediaAsset.kind == AssetKind.ORIGINAL.value)
        .order_by(MediaAsset.created_at.desc())
        .limit(100)
    )
    return [upload_out(asset, settings) for asset in assets]


@router.get("/{upload_id}", response_model=UploadOut)
def get_upload(upload_id: uuid.UUID, owner_id: OptionalOwner, db: DbDep, settings: SettingsDep) -> UploadOut:
    return upload_out(_owned_upload(db, owner_id, upload_id), settings)


@router.api_route("/{upload_id}/content", methods=["GET", "HEAD"])
def get_upload_content(
    request: Request,
    upload_id: uuid.UUID,
    owner_id: OptionalOwner,
    db: DbDep,
    settings: SettingsDep,
    storage: StorageDep,
    exp: Annotated[int | None, Query()] = None,
    sig: Annotated[str | None, Query(max_length=128)] = None,
    disposition: Annotated[Literal["inline", "attachment"], Query()] = "inline",
) -> Response:
    """Stream the original video to its owner (session cookie or signed URL)."""
    asset = db.scalars(
        select(MediaAsset).where(MediaAsset.id == upload_id, MediaAsset.kind == AssetKind.ORIGINAL.value)
    ).first()
    if asset is None or not authorize_media(
        settings=settings, asset=asset, owner_id=owner_id, expires=exp, signature=sig
    ):
        raise not_found("upload")
    if not asset.is_available:
        raise ApiError(410, "FILE_EXPIRED", "This file has been deleted.")
    return media_response(request, storage, asset, disposition=disposition)
