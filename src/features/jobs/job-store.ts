import { toApiError, type EnhancementApi } from "@/lib/api/client";
import type { APIError, EnhancementJob, EnhancementSettings, VideoMetadata } from "@/types/enhancement";
import { isActive } from "@/types/enhancement";

export interface JobsState {
  /** "idle" until the first load is requested. */
  status: "idle" | "loading" | "ready" | "error";
  jobs: EnhancementJob[];
  error: APIError | null;
}

const INITIAL: JobsState = { status: "idle", jobs: [], error: null };

/**
 * Client-side cache of enhancement jobs, shared by the Studio and Dashboard.
 * It knows nothing about how jobs run: it only calls the `EnhancementApi`
 * and re-publishes whatever the API reports.
 */
export class JobStore {
  private state: JobsState = INITIAL;
  private readonly listeners = new Set<() => void>();
  private readonly watches = new Map<string, () => void>();

  constructor(private readonly api: EnhancementApi) {}

  getState = (): JobsState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Fetch history. Called on mount by any view that shows jobs. */
  async load(): Promise<void> {
    if (this.state.status === "loading") return;
    this.set({ ...this.state, status: "loading", error: null });
    try {
      const jobs = await this.api.listJobs();
      this.set({ status: "ready", jobs, error: null });
      jobs.filter(isActive).forEach((job) => this.watch(job.id));
    } catch (cause) {
      this.set({ ...this.state, status: "error", error: toApiError(cause) });
    }
  }

  /** Upload the source and queue a job. Throws `ForgeApiError` on failure. */
  async submit(
    file: File,
    metadata: VideoMetadata,
    settings: EnhancementSettings,
    onUploadProgress?: (fraction: number) => void,
  ): Promise<EnhancementJob> {
    const uploaded = await this.api.uploadVideo(file, metadata, { onProgress: onUploadProgress });
    const job = await this.api.createJob({ videoId: uploaded.videoId, settings });
    this.upsert(job);
    this.watch(job.id);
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
