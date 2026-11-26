"""Storage adapters, key safety, signed URLs and file-name handling."""

from __future__ import annotations

import os
import time
import uuid
from pathlib import Path

import pytest

from app.core.config import Settings
from app.core.security import (
    hash_session_token,
    media_url_expiry,
    new_session_token,
    output_display_name,
    sanitize_display_name,
    sign_media,
    verify_media_signature,
)
from app.services.storage import (
    LocalStorage,
    ObjectNotFound,
    S3Storage,
    Storage,
    StorageError,
    new_storage_key,
    validate_key,
)

S3_ENDPOINT = os.environ.get("FORGE_TEST_S3_ENDPOINT")


def _contract(storage: Storage, tmp_path: Path) -> None:
    """What the API and the worker rely on, for any backend."""
    payload = os.urandom(300_000)
    source = tmp_path / "source.bin"
    source.write_bytes(payload)
    key = new_storage_key("original")

    assert not storage.exists(key)
    storage.put_file(key, source)
    assert storage.exists(key) and storage.size(key) == len(payload)

    fetched = tmp_path / "fetched.bin"
    storage.fetch_to(key, fetched)
    assert fetched.read_bytes() == payload
    assert b"".join(storage.open_range(key, 0, len(payload) - 1)) == payload
    assert b"".join(storage.open_range(key, 1000, 1999)) == payload[1000:2000]
    assert key in {listed for listed, _ in storage.iter_keys()}

    storage.delete(key)
    storage.delete(key)  # Deleting twice is fine.
    assert not storage.exists(key)
    with pytest.raises(ObjectNotFound):
        storage.fetch_to(key, fetched)
    with pytest.raises(ObjectNotFound):
        storage.open_range(key, 0, 10)
    storage.check()


def test_local_storage_contract(tmp_path: Path):
    _contract(LocalStorage(tmp_path / "store"), tmp_path)


@pytest.mark.skipif(not S3_ENDPOINT, reason="set FORGE_TEST_S3_ENDPOINT (any S3-compatible server) to run the S3 adapter test")
def test_s3_storage_contract(tmp_path: Path):
    storage = S3Storage(
        os.environ.get("FORGE_TEST_S3_BUCKET", "forge-test"),
        endpoint_url=S3_ENDPOINT,
        region="us-east-1",
        access_key_id=os.environ.get("FORGE_TEST_S3_ACCESS_KEY", "local"),
        secret_access_key=os.environ.get("FORGE_TEST_S3_SECRET_KEY", "local"),
        prefix=f"tests/{uuid.uuid4().hex}",
    )
    try:
        storage.client.create_bucket(Bucket=storage.bucket)
    except storage._client_error:
        pass  # Already exists.
    _contract(storage, tmp_path)


@pytest.mark.parametrize(
    "key",
    [
        "../../etc/passwd",
        "originals/../../../etc/passwd",
        "/etc/passwd",
        "originals/ab/../../secret.mp4",
        "originals/ab/short.mp4",
        "thumbnails/ab/" + "a" * 32 + ".mp4",
        "originals/ab/" + "a" * 32 + ".mp4/../x",
        "originals/ab/" + "A" * 32 + ".mp4",
        "originals\\ab\\" + "a" * 32 + ".mp4",
        "",
    ],
)
def test_storage_rejects_keys_it_did_not_generate(tmp_path: Path, key: str):
    storage = LocalStorage(tmp_path / "store")
    outside = tmp_path / "secret.txt"
    outside.write_text("private")
    with pytest.raises(StorageError):
        validate_key(key)
    for operation in (
        lambda: storage.size(key),
        lambda: storage.delete(key),
        lambda: storage.fetch_to(key, tmp_path / "out"),
        lambda: storage.put_file(key, outside),
        lambda: storage.open_range(key, 0, 1),
    ):
        with pytest.raises(StorageError):
            operation()
    assert outside.read_text() == "private"


def test_generated_keys_are_opaque_and_unique():
    keys = {new_storage_key("original") for _ in range(200)} | {new_storage_key("processed") for _ in range(200)}
    assert len(keys) == 400
    for key in keys:
        assert validate_key(key) == key


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("holiday.mp4", "holiday.mp4"),
        ("../../etc/passwd", "passwd"),
        ("C:\\Users\\me\\clip.mp4", "clip.mp4"),
        ("a/b/c.mp4", "c.mp4"),
        ('ev"il<script>.mp4', "ev_il_script_.mp4"),
        ("new\nline\r.mp4", "new_line_.mp4"),
        ("...", "video.mp4"),
        ("", "video.mp4"),
        (None, "video.mp4"),
        ("ünïcode клип.mp4", "ünïcode клип.mp4"),
    ],
)
def test_display_names_are_sanitised(raw, expected):
    assert sanitize_display_name(raw) == expected


def test_display_names_are_bounded():
    name = sanitize_display_name("x" * 5000 + ".mp4")
    assert len(name) <= 200 and name.endswith(".mp4")
    assert output_display_name("holiday.mp4", 2) == "holiday-forge-2x.mp4"


def test_media_signatures():
    secret, asset = "s" * 40, uuid.uuid4()
    expires = int(time.time()) + 60
    signature = sign_media(secret, asset, expires)

    assert verify_media_signature(secret, asset, expires, signature)
    assert not verify_media_signature(secret, uuid.uuid4(), expires, signature)  # Another file.
    assert not verify_media_signature(secret, asset, expires + 1, signature)  # Extended expiry.
    assert not verify_media_signature("other-secret", asset, expires, signature)
    assert not verify_media_signature(secret, asset, expires, signature[:-1] + "0")
    past = int(time.time()) - 1
    assert not verify_media_signature(secret, asset, past, sign_media(secret, asset, past))  # Expired.


def test_media_url_expiry_is_stable_within_a_window_and_bounded():
    now = 1_000_000.0
    assert media_url_expiry(900, now) == media_url_expiry(900, now + 100)  # Same URL while a video plays.
    remaining = media_url_expiry(900, now) - now
    assert 900 <= remaining <= 1800


def test_session_tokens_are_random_and_stored_hashed():
    tokens = {new_session_token() for _ in range(100)}
    assert len(tokens) == 100 and all(len(token) >= 43 for token in tokens)
    token = tokens.pop()
    assert hash_session_token(token) != token and len(hash_session_token(token)) == 64


def test_production_refuses_insecure_configuration():
    with pytest.raises(ValueError, match="FORGE_SECRET_KEY"):
        Settings(_env_file=None, environment="production")
    with pytest.raises(ValueError, match="COOKIE_SECURE"):
        Settings(_env_file=None, environment="production", secret_key="k" * 48)
    Settings(_env_file=None, environment="production", secret_key="k" * 48, session_cookie_secure=True)
    with pytest.raises(ValueError, match="S3_BUCKET"):
        Settings(_env_file=None, storage_backend="s3")


@pytest.mark.skipif(not S3_ENDPOINT, reason="set FORGE_TEST_S3_ENDPOINT (any S3-compatible server) to run the S3 pipeline test")
def test_job_runs_end_to_end_on_s3_storage(env, clips, tmp_path: Path):
    """The API and the worker share nothing but the bucket: no common local path is involved.

    This is the arrangement the GPU workers will use, on a different machine from the API.
    """
    from fastapi.testclient import TestClient

    from app.main import create_app
    from app.processing.probe import probe_video
    from app.workers.runtime import Runtime, set_runtime

    from .conftest import create_job, upload

    storage = S3Storage(
        os.environ.get("FORGE_TEST_S3_BUCKET", "forge-test"),
        endpoint_url=S3_ENDPOINT,
        region="us-east-1",
        access_key_id=os.environ.get("FORGE_TEST_S3_ACCESS_KEY", "local"),
        secret_access_key=os.environ.get("FORGE_TEST_S3_SECRET_KEY", "local"),
        prefix=f"tests/{uuid.uuid4().hex}",
    )
    try:
        storage.client.create_bucket(Bucket=storage.bucket)
    except storage._client_error:
        pass

    # API and worker get separate scratch directories, as two machines would have.
    worker_settings = env.settings.model_copy(update={"work_dir": tmp_path / "worker-scratch"})
    set_runtime(Runtime(settings=worker_settings, sessions=env.sessions, storage=storage, redis=env.redis))
    client = TestClient(
        create_app(env.settings, session_factory=env.sessions, storage=storage, redis=env.redis),
        base_url="http://localhost:8000",
    )

    job = create_job(client, upload(client, clips["valid"]).json()["id"]).json()
    env.work()
    done = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert done["status"] == "COMPLETED", done

    # Nothing was written to local storage: both files live in the bucket only.
    assert list(env.storage.iter_keys()) == []
    assert sorted(key.split("/")[0] for key, _ in storage.iter_keys()) == ["originals", "processed"]

    # Download (with a range request) is streamed out of the bucket.
    full = client.get(f"/api/v1/jobs/{job['id']}/download")
    assert full.status_code == 200 and len(full.content) == done["output"]["sizeBytes"]
    part = client.get(f"/api/v1/jobs/{job['id']}/download", headers={"Range": "bytes=0-99"})
    assert part.status_code == 206 and part.content == full.content[:100]
    saved = tmp_path / "from-s3.mp4"
    saved.write_bytes(full.content)
    assert (probe_video(saved).width, probe_video(saved).height) == (640, 360)

    # Deleting the job removes both objects from the bucket.
    assert client.delete(f"/api/v1/jobs/{job['id']}").status_code == 204
    assert list(storage.iter_keys()) == []
