import { supportsGameplayUpscaling, UPLOAD_LIMITS } from "@/lib/config/limits";
import { formatBytes, formatCodec, formatDuration, formatResolution } from "@/lib/format";
import type { VideoMetadata } from "@/types/enhancement";

export type ValidationCode =
  | "UNSUPPORTED_FORMAT"
  | "EMPTY_FILE"
  | "FILE_TOO_LARGE"
  | "UNREADABLE"
  | "DURATION_TOO_LONG"
  | "RESOLUTION_TOO_LARGE"
  | "CODEC_NOT_SUPPORTED"
  | "CODEC_NOT_PREFERRED";

export interface ValidationIssue {
  code: ValidationCode;
  severity: "error" | "warning";
  title: string;
  message: string;
}

const MAX_RES = formatResolution(UPLOAD_LIMITS.maxLongEdge, UPLOAD_LIMITS.maxShortEdge);

/** Checks that need only the File handle. Run before touching the media. */
export function validateFile(file: Pick<File, "name" | "type" | "size">): ValidationIssue[] {
  const name = file.name.toLowerCase();
  const typeOk = file.type
    ? UPLOAD_LIMITS.mimeTypes.includes(file.type)
    : UPLOAD_LIMITS.extensions.some((ext) => name.endsWith(ext));

  if (!typeOk) {
    return [
      {
        code: "UNSUPPORTED_FORMAT",
        severity: "error",
        title: "Unsupported format",
        message: `“${file.name}” is not an MP4 file. ClipRescue currently accepts MP4 (H.264) only.`,
      },
    ];
  }
  if (file.size === 0) {
    return [{ code: "EMPTY_FILE", severity: "error", title: "Empty file", message: "This file contains no data." }];
  }
  if (file.size > UPLOAD_LIMITS.maxFileSizeBytes) {
    return [
      {
        code: "FILE_TOO_LARGE",
        severity: "error",
        title: "File is too large",
        message: `This file is ${formatBytes(file.size)}. The current limit is ${formatBytes(UPLOAD_LIMITS.maxFileSizeBytes)}.`,
      },
    ];
  }
  return [];
}

export interface MetadataRules {
  gameplay?: boolean;
  /**
   * The backend only accepts H.264, so against a real backend another codec
   * is an error. In demo mode nothing is processed and it stays a warning.
   */
  requireH264?: boolean;
  qualifiedSizes?: readonly { width: number; height: number }[];
}

/** Checks that need the inspected metadata. */
export function validateMetadata(metadata: VideoMetadata, rules: MetadataRules = {}): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const { duration, width, height, codec } = metadata;

  // A small tolerance so a clip encoded as 30.03 s is not rejected for rounding.
  if (duration > UPLOAD_LIMITS.maxDurationSeconds + 0.05) {
    issues.push({
      code: "DURATION_TOO_LONG",
      severity: "error",
      title: "Video is too long",
      message: `This clip runs ${formatDuration(duration)}. The current limit is ${UPLOAD_LIMITS.maxDurationSeconds} seconds.`,
    });
  }

  const longEdge = Math.max(width, height);
  const shortEdge = Math.min(width, height);
  const qualified = (rules.gameplay && supportsGameplayUpscaling(width, height)) ||
    rules.qualifiedSizes?.some((size) => size.width === width && size.height === height);
  if (!qualified && (longEdge > UPLOAD_LIMITS.maxLongEdge || shortEdge > UPLOAD_LIMITS.maxShortEdge)) {
    issues.push({
      code: "RESOLUTION_TOO_LARGE",
      severity: "error",
      title: "Resolution is too high",
      message: `This clip is ${formatResolution(width, height)}. The current input limit is ${MAX_RES} (or portrait equivalent).`,
    });
  }

  if (codec && !UPLOAD_LIMITS.preferredCodecs.includes(codec) && rules.requireH264) {
    issues.push({
      code: "CODEC_NOT_SUPPORTED",
      severity: "error",
      title: "Codec is not H.264",
      message: `This clip is encoded as ${formatCodec(codec)}. ClipRescue currently processes H.264 video only.`,
    });
  } else if (codec && !UPLOAD_LIMITS.preferredCodecs.includes(codec)) {
    issues.push({
      code: "CODEC_NOT_PREFERRED",
      severity: "warning",
      title: "Codec is not H.264",
      message: `This clip is encoded as ${formatCodec(codec)}. H.264 is preferred and other codecs may not be accepted by the processing backend.`,
    });
  }

  return issues;
}

export function unreadableIssue(fileName: string): ValidationIssue {
  return {
    code: "UNREADABLE",
    severity: "error",
    title: "Could not read this video",
    message: `Your browser could not decode “${fileName}”. The file may be damaged or use a codec this browser does not support. Try an H.264 MP4.`,
  };
}

export function hasErrors(issues: readonly ValidationIssue[]): boolean {
  return issues.some((issue) => issue.severity === "error");
}
