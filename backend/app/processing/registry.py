"""The engines this build knows about.

Engines keep per-run state (child processes, a cancel flag), so a fresh
instance is created for every job.
"""

from __future__ import annotations

from app.core.config import Settings

from .ai_engine import AIEnhancementEngine, load_backend
from .base import EnhancementEngine
from .ffmpeg_engine import FFmpegStandardEngine
from .gameplay_engine import GAMEPLAY_ID, GameplayEngine

DEFAULT_ENGINE_ID = "standard"
ENGINE_IDS = ("standard", "ai", GAMEPLAY_ID)


class UnknownEngine(KeyError):
    pass


def create_engine(engine_id: str, settings: Settings) -> EnhancementEngine:
    if engine_id == "standard":
        return FFmpegStandardEngine(settings.ffmpeg_path)
    if engine_id == "ai":
        return AIEnhancementEngine(load_backend(settings.ai_backend))
    if engine_id == GAMEPLAY_ID:
        return GameplayEngine(settings.gameplay_worker_path)
    raise UnknownEngine(engine_id)


def all_engines(settings: Settings) -> list[EnhancementEngine]:
    return [create_engine(engine_id, settings) for engine_id in ENGINE_IDS]


def runnable_engine_ids(settings: Settings) -> list[str]:
    """Engines that can actually run in this process. Workers advertise this list."""
    return [engine.info.id for engine in all_engines(settings) if engine.availability().available]
