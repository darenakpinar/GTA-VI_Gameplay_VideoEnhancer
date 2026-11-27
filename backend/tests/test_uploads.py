"""Upload validation, storage privacy and sessions."""

from __future__ import annotations

import re

from sqlalchemy import select

from app.db.models import GuestSession, MediaAsset
from app.db.session import session_scope
from app.processing.probe import probe_video
from app.services.validation import ValidationFailure, validate_media

from .conftest import Env, upload


def test_valid_upload_returns_probed_metadata(env: Env, client, clips):
    response = upload(client, clips["valid"], "holiday clip.mp4")
    assert response.status_code == 201, response.text
    body = response.json()

    assert body["filename"] == "holiday clip.mp4"
    assert body["sizeBytes"] == clips["valid"].stat().st_size
    assert body["width"] == 320 and body["height"] == 180
    assert abs(body["durationSeconds"] - 2.0) < 0.1
    assert body["frameRate"] == 30.0
    assert body["videoCodec"] == "h264"
    assert body["audio"] == {"codec": "aac", "channels": 1, "sampleRate": 48000}
    assert body["available"] is True
    assert body["createdAt"] and body["expiresAt"]
    assert re.fullmatch(r"[0-9a-f-]{36}", body["id"])


def test_upload_is_stored_privately_under_an_opaque_key(env: Env, client, clips):
    body = upload(client, clips["valid"], "../../etc/passwd.mp4").json()

    with session_scope(env.sessions) as session:
        asset = session.scalars(select(MediaAsset)).one()
    # The key is random and server-generated: nothing from the client's name survives in it.
    assert re.fullmatch(r"originals/[0-9a-f]{2}/[0-9a-f]{32}\.mp4", asset.storage_key)
    assert "passwd" not in asset.storage_key
    # The traversal attempt is reduced to a harmless display name.
    assert body["filename"] == "passwd.mp4"
    stored = env.settings.storage_root / asset.storage_key
    assert stored.is_file() and stored.read_bytes() == clips["valid"].read_bytes()
    # The API response never reveals where the file lives.
    assert asset.storage_key not in str(body) and str(env.settings.storage_root) not in str(body)
    # Nothing is left in the scratch area.
    assert list((env.settings.work_dir / "incoming").iterdir()) == []


def test_hevc_mp4_is_accepted(client, clips):
    response = upload(client, clips["hevc"])
    assert response.status_code == 201, response.text
    assert response.json()["videoCodec"] == "hevc"


def test_rejects_unsupported_codec(env: Env, client, formats):
    response = upload(client, formats["mpeg4"])
    assert response.status_code == 422
    assert response.json()["code"] == "UNSUPPORTED_CODEC"
    assert response.json()["details"]["videoCodec"] == "mpeg4"
    assert response.json()["details"]["allowed"] == ["av1", "h264", "hevc", "vp9"]
    _assert_nothing_stored(env)


def test_rejects_too_long(env: Env, client, clips):
    response = upload(client, clips["long"])
    assert response.status_code == 422
    assert response.json()["code"] == "DURATION_TOO_LONG"
    _assert_nothing_stored(env)


def test_rejects_too_high_resolution(env: Env, client, clips):
    response = upload(client, clips["large"])
    assert response.status_code == 422
    assert response.json()["code"] == "RESOLUTION_TOO_LARGE"
    _assert_nothing_stored(env)


def test_portrait_within_limits_is_accepted(client, clips):
    body = upload(client, clips["portrait"]).json()
    assert (body["width"], body["height"]) == (180, 320)


def test_rejects_oversized_file_while_streaming(env: Env, client, clips):
    env.settings.max_upload_bytes = 20_000  # Smaller than the fixture.
    assert clips["valid"].stat().st_size > 20_000
    response = upload(client, clips["valid"])
    assert response.status_code == 413
    assert response.json()["code"] == "FILE_TOO_LARGE"
    _assert_nothing_stored(env)


def test_rejects_non_mp4_content_despite_mp4_name_and_mime(env: Env, client, clips):
    response = upload(client, clips["notmp4"], "definitely-a-video.mp4")
    assert response.status_code == 415
    assert response.json()["code"] == "UNSUPPORTED_FORMAT"
    _assert_nothing_stored(env)


def test_rejects_malformed_mp4(env: Env, client, clips):
    response = upload(client, clips["garbage"])
    assert response.status_code == 422
    assert response.json()["code"] == "MALFORMED_VIDEO"
    _assert_nothing_stored(env)


def test_rejects_empty_and_missing_file(client):
    empty = client.post("/api/v1/uploads", files={"file": ("empty.mp4", b"", "video/mp4")})
    assert empty.status_code == 400 and empty.json()["code"] == "EMPTY_FILE"
    wrong_field = client.post("/api/v1/uploads", files={"video": ("a.mp4", b"abc", "video/mp4")})
    assert wrong_field.status_code == 400 and wrong_field.json()["code"] == "INVALID_UPLOAD"
    not_multipart = client.post("/api/v1/uploads", content=b"abc", headers={"Content-Type": "video/mp4"})
    assert not_multipart.status_code == 415


def test_error_bodies_do_not_leak_internals(env: Env, client, clips):
    for name in ("truncated", "garbage", "notmp4"):
        text = upload(client, clips[name]).text
        assert str(env.settings.storage_root) not in text
        assert str(env.settings.work_dir) not in text
        assert "ffprobe" not in text.lower() and "Traceback" not in text


def test_first_upload_starts_a_guest_session_with_a_hardened_cookie(env: Env, client, clips):
    response = upload(client, clips["valid"])
    cookie = response.headers["set-cookie"]
    assert cookie.startswith("forge_session=")
    assert "HttpOnly" in cookie and "SameSite=Lax" in cookie and "Path=/" in cookie

    token = client.cookies["forge_session"]
    with session_scope(env.sessions) as session:
        stored = session.scalars(select(GuestSession)).one()
    # Only a digest is stored; the raw token is not in the database.
    assert stored.token_hash != token and len(stored.token_hash) == 64

    # The session is reused: a second upload does not create another owner.
    again = upload(client, clips["silent"])
    assert "set-cookie" not in again.headers
    assert len(client.get("/api/v1/uploads").json()) == 2


def test_anonymous_reads_create_nothing(env: Env, client):
    assert client.get("/api/v1/uploads").json() == []
    assert client.get("/api/v1/jobs").json() == []
    with session_scope(env.sessions) as session:
        assert session.scalars(select(GuestSession)).first() is None


def test_forged_session_cookie_is_ignored(env: Env, client, clips):
    upload(client, clips["valid"])
    intruder = env.client()
    intruder.cookies.set("forge_session", "A" * 43)
    assert intruder.get("/api/v1/uploads").json() == []


def test_upload_rate_limit(env: Env, client, clips):
    env.settings.upload_rate_limit = 2
    assert upload(client, clips["silent"]).status_code == 201
    assert upload(client, clips["silent"]).status_code == 201
    limited = upload(client, clips["silent"])
    assert limited.status_code == 429
    assert limited.json()["code"] == "RATE_LIMITED"
    assert int(limited.headers["retry-after"]) > 0


def test_storage_quota(env: Env, client, clips):
    env.settings.max_owner_storage_bytes = clips["silent"].stat().st_size + 1
    assert upload(client, clips["silent"]).status_code == 201
    blocked = upload(client, clips["silent"])
    assert blocked.status_code == 429 and blocked.json()["code"] == "STORAGE_QUOTA_EXCEEDED"


def test_probe_reads_the_stream_not_the_name(clips, tmp_path):
    disguised = tmp_path / "looks-like-h264.mp4"
    disguised.write_bytes(clips["hevc"].read_bytes())
    assert probe_video(disguised).video_codec == "hevc"


def test_validation_boundaries(env: Env, clips):
    info = probe_video(clips["valid"])
    validate_media(info, env.settings)  # Does not raise.

    env.settings.max_duration_seconds = 2.0  # Exactly at the limit, within tolerance.
    validate_media(info, env.settings)
    env.settings.max_duration_seconds = 1.9
    try:
        validate_media(info, env.settings)
    except ValidationFailure as failure:
        assert failure.code == "DURATION_TOO_LONG"
    else:
        raise AssertionError("expected DURATION_TOO_LONG")


def _assert_nothing_stored(env: Env) -> None:
    with session_scope(env.sessions) as session:
        assert session.scalars(select(MediaAsset)).first() is None
    assert list(env.storage.iter_keys()) == []
    incoming = env.settings.work_dir / "incoming"
    assert not incoming.exists() or list(incoming.iterdir()) == []


def test_session_creation_waits_for_rate_limiter(env, client, clips, monkeypatch):
    from redis.exceptions import ConnectionError

    def unavailable():
        raise ConnectionError("test outage")

    monkeypatch.setattr(env.redis, "pipeline", unavailable)
    result = upload(client, clips["valid"])
    assert result.status_code == 503 and result.json()["code"] == "LIMITER_UNAVAILABLE"
    assert "set-cookie" not in result.headers
    assert client.get("/api/v1/jobs").json() == []
