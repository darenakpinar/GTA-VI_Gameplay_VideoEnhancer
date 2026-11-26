"""Job creation, idempotency, cancellation of queued jobs and access control."""

from __future__ import annotations

import time
import uuid

from sqlalchemy import select

from app.core.security import sign_media
from app.db.models import EnhancementJob, JobEvent
from app.db.session import session_scope
from app.services.workers import WorkerRecord, publish

from .conftest import Env, create_job, upload


def _upload_id(client, clips, name: str = "valid") -> str:
    response = upload(client, clips[name])
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_create_job_is_queued_and_labelled_as_conventional_processing(env: Env, client, clips):
    upload_id = _upload_id(client, clips)
    response = create_job(client, upload_id, preset="detail", upscaleFactor=2)
    assert response.status_code == 201, response.text
    job = response.json()

    assert job["status"] == "QUEUED"
    assert job["uploadId"] == upload_id
    assert job["preset"] == "detail" and job["upscaleFactor"] == 2
    assert job["progress"] is None and job["output"] is None and job["error"] is None
    assert job["plannedOutput"] == {"width": 640, "height": 360}
    assert job["createdAt"] and job["startedAt"] is None and job["completedAt"] is None

    # The mode says what it is. It must never present FFmpeg filtering as AI.
    mode = job["processingMode"]
    assert mode["id"] == "standard" and mode["kind"] == "conventional" and mode["technology"] == "FFmpeg"
    assert "No AI model" in mode["description"]
    assert [stage["status"] for stage in job["pipeline"]] == ["VALIDATING", "PROCESSING", "FINALIZING"]

    # Queue internals stay server-side.
    for secret in ("claim", "worker", "storageKey", "storage_key", "rq:"):
        assert secret not in response.text


def test_same_request_twice_returns_the_job_in_flight(env: Env, client, clips):
    upload_id = _upload_id(client, clips)
    first = create_job(client, upload_id)
    second = create_job(client, upload_id)
    assert first.status_code == 201 and second.status_code == 200
    assert first.json()["id"] == second.json()["id"]
    assert len(client.get("/api/v1/jobs").json()) == 1
    # Different settings are a different job.
    assert create_job(client, upload_id, preset="denoise").status_code == 201


def test_idempotency_key_replay_and_conflict(env: Env, client, clips):
    upload_id = _upload_id(client, clips)
    key = "studio-" + uuid.uuid4().hex
    first = create_job(client, upload_id, idempotency_key=key)
    env.work()  # Finish it, so only the key (not the "in flight" rule) links the two requests.
    replay = create_job(client, upload_id, idempotency_key=key)
    assert first.status_code == 201 and replay.status_code == 200
    assert replay.json()["id"] == first.json()["id"]
    assert replay.json()["status"] == "COMPLETED"

    conflict = create_job(client, upload_id, preset="denoise", idempotency_key=key)
    assert conflict.status_code == 409 and conflict.json()["code"] == "IDEMPOTENCY_CONFLICT"

    assert create_job(client, upload_id, idempotency_key="short").status_code == 422


def test_rejects_unknown_upload_preset_scale_and_mode(env: Env, client, clips):
    upload_id = _upload_id(client, clips)
    missing = create_job(client, str(uuid.uuid4()))
    assert missing.status_code == 404 and missing.json()["code"] == "UPLOAD_NOT_FOUND"
    assert create_job(client, upload_id, preset="cinematic").json()["code"] == "UNSUPPORTED_PRESET"
    assert create_job(client, upload_id, upscaleFactor=4).json()["code"] == "UNSUPPORTED_SCALE"
    assert create_job(client, upload_id, upscaleFactor=16).status_code == 422
    assert create_job(client, upload_id, mode="magic").json()["code"] == "UNKNOWN_MODE"
    assert client.post("/api/v1/jobs", json={"uploadId": "not-a-uuid"}).json()["code"] == "INVALID_REQUEST"


def test_ai_mode_is_refused_while_no_gpu_worker_is_connected(env: Env, client, clips):
    upload_id = _upload_id(client, clips)
    response = create_job(client, upload_id, mode="ai")
    assert response.status_code == 409
    assert response.json()["code"] == "ENGINE_UNAVAILABLE"
    assert client.get("/api/v1/jobs").json() == []

    engines = {engine["id"]: engine for engine in client.get("/api/v1/engines").json()}
    assert engines["standard"]["available"] is True and engines["standard"]["kind"] == "conventional"
    assert engines["ai"]["available"] is False and engines["ai"]["unavailableReason"]

    # Even with a worker online, AI stays off unless that worker advertises the engine.
    publish(env.redis, WorkerRecord(worker_id="mac-1", engines=["standard"]))
    assert create_job(client, upload_id, mode="ai").status_code == 409


def test_active_job_limit(env: Env, client, clips):
    env.settings.max_active_jobs_per_owner = 1
    upload_id = _upload_id(client, clips)
    assert create_job(client, upload_id).status_code == 201
    blocked = create_job(client, upload_id, preset="denoise")
    assert blocked.status_code == 429 and blocked.json()["code"] == "TOO_MANY_ACTIVE_JOBS"


def test_cancel_queued_job(env: Env, client, clips):
    job = create_job(client, _upload_id(client, clips)).json()
    cancelled = client.post(f"/api/v1/jobs/{job['id']}/cancel")
    assert cancelled.status_code == 200
    body = cancelled.json()
    assert body["status"] == "CANCELLED" and body["stoppedAt"] == "QUEUED" and body["completedAt"]

    # The queue message is gone and a late delivery would be a no-op.
    env.work()
    after = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert after["status"] == "CANCELLED" and after["output"] is None
    # Cancelling again changes nothing.
    assert client.post(f"/api/v1/jobs/{job['id']}/cancel").json()["status"] == "CANCELLED"

    download = client.get(f"/api/v1/jobs/{job['id']}/download")
    assert download.status_code == 409 and download.json()["code"] == "JOB_NOT_COMPLETED"


def test_queue_outage_preserves_durable_dispatch_intent(env: Env, client, clips, monkeypatch):
    from app.api import jobs as jobs_api
    from app.services.queue import QueueUnavailable

    def down(*_args, **_kwargs):
        raise QueueUnavailable("down")

    monkeypatch.setattr(jobs_api, "enqueue_job", down)
    response = create_job(client, _upload_id(client, clips))
    assert response.status_code == 201
    (job,) = client.get("/api/v1/jobs").json()
    assert job["status"] == "QUEUED"
    assert response.json()["id"] == job["id"]



# --- Access control ---------------------------------------------------------


def test_other_owners_cannot_see_or_touch_a_job(env: Env, client, clips):
    upload_id = _upload_id(client, clips)
    job_id = create_job(client, upload_id).json()["id"]
    env.work()
    assert client.get(f"/api/v1/jobs/{job_id}").json()["status"] == "COMPLETED"

    stranger = env.client()
    upload(stranger, clips["silent"])  # The stranger has a valid session of their own.
    anonymous = env.client()

    for other in (stranger, anonymous):
        assert other.get(f"/api/v1/jobs/{job_id}").status_code == 404
        assert other.post(f"/api/v1/jobs/{job_id}/cancel").status_code == 404
        assert other.delete(f"/api/v1/jobs/{job_id}").status_code == 404
        assert other.get(f"/api/v1/jobs/{job_id}/download").status_code == 404
        assert other.get(f"/api/v1/uploads/{upload_id}").status_code == 404
        assert other.get(f"/api/v1/uploads/{upload_id}/content").status_code == 404
        assert job_id not in other.get("/api/v1/jobs").text

    # A stranger cannot start a job on someone else's upload either.
    assert create_job(stranger, upload_id).status_code == 404
    # Same response for "not yours" and "does not exist": ids cannot be probed.
    assert stranger.get(f"/api/v1/jobs/{job_id}").json() == stranger.get(f"/api/v1/jobs/{uuid.uuid4()}").json()

    # The owner is unaffected.
    assert client.get(f"/api/v1/jobs/{job_id}/download").status_code == 200


def test_signed_media_urls(env: Env, client, clips):
    job_id = create_job(client, _upload_id(client, clips)).json()["id"]
    env.work()
    job = client.get(f"/api/v1/jobs/{job_id}").json()
    download_url, source_url = job["output"]["downloadUrl"], job["input"]["contentUrl"]

    # The URL is stable across polls, so a playing <video> is not reloaded.
    assert client.get(f"/api/v1/jobs/{job_id}").json()["output"]["downloadUrl"] == download_url

    # It works without the session cookie (as a <video> or a download link would use it)...
    anonymous = env.client()
    assert anonymous.get(download_url).status_code == 200
    assert anonymous.get(source_url).status_code == 200
    # ...but not if tampered with, expired, or replayed against another file.
    assert anonymous.get(download_url[:-4] + "0000").status_code == 404
    assert anonymous.get(download_url.split("?")[0]).status_code == 404

    with session_scope(env.sessions) as session:
        output_id = session.scalars(select(EnhancementJob)).one().output_asset_id
    past = int(time.time()) - 10
    expired = sign_media(env.settings.secret_key, output_id, past)
    assert anonymous.get(f"/api/v1/jobs/{job_id}/download?exp={past}&sig={expired}").status_code == 404
    source_signature = source_url.split("?")[1]
    assert anonymous.get(f"/api/v1/jobs/{job_id}/download?{source_signature}").status_code == 404


def test_delete_job_removes_files_immediately(env: Env, client, clips):
    upload_id = _upload_id(client, clips)
    job_id = create_job(client, upload_id).json()["id"]

    active = client.delete(f"/api/v1/jobs/{job_id}")
    assert active.status_code == 409 and active.json()["code"] == "JOB_STILL_ACTIVE"

    env.work()
    download_url = client.get(f"/api/v1/jobs/{job_id}").json()["output"]["downloadUrl"]
    assert len(list(env.storage.iter_keys())) == 2

    assert client.delete(f"/api/v1/jobs/{job_id}").status_code == 204
    assert client.get("/api/v1/jobs").json() == []
    assert client.get(f"/api/v1/jobs/{job_id}").status_code == 404
    # Both files are gone from storage, and the old signed URL is dead.
    assert list(env.storage.iter_keys()) == []
    assert env.client().get(download_url).status_code == 410
    with session_scope(env.sessions) as session:
        assert session.scalars(select(JobEvent.event_type).where(JobEvent.event_type == "deleted")).one() == "deleted"


def test_health_reports_dependencies_and_workers(env: Env, client):
    health = client.get("/api/v1/health")
    assert health.status_code == 200
    body = health.json()
    assert body["checks"] == {"database": "ok", "queue": "ok", "storage": "ok", "ffprobe": "ok"}
    assert body["status"] == "degraded" and body["workersOnline"] == 0  # Nothing would process a job.

    publish(env.redis, WorkerRecord(worker_id="host-123", engines=["standard"]))
    body = client.get("/api/v1/health").json()
    assert body["status"] == "ok" and body["workersOnline"] == 1 and body["queueDepth"] == 0
    assert body["workers"][0]["engines"] == ["standard"]
    assert "host-123" not in str(body)  # Capabilities only, no host names.
    assert client.get("/api/v1/health/live").json() == {"status": "ok"}


def test_cors_allows_only_configured_origins(env: Env, client):
    allowed = client.options(
        "/api/v1/jobs",
        headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "POST"},
    )
    assert allowed.headers["access-control-allow-origin"] == "http://localhost:3000"
    assert allowed.headers["access-control-allow-credentials"] == "true"
    denied = client.options(
        "/api/v1/jobs",
        headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"},
    )
    assert "access-control-allow-origin" not in denied.headers


def test_ambiguous_enqueue_ack_preserves_claimed_outcome(env, client, clips, monkeypatch):
    from app.api import jobs as api
    from app.services.queue import QueueUnavailable, enqueue_job

    def delivered(*args, **kwargs):
        enqueue_job(*args, **kwargs)
        from app.workers.runner import JobRunner

        assert JobRunner(env.runtime, "ack-test").run(args[2], expected_attempt=0) == "completed"
        raise QueueUnavailable("Redis acknowledgement lost")

    monkeypatch.setattr(api, "enqueue_job", delivered)
    response = create_job(client, _upload_id(client, clips), idempotency_key="lost-ack-123")
    assert response.status_code == 201 and response.json()["status"] == "COMPLETED"
    with session_scope(env.sessions) as session:
        created = session.scalars(select(JobEvent).where(JobEvent.event_type == "created")).one()
        assert created.data["request_id"] == response.headers["X-Request-ID"]


def test_cursor_history_and_private_usage(env, client, clips):
    from app.services.usage import weekly_usage

    asset = _upload_id(client, clips)
    first = create_job(client, asset).json()["id"]
    second = create_job(client, asset, preset="detail").json()["id"]
    assert [j["id"] for j in client.get("/api/v1/jobs?limit=1").json()] == [second]
    assert [j["id"] for j in client.get(f"/api/v1/jobs?after={second}").json()] == [first]
    other = env.client()
    _upload_id(other, clips)
    assert other.get(f"/api/v1/jobs?after={second}").status_code == 404
    assert client.get("/api/v1/jobs?limit=101").status_code == 422
    with session_scope(env.sessions) as session:
        report = weekly_usage(session)
    assert report["upload.completed"] == 2 and report["uploading_owners"] == 2
    assert report["enhancement.submitted"] == [{"engine": "standard", "current_status": "QUEUED", "count": 2}]


def test_lab_counts_live_workers_and_distinguishes_outage(env, client, monkeypatch):
    from redis.exceptions import RedisError

    url = "/api/v1/lab/status"
    assert client.get(url).json() == {"workersOnline": 0, "engines": []}
    publish(env.redis, WorkerRecord(worker_id="private-host", engines=["standard"]))
    assert client.get(url).json() == {"workersOnline": 1, "engines": ["standard"]}

    def unavailable(*args, **kwargs):
        raise RedisError()

    monkeypatch.setattr(env.redis, "scan_iter", unavailable)
    assert client.get(url).json() == {"workersOnline": None, "engines": None}


def test_alternate_key_still_replays_after_coalesced_job_finishes(env, client, clips):
    asset = _upload_id(client, clips)
    first = create_job(client, asset, idempotency_key="request-first").json()
    assert create_job(client, asset, idempotency_key="request-second").json()["id"] == first["id"]
    env.work()
    replay = create_job(client, asset, idempotency_key="request-second")
    assert replay.status_code == 200 and replay.json()["id"] == first["id"]
    assert create_job(client, asset, idempotency_key="request-second", preset="detail").status_code == 409
