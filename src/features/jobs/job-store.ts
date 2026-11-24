import { ForgeApiError, toApiError, type EnhancementApi } from "@/lib/api/client";
import type { APIError, EnhancementJob, EnhancementSettings, VideoMetadata } from "@/types/enhancement";
import { isActive } from "@/types/enhancement";

export interface JobsState {
  /** "idle" until the first load is requested. */
  status: "idle" | "loading" | "ready" | "error";
  jobs: EnhancementJob[];
  error: APIError | null;
  nextPage: string | null;
}

const INITIAL: JobsState = { status: "idle", jobs: [], error: null, nextPage: null };

/**
 * Client-side cache of enhancement jobs, shared by the Studio and Dashboard.
 * It knows nothing about how jobs run: it only calls the `EnhancementApi`
 * and re-publishes whatever the API reports.
 */
export class JobStore {
  private state: JobsState = INITIAL;
  private readonly listeners = new Set<() => void>();
  private readonly watches = new Map<string, () => void>();
  /** Files already sent in this session, so running a clip again does not upload it again. */
  private readonly uploads = new WeakMap<File, string>();

  constructor(private readonly api: EnhancementApi) {}

  getState = (): JobsState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Fetch history. Called on mount by any view that shows jobs. */
  async load(append = false): Promise<void> {
    if (this.state.status === "loading") return;
    const after = append ? this.state.nextPage : null;
    if (append && !after) return;
    this.set({ ...this.state, status: "loading", error: null });
    try {
      const page = after ? await this.api.listJobs(after) : await this.api.listJobs();
      const known = new Set(this.state.jobs.map((job) => job.id));
      const jobs = append ? [...this.state.jobs, ...page.filter((job) => !known.has(job.id))] : page;
      const nextPage = this.api.mode === "live" && page.length === 100 ? page[page.length - 1].id : null;
      this.set({ status: "ready", jobs, error: null, nextPage });
      jobs.filter(isActive).forEach((job) => this.watch(job.id));
    } catch (cause) {
      this.set({ ...this.state, status: "error", error: toApiError(cause) });
    }
  }

  /**
   * Upload the source (unless this file was already uploaded) and queue a job.
   * Throws `ForgeApiError` on failure.
   */
  async submit(
    file: File,
    metadata: VideoMetadata,
    settings: EnhancementSettings,
    options: { onUploadProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
  ): Promise<EnhancementJob> {
    // One key per click: if the request is retried, the backend returns the same job.
    const idempotencyKey = newIdempotencyKey();
    const create = (videoId: string) => this.api.createJob({ videoId, settings, idempotencyKey });

    let job: EnhancementJob | null = null;
    const known = this.uploads.get(file);
    if (known) {
      try {
        job = await create(known);
      } catch (cause) {
        // The stored copy has expired or been removed: upload it again below.
        if (!isMissingUpload(cause)) throw cause;
        this.uploads.delete(file);
      }
    }
    if (!job) {
      const uploaded = await this.api.uploadVideo(file, metadata, {
        mode: settings.mode,
        onProgress: options.onUploadProgress,
        signal: options.signal,
      });
      this.uploads.set(file, uploaded.videoId);
      job = await create(uploaded.videoId);
    }

    this.upsert(job);
    if (isActive(job)) this.watch(job.id);
    return job;
  }

  async cancel(jobId: string): Promise<void> {
    this.upsert(await this.api.cancelJob(jobId));
  }

  async remove(jobId: string): Promise<void> {
    await this.api.deleteJob(jobId);
    this.unwatch(jobId);
    this.set({ ...this.state, jobs: this.state.jobs.filter((job) => job.id !== jobId) });
  }

  /** Remove every job that is no longer running. */
  async clearFinished(): Promise<void> {
    const finished = this.state.jobs.filter((job) => !isActive(job));
    await Promise.all(finished.map((job) => this.remove(job.id)));
  }

  private watch(jobId: string): void {
    if (this.watches.has(jobId)) return;
    const stop = this.api.watchJob(jobId, (job) => {
      this.upsert(job);
      if (!isActive(job)) this.unwatch(jobId);
    });
    this.watches.set(jobId, stop);
  }

  private unwatch(jobId: string): void {
    this.watches.get(jobId)?.();
    this.watches.delete(jobId);
  }

  private upsert(job: EnhancementJob): void {
    const exists = this.state.jobs.some((existing) => existing.id === job.id);
    const jobs = exists
      ? this.state.jobs.map((existing) => (existing.id === job.id ? job : existing))
      : [job, ...this.state.jobs];
    this.set({ ...this.state, status: this.state.status === "idle" ? "ready" : this.state.status, jobs });
  }

  private set(next: JobsState): void {
    this.state = next;
    this.listeners.forEach((listener) => listener());
  }
}

export const INITIAL_JOBS_STATE = INITIAL;

function isMissingUpload(cause: unknown): boolean {
  return cause instanceof ForgeApiError && ["UPLOAD_NOT_FOUND", "VIDEO_NOT_FOUND"].includes(cause.error.code);
}

function newIdempotencyKey(): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `studio-${random}`;
}
