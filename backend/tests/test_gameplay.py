"""Gameplay jobs only run on a qualified profile and publish through Studio."""

from __future__ import annotations

import sys
import uuid
from datetime import timedelta

import pytest
from rq import Queue
from rq.worker import SimpleWorker

from app.db.base import utcnow
from app.db.models import EnhancementJob
from app.db.session import session_scope
from app.processing.base import QualifiedInput
from app.services.queue import queue_name_for
from app.services.workers import WorkerRecord, publish
from app.workers.maintenance import recover_and_resend

from .conftest import H264, _audio, _ffmpeg, _video, create_job


@pytest.mark.parametrize(("native", "upscaled"), [
    (QualifiedInput(1280, 720, 1), QualifiedInput(1280, 720, 2)),
    (QualifiedInput(1920, 1080, 1), QualifiedInput(1920, 1080, 1, 2160)),
])
def test_gameplay_waits_for_vram_then_publishes_60fps(env, client, tmp_path, native, upscaled):
    video = tmp_path / "capture.mp4"
    _ffmpeg(*_video(f"{native.width}x{native.height}", 0.5), *_audio(0.5), *H264, "-c:a", "aac", str(video))
    with video.open("rb") as handle:
        uploaded = client.post("/api/v1/uploads?mode=gameplay", files={"file": (video.name, handle, "video/mp4")})
    upload_id = uploaded.json()["id"]
    output_width, output_height = upscaled.output_size
    requested = {"targetHeight": upscaled.target_height} if upscaled.target_height else {"upscaleFactor": 2}
    assert create_job(client, upload_id, mode="gameplay", **requested).status_code == 409
    publish(env.redis, WorkerRecord(worker_id="native", engines=["gameplay"], gameplay_inputs=[native]))
    assert create_job(client, upload_id, mode="gameplay", **requested).status_code == 409
    publish(env.redis, WorkerRecord(worker_id="combined", engines=["gameplay"], gameplay_inputs=[upscaled]))
    engine = next(item for item in client.get("/api/v1/engines").json() if item["id"] == "gameplay")
    assert engine["available"]
    assert engine["qualifiedInputs"] == [
        {"width": profile.width, "height": profile.height, "upscaleFactor": profile.upscale_factor, "targetHeight": profile.target_height}
        for profile in (native, upscaled)
    ]

    # The fixture CLI exercises the full Studio route without CUDA. It makes
    # a real encoded MP4 so normal output checks and media delivery also run.
    free_file = tmp_path / "free-mib"
    free_file.write_text("10")
    cli = tmp_path / "forge-interpolate"
    cli.write_text(f"""#!{sys.executable}
import hashlib
import json
import subprocess
import sys
from pathlib import Path

if sys.argv[1] == "capabilities":
    print(json.dumps({{
        "available": True,
        "gpu": {{"free_mib": int(Path({str(free_file)!r}).read_text())}},
        "qualified_profiles": [
            {{
                "size": [{native.width}, {native.height}],
                "upscale_factor": {upscaled.upscale_factor},
                "target_height": {upscaled.target_height},
                "inference": "rife425-fp32",
                "model_sha256": "a" * 64,
                "encoder_qp": 18,
                "peak_above_idle_mib": 100,
            }}
        ],
    }}))
else:
    run = json.loads(Path(sys.argv[2]).read_text())
    assert run["upscale_factor"] == {upscaled.upscale_factor} and run["model_sha256"] == "a" * 64
    assert run["target_height"] == {upscaled.target_height}
    assert hashlib.sha256(Path(run["source"]).read_bytes()).hexdigest() == run["source_sha256"]
    subprocess.run([
        "ffmpeg", "-v", "error", "-i", run["source"], "-vf", "scale={output_width}:{output_height}:flags=bicubic,fps=60",
        "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "copy", run["destination"],
    ], check=True)
    print(json.dumps({{"status": "completed", "reserved_gpu_seconds": 1.0}}))
""")
    cli.chmod(0o700)
    env.settings.gameplay_worker_path = str(cli)

    response = create_job(client, upload_id, mode="gameplay", **requested)
    assert response.status_code == 201, response.text
    job_id = response.json()["id"]
    if not upscaled.target_height:
        alias = create_job(client, upload_id, mode="gameplay", targetHeight=1440)
        assert alias.status_code == 200 and alias.json()["id"] == job_id
    assert response.json()["plannedOutput"] == {"width": output_width, "height": output_height}
    name = queue_name_for(env.settings, "gameplay", upscaled)
    assert Queue(env.settings.queue_name, connection=env.redis).count == 0
    other = env.client()
    with video.open("rb") as handle:
        second_upload = other.post("/api/v1/uploads?mode=gameplay", files={"file": (video.name, handle, "video/mp4")})
    second = create_job(other, second_upload.json()["id"], mode="gameplay", **requested)
    assert second.status_code == 201
    second_id = second.json()["id"]
    assert Queue(name, connection=env.redis).count == 2
    assert other.post(f"/api/v1/jobs/{second_id}/cancel").json()["status"] == "CANCELLED"
    assert Queue(name, connection=env.redis).count == 1
    SimpleWorker([name], connection=env.redis).work(burst=True, logging_level="WARNING")
    with session_scope(env.sessions) as session:
        job = session.get(EnhancementJob, uuid.UUID(job_id))
        assert job.status == "QUEUED" and job.attempt_count == 0
        job.queued_at = utcnow() - timedelta(seconds=60)

    free_file.write_text("2048")
    assert recover_and_resend(env.runtime)["resent"] == 1
    SimpleWorker([name], connection=env.redis).work(burst=True, logging_level="WARNING")
    finished = client.get(f"/api/v1/jobs/{job_id}").json()
    assert finished["status"] == "COMPLETED", finished
    output = finished["output"]
    assert (output["width"], output["height"], output["frameRate"]) == (output_width, output_height, 60)
    assert output["audio"]["codec"] == "aac"
    cancelled = other.get(f"/api/v1/jobs/{second_id}").json()
    assert cancelled["status"] == "CANCELLED" and cancelled["output"] is None
    assert client.get(f"/api/v1/jobs/{job_id}/download").status_code == 200


def test_catalogue_exposes_only_ingestible_qualified_sizes(env, client):
    profiles = [QualifiedInput(width, height, 1) for width, height in (
        (1280, 720), (1920, 1080), (2560, 1440), (3840, 2160)
    )]
    publish(env.redis, WorkerRecord(worker_id="qualified", engines=["gameplay"], gameplay_inputs=profiles))

    def offered():
        engine = next(item for item in client.get("/api/v1/engines").json() if item["id"] == "gameplay")
        return [item["height"] for item in engine["qualifiedInputs"]]

    # Gameplay has its own size limit (conform pads any shape onto these canvases);
    # the Standard limit does not apply to it.
    assert offered() == [720, 1080, 1440, 2160]
    env.settings.gameplay_max_long_edge, env.settings.gameplay_max_short_edge = 1920, 1080
    assert offered() == [720, 1080]
    env.settings.max_long_edge, env.settings.max_short_edge = 3840, 2160
    assert offered() == [720, 1080]


def test_explicit_targets_route_independently_and_require_matching_qualification(env, client, clips):
    with clips["large"].open("rb") as video:
        uploaded = client.post("/api/v1/uploads?mode=gameplay", files={"file": ("capture.mp4", video, "video/mp4")})
    assert uploaded.status_code == 201, uploaded.text
    upload_id = uploaded.json()["id"]
    profile_1440 = QualifiedInput(1920, 1080, 1, 1440)
    profile_2160 = QualifiedInput(1920, 1080, 1, 2160)
    publish(env.redis, WorkerRecord(worker_id="1440", engines=["gameplay"], gameplay_inputs=[profile_1440]))
    assert create_job(client, upload_id, mode="gameplay", targetHeight=2160).status_code == 409
    assert create_job(client, upload_id, mode="gameplay", targetHeight=2160, upscaleFactor=2).status_code == 422
    assert create_job(client, upload_id, mode="gameplay", targetHeight=2160.0).status_code == 422
    assert create_job(client, upload_id, targetHeight=2160).status_code == 422
    assert create_job(client, upload_id).status_code == 422
    first = create_job(client, upload_id, mode="gameplay", targetHeight=1440, idempotency_key="profile-key")
    assert first.status_code == 201, first.text
    assert first.json()["plannedOutput"] == {"width": 2560, "height": 1440}
    publish(env.redis, WorkerRecord(worker_id="2160", engines=["gameplay"], gameplay_inputs=[profile_2160]))
    assert create_job(client, upload_id, mode="gameplay", targetHeight=2160, idempotency_key="profile-key").status_code == 409
    second = create_job(client, upload_id, mode="gameplay", targetHeight=2160)
    assert second.status_code == 201, second.text
    assert second.json()["plannedOutput"] == {"width": 3840, "height": 2160}
    assert second.json()["targetHeight"] == 2160
    assert first.json()["id"] != second.json()["id"]
    for profile in (profile_1440, profile_2160):
        assert Queue(queue_name_for(env.settings, "gameplay", profile), connection=env.redis).count == 1
