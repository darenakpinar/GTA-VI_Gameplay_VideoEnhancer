"use client";

import { useId, useRef, useState } from "react";
import { FileVideo, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FREE_CLIP_SECONDS, UPLOAD_LIMITS } from "@/lib/config/limits";
import { API_BASE_URL } from "@/lib/config/site";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";

const ACCEPT = [...UPLOAD_LIMITS.mimeTypes, ...UPLOAD_LIMITS.extensions].join(",");

export const LIMIT_SUMMARY = [
  "MP4 · MOV · MKV · WebM",
  `Free clips up to ${FREE_CLIP_SECONDS} seconds`,
  `Up to ${formatBytes(UPLOAD_LIMITS.maxFileSizeBytes)}`,
  `Up to ${UPLOAD_LIMITS.maxLongEdge} × ${UPLOAD_LIMITS.maxShortEdge}`,
] as const;

/** Hidden file input plus the button that opens it. */
export function FilePickerButton({
  onSelect,
  children,
  disabled,
  ...buttonProps
}: {
  onSelect: (file: File) => void;
  children: React.ReactNode;
  disabled?: boolean;
} & Pick<React.ComponentProps<typeof Button>, "variant" | "size" | "className">) {
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();

  return (
    <>
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        disabled={disabled}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Reset so choosing the same file again still fires a change event.
          event.target.value = "";
          if (file) onSelect(file);
        }}
      />
      <Button type="button" disabled={disabled} onClick={() => inputRef.current?.click()} {...buttonProps}>
        {children}
      </Button>
    </>
  );
}

export function UploadDropzone({
  onSelect,
  gameplay = false,
  trimming = false,
}: {
  onSelect: (file: File) => void;
  gameplay?: boolean;
  /** Longer clips are trimmed in Studio (local GPU rendering). */
  trimming?: boolean;
}) {
  // Counted rather than boolean: dragenter/leave also fire for child elements.
  const [dragDepth, setDragDepth] = useState(0);
  const [ignoredExtra, setIgnoredExtra] = useState(false);
  const dragging = dragDepth > 0;

  return (
    <div
      data-dragging={dragging || undefined}
      onDragEnter={(event) => {
        event.preventDefault();
        setDragDepth((depth) => depth + 1);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={() => setDragDepth((depth) => Math.max(0, depth - 1))}
      onDrop={(event) => {
        event.preventDefault();
        setDragDepth(0);
        const files = event.dataTransfer.files;
        setIgnoredExtra(files.length > 1);
        if (files[0]) onSelect(files[0]);
      }}
      className={cn(
        "relative flex min-h-[22rem] flex-col items-center justify-center rounded-2xl border-dashed px-6 py-12 text-center transition-colors duration-200",
        gameplay ? "gameplay-dropzone border" : "border-2",
        dragging ? "border-primary bg-accent" : "border-border-tint bg-background/60 hover:border-primary/40",
      )}
    >
      <div
        aria-hidden
        className={cn(
          "flex size-16 items-center justify-center rounded-2xl border border-border-tint bg-card shadow-soft transition-transform duration-300",
          gameplay && "size-14 border-primary/20 bg-primary/8",
          dragging && "-translate-y-1 scale-105",
        )}
      >
        {dragging ? <FileVideo className="size-7 text-primary" /> : <Upload className="size-7 text-primary" />}
      </div>
      <h2 className="mt-6 text-xl font-semibold tracking-tight text-foreground">
        {dragging ? "Drop to load this clip" : gameplay ? "Drop your clip" : "Drop a video here"}
      </h2>
      <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">
        {gameplay ? "Choose a gameplay capture to preview it and set your export." : API_BASE_URL !== null
          ? "Your file is checked in this browser first. It is uploaded to FORGE only when you start processing."
          : "Your file is read locally in this browser. Nothing is uploaded in demo mode."}
      </p>
      <FilePickerButton onSelect={onSelect} size="lg" variant={gameplay ? "outline" : "default"} className={cn("mt-6", gameplay && "gameplay-pick")}>
        <Upload />
        {gameplay ? "Choose a clip" : "Choose a video"}
      </FilePickerButton>

      <ul aria-label="Input limits" className="mt-8 flex flex-wrap justify-center gap-2">
        {(gameplay
          ? LIMIT_SUMMARY.slice(0, 3).map((limit, index) =>
              index === 1 && trimming ? `${UPLOAD_LIMITS.maxDurationSeconds} s per render · trim longer clips` : limit,
            )
          : LIMIT_SUMMARY
        ).map((limit) => (
          <li
            key={limit}
            className={cn("rounded-full border border-border bg-card px-3 py-1 font-mono text-[0.7rem]", gameplay ? "text-muted-foreground" : "text-muted-foreground")}
          >
            {limit}
          </li>
        ))}
      </ul>

      {ignoredExtra && (
        <p role="status" className="mt-4 text-xs text-muted-foreground">
          Several files were dropped. Only the first one was loaded.
        </p>
      )}
    </div>
  );
}
