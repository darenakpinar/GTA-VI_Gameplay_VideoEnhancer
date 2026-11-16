/**
 * Domain models shared by the UI, the demo service and the future HTTP client.
 * These mirror the JSON the FORGE gateway is expected to return, so keep them
 * serialisable: no Dates, no Files, no functions.
 */

/** What the browser (and later the backend probe) can tell us about a clip. */
export interface VideoMetadata {
  fileName: string;
  /** Size in bytes. */
  fileSize: number;
  mimeType: string;
  /** Duration in seconds. */
  duration: number;
  width: number;
  height: number;
  /** Sample-entry fourcc read from the MP4 container, e.g. "avc1". Null if unknown. */
  codec: string | null;
  /** Average frames per second from the container, if it could be read. */
  frameRate: number | null;
}

export type EnhancementPresetId = "balanced" | "detail" | "denoise";

export interface EnhancementPreset {
  id: EnhancementPresetId;
  name: string;
  summary: string;
  /** Longer explanation of what the preset is intended to prioritise. */
  description: string;
}

/** Output scale factors. Phase 1 exposes 2× only. */
export type ScaleFactor = 2;

export interface EnhancementSettings {
  preset: EnhancementPresetId;
  scale: ScaleFactor;
}

/** Ordered pipeline stages a job moves through while it is running. */
export type JobStage = "validating" | "preparing" | "enhancing" | "encoding" | "finalizing";

export type EnhancementStatus = "queued" | "processing" | "completed" | "failed" | "canceled";

export interface JobProgress {
  /** Stage currently executing; null before the first stage and after the last. */
  stage: JobStage | null;
  /** 0–1 within the current stage. */
  stageProgress: number;
  /** 0–1 across the whole job. */
  overall: number;
}

/** A finished, downloadable output. Only ever produced by a real backend. */
export interface EnhancementResult {
  jobId: string;
  outputUrl: string;
  /** Streamable copy of the source, for before/after comparison. */
  originalUrl: string;
  width: number;
  height: number;
  fileSize: number;
  duration: number;
  expiresAt: string | null;
}

export interface APIError {
  /** Stable machine-readable code, e.g. "VIDEO_TOO_LONG" or "GPU_UNAVAILABLE". */
  code: string;
  message: string;
  /** HTTP status when the error came from the gateway. */
  status?: number;
  /** Whether retrying the same request might succeed. */
  retryable?: boolean;
  details?: Record<string, unknown>;
}

export interface EnhancementJob {
  id: string;
  videoId: string;
  status: EnhancementStatus;
  /**
   * True when the job was produced by the local demo service. Simulated jobs
   * never carry a result: no model ran and no output file exists.
   */
  simulated: boolean;
  settings: EnhancementSettings;
  input: VideoMetadata;
  /** Intended output dimensions for these settings. */
  output: { width: number; height: number };
  progress: JobProgress;
  result: EnhancementResult | null;
  error: APIError | null;
  /** ISO 8601 timestamps. */
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

/** Returned by the upload operation; referenced when creating a job. */
export interface UploadedVideo {
  videoId: string;
  metadata: VideoMetadata;
}

export interface CreateJobRequest {
  videoId: string;
  settings: EnhancementSettings;
}

export const ACTIVE_STATUSES: readonly EnhancementStatus[] = ["queued", "processing"];

export function isActive(job: Pick<EnhancementJob, "status">): boolean {
  return ACTIVE_STATUSES.includes(job.status);
}
