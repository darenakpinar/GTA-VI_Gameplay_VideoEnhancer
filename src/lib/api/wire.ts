/**
 * The JSON the FORGE API returns (`backend/app/schemas/api.py`), and the
 * mapping from it to the domain types the UI renders.
 *
 * Keeping the wire shapes here means components never see backend field
 * names, and a backend change is absorbed in one file.
 */
import { normalizeLoopbackUrl } from "@/lib/config/site";
import type {
  EnhancementJob,
  EnhancementPresetId,
  EnhancementStatus,
  JobStage,
  PipelineStage,
  ProcessingMode,
  ProcessingModeOption,
  ScaleFactor,
  UploadedVideo,
  VideoMetadata,
} from "@/types/enhancement";

export type WireJobStatus =
  | "QUEUED"
  | "VALIDATING"
  | "PROCESSING"
  | "ENCODING"
  | "FINALIZING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

interface WireAudio {
  codec: string;
  channels: number | null;
  sampleRate: number | null;
}

export interface WireUpload {
  id: string;
  filename: string;
  sizeBytes: number;
  durationSeconds: number;
  width: number;
  height: number;
  frameRate: number | null;
  videoCodec: string;
  audio: WireAudio | null;
  createdAt: string;
  expiresAt: string;
  available: boolean;
  contentUrl: string | null;
}

interface WireStage {
  status: WireJobStatus;
  label: string;
  description: string;
  measurable: boolean;
}

interface WireMode {
  id: string;
  label: string;
  kind: "conventional" | "ai";
  technology: string;
  description: string;
}

export interface WireEngine extends WireMode {
  presets: { id: string; label: string; detail: string }[];
  upscaleFactors: number[];
  pipeline: WireStage[];
  available: boolean;
  unavailableReason: string | null;
  qualifiedInputs?: ProcessingModeOption["qualifiedInputs"];
}

interface WireOutput {
  filename: string;
  sizeBytes: number;
  durationSeconds: number;
  width: number;
  height: number;
  frameRate: number | null;
  videoCodec: string;
  audio: WireAudio | null;
  createdAt: string;
  expiresAt: string;
  available: boolean;
  previewUrl: string | null;
  downloadUrl: string | null;
}

export interface WireJob {
  id: string;
  uploadId: string;
  status: WireJobStatus;
  progress: number | null;
  cancelRequested: boolean;
  stoppedAt: WireJobStatus | null;
  preset: string;
  upscaleFactor: number;
  targetHeight?: number | null;
  processingMode: WireMode;
  pipeline: WireStage[];
  input: WireUpload;
  plannedOutput: { width: number; height: number };
  output: WireOutput | null;
  error: { code: string; message: string; retryable: boolean } | null;
  retryCount: number;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  queueWaitSeconds: number | null;
  processingSeconds: number | null;
}

/** FFprobe codec names -> the MP4 sample-entry codes the rest of the UI formats. */
const CODEC_FOURCC: Record<string, string> = { h264: "avc1", hevc: "hvc1", av1: "av01", vp9: "vp09", mpeg4: "mp4v" };

const STAGE_BY_STATUS: Partial<Record<WireJobStatus, JobStage>> = {
  VALIDATING: "validating",
  PROCESSING: "processing",
  ENCODING: "encoding",
  FINALIZING: "finalizing",
};

function toStatus(status: WireJobStatus): EnhancementStatus {
  switch (status) {
    case "QUEUED":
      return "queued";
    case "COMPLETED":
      return "completed";
    case "FAILED":
      return "failed";
    case "CANCELLED":
      return "canceled";
    default:
      return "processing";
  }
}

export function toMetadata(upload: WireUpload): VideoMetadata {
  return {
    fileName: upload.filename,
    fileSize: upload.sizeBytes,
    mimeType: "video/mp4",
    duration: upload.durationSeconds,
    width: upload.width,
    height: upload.height,
    codec: CODEC_FOURCC[upload.videoCodec] ?? upload.videoCodec,
    frameRate: upload.frameRate,
    hasAudio: upload.audio !== null,
  };
}

export function toUploadedVideo(upload: WireUpload): UploadedVideo {
  return { videoId: upload.id, metadata: toMetadata(upload) };
}

function toMode(mode: WireMode): ProcessingMode {
  return { id: mode.id, label: mode.label, kind: mode.kind, technology: mode.technology, description: mode.description };
}

function toPipeline(stages: WireStage[]): PipelineStage[] {
  return stages.flatMap((stage) => {
    const id = STAGE_BY_STATUS[stage.status];
    return id ? [{ id, label: stage.label, description: stage.description, measurable: stage.measurable }] : [];
  });
}

export function toModeOption(engine: WireEngine): ProcessingModeOption {
  return {
    ...toMode(engine),
    presets: engine.presets,
    available: engine.available,
    unavailableReason: engine.unavailableReason,
    qualifiedInputs: engine.qualifiedInputs,
  };
}

export function toJob(job: WireJob): EnhancementJob {
  const status = toStatus(job.status);
  // While running, the stage is the backend status. After a failure or a
  // cancel, it is the stage the job had reached, so the UI can mark it.
  const stage = STAGE_BY_STATUS[job.status] ?? (job.stoppedAt ? (STAGE_BY_STATUS[job.stoppedAt] ?? null) : null);
  const output = job.output;
  const downloadable = output !== null && output.available && output.previewUrl !== null && output.downloadUrl !== null;

  return {
    id: job.id,
    videoId: job.uploadId,
    status,
    simulated: false,
    settings: {
      preset: job.preset as EnhancementPresetId,
      scale: job.upscaleFactor as ScaleFactor,
      ...((job.targetHeight === 1440 || job.targetHeight === 2160) ? { targetHeight: job.targetHeight } : {}),
      ...(job.processingMode.id === "gameplay" ? { mode: "gameplay" } : {}),
    },
    input: toMetadata(job.input),
    output: job.plannedOutput,
    progress: {
      stage,
      // Measured by the backend, or null. Never filled in with an estimate here.
      stageProgress: status === "processing" ? job.progress : null,
      overall: status === "completed" ? 1 : null,
    },
    result:
      output && downloadable
        ? {
            jobId: job.id,
            outputUrl: normalizeLoopbackUrl(output.previewUrl!),
            downloadUrl: normalizeLoopbackUrl(output.downloadUrl!),
            originalUrl: job.input.available && job.input.contentUrl ? normalizeLoopbackUrl(job.input.contentUrl) : null,
            fileName: output.filename,
            width: output.width,
            height: output.height,
            fileSize: output.sizeBytes,
            duration: output.durationSeconds,
            codec: CODEC_FOURCC[output.videoCodec] ?? output.videoCodec,
            frameRate: output.frameRate,
            hasAudio: output.audio !== null,
            expiresAt: output.expiresAt,
          }
        : null,
    error: job.error ? { code: job.error.code, message: job.error.message, retryable: job.error.retryable } : null,
    mode: toMode(job.processingMode),
    pipeline: toPipeline(job.pipeline),
    cancelRequested: job.cancelRequested,
    retryCount: job.retryCount,
    expired: status === "completed" && !downloadable,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    updatedAt: job.updatedAt,
    completedAt: job.completedAt,
  };
}
