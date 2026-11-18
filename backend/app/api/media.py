"""Serving private media: authorisation and HTTP range streaming.

Files are never served from a public directory. Every byte goes through
:func:`authorize_media` first, and is then streamed from storage with range
support so a <video> element can seek.
"""

from __future__ import annotations

import re
import uuid
from urllib.parse import quote

from fastapi import Request
from starlette.responses import Response, StreamingResponse

from app.core.config import Settings
from app.core.errors import ApiError
from app.core.security import verify_media_signature
from app.db.models import MediaAsset
from app.services.storage import ObjectNotFound, Storage, StorageError

_RANGE = re.compile(r"^bytes=(\d*)-(\d*)$")


def authorize_media(
    *,
    settings: Settings,
    asset: MediaAsset,
    owner_id: uuid.UUID | None,
    expires: int | None,
    signature: str | None,
) -> bool:
    """Allow the asset's owner (session cookie), or a holder of a valid signed URL.

    Signed URLs are only ever handed to the owner, in job and upload
    responses, and expire within minutes.
    """
    if owner_id is not None and asset.owner_id == owner_id:
        return True
    if expires is not None and signature:
        return verify_media_signature(settings.secret_key, asset.id, expires, signature)
    return False


def _content_disposition(disposition: str, filename: str) -> str:
    fallback = re.sub(r'[^A-Za-z0-9._ -]', "_", filename) or "video.mp4"
    return f"{disposition}; filename=\"{fallback}\"; filename*=UTF-8''{quote(filename, safe='')}"


def _parse_range(header: str | None, size: int) -> tuple[int, int] | None:
    """Return ``(start, end)`` inclusive, None for "whole file", or raise 416."""
    if not header:
        return None
    match = _RANGE.match(header.strip())
    if not match:
        return None  # Multiple or malformed ranges: serve the whole file.
    first, last = match.groups()
    if first == "" and last == "":
        return None
    if first == "":  # Suffix range: the last N bytes.
        length = int(last)
        if length == 0:
            raise _unsatisfiable(size)
        return max(0, size - length), size - 1
    start = int(first)
    end = min(int(last), size - 1) if last else size - 1
    if start >= size or start > end:
        raise _unsatisfiable(size)
    return start, end


def _unsatisfiable(size: int) -> ApiError:
    return ApiError(
        416, "RANGE_NOT_SATISFIABLE", "The requested range is not available.", headers={"Content-Range": f"bytes */{size}"}
    )


def media_response(request: Request, storage: Storage, asset: MediaAsset, *, disposition: str) -> Response:
    size = asset.size_bytes
    requested = _parse_range(request.headers.get("range"), size)
    start, end = requested if requested else (0, size - 1)

    headers = {
        "Accept-Ranges": "bytes",
        "Content-Length": str(end - start + 1),
        "Content-Disposition": _content_disposition(disposition, asset.display_name),
        # Private user media: no shared cache may keep it.
        "Cache-Control": "private, no-store",
    }
    if requested:
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"

    if request.method == "HEAD":
        return Response(status_code=206 if requested else 200, headers=headers, media_type=asset.content_type)

    try:
        body = storage.open_range(asset.storage_key, start, end)
    except ObjectNotFound as exc:
        raise ApiError(410, "FILE_EXPIRED", "This file has been deleted.") from exc
    except StorageError as exc:
        raise ApiError(503, "STORAGE_UNAVAILABLE", "The file is temporarily unavailable.", retryable=True) from exc

    return StreamingResponse(
        body, status_code=206 if requested else 200, headers=headers, media_type=asset.content_type
    )
