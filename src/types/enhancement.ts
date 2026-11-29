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
  /** Whether the clip has an audio track. */
  hasAudio?: boolean;
  /** Container name as read in the browser, e.g. "MP4", "QuickTime", "Matroska". */
  container?: string;
  /** Codec family, e.g. "avc", "hevc", "vp9", "av1". */
  codecName?: string;
  /** Clockwise display rotation in degrees; width/height above are the displayed size. */
  rotation?: number;
  /** HDR transfer (PQ or HLG). */
  hdr?: boolean;
  /** Variable frame rate (phone captures); frames are placed on a constant grid. */
  vfr?: boolean;
  audioCodecs?: string[];
  /** Whether this browser can render the clip locally, and why not. */
  local?: { path: "local" | "cloud" | "none"; reasons: string[] };
  /** Frame size as stored, before rotation (crop rectangles use these pixels). */
  coded?: { width: number; height: number };
  /** The picture inside uniform black bars, in coded pixels; null when there are none. */
  bars?: CropRect | null;
}

/** A rectangle of the coded frame, in whole even pixels. */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Part of a clip, in seconds from its first frame. */
export interface TrimRange {
  start: number;
  end: number;
}

export type EnhancementPresetId = "balanced" | "detail" | "denoise";

export interface EnhancementPreset {
  id: EnhancementPresetId;
  name: string;
  summary: string;
  /** Longer explanation of what the preset is intended to prioritise. */
  description: string;
}

export type ScaleFactor = 1 | 2;
export type GameplayTargetHeight = 1440 | 2160;
export type RenderStyle = "standard" | "cinematic";
export type StudioMode = "standard" | "gameplay";

export interface EnhancementSettings {
  preset: EnhancementPresetId;
  scale: ScaleFactor;
  targetHeight?: GameplayTargetHeight;
  /** Look of a GPU (browser) render: "cinematic" adds a film-look colour grade. */
  style?: RenderStyle;
  /** Older saved settings implicitly use Standard Enhancement. */
  mode?: StudioMode;
}

/**
 * Pipeline stages a job can report while it is running. Which ones a job
 * actually goes through depends on its engine: see `EnhancementJob.pipeline`.
 * ("preparing" and "enhancing" belong to the demo walkthrough; "processing"
 * is what the backend reports.)
 */
export type JobStage = "validating" | "preparing" | "enhancing" | "processing" | "encoding" | "finalizing";

/** One stage of a job's pipeline, as described by the engine that runs it. */
export interface PipelineStage {
  id: JobStage;
  label: string;
  description: string;
  /** True if the backend reports a measured percentage during this stage. */
  measurable: boolean;
}

/**
 * How a job is processed. `kind` is shown to users as-is: "conventional"
 * means filters (FFmpeg), "ai" means a neural model. Never present a
 * conventional mode as AI.
 */
export interface ProcessingMode {
  id: string;
  label: string;
  kind: "conventional" | "ai";
  /** The software doing the work, e.g. "FFmpeg" or a model name. */
  technology: string;
  description: string;
}

/** A processing mode as offered by the backend, with its availability. */
export interface ProcessingModeOption extends ProcessingMode {
  presets: { id: string; label: string; detail: string }[];
  available: boolean;
  unavailableReason: string | null;
  qualifiedInputs?: { width: number; height: number; upscaleFactor: number; targetHeight?: number }[] | null;
}

export type EnhancementStatus = "queued" | "processing" | "completed" | "failed" | "canceled";

export interface JobProgress {
  /**
   * Stage currently executing; null before the first stage and after the last.
   * For a failed or canceled job: the stage it stopped in.
   */
  stage: JobStage | null;
  /** 0–1 within the current stage, or null when the backend cannot measure it. */
  stageProgress: number | null;
  /**
   * 0–1 across the whole job, or null when no honest figure exists. Real jobs
   * report null: only per-stage progress is measured, and it is never estimated.
   */
  overall: number | null;
}

/** A finished, downloadable output. Only ever produced by a real backend. */
export interface EnhancementResult {
  jobId: string;
  /** Streamable URL of the output, for the comparison player. */
  outputUrl: string;
  /** URL that downloads the output as a file. */
  downloadUrl: string;
  /** Streamable copy of the source, for before/after comparison. Null once the source is deleted. */
  originalUrl: string | null;
  fileName: string;
  width: number;
  height: number;
  fileSize: number;
  duration: number;
  codec: string | null;
  frameRate: number | null;
  hasAudio: boolean;
  /** When the stored files will be deleted. */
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
  /**
   * Only set when processing succeeded and the output passed verification
   * and is still stored. Never set for simulated jobs.
   */
  result: EnhancementResult | null;
  error: APIError | null;
  /** How the job is processed. Null for simulated jobs, which process nothing. */
  mode: ProcessingMode | null;
  /** The stages this job really goes through. Null for simulated jobs (see JOB_STAGES). */
  pipeline: PipelineStage[] | null;
  /** True while a running job has been asked to stop and has not stopped yet. */
  cancelRequested: boolean;
  /** How many times the backend retried after a transient failure. */
  retryCount: number;
  /** True for a completed job whose files have since been deleted by retention. */
  expired: boolean;
  /** ISO 8601 timestamps. */
  createdAt: string;
  startedAt: string | null;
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
  /** Sent as `Idempotency-Key`, so a retried request cannot queue the job twice. */
  idempotencyKey?: string;
}

export const ACTIVE_STATUSES: readonly EnhancementStatus[] = ["queued", "processing"];

export function isActive(job: Pick<EnhancementJob, "status">): boolean {
  return ACTIVE_STATUSES.includes(job.status);
}
