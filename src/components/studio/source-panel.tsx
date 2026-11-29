"use client";

import { useEffect, useRef } from "react";
import { AlertCircle, AlertTriangle, FileVideo, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FrameLoader } from "@/components/ui/frame-loader";
import type { Inspection } from "@/features/upload/use-video-file";
import type { ValidationIssue } from "@/features/upload/validation";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { TrimRange } from "@/types/enhancement";
import { TrimControl } from "./trim-control";
import { FilePickerButton, UploadDropzone } from "./upload-dropzone";

type SourceMessage = Omit<ValidationIssue, "code"> & { code: ValidationIssue["code"] | "LOW_SOURCE_RESOLUTION" };

export function ValidationMessages({ issues }: { issues: readonly SourceMessage[] }) {
  if (issues.length === 0) return null;
  return (
    <ul className="flex flex-col gap-2">
      {issues.map((issue) => {
        const error = issue.severity === "error";
        const Icon = error ? AlertCircle : AlertTriangle;
        return (
          <li
            key={issue.code}
            role={error ? "alert" : "status"}
            data-code={issue.code}
            className={cn(
              "flex gap-3 rounded-xl border px-4 py-3 text-sm",
              error ? "border-red-400/30 bg-red-950/40 text-red-200" : "border-amber-400/35 bg-amber-950/45 text-amber-200",
            )}
          >
            <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", error ? "text-red-600" : "text-amber-600")} />
            <div>
              <p className="font-medium">{issue.title}</p>
              <p className={cn("mt-0.5 leading-relaxed", error ? "text-red-800" : "text-amber-200")}>
                {issue.message}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function PreviewPlayer({
  url,
  fileName,
  videoRef,
  range,
}: {
  url: string;
  fileName: string;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** Playback stays inside this window (the trim), looping back to its start. */
  range?: TrimRange;
}) {
  // Stop playback when the Studio unmounts or its route is hidden.
  useEffect(() => {
    const video = videoRef.current;
    return () => video?.pause();
  }, [videoRef]);

  const start = range?.start;
  const end = range?.end;
  useEffect(() => {
    const video = videoRef.current;
    if (!video || start === undefined || end === undefined) return;
    const keep = () => {
      if (video.paused) return;
      if (video.currentTime >= end || video.currentTime < start - 0.05) video.currentTime = start;
    };
    video.addEventListener("timeupdate", keep);
    video.addEventListener("play", keep);
    return () => {
      video.removeEventListener("timeupdate", keep);
      video.removeEventListener("play", keep);
    };
  }, [videoRef, start, end]);

  return (
    <video
      ref={videoRef}
      key={url}
      src={url}
      controls
      playsInline
      preload="metadata"
      aria-label={`Preview of ${fileName}`}
      className="aspect-video max-h-[62vh] w-full bg-slate-950 object-contain"
    />
  );
}

export function SourcePanel({
  file,
  inspection,
  locked,
  onSelect,
  onRemove,
  gameplay = false,
  trim,
  trimming = false,
}: {
  file: File | null;
  inspection: Inspection | null;
  /** True while a job is running: the source cannot be swapped mid-run. */
  locked: boolean;
  onSelect: (file: File) => void;
  onRemove: () => void;
  gameplay?: boolean;
  /** Trim handles under the preview (local GPU rendering). */
  trim?: { value: TrimRange; onChange: (value: TrimRange) => void; max?: number };
  /** Local GPU rendering is on, so long clips can be trimmed after loading. */
  trimming?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  if (!file || !inspection) {
    return (
      <section aria-label="Source video" className="surface p-3">
        <UploadDropzone onSelect={onSelect} gameplay={gameplay} trimming={trimming} />
      </section>
    );
  }

  const issues: SourceMessage[] = inspection.status === "inspecting" ? [] : [...inspection.issues];
  if (inspection.status === "ready" && Math.min(inspection.metadata.width, inspection.metadata.height) < 1080) {
    issues.push({
      code: "LOW_SOURCE_RESOLUTION",
      severity: "warning",
      title: "Source resolution is below 1080p",
      message: "You can still enhance this clip. Upscaling may leave fine details soft. For more detail, start with a 1080p or higher recording.",
    });
  }

  return (
    <section aria-label="Source video" className="surface overflow-hidden">
      <header className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
        <span
          aria-hidden
          className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border-tint bg-accent text-primary"
        >
          <FileVideo className="size-5" />
        </span>
        <div className="min-w-0 flex-1 basis-40">
          <p className="truncate text-sm font-medium text-foreground" title={file.name} data-testid="file-name">
            {file.name}
          </p>
          <p className="font-mono text-xs text-muted-foreground" data-testid="file-size">
            {formatBytes(file.size)}
          </p>
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <FilePickerButton onSelect={onSelect} variant="outline" size="sm" disabled={locked} className="flex-1 sm:flex-none">
            <RefreshCw />
            Replace
          </FilePickerButton>
          <Button type="button" variant="ghost" size="sm" onClick={onRemove} disabled={locked} className="flex-1 sm:flex-none">
            <Trash2 />
            Remove
          </Button>
        </div>
      </header>

      {inspection.status === "inspecting" && (
        <div role="status" className={cn("flex aspect-video items-center justify-center gap-3 text-sm text-muted-foreground", gameplay ? "bg-background" : "bg-secondary")}>
          {gameplay ? <FrameLoader className="text-primary" /> : <Loader2 aria-hidden className="size-4 animate-spin" />}
          Reading video metadata…
        </div>
      )}

      {inspection.status === "ready" && (
        <PreviewPlayer url={inspection.url} fileName={file.name} videoRef={videoRef} range={trim?.value} />
      )}
      {inspection.status === "ready" && trim && (
        <TrimControl
          duration={inspection.metadata.duration}
          value={trim.value}
          onChange={trim.onChange}
          max={trim.max}
          disabled={locked}
          onSeek={(seconds) => {
            const video = videoRef.current;
            if (!video) return;
            video.pause();
            video.currentTime = seconds;
          }}
        />
      )}

      {issues.length > 0 && (
        <div className="p-4">
          <ValidationMessages issues={issues} />
        </div>
      )}
    </section>
  );
}
