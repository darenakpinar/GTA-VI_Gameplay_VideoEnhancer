"use client";

import { useId } from "react";
import { ArrowRight, AudioLines, Clapperboard, Crop, Expand, Gauge, SlidersHorizontal } from "lucide-react";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { computeOutputDimensions } from "@/features/enhancement/presets";
import { exportFrameRate } from "@/features/enhancement/local-render";
import { canUpscaleLocally, supportsGameplayUpscaling, UPLOAD_LIMITS } from "@/lib/config/limits";
import { formatResolution } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { EnhancementSettings, GameplayTargetHeight, RenderStyle, VideoMetadata } from "@/types/enhancement";

const STYLES = [
  { value: "standard", title: "Standard", detail: "Source colours" },
  { value: "cinematic", title: "Cinematic", detail: "Film-look colour grade" },
] as const;

const OUTPUTS = [
  { height: 0, title: "Original", detail: "Keep source size" },
  { height: 1440, title: "1440p", detail: "2560 × 1440" },
  { height: 2160, title: "4K", detail: "3840 × 2160" },
] as const;

/** Cloud gameplay input rules (local GPU rendering is checked by the render worker's route()). */
export function gameplayInputIssue(input: VideoMetadata, profiles?: readonly { width: number; height: number }[]): string | null {
  if (input.duration > UPLOAD_LIMITS.maxDurationSeconds + 0.05) {
    return `Cloud rendering takes clips up to ${UPLOAD_LIMITS.maxDurationSeconds} seconds. Trimming in Studio works with Use my GPU.`;
  }
  if (input.container && !UPLOAD_LIMITS.cloudContainers.includes(input.container)) {
    return `Cloud rendering doesn't accept ${input.container} files.`;
  }
  if (input.codec && !UPLOAD_LIMITS.cloudCodecs.includes(input.codec)) {
    return "Cloud rendering accepts H.264, HEVC, VP9 or AV1 video.";
  }
  if (!supportsGameplayUpscaling(input.width, input.height) && !profiles?.some((p) => p.width === input.width && p.height === input.height)) {
    return "Use a landscape 720p or 1080p clip, or a resolution supported by an online gameplay worker.";
  }
  const fps = input.frameRate;
  if (fps !== null && ![30, 30000 / 1001, 60, 60000 / 1001].some((rate) => Math.abs(rate - fps) < 0.02)) {
    return "Choose a 30 FPS clip or a 60 FPS recording with repeated frame pairs.";
  }
  return null;
}

export function GameplaySettings({
  input,
  settings,
  onChange,
  disabled,
  local = false,
  onStyleChange,
  picture,
  processed,
  crop,
}: {
  input: VideoMetadata | null;
  settings: EnhancementSettings;
  onChange: (height: GameplayTargetHeight | undefined) => void;
  disabled: boolean;
  /** Rendering on this device: any clip can upscale, keeping its shape. */
  local?: boolean;
  /** Style choice; shown only for local rendering. */
  onStyleChange?: (style: RenderStyle) => void;
  /** Displayed size of the picture that renders (after any crop); defaults to the clip's. */
  picture?: { width: number; height: number };
  /** Size the GPU works at when the picture is larger than 1080p. */
  processed?: { width: number; height: number } | null;
  /** Offer to crop detected black bars (local only). */
  crop?: { enabled: boolean; onChange: (enabled: boolean) => void; full: { width: number; height: number } } | null;
}) {
  const resolutionLabel = useId();
  const styleLabel = useId();
  const cropId = useId();
  const cropHint = useId();
  const style = settings.style ?? "standard";
  const width = picture?.width ?? input?.width ?? 1280;
  const height = picture?.height ?? input?.height ?? 720;
  const output = computeOutputDimensions(width, height, settings.scale, settings.targetHeight);
  const canUpscale = (target: number) =>
    local ? canUpscaleLocally(width, height, target) : supportsGameplayUpscaling(width, height);
  const rate = input?.frameRate ?? null;
  const selected = settings.targetHeight ?? (settings.scale === 2 ? 1440 : 0);

  return (
    <div className="space-y-5">
      <h2 className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
        <SlidersHorizontal aria-hidden className="size-4 text-primary" />
        Export settings
      </h2>
      <div>
        <div className="mb-2 flex items-center gap-2 text-sm text-muted-foreground">
          <Gauge aria-hidden className="size-4" />
          Frame rate
        </div>
        <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-3.5 py-3">
          <span className="text-sm font-medium">{rate !== null && rate > 40 ? "Repeats rebuilt · filtered" : "AI frame interpolation"}</span>
          <span className="shrink-0 font-mono text-xs text-primary">{exportFrameRate(rate).label}</span>
        </div>
      </div>
      {local && onStyleChange && (
        <div>
          <p id={styleLabel} className="mb-2 flex items-center gap-2 text-sm text-muted-foreground">
            <Clapperboard aria-hidden className="size-4" />
            Style
          </p>
          <RadioGroup
            value={style}
            onValueChange={(value) => onStyleChange(value === "cinematic" ? "cinematic" : "standard")}
            aria-labelledby={styleLabel}
            disabled={disabled}
            className="grid grid-cols-2 gap-2"
          >
            {STYLES.map((option) => {
              const id = `${styleLabel}-${option.value}`;
              return (
                <label
                  key={option.value}
                  htmlFor={id}
                  className={cn(
                    "flex min-w-0 cursor-pointer items-start gap-2 rounded-lg border px-3 py-3 transition",
                    style === option.value ? "border-primary/65 bg-primary/8" : "border-border bg-background hover:border-muted-foreground",
                    disabled && "cursor-not-allowed opacity-70",
                  )}
                >
                  <RadioGroupItem value={option.value} id={id} className="mt-0.5 shrink-0" />
                  <span>
                    <span className="block text-sm font-semibold">{option.title}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{option.detail}</span>
                  </span>
                </label>
              );
            })}
          </RadioGroup>
        </div>
      )}
      <div>
        <p id={resolutionLabel} className="mb-2 flex items-center gap-2 text-sm text-muted-foreground">
          <Expand aria-hidden className="size-4" />
          Output resolution
        </p>
        <RadioGroup
          value={String(selected)}
          onValueChange={(value) => onChange(value === "1440" ? 1440 : value === "2160" ? 2160 : undefined)}
          aria-labelledby={resolutionLabel}
          disabled={disabled}
          className="grid grid-cols-2 gap-2 min-[390px]:grid-cols-3"
        >
          {OUTPUTS.filter((option) => option.height === 0 || canUpscale(option.height)).map((option) => {
            const id = `${resolutionLabel}-${option.height}`;
            const size = option.height > 0 ? computeOutputDimensions(width, height, 1, option.height) : null;
            return (
              <label
                key={option.height}
                htmlFor={id}
                className={cn(
                  "flex min-w-0 cursor-pointer items-start gap-2 rounded-lg border px-3 py-3 transition",
                  selected === option.height ? "border-primary/65 bg-primary/8" : "border-border bg-background hover:border-muted-foreground",
                  disabled && "cursor-not-allowed opacity-70",
                )}
              >
                <RadioGroupItem value={String(option.height)} id={id} className="mt-0.5 shrink-0" />
                <span>
                  <span className="block text-sm font-semibold">{option.title}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{size ? `GPU upscale · ${size.width} × ${size.height}` : option.detail}</span>
                </span>
              </label>
            );
          })}
        </RadioGroup>
      </div>
      {crop && (
        <div className="flex items-start justify-between gap-4 rounded-lg border border-border bg-background px-3.5 py-3">
          <label htmlFor={cropId} className="min-w-0 cursor-pointer">
            <span className="flex items-center gap-2 text-sm font-medium">
              <Crop aria-hidden className="size-3.5 text-primary" />
              Crop black bars
            </span>
            <span id={cropHint} className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
              Black bars were found around the picture. Cropping keeps only the picture:{" "}
              <span className="font-mono tabular-nums">
                {formatResolution(crop.full.width, crop.full.height)} → {formatResolution(width, height)}
              </span>
              .
            </span>
          </label>
          <Switch
            id={cropId}
            aria-describedby={cropHint}
            checked={crop.enabled}
            onCheckedChange={crop.onChange}
            disabled={disabled}
            className="mt-0.5 shrink-0"
          />
        </div>
      )}
      <div className="space-y-3 border-t border-border pt-4">
        <div data-testid="output-dimensions" className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs tabular-nums">
          <span className="text-muted-foreground">{formatResolution(width, height)}</span>
          {processed && (
            <>
              <ArrowRight aria-hidden className="size-3.5 text-muted-foreground" />
              <span className="text-muted-foreground" data-testid="processed-size">
                processed at {formatResolution(processed.width, processed.height)}
              </span>
            </>
          )}
          <ArrowRight aria-hidden className="size-3.5 text-muted-foreground" />
          <span>{formatResolution(output.width, output.height)}</span>
        </div>
        {processed && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            Larger than 1080p, so your GPU scales it down to {formatResolution(processed.width, processed.height)} for
            frame interpolation, then resizes it to the export size. The shape is kept.
          </p>
        )}
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <AudioLines aria-hidden className="size-3.5" />
          H.264 MP4 · Source audio retained
        </p>
      </div>
    </div>
  );
}
