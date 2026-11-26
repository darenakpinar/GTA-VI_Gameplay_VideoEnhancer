import type {
  APIError,
  CreateJobRequest,
  EnhancementJob,
  EnhancementResult,
  ProcessingModeOption,
  StudioMode,
  UploadedVideo,
  VideoMetadata,
} from "@/types/enhancement";

export interface UploadOptions {
  mode?: StudioMode;
  /** Called with 0–1 as bytes are transferred. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export type JobListener = (job: EnhancementJob) => void;

/**
 * The single seam between the UI and whatever executes enhancement jobs.
 *
 * Two implementations exist:
 *  - `DemoEnhancementClient` (lib/mock)  — local, simulated, never produces output.
 *  - `HttpEnhancementClient` (lib/api)   — talks to the FORGE API (FastAPI, `backend/`).
 *
 * UI code must depend on this interface only, never on timers or mock data.
 */
export interface EnhancementApi {
  /** "demo" means progress is simulated and no enhanced file will ever exist. */
  readonly mode: "demo" | "live";

  /** Upload (or, in demo mode, locally register) a source clip. */
  uploadVideo(file: File, metadata: VideoMetadata, options?: UploadOptions): Promise<UploadedVideo>;

  /** Queue an enhancement job for a previously uploaded clip. */
  createJob(request: CreateJobRequest): Promise<EnhancementJob>;

  /** Fetch the current job record, including status and progress. */
  getJob(jobId: string): Promise<EnhancementJob>;

  /**
   * Receive progress updates until the job reaches a terminal status.
   * Returns an unsubscribe function; safe to call more than once.
   */
  watchJob(jobId: string, listener: JobListener): () => void;

  /** Request cancellation. Resolves with the updated job. */
  cancelJob(jobId: string): Promise<EnhancementJob>;

  /** The enhanced output, or null if the job has none (always null in demo mode). */
  getResult(jobId: string): Promise<EnhancementResult | null>;

  /** Enhancement history for the current user, newest first. */
  listJobs(after?: string): Promise<EnhancementJob[]>;

  /** Remove a finished job from the history. */
  deleteJob(jobId: string): Promise<void>;

  /** Processing modes the backend offers and whether each can be used now. Empty in demo mode. */
  listModes(): Promise<ProcessingModeOption[]>;
}

/** Error thrown by every `EnhancementApi` implementation. */
export class ForgeApiError extends Error {
  readonly error: APIError;

  constructor(error: APIError) {
    super(error.message);
    this.name = "ForgeApiError";
    this.error = error;
  }
}

/** Normalise anything thrown into the `APIError` shape the UI renders. */
export function toApiError(cause: unknown): APIError {
  if (cause instanceof ForgeApiError) return cause.error;
  if (cause instanceof DOMException && cause.name === "AbortError") {
    return { code: "ABORTED", message: "The request was canceled." };
  }
  return {
    code: "UNEXPECTED",
    message: cause instanceof Error ? cause.message : "Something went wrong.",
    retryable: true,
  };
}
