"""Resolve a requested processing profile against registered engines and workers."""

from collections.abc import Callable

from redis import Redis
from redis.exceptions import RedisError

from app.core.config import Settings
from app.core.errors import ApiError
from app.db.models import MediaAsset
from app.processing.base import EngineInfo, EnhancementEngine
from app.processing.conform import gameplay_rate_supported, source_profile
from app.processing.gameplay_engine import GAMEPLAY_ID, GAMEPLAY_INPUTS, UNAVAILABLE
from app.schemas.api import JobCreate
from app.services.holder_access import FREE_CLIP_SECONDS, require_holder
from app.services.validation import ValidationFailure, validate_geometry
from app.services.workers import gameplay_inputs, online_workers


def admission_policy(
    body: JobCreate, engines: dict[str, EnhancementEngine], redis: Redis, settings: Settings, session_token: str
) -> tuple[EngineInfo, Callable[[MediaAsset], None]]:
    engine = engines.get(body.mode)
    if engine is None:
        raise ApiError(422, "UNKNOWN_MODE", "That processing mode does not exist.")
    info = engine.info
    workers = []
    if info.requires_gpu:
        try:
            workers = online_workers(redis)
        except RedisError:
            pass
    supported = gameplay_inputs(workers)
    if body.preset not in {preset.id for preset in info.presets}:
        raise ApiError(422, "UNSUPPORTED_PRESET", "That enhancement preset is not available for this mode.")
    if body.target_height is not None and (info.id != GAMEPLAY_ID or body.requested_scale != 1):
        raise ApiError(422, "UNSUPPORTED_OUTPUT_TARGET", "Choose a resolution target for Gameplay Studio without an upscale multiplier.")
    if body.requested_scale not in info.upscale_factors:
        raise ApiError(422, "UNSUPPORTED_SCALE", "That upscale factor is not available for this mode.")

    def validate_asset(asset: MediaAsset) -> None:
        try:
            validate_geometry(asset.width, asset.height, settings, engine=info.id)
        except ValidationFailure as exc:
            raise ApiError(exc.status_code, exc.code, exc.message, details=exc.details) from exc
        if asset.duration_seconds > FREE_CLIP_SECONDS:
            require_holder(redis, settings, session_token)
        if info.id != GAMEPLAY_ID:
            if info.requires_gpu and not any(info.id in worker.engines for worker in workers):
                raise ApiError(409, "ENGINE_UNAVAILABLE", "No worker for this processing mode is online.")
            return
        # Any shape is conformed onto the smallest qualified canvas that holds it (portrait turned sideways).
        source = source_profile(
            asset.width, asset.height, engine=GAMEPLAY_ID, factor=body.requested_scale, target=body.target_height or 0
        )
        if source not in GAMEPLAY_INPUTS:
            raise ApiError(422, "UNSUPPORTED_GEOMETRY", "1440p and 4K upscaling require a source up to 1080p (either orientation).")
        if not gameplay_rate_supported(asset.frame_rate):
            # Variable-rate clips are snapped to the nearest standard rate; the native renderer takes 30 and 60.
            raise ApiError(422, "UNSUPPORTED_FRAME_RATE", "Use a 29.97, 30, 59.94 or 60 FPS capture.")
        if source not in supported:
            raise ApiError(
                409, "ENGINE_UNAVAILABLE",
                "No qualified NVIDIA worker for this source resolution and export is online." if supported else UNAVAILABLE,
            )

    return info, validate_asset
