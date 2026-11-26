"""The real pipeline: upload -> queue -> worker -> FFmpeg -> verified output.

Every test here runs FFmpeg on a real video and inspects the real result.
"""

from __future__ import annotations

import threading
import time
import uuid
from pathlib import Path

import pytest
from sqlalchemy import select

from app.db.models import EnhancementJob, JobEvent, MediaAsset
from app.db.session import session_scope
from app.processing import ffmpeg_engine
from app.processing.probe import probe_video
from app.processing.verify import decode_check
from app.services import jobs as job_service
from app.services.storage import StorageError
from app.workers.runner import JobRunner

from .conftest import Env, create_job, upload


def _start(client, clips, name: str = "valid", **body) -> dict:
    uploaded = upload(client, clips[name])
    assert uploaded.status_code == 201, uploaded.text
    response = create_job(client, uploaded.json()["id"], **body)
    assert response.status_code == 201, response.text
    return response.json()


def _events(env: Env, job_id: str) -> list[tuple[str, str | None, str | None]]:
    with session_scope(env.sessions) as session:
        rows = session.scalars(
            select(JobEvent).where(JobEvent.job_id == uuid.UUID(job_id)).order_by(JobEvent.id)
        ).all()
        return [(row.event_type, row.from_status, row.to_status) for row in rows]


def _transitions(env: Env, job_id: str) -> list[str]:
    return [to for _type, _from, to in _events(env, job_id) if to]


def test_job_is_processed_end_to_end(env: Env, client, clips, tmp_path: Path):
    job = _start(client, clips, preset="balanced")
    env.work()

    done = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert done["status"] == "COMPLETED", done
    assert done["progress"] == 1.0 and done["error"] is None and done["retryCount"] == 0
    assert done["startedAt"] and done["completedAt"]
    assert done["queueWaitSeconds"] >= 0 and done["processingSeconds"] > 0

    # Exactly the states this engine really goes through, in order.
    assert _transitions(env, job["id"]) == ["QUEUED", "VALIDATING", "PROCESSING", "FINALIZING", "COMPLETED"]

    output = done["output"]
    assert (output["width"], output["height"]) == (640, 360)  # 2x of 320x180
    assert output["videoCodec"] == "h264"
    assert abs(output["durationSeconds"] - done["input"]["durationSeconds"]) < 0.1
    assert output["audio"] == done["input"]["audio"]  # Audio stream preserved.
    assert output["filename"].endswith("-forge-2x.mp4")
    assert output["available"] and output["downloadUrl"] and output["previewUrl"]

    # Download it and check the bytes independently of the API's own claims.
    response = client.get(f"/api/v1/jobs/{job['id']}/download")
    assert response.status_code == 200
    assert response.headers["content-type"] == "video/mp4"
    assert response.headers["content-disposition"].startswith("attachment;")
    assert response.headers["cache-control"] == "private, no-store"
    assert len(response.content) == output["sizeBytes"]

    downloaded = tmp_path / "downloaded.mp4"
    downloaded.write_bytes(response.content)
    info = probe_video(downloaded)
    assert (info.width, info.height, info.video_codec) == (640, 360, "h264")
    assert info.audio is not None and info.audio.codec == "aac"
    assert abs(info.duration_seconds - 2.0) < 0.1
    decode_check(downloaded, ffmpeg_path="ffmpeg", timeout_seconds=60)  # Every frame decodes.

    # Original and output are separate private objects; the original is untouched.
    with session_scope(env.sessions) as session:
        assets = {asset.kind: asset for asset in session.scalars(select(MediaAsset))}
    assert assets["original"].storage_key.startswith("originals/")
    assert assets["processed"].storage_key.startswith("processed/")
    assert (env.settings.storage_root / assets["original"].storage_key).read_bytes() == clips["valid"].read_bytes()
    # The worker's scratch directory is cleaned up.
    assert list((env.settings.work_dir / "jobs").iterdir()) == []


def test_completion_event_records_cost_measurements(env: Env, client, clips):
    job = _start(client, clips)
    env.work()
    with session_scope(env.sessions) as session:
        event = session.scalars(select(JobEvent).where(JobEvent.to_status == "COMPLETED")).one()
    data = event.data
    assert data["engine"] == "standard" and data["audio"] == "copied"
    assert data["process_seconds"] > 0 and data["queue_wait_seconds"] >= 0
    assert data["output_bytes"] > 0 and data["input_duration_seconds"] == pytest.approx(2.0, abs=0.1)
    assert "hqdn3d" in data["filters"] and "lanczos" in data["filters"]
    assert job["id"]


def test_range_requests_for_seeking(env: Env, client, clips):
    job = _start(client, clips)
    env.work()
    url = f"/api/v1/jobs/{job['id']}/download"
    full = client.get(url).content

    partial = client.get(url, headers={"Range": "bytes=100-299"})
    assert partial.status_code == 206
    assert partial.headers["content-range"] == f"bytes 100-299/{len(full)}"
    assert partial.content == full[100:300]

    tail = client.get(url, headers={"Range": "bytes=-50"})
    assert tail.status_code == 206 and tail.content == full[-50:]
    open_ended = client.get(url, headers={"Range": f"bytes={len(full) - 10}-"})
    assert open_ended.content == full[-10:]

    beyond = client.get(url, headers={"Range": f"bytes={len(full) + 5}-"})
    assert beyond.status_code == 416 and beyond.headers["content-range"] == f"bytes */{len(full)}"

    head = client.head(url)
    assert head.status_code == 200 and head.headers["accept-ranges"] == "bytes"
    assert int(head.headers["content-length"]) == len(full)


@pytest.mark.parametrize("preset", ["balanced", "detail", "denoise"])
def test_every_preset_produces_a_valid_output(env: Env, client, clips, preset: str):
    job = _start(client, clips, "portrait", preset=preset)
    env.work()
    done = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert done["status"] == "COMPLETED", done
    assert (done["output"]["width"], done["output"]["height"]) == (360, 640)


def test_video_without_audio_stays_without_audio(env: Env, client, clips):
    job = _start(client, clips, "silent")
    env.work()
    done = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert done["status"] == "COMPLETED" and done["output"]["audio"] is None


def test_corrupt_video_fails_with_a_useful_error_and_no_output(env: Env, client, clips):
    # Passes upload validation (the index is intact) but the media data is cut short.
    job = _start(client, clips, "truncated")
    env.work()

    failed = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert failed["status"] == "FAILED"
    assert failed["output"] is None
    assert failed["error"]["code"] in {"PROCESSING_FAILED", "OUTPUT_VERIFICATION_FAILED"}
    assert failed["error"]["message"] and failed["stoppedAt"] in {"PROCESSING", "FINALIZING"}
    assert failed["completedAt"]
    # Client-facing text carries no paths or FFmpeg output; diagnostics stay in the event log.
    assert str(env.settings.work_dir) not in str(failed) and "ffmpeg" not in str(failed["error"]).lower()

    download = client.get(f"/api/v1/jobs/{job['id']}/download")
    assert download.status_code == 409 and download.json()["code"] == "JOB_NOT_COMPLETED"
    # Nothing was published to storage for the failed job, and the original is preserved.
    assert [key.split("/")[0] for key, _ in env.storage.iter_keys()] == ["originals"]
    with session_scope(env.sessions) as session:
        assert session.scalars(select(MediaAsset).where(MediaAsset.kind == "processed")).first() is None


def test_output_that_fails_verification_is_rejected(env: Env, client, clips, monkeypatch):
    # Make the engine produce a perfectly playable file at the wrong size.
    real = ffmpeg_engine.build_filter_chain
    monkeypatch.setattr(ffmpeg_engine, "build_filter_chain", lambda preset, w, h: real(preset, w // 2, h // 2))
    job = _start(client, clips)
    env.work()

    failed = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert failed["status"] == "FAILED" and failed["error"]["code"] == "OUTPUT_VERIFICATION_FAILED"
    assert failed["stoppedAt"] == "FINALIZING" and failed["output"] is None
    assert [key.split("/")[0] for key, _ in env.storage.iter_keys()] == ["originals"]
    with session_scope(env.sessions) as session:
        event = session.scalars(select(JobEvent).where(JobEvent.to_status == "FAILED")).one()
    assert event.data["reason"] == "unexpected dimensions"


def test_transient_failure_is_retried_and_then_succeeds(env: Env, client, clips, monkeypatch):
    real_fetch, calls = env.storage.fetch_to, {"count": 0}

    def flaky(key, destination):
        calls["count"] += 1
        if calls["count"] == 1:
            raise StorageError("temporarily unreachable")
        return real_fetch(key, destination)

    monkeypatch.setattr(env.storage, "fetch_to", flaky)
    job = _start(client, clips)
    env.work()

    done = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert done["status"] == "COMPLETED" and done["retryCount"] == 1
    assert _transitions(env, job["id"]) == [
        "QUEUED", "VALIDATING", "QUEUED", "VALIDATING", "PROCESSING", "FINALIZING", "COMPLETED",
    ]  # fmt: skip
    assert ("retry_scheduled", "VALIDATING", "QUEUED") in _events(env, job["id"])


def test_retries_are_bounded(env: Env, client, clips, monkeypatch):
    def always_down(_key, _destination):
        raise StorageError("down")

    monkeypatch.setattr(env.storage, "fetch_to", always_down)
    job = _start(client, clips)
    env.work()

    failed = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert failed["status"] == "FAILED"
    assert failed["error"]["code"] == "STORAGE_UNAVAILABLE" and failed["error"]["retryable"] is True
    assert failed["retryCount"] == env.settings.job_max_attempts - 1
    assert _transitions(env, job["id"]).count("VALIDATING") == env.settings.job_max_attempts


def test_duplicate_delivery_is_harmless(env: Env, client, clips):
    job = _start(client, clips)
    env.work()
    # The same queue message arriving again must not reprocess or disturb the finished job.
    assert JobRunner(env.runtime, "late-worker").run(uuid.UUID(job["id"])) == "skipped"
    assert client.get(f"/api/v1/jobs/{job['id']}").json()["status"] == "COMPLETED"
    assert len(list(env.storage.iter_keys())) == 2


def _run_in_thread(env: Env, job_id: str) -> tuple[threading.Thread, dict]:
    result: dict = {}

    def target() -> None:
        result["outcome"] = JobRunner(env.runtime, "test-worker").run(uuid.UUID(job_id))

    thread = threading.Thread(target=target)
    thread.start()
    return thread, result


def _wait_for_status(client, job_id: str, status: str, timeout: float = 30) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        job = client.get(f"/api/v1/jobs/{job_id}").json()
        if job["status"] == status:
            return job
        time.sleep(0.05)
    raise AssertionError(f"job never reached {status}: {job}")


def test_cancel_a_running_job(env: Env, client, clips):
    job = _start(client, clips, "slow")
    thread, result = _run_in_thread(env, job["id"])
    try:
        running = _wait_for_status(client, job["id"], "PROCESSING")
        assert running["cancelRequested"] is False

        requested = client.post(f"/api/v1/jobs/{job['id']}/cancel").json()
        assert requested["status"] in {"PROCESSING", "CANCELLED"}
        if requested["status"] == "PROCESSING":
            assert requested["cancelRequested"] is True
    finally:
        thread.join(timeout=30)
    assert not thread.is_alive() and result["outcome"] == "cancelled"

    cancelled = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert cancelled["status"] == "CANCELLED" and cancelled["stoppedAt"] == "PROCESSING"
    assert cancelled["output"] is None and cancelled["cancelRequested"] is False
    # FFmpeg was stopped, no output was published and the scratch files are gone.
    assert [key.split("/")[0] for key, _ in env.storage.iter_keys()] == ["originals"]
    assert list((env.settings.work_dir / "jobs").iterdir()) == []


def test_progress_is_measured_while_processing(env: Env, client, clips):
    job = _start(client, clips, "slow")
    thread, _result = _run_in_thread(env, job["id"])
    seen: list[float] = []
    try:
        deadline = time.time() + 60
        while thread.is_alive() and time.time() < deadline:
            current = client.get(f"/api/v1/jobs/{job['id']}").json()
            if current["status"] == "PROCESSING" and current["progress"] is not None:
                seen.append(current["progress"])
            time.sleep(0.1)
    finally:
        thread.join(timeout=60)

    assert client.get(f"/api/v1/jobs/{job['id']}").json()["status"] == "COMPLETED"
    assert len(seen) >= 2, "expected several progress readings during a multi-second job"
    assert all(0 <= value <= 1 for value in seen)
    assert seen == sorted(seen) and seen[-1] > seen[0]  # It only ever moves forward.


def test_job_timeout(env: Env, client, clips):
    env.settings.job_timeout_seconds = 1
    job = _start(client, clips, "slow")
    env.work()
    failed = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert failed["status"] == "FAILED" and failed["error"]["code"] == "JOB_TIMEOUT"
    assert failed["retryCount"] == 0  # A timeout is not retried.
    assert list((env.settings.work_dir / "jobs").iterdir()) == []


def test_worker_that_lost_its_claim_cannot_publish(env: Env, client, clips):
    """A stalled worker whose job was recovered must not complete it afterwards."""
    job = _start(client, clips, "slow")
    job_id = uuid.UUID(job["id"])
    thread, result = _run_in_thread(env, job["id"])
    try:
        _wait_for_status(client, job["id"], "PROCESSING")
        # Simulate recovery taking the job away (as if this worker had gone silent).
        with session_scope(env.sessions) as session:
            token = session.scalar(select(EnhancementJob.claim_token).where(EnhancementJob.id == job_id))
            job_service.transition(session, job_id, job_service.S.QUEUED, claim_token=token)
    finally:
        thread.join(timeout=30)

    assert result["outcome"] == "lost"
    # The original worker wrote nothing: the job is still queued for someone else, with no output.
    current = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert current["status"] == "QUEUED" and current["output"] is None
    assert [key.split("/")[0] for key, _ in env.storage.iter_keys()] == ["originals"]
