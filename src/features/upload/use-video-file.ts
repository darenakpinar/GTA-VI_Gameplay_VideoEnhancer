"use client";

import { useCallback, useEffect, useState } from "react";
import { API_BASE_URL } from "@/lib/config/site";
import type { VideoMetadata } from "@/types/enhancement";
import { inspectVideo } from "./inspect";
import { unreadableIssue, validateFile, validateMetadata, type ValidationIssue } from "./validation";

// With a backend configured its input rules apply: H.264 is required, not just preferred.
const RULES = { requireH264: API_BASE_URL !== null };

export type Inspection =
  | { status: "inspecting" }
  | { status: "rejected"; issues: ValidationIssue[] }
  | { status: "ready"; url: string; metadata: VideoMetadata; issues: ValidationIssue[] };

interface Selected {
  file: File;
  /** Problems visible from the File handle alone (format, size). */
  fileIssues: ValidationIssue[];
}

export interface VideoFileState {
  file: File | null;
  /** Null until a file is selected. */
  inspection: Inspection | null;
  select: (file: File) => void;
  clear: () => void;
}

/**
 * Owns the selected source file: validates it, reads its metadata locally and
 * manages the preview object URL. The URL lives exactly as long as the effect
 * that created it, so it is revoked on replace, on removal and on unmount.
 */
export function useVideoFile(
  qualifiedSizes?: readonly { width: number; height: number }[],
  gameplay = false,
  localEnabled = false,
): VideoFileState {
  const [selected, setSelected] = useState<Selected | null>(null);
  const [result, setResult] = useState<{ file: File; inspection: Inspection } | null>(null);

  const select = useCallback((file: File) => {
    setSelected({ file, fileIssues: validateFile(file) });
  }, []);

  const clear = useCallback(() => setSelected(null), []);

  useEffect(() => {
    if (!selected || selected.fileIssues.length > 0) return;
    const { file } = selected;

    const controller = new AbortController();
    const url = URL.createObjectURL(file);

    inspectVideo(file, url, controller.signal)
      .then((metadata) => {
        if (controller.signal.aborted) return;
        const localCapable = localEnabled && metadata.local?.path === "local";
        setResult({ file, inspection: { status: "ready", url, metadata, issues: validateMetadata(metadata, { ...RULES, qualifiedSizes, gameplay, localCapable }) } });
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setResult({ file, inspection: { status: "rejected", issues: [unreadableIssue(file.name)] } });
      });

    return () => {
      controller.abort();
      URL.revokeObjectURL(url);
    };
  }, [selected, qualifiedSizes, gameplay, localEnabled]);

  let inspection: Inspection | null = null;
  if (selected) {
    if (selected.fileIssues.length > 0) inspection = { status: "rejected", issues: selected.fileIssues };
    else if (result && result.file === selected.file) inspection = result.inspection;
    else inspection = { status: "inspecting" };
  }

  return { file: selected?.file ?? null, inspection, select, clear };
}
