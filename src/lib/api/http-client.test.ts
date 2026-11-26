import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JobStore } from "@/features/jobs/job-store";
import type { VideoMetadata } from "@/types/enhancement";
import { ForgeApiError } from "./client";
import { HttpEnhancementClient } from "./http-client";
import { toJob, type WireJob, type WireUpload } from "./wire";

const upload: WireUpload = {
  id: "11111111-1111-1111-1111-111111111111",
  filename: "clip.mp4",
  sizeBytes: 2_000_000,
  durationSeconds: 3,
  width: 640,
  height: 360,
  frameRate: 30,
  videoCodec: "h264",
  audio: { codec: "aac", channels: 2, sampleRate: 48000 },
  createdAt: "2026-11-16T10:00:00Z",
  expiresAt: "2026-11-17T10:00:00Z",
  available: true,
  contentUrl: "http://api.test/api/v1/uploads/1/content?exp=1&sig=a",
};

const mode = {
  id: "standard",
  label: "Standard Enhancement",
  kind: "conventional" as const,
  technology: "FFmpeg",
  description: "Conventional video processing with FFmpeg. No AI model is used.",
};

const pipeline = [
  { status: "VALIDATING" as const, label: "Validating input", description: "", measurable: false },
  { status: "PROCESSING" as const, label: "Filtering and encoding", description: "", measurable: true },
  { status: "FINALIZING" as const, label: "Verifying output", description: "", measurable: false },
];

function wireJob(overrides: Partial<WireJob> = {}): WireJob {
  return {
    id: "22222222-2222-2222-2222-222222222222",
    uploadId: upload.id,
    status: "QUEUED",
    progress: null,
    cancelRequested: false,
    stoppedAt: null,
    preset: "balanced",
    upscaleFactor: 2,
    processingMode: mode,
    pipeline,
    input: upload,
    plannedOutput: { width: 1280, height: 720 },
    output: null,
    error: null,
    retryCount: 0,
    createdAt: "2026-11-16T10:00:01Z",
    startedAt: null,
    completedAt: null,
    updatedAt: "2026-11-16T10:00:01Z",
    queueWaitSeconds: null,
    processingSeconds: null,
    ...overrides,
  };
}

const output = {
  filename: "clip-forge-2x.mp4",
  sizeBytes: 9_000_000,
  durationSeconds: 3,
  width: 1280,
  height: 720,
  frameRate: 30,
  videoCodec: "h264",
  audio: { codec: "aac", channels: 2, sampleRate: 48000 },
  createdAt: "2026-11-16T10:00:09Z",
  expiresAt: "2026-11-17T10:00:09Z",
  available: true,
  previewUrl: "http://api.test/api/v1/jobs/2/download?exp=1&sig=b&disposition=inline",
  downloadUrl: "http://api.test/api/v1/jobs/2/download?exp=1&sig=b",
};

describe("toJob", () => {
  it("maps a queued job and never marks a real job as simulated", () => {
    const job = toJob(wireJob());
    expect(job).toMatchObject({
      status: "queued",
      simulated: false,
      videoId: upload.id,
      settings: { preset: "balanced", scale: 2 },
      output: { width: 1280, height: 720 },
      result: null,
      error: null,
      expired: false,
    });
    expect(job.input).toMatchObject({ fileName: "clip.mp4", codec: "avc1", hasAudio: true, duration: 3 });
    expect(job.mode).toMatchObject({ kind: "conventional", technology: "FFmpeg" });
    expect(job.pipeline?.map((stage) => stage.id)).toEqual(["validating", "processing", "finalizing"]);
  });

  it.each([
    ["VALIDATING", "validating"],
    ["PROCESSING", "processing"],
    ["ENCODING", "encoding"],
    ["FINALIZING", "finalizing"],
  ] as const)("maps %s to a processing job at stage %s", (status, stage) => {
    const job = toJob(wireJob({ status }));
    expect(job.status).toBe("processing");
    expect(job.progress.stage).toBe(stage);
  });

  it("passes measured progress through and never invents an overall figure", () => {
    expect(toJob(wireJob({ status: "PROCESSING", progress: 0.42 })).progress).toEqual({
      stage: "processing",
      stageProgress: 0.42,
      overall: null,
    });
    // Unmeasured stages stay unmeasured.
    expect(toJob(wireJob({ status: "FINALIZING", progress: null })).progress.stageProgress).toBeNull();
    expect(toJob(wireJob({ status: "QUEUED" })).progress).toEqual({ stage: null, stageProgress: null, overall: null });
  });

  it("exposes a result only for a completed job whose file exists", () => {
    const done = toJob(wireJob({ status: "COMPLETED", progress: 1, output, completedAt: "2026-11-16T10:00:09Z" }));
    expect(done.status).toBe("completed");
    expect(done.result).toMatchObject({
      outputUrl: output.previewUrl,
      downloadUrl: output.downloadUrl,
      originalUrl: upload.contentUrl,
      width: 1280,
      height: 720,
      fileName: "clip-forge-2x.mp4",
      hasAudio: true,
    });
    expect(done.progress.overall).toBe(1);

    const purged = toJob(
      wireJob({ status: "COMPLETED", output: { ...output, available: false, previewUrl: null, downloadUrl: null } }),
    );
    expect(purged.result).toBeNull();
    expect(purged.expired).toBe(true);
  });

  it("keeps the stage a failed or cancelled job stopped in, with no result", () => {
    const failed = toJob(
      wireJob({
        status: "FAILED",
        stoppedAt: "FINALIZING",
        error: { code: "OUTPUT_VERIFICATION_FAILED", message: "Discarded.", retryable: false },
      }),
    );
    expect(failed).toMatchObject({ status: "failed", result: null, error: { code: "OUTPUT_VERIFICATION_FAILED" } });
    expect(failed.progress.stage).toBe("finalizing");

    const cancelled = toJob(wireJob({ status: "CANCELLED", stoppedAt: "PROCESSING" }));
    expect(cancelled.status).toBe("canceled");
    expect(cancelled.progress.stage).toBe("processing");
    // Cancelled while queued: it never reached a stage.
    expect(toJob(wireJob({ status: "CANCELLED", stoppedAt: "QUEUED" })).progress.stage).toBeNull();
  });
});

describe("HttpEnhancementClient", () => {
  const fetchMock = vi.fn();
  const client = new HttpEnhancementClient("http://api.test/");

  const respond = (body: unknown, status = 200) =>
    new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("creates a job on /api/v1/jobs with the session cookie and an idempotency key", async () => {
    fetchMock.mockResolvedValue(respond(wireJob(), 201));
    const job = await client.createJob({
      videoId: upload.id,
      settings: { preset: "detail", scale: 2 },
      idempotencyKey: "studio-abc12345",
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://api.test/api/v1/jobs");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(init.headers["Idempotency-Key"]).toBe("studio-abc12345");
    expect(JSON.parse(init.body)).toEqual({ uploadId: upload.id, preset: "detail", upscaleFactor: 2, mode: "standard" });
    expect(job.status).toBe("queued");
  });

  it.each([1, 2] as const)("submits gameplay with output scale %i", async (scale) => {
    const processingMode = { id: "gameplay", label: "Gameplay", kind: "ai", technology: "RIFE", description: "" } as const;
    fetchMock.mockResolvedValue(respond(wireJob({ processingMode, upscaleFactor: scale }), 201));
    const job = await client.createJob({ videoId: upload.id, settings: { mode: "gameplay", preset: "balanced", scale } });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      uploadId: upload.id, mode: "gameplay", preset: "balanced", upscaleFactor: scale,
    });
    expect(job.settings).toEqual({ mode: "gameplay", preset: "balanced", scale });
  });

  it("uses the documented routes", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/jobs") ? respond([wireJob()]) : url.endsWith("/engines") ? respond([]) : respond(wireJob()),
    );
    await client.listJobs();
    await client.getJob("abc");
    await client.cancelJob("abc");
    await client.listModes();
    fetchMock.mockResolvedValueOnce(respond(null, 204));
    await client.deleteJob("abc");

    expect(fetchMock.mock.calls.map(([url, init]) => `${init.method ?? "GET"} ${url}`)).toEqual([
      "GET http://api.test/api/v1/jobs",
      "GET http://api.test/api/v1/jobs/abc",
      "POST http://api.test/api/v1/jobs/abc/cancel",
      "GET http://api.test/api/v1/engines",
      "DELETE http://api.test/api/v1/jobs/abc",
    ]);
  });

  it("turns API errors into ForgeApiError with the backend's code and message", async () => {
    fetchMock.mockResolvedValue(
      respond({ code: "TOO_MANY_ACTIVE_JOBS", message: "You already have 2 videos in progress.", retryable: true }, 429),
    );
    const error = await client.createJob({ videoId: "x", settings: { preset: "balanced", scale: 2 } }).catch((e) => e);
    expect(error).toBeInstanceOf(ForgeApiError);
    expect(error.error).toMatchObject({ code: "TOO_MANY_ACTIVE_JOBS", status: 429, retryable: true });
  });

  it("reports an unreachable backend instead of falling back to anything", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const error = await client.listJobs().catch((e) => e);
    expect(error).toBeInstanceOf(ForgeApiError);
    expect(error.error).toMatchObject({ code: "NETWORK", retryable: true });
  });

  it("returns a result only when the backend has one", async () => {
    fetchMock.mockResolvedValueOnce(respond(wireJob({ status: "PROCESSING" })));
    expect(await client.getResult("abc")).toBeNull();
    fetchMock.mockResolvedValueOnce(respond(wireJob({ status: "COMPLETED", output })));
    expect(await client.getResult("abc")).toMatchObject({ downloadUrl: output.downloadUrl });
  });
});

describe("JobStore.submit against a real backend", () => {
  const metadata: VideoMetadata = {
    fileName: "clip.mp4",
    fileSize: 1,
    mimeType: "video/mp4",
    duration: 3,
    width: 640,
    height: 360,
    codec: "avc1",
    frameRate: 30,
  };

  function fakeApi() {
    const api = {
      mode: "live" as const,
      uploadVideo: vi.fn(async () => ({ videoId: "upload-1", metadata })),
      createJob: vi.fn(async () => toJob(wireJob({ status: "COMPLETED", output }))),
      watchJob: vi.fn(() => () => {}),
    };
    return api;
  }

  it("uploads a file once and reuses it for later runs", async () => {
    const api = fakeApi();
    const store = new JobStore(api as never);
    const file = {} as File;

    await store.submit(file, metadata, { preset: "balanced", scale: 2 });
    await store.submit(file, metadata, { preset: "denoise", scale: 2 });

    expect(api.uploadVideo).toHaveBeenCalledTimes(1);
    expect(api.createJob).toHaveBeenCalledTimes(2);
    const keys = api.createJob.mock.calls.map(([request]: never[]) => (request as { idempotencyKey: string }).idempotencyKey);
    expect(keys[0]).toMatch(/^studio-/);
    expect(keys[0]).not.toBe(keys[1]); // A new click is a new request.
  });

  it("uploads again when the stored copy has expired", async () => {
    const api = fakeApi();
    const store = new JobStore(api as never);
    const file = {} as File;
    await store.submit(file, metadata, { preset: "balanced", scale: 2 });

    api.createJob.mockRejectedValueOnce(
      new ForgeApiError({ code: "UPLOAD_NOT_FOUND", message: "Gone.", status: 404 }),
    );
    await store.submit(file, metadata, { preset: "balanced", scale: 2 });
    expect(api.uploadVideo).toHaveBeenCalledTimes(2);
  });

  it("does not hide other failures behind a re-upload", async () => {
    const api = fakeApi();
    const store = new JobStore(api as never);
    const file = {} as File;
    await store.submit(file, metadata, { preset: "balanced", scale: 2 });

    api.createJob.mockRejectedValueOnce(new ForgeApiError({ code: "RATE_LIMITED", message: "Slow down.", status: 429 }));
    await expect(store.submit(file, metadata, { preset: "balanced", scale: 2 })).rejects.toBeInstanceOf(ForgeApiError);
    expect(api.uploadVideo).toHaveBeenCalledTimes(1);
  });
});
