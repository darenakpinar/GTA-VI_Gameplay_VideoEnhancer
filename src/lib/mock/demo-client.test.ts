import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JobStore } from "@/features/jobs/job-store";
import type { EnhancementJob, VideoMetadata } from "@/types/enhancement";
import { DEMO_QUEUE_MS, DEMO_STAGE_MS, DEMO_TOTAL_MS, DemoEnhancementClient } from "./demo-client";

const metadata: VideoMetadata = {
  fileName: "clip.mp4",
  fileSize: 2_000_000,
  mimeType: "video/mp4",
  duration: 10,
  width: 640,
  height: 360,
  codec: "avc1",
  frameRate: 30,
};
const file = {} as File;

function memoryStore() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

async function startJob(client: DemoEnhancementClient) {
  const { videoId } = await client.uploadVideo(file, metadata);
  return client.createJob({ videoId, settings: { preset: "detail", scale: 2 } });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("DemoEnhancementClient", () => {
  it("creates a queued, simulated job with the intended output size", async () => {
    const job = await startJob(new DemoEnhancementClient(memoryStore()));
    expect(job).toMatchObject({
      status: "queued",
      simulated: true,
      result: null,
      output: { width: 1280, height: 720 },
      settings: { preset: "detail", scale: 2 },
    });
  });

  it("moves through every stage in order and then completes", async () => {
    const client = new DemoEnhancementClient(memoryStore());
    const job = await startJob(client);
    const seen: string[] = [];
    client.watchJob(job.id, (update) => {
      const label = update.progress.stage ?? update.status;
      if (seen.at(-1) !== label) seen.push(label);
    });

    await vi.advanceTimersByTimeAsync(DEMO_TOTAL_MS + 500);
    expect(seen).toEqual(["queued", "validating", "preparing", "enhancing", "encoding", "finalizing", "completed"]);
  });

  it("reports monotonically increasing progress that ends at exactly 1", async () => {
    const client = new DemoEnhancementClient(memoryStore());
    const job = await startJob(client);
    const overall: number[] = [];
    client.watchJob(job.id, (update) => overall.push(update.progress.overall as number));

    await vi.advanceTimersByTimeAsync(DEMO_TOTAL_MS + 500);
    expect(overall.every((value, index) => index === 0 || value >= overall[index - 1])).toBe(true);
    expect(overall.at(-1)).toBe(1);
    // Never reports "done" before the job is actually marked completed.
    expect(overall.slice(0, -1).every((value) => value < 1)).toBe(true);
  });

  it("never produces a result, even when completed", async () => {
    const client = new DemoEnhancementClient(memoryStore());
    const job = await startJob(client);
    await vi.advanceTimersByTimeAsync(DEMO_TOTAL_MS + 500);

    const finished = await client.getJob(job.id);
    expect(finished.status).toBe("completed");
    expect(finished.result).toBeNull();
    expect(await client.getResult(job.id)).toBeNull();
  });

  it("stops notifying and clears its timer once the job is terminal", async () => {
    const client = new DemoEnhancementClient(memoryStore());
    const job = await startJob(client);
    const listener = vi.fn();
    client.watchJob(job.id, listener);

    await vi.advanceTimersByTimeAsync(DEMO_TOTAL_MS + 500);
    const calls = listener.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(listener.mock.calls.length).toBe(calls);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels a running job and freezes its progress", async () => {
    const client = new DemoEnhancementClient(memoryStore());
    const job = await startJob(client);
    await vi.advanceTimersByTimeAsync(DEMO_QUEUE_MS + DEMO_STAGE_MS.validating + 500);

    const canceled = await client.cancelJob(job.id);
    expect(canceled.status).toBe("canceled");
    expect(canceled.progress.stage).toBe("preparing");

    await vi.advanceTimersByTimeAsync(DEMO_TOTAL_MS);
    const later = await client.getJob(job.id);
    expect(later.status).toBe("canceled");
    expect(later.progress.overall).toBe(canceled.progress.overall);
  });

  it("leaves a completed job untouched when cancel arrives late", async () => {
    const client = new DemoEnhancementClient(memoryStore());
    const job = await startJob(client);
    await vi.advanceTimersByTimeAsync(DEMO_TOTAL_MS + 500);
    expect((await client.cancelJob(job.id)).status).toBe("completed");
  });

  it("fails part-way through AI enhancement when a failure is requested, once", async () => {
    const client = new DemoEnhancementClient(memoryStore());
    client.setFailNextJob(true);
    const failing = await startJob(client);
    await vi.advanceTimersByTimeAsync(DEMO_TOTAL_MS + 500);

    const failed = await client.getJob(failing.id);
    expect(failed.status).toBe("failed");
    expect(failed.progress.stage).toBe("enhancing");
    expect(failed.error?.code).toBe("DEMO_SIMULATED_FAILURE");
    expect(failed.result).toBeNull();

    const next = await startJob(client);
    await vi.advanceTimersByTimeAsync(DEMO_TOTAL_MS + 500);
    expect((await client.getJob(next.id)).status).toBe("completed");
  });

  it("persists history, newest first, and resumes an in-flight job after a reload", async () => {
    const store = memoryStore();
    const first = new DemoEnhancementClient(store);
    const older = await startJob(first);
    await vi.advanceTimersByTimeAsync(1000);
    const newer = await startJob(first);
    await vi.advanceTimersByTimeAsync(DEMO_QUEUE_MS + 300);

    // A fresh client over the same storage stands in for a page reload.
    const reloaded = new DemoEnhancementClient(store);
    const jobs = await reloaded.listJobs();
    expect(jobs.map((job) => job.id)).toEqual([newer.id, older.id]);
    expect(jobs[0].status).toBe("processing");

    await vi.advanceTimersByTimeAsync(DEMO_TOTAL_MS);
    expect((await reloaded.getJob(newer.id)).status).toBe("completed");
  });

  it("deletes jobs and rejects unknown ids", async () => {
    const client = new DemoEnhancementClient(memoryStore());
    const job = await startJob(client);
    await client.deleteJob(job.id);
    expect(await client.listJobs()).toEqual([]);
    await expect(client.getJob(job.id)).rejects.toMatchObject({ error: { code: "JOB_NOT_FOUND" } });
    await expect(client.createJob({ videoId: "missing", settings: { preset: "balanced", scale: 2 } })).rejects.toMatchObject({
      error: { code: "VIDEO_NOT_FOUND" },
    });
  });

  it("survives corrupt storage", async () => {
    const store = memoryStore();
    store.setItem("forge.demo.jobs.v1", "{not json");
    expect(await new DemoEnhancementClient(store).listJobs()).toEqual([]);
  });
});

describe("JobStore over the demo client", () => {
  it("publishes progress to subscribers and settles on the final job", async () => {
    const store = new JobStore(new DemoEnhancementClient(memoryStore()));
    const snapshots: EnhancementJob["status"][] = [];
    store.subscribe(() => {
      const status = store.getState().jobs[0]?.status;
      if (status && snapshots.at(-1) !== status) snapshots.push(status);
    });

    const job = await store.submit(file, metadata, { preset: "balanced", scale: 2 });
    await vi.advanceTimersByTimeAsync(DEMO_TOTAL_MS + 500);

    expect(snapshots).toEqual(["queued", "processing", "completed"]);
    expect(store.getState().jobs).toHaveLength(1);
    expect(store.getState().jobs[0].id).toBe(job.id);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("loads history and clears finished jobs only", async () => {
    const backing = memoryStore();
    const seed = new DemoEnhancementClient(backing);
    await startJob(seed);
    await vi.advanceTimersByTimeAsync(DEMO_TOTAL_MS + 500);
    await startJob(seed); // still running

    const store = new JobStore(new DemoEnhancementClient(backing));
    await store.load();
    expect(store.getState().status).toBe("ready");
    expect(store.getState().jobs).toHaveLength(2);

    await store.clearFinished();
    expect(store.getState().jobs.map((job) => job.status)).toEqual(["queued"]);
  });

  it("surfaces a load failure as an error state", async () => {
    const client = new DemoEnhancementClient(memoryStore());
    vi.spyOn(client, "listJobs").mockRejectedValue(new Error("gateway unreachable"));
    const store = new JobStore(client);
    await store.load();
    expect(store.getState()).toMatchObject({ status: "error", error: { message: "gateway unreachable" } });
  });
});
