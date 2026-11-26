import { JOB_STAGES } from "@/features/enhancement/stages";
import { computeOutputDimensions } from "@/features/enhancement/presets";
import { ForgeApiError, type EnhancementApi, type JobListener } from "@/lib/api/client";
import type {
  CreateJobRequest,
  EnhancementJob,
  EnhancementResult,
  EnhancementSettings,
  JobProgress,
  JobStage,
  ProcessingModeOption,
  UploadedVideo,
  VideoMetadata,
} from "@/types/enhancement";

/**
 * Local stand-in for the FORGE backend.
 *
 * It walks a job through the real pipeline's stages on a clock so the Studio
 * and Dashboard can be built and tested, but it does no video processing at
 * all: nothing is uploaded, no model runs, and `result` is always null.
 * Every job it returns is flagged `simulated: true`.
 *
 * Job state is a pure function of elapsed time, which keeps the simulation
 * out of the UI and lets a job survive a page reload.
 */

/** Simulated time spent in each stage, in milliseconds. */
export const DEMO_STAGE_MS: Record<JobStage, number> = {
  validating: 1400,
  preparing: 2400,
  enhancing: 6800,
  processing: 0, // Reported by the real backend only; not part of the walkthrough.
  encoding: 2800,
  finalizing: 1400,
};
export const DEMO_QUEUE_MS = 700;
export const DEMO_TOTAL_MS =
  DEMO_QUEUE_MS + JOB_STAGES.reduce((sum, stage) => sum + DEMO_STAGE_MS[stage.id], 0);

/** Where a deliberately failed demo run stops: part-way through AI enhancement. */
const DEMO_FAIL_AT_MS =
  DEMO_QUEUE_MS + DEMO_STAGE_MS.validating + DEMO_STAGE_MS.preparing + DEMO_STAGE_MS.enhancing * 0.4;

const STORAGE_KEY = "forge.demo.jobs.v1";
const MAX_HISTORY = 40;
const TICK_MS = 120;

interface DemoRecord {
  id: string;
  videoId: string;
  settings: EnhancementSettings;
  input: VideoMetadata;
  output: { width: number; height: number };
  /** Epoch milliseconds. */
  startedAt: number;
  canceledAt: number | null;
  /** Elapsed milliseconds at which this run fails, when failure was requested. */
  failAt: number | null;
}

type KeyValueStore = Pick<Storage, "getItem" | "setItem">;

function defaultStore(): KeyValueStore {
  try {
    if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
  } catch {
    // Storage can be blocked (private mode, sandboxed frames); fall through.
  }
  const memory = new Map<string, string>();
  return {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => void memory.set(key, value),
  };
}

function newId(prefix: string): string {
  const uuid =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${uuid}`;
}

function progressAt(elapsed: number): JobProgress & { done: boolean } {
  if (elapsed < DEMO_QUEUE_MS) return { stage: null, stageProgress: 0, overall: 0, done: false };
  let remaining = elapsed - DEMO_QUEUE_MS;
  for (const stage of JOB_STAGES) {
    const length = DEMO_STAGE_MS[stage.id];
    if (remaining < length) {
      return {
        stage: stage.id,
        stageProgress: remaining / length,
        overall: Math.min(0.999, elapsed / DEMO_TOTAL_MS),
        done: false,
      };
    }
    remaining -= length;
  }
  return { stage: null, stageProgress: 1, overall: 1, done: true };
}

/** Derive the public job record from a stored record and the current time. */
export function materialize(record: DemoRecord, now: number): EnhancementJob {
  const base = {
    id: record.id,
    videoId: record.videoId,
    simulated: true,
    settings: record.settings,
    input: record.input,
    output: record.output,
    result: null,
    // Nothing is processed in demo mode, so there is no processing mode to name.
    mode: null,
    pipeline: null,
    cancelRequested: false,
    retryCount: 0,
    expired: false,
    createdAt: new Date(record.startedAt).toISOString(),
    startedAt:
      (record.canceledAt ?? now) - record.startedAt >= DEMO_QUEUE_MS
        ? new Date(record.startedAt + DEMO_QUEUE_MS).toISOString()
        : null,
  } as const;

  const stoppedAt = record.canceledAt ?? now;
  const elapsed = Math.max(0, stoppedAt - record.startedAt);

  // `elapsed` stops at the cancel time, so a run canceled before its failure point stays canceled.
  if (record.failAt !== null && elapsed >= record.failAt) {
    const { stage, stageProgress, overall } = progressAt(record.failAt);
    const at = new Date(record.startedAt + record.failAt).toISOString();
    return {
      ...base,
      status: "failed",
      progress: { stage, stageProgress, overall },
      error: {
        code: "DEMO_SIMULATED_FAILURE",
        message:
          "This failure was requested from Demo options to preview the error state. No real processing error occurred.",
        retryable: true,
      },
      updatedAt: at,
      completedAt: at,
    };
  }

  const { done, ...progress } = progressAt(elapsed);

  if (record.canceledAt !== null && !done) {
    const at = new Date(record.canceledAt).toISOString();
    return { ...base, status: "canceled", progress, error: null, updatedAt: at, completedAt: at };
  }

  if (done) {
    const at = new Date(record.startedAt + DEMO_TOTAL_MS).toISOString();
    return { ...base, status: "completed", progress, error: null, updatedAt: at, completedAt: at };
  }

  return {
    ...base,
    status: progress.stage === null ? "queued" : "processing",
    progress,
    error: null,
    updatedAt: new Date(now).toISOString(),
    completedAt: null,
  };
}

export class DemoEnhancementClient implements EnhancementApi {
  readonly mode = "demo" as const;

  private readonly store: KeyValueStore;
  private readonly videos = new Map<string, VideoMetadata>();
  private readonly watchers = new Map<string, Set<JobListener>>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private failNext = false;

  constructor(store: KeyValueStore = defaultStore()) {
    this.store = store;
  }

  /** Demo-only control: make the next created job fail part-way through. */
  setFailNextJob(enabled: boolean): void {
    this.failNext = enabled;
  }

  async uploadVideo(_file: File, metadata: VideoMetadata): Promise<UploadedVideo> {
    // Nothing is transferred. The file never leaves the browser in demo mode.
    const videoId = newId("demo_video");
    this.videos.set(videoId, metadata);
    return { videoId, metadata };
  }

  async createJob(request: CreateJobRequest): Promise<EnhancementJob> {
    const input = this.videos.get(request.videoId);
    if (!input) {
      throw new ForgeApiError({ code: "VIDEO_NOT_FOUND", message: "That video is no longer available." });
    }
    const record: DemoRecord = {
      id: newId("demo_job"),
      videoId: request.videoId,
      settings: request.settings,
      input,
      output: computeOutputDimensions(input.width, input.height, request.settings.scale, request.settings.targetHeight),
      startedAt: Date.now(),
      canceledAt: null,
      failAt: this.failNext ? DEMO_FAIL_AT_MS : null,
    };
    this.failNext = false;
    this.write([record, ...this.read()].slice(0, MAX_HISTORY));
    return materialize(record, Date.now());
  }

  async getJob(jobId: string): Promise<EnhancementJob> {
    return materialize(this.find(jobId), Date.now());
  }

  watchJob(jobId: string, listener: JobListener): () => void {
    let listeners = this.watchers.get(jobId);
    if (!listeners) {
      listeners = new Set();
      this.watchers.set(jobId, listeners);
    }
    listeners.add(listener);
    this.timer ??= setInterval(() => this.tick(), TICK_MS);

    return () => {
      const current = this.watchers.get(jobId);
      current?.delete(listener);
      if (current?.size === 0) this.watchers.delete(jobId);
      this.stopIfIdle();
    };
  }

  async cancelJob(jobId: string): Promise<EnhancementJob> {
    const records = this.read();
    const record = records.find((r) => r.id === jobId);
    if (!record) throw notFound();
    const now = Date.now();
    if (materialize(record, now).completedAt === null) {
      record.canceledAt = now;
      this.write(records);
    }
    const job = materialize(record, now);
    this.emit(job);
    return job;
  }

  async getResult(jobId: string): Promise<EnhancementResult | null> {
    this.find(jobId);
    return null; // No enhancement ran, so there is never an output to return.
  }

  async listJobs(): Promise<EnhancementJob[]> {
    const now = Date.now();
    return this.read().map((record) => materialize(record, now));
  }

  async listModes(): Promise<ProcessingModeOption[]> {
    return []; // No processing happens in demo mode.
  }

  async deleteJob(jobId: string): Promise<void> {
    this.write(this.read().filter((record) => record.id !== jobId));
    this.watchers.delete(jobId);
    this.stopIfIdle();
  }

  private tick(): void {
    const now = Date.now();
    const records = new Map(this.read().map((record) => [record.id, record]));
    for (const jobId of [...this.watchers.keys()]) {
      const record = records.get(jobId);
      if (!record) {
        this.watchers.delete(jobId);
        continue;
      }
      this.emit(materialize(record, now));
    }
    this.stopIfIdle();
  }

  private emit(job: EnhancementJob): void {
    const listeners = this.watchers.get(job.id);
    if (!listeners) return;
    for (const listener of [...listeners]) listener(job);
    if (job.completedAt !== null) this.watchers.delete(job.id);
  }

  private stopIfIdle(): void {
    if (this.watchers.size === 0 && this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private find(jobId: string): DemoRecord {
    const record = this.read().find((r) => r.id === jobId);
    if (!record) throw notFound();
    return record;
  }

  private read(): DemoRecord[] {
    try {
      const raw = this.store.getItem(STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? (parsed as DemoRecord[]) : [];
    } catch {
      return [];
    }
  }

  private write(records: DemoRecord[]): void {
    try {
      this.store.setItem(STORAGE_KEY, JSON.stringify(records));
    } catch {
      // Quota or blocked storage: history simply will not persist.
    }
  }
}

function notFound(): ForgeApiError {
  return new ForgeApiError({ code: "JOB_NOT_FOUND", message: "That job no longer exists.", status: 404 });
}
