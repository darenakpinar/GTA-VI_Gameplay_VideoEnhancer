"""Shared fixtures.

The suite is hermetic by default: SQLite in a temp directory, an in-memory
Redis (fakeredis) and local storage in a temp directory. FFmpeg and FFprobe
are real, and so is every video the tests process.

Set ``FORGE_TEST_DATABASE_URL`` to run the same tests against PostgreSQL.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import uuid
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path

import fakeredis
import pytest
from fastapi.testclient import TestClient
from redis import Redis
from rq import Queue
from rq.worker import SimpleWorker
from sqlalchemy import Engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.base import Base, utcnow
from app.db.models import AssetKind, MediaAsset
from app.db.session import build_engine, session_scope
from app.main import create_app
from app.services import sessions as session_service
from app.services.storage import LocalStorage, new_storage_key
from app.workers.runtime import Runtime, set_runtime

FFMPEG = shutil.which("ffmpeg")
POSTGRES_URL = os.environ.get("FORGE_TEST_DATABASE_URL")

if FFMPEG is None:  # pragma: no cover
    pytest.exit("FFmpeg is required to run the backend tests", returncode=2)


def _ffmpeg(*args: str) -> None:
    subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y", *args], check=True)  # noqa: S603


def _video(size: str, seconds: float, rate: int = 30) -> list[str]:
    return ["-f", "lavfi", "-i", f"testsrc2=size={size}:rate={rate}:duration={seconds}"]


def _audio(seconds: float) -> list[str]:
    return ["-f", "lavfi", "-i", f"sine=frequency=440:sample_rate=48000:duration={seconds}"]


H264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"]


@pytest.fixture(scope="session")
def clips(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Path]:
    """Small, deterministic videos generated once per run. Nothing binary is committed."""
    root = tmp_path_factory.mktemp("clips")
    out = {
        name: root / f"{name}.mp4"
        for name in ("valid", "silent", "hevc", "long", "large", "portrait", "truncated", "slow", "garbage", "notmp4")
    }

    # The reference clip: 320x180, 2 s, 30 fps, H.264 + AAC, index at the front.
    _ffmpeg(*_video("320x180", 2), *_audio(2), *H264, "-c:a", "aac", "-shortest", "-movflags", "+faststart", str(out["valid"]))
    _ffmpeg(*_video("320x180", 1), *H264, "-an", str(out["silent"]))
    _ffmpeg(*_video("320x180", 1), "-c:v", "libx265", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-tag:v", "hvc1", "-an", str(out["hevc"]))
    _ffmpeg(*_video("160x90", 31, rate=5), *H264, "-an", str(out["long"]))
    _ffmpeg(*_video("1920x1080", 0.5), *H264, "-an", str(out["large"]))
    _ffmpeg(*_video("180x320", 1), *_audio(1), *H264, "-c:a", "aac", "-shortest", str(out["portrait"]))
    # Big and noisy enough that processing takes a few seconds (cancellation and timeout tests).
    _ffmpeg(*_video("1280x720", 10), "-vf", "noise=alls=20:allf=t", *H264, "-an", str(out["slow"]))

    # A real MP4 whose index says 2 s but whose media data stops part-way through:
    # it passes FFprobe and fails when actually processed.
    data = out["valid"].read_bytes()
    out["truncated"].write_bytes(data[: int(len(data) * 0.55)])
    # MP4 magic bytes followed by noise, and a file that is not MP4 at all.
    out["garbage"].write_bytes(b"\x00\x00\x00\x18ftypmp42" + os.urandom(4096))
    out["notmp4"].write_bytes(b"%PDF-1.7\n" + os.urandom(2048))
    return out


@pytest.fixture(scope="session")
def formats(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Path]:
    """Capture formats beyond H.264 MP4: other containers, codecs, rates, timing and shapes."""
    root = tmp_path_factory.mktemp("formats")
    x265 = ["-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=error"]
    out: dict[str, Path] = {}

    def make(name: str, *args: str) -> None:
        out[name.rsplit(".", 1)[0]] = root / name
        _ffmpeg(*args, str(root / name))

    # Containers and codecs, each with an audio codec MP4 cannot always copy.
    make("mov.mov", *_video("320x180", 1), *_audio(1), *H264, "-c:a", "pcm_s16le", "-f", "mov")
    make("hevc.mkv", *_video("320x180", 1), *_audio(1), *x265, "-pix_fmt", "yuv420p", "-c:a", "libopus")
    make("vp9.webm", *_video("320x180", 1), *_audio(1), "-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8",
         "-pix_fmt", "yuv420p", "-c:a", "libopus")
    make("ts.ts", *_video("320x180", 1), *_audio(1), *H264, "-c:a", "aac", "-f", "mpegts")
    make("hevc10.mp4", *_video("320x180", 1), *x265, "-pix_fmt", "yuv420p10le", "-tag:v", "hvc1", "-an")
    make("mpeg4.mp4", *_video("320x180", 1), "-c:v", "mpeg4", "-an")
    # Timing: 25 FPS, and variable rate (frames 10-14 dropped, timestamps kept).
    make("fps25.mp4", *_video("320x180", 1, rate=25), *H264, "-an")
    make("vfr.mp4", *_video("320x180", 1), "-vf", "select='not(between(n,10,14))'", "-fps_mode", "vfr", *H264, "-an")
    # Shape: anamorphic (4:3 pixels), interlaced, display-rotated portrait.
    make("anamorphic.mp4", *_video("240x180", 1), "-vf", "setsar=4/3", *H264, "-an")
    make("interlaced.mp4", *_video("320x180", 1, rate=60), "-vf", "tinterlace=interleave_top", *H264,
         "-flags", "+ilme+ildct", "-an")
    landscape = root / "landscape-720.mp4"
    _ffmpeg(*_video("1280x720", 0.5), *_audio(0.5), *H264, "-c:a", "aac", "-shortest", str(landscape))
    make("rotated.mp4", "-display_rotation", "90", "-i", str(landscape), "-c", "copy")
    # Gameplay-sized shapes that need a canvas: 4:3 and portrait-coded, and a true 60 FPS capture.
    make("gameplay43.mkv", *_video("960x720", 0.5), *_audio(0.5), *x265, "-pix_fmt", "yuv420p", "-c:a", "libopus")
    make("genuine60.mp4", *_video("1280x720", 0.5, rate=60), *_audio(0.5), *H264, "-c:a", "aac", "-shortest")
    # HDR10 tags on 10-bit HEVC (pixels are SDR test bars; only the tags matter for planning).
    make("hdr.mp4", *_video("320x180", 0.5), "-vf", "setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc",
         *x265, "-pix_fmt", "yuv420p10le", "-tag:v", "hvc1", "-an")
    return out


@dataclass
class Env:
    settings: Settings
    engine: Engine
    sessions: sessionmaker[Session]
    storage: LocalStorage
    redis: Redis
    runtime: Runtime
    app: object

    def client(self) -> TestClient:
        """A new browser: its own cookie jar, so its own guest session."""
        return TestClient(self.app, base_url="http://localhost:8000", headers={"Origin": "http://localhost:3000"})

    def work(self) -> None:
        """Run every queued job to completion, as a worker would."""
        queue = Queue(self.settings.queue_name, connection=self.redis)
        SimpleWorker([queue], connection=self.redis).work(burst=True, logging_level="WARNING")

    def new_owner(self) -> uuid.UUID:
        with session_scope(self.sessions) as session:
            owner_id, _token = session_service.create_guest_session(session, timedelta(days=1))
        return owner_id

    def new_asset(self, owner_id: uuid.UUID, kind: AssetKind | str = AssetKind.ORIGINAL, **overrides) -> uuid.UUID:
        """Insert an asset row directly (no file), for tests that only exercise the database."""
        now = utcnow()
        kind = str(getattr(kind, "value", kind))  # A raw string lets tests try invalid kinds.
        key_kind = kind if kind in ("original", "processed") else "original"
        values = dict(
            id=uuid.uuid4(), owner_id=owner_id, kind=kind, storage_backend="local",
            storage_key=new_storage_key(key_kind), display_name="clip.mp4", size_bytes=1000,
            sha256="0" * 64, duration_seconds=2.0, width=320, height=180, frame_rate=30.0,
            video_codec="h264", created_at=now, expires_at=now + timedelta(hours=1),
        )  # fmt: skip
        values.update(overrides)
        with session_scope(self.sessions) as session:
            session.add(MediaAsset(**values))
        return values["id"]


@pytest.fixture
def database_url(tmp_path: Path) -> Iterator[str]:
    if not POSTGRES_URL:
        yield f"sqlite:///{tmp_path / 'forge.db'}"
        return
    schema = f"forge_test_{uuid.uuid4().hex}"
    engine = build_engine(POSTGRES_URL)
    try:
        with engine.begin() as conn:
            conn.exec_driver_sql(f"CREATE SCHEMA {schema}")
        url = make_url(POSTGRES_URL).update_query_dict({"options": f"-csearch_path={schema}"})
        yield url.render_as_string(hide_password=False)
    finally:
        with engine.begin() as conn:
            conn.exec_driver_sql(f"DROP SCHEMA IF EXISTS {schema} CASCADE")
        engine.dispose()


@pytest.fixture
def env(tmp_path: Path, database_url: str) -> Iterator[Env]:
    settings = Settings(
        _env_file=None,
        environment="test",
        log_level="WARNING",
        database_url=database_url,
        storage_root=tmp_path / "storage",
        work_dir=tmp_path / "work",
        public_api_url="http://localhost:8000",
        retry_backoff_seconds=0,
        heartbeat_interval_seconds=0.2,
        job_max_attempts=3,
        max_active_jobs_per_owner=5,
        # No network in tests; test_token_price.py turns this on with stubbed sources.
        holder_live_pricing=False,
    )
    engine = build_engine(database_url)
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, expire_on_commit=False)
    storage = LocalStorage(settings.storage_root)
    redis = fakeredis.FakeRedis()
    runtime = Runtime(settings=settings, sessions=sessions, storage=storage, redis=redis)
    set_runtime(runtime)
    app = create_app(settings, session_factory=sessions, storage=storage, redis=redis)
    try:
        yield Env(settings, engine, sessions, storage, redis, runtime, app)
    finally:
        set_runtime(None)
        engine.dispose()


@pytest.fixture
def client(env: Env) -> TestClient:
    return env.client()


def upload(client: TestClient, path: Path, filename: str | None = None, mode: str | None = None):
    query = f"?mode={mode}" if mode else ""
    with open(path, "rb") as handle:
        return client.post(f"/api/v1/uploads{query}", files={"file": (filename or path.name, handle, "video/mp4")})


def create_job(client: TestClient, upload_id: str, **body):
    headers = {}
    if "idempotency_key" in body:
        headers["Idempotency-Key"] = body.pop("idempotency_key")
    return client.post("/api/v1/jobs", json={"uploadId": upload_id, **body}, headers=headers)
