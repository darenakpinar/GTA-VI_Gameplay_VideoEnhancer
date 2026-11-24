"use client";

import { useId } from "react";
import { ArrowRight, AudioLines, Expand, Gauge, SlidersHorizontal } from "lucide-react";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { computeOutputDimensions } from "@/features/enhancement/presets";
import { exportFrameRate } from "@/features/enhancement/local-render";
import { supportsGameplayUpscaling } from "@/lib/config/limits";
import { formatResolution } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { EnhancementSettings, GameplayTargetHeight, VideoMetadata } from "@/types/enhancement";

const OUTPUTS = [
  { height: 0, title: "Original", detail: "Keep source size" },
  { height: 1440, title: "1440p", detail: "2560 × 1440" },
  { height: 2160, title: "4K", detail: "3840 × 2160" },
] as const;

export function gameplayInputIssue(input: VideoMetadata, profiles?: readonly { width: number; height: number }[]): string | null {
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
}: {
  input: VideoMetadata | null;
  settings: EnhancementSettings;
  onChange: (height: GameplayTargetHeight | undefined) => void;
  disabled: boolean;
}) {
  const resolutionLabel = useId();
  const width = input?.width ?? 1280;
  const height = input?.height ?? 720;
  const output = computeOutputDimensions(width, height, settings.scale, settings.targetHeight);
  const canUpscale = supportsGameplayUpscaling(width, height);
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
          <span className="text-sm font-medium">AI frame interpolation</span>
          <span className="shrink-0 font-mono text-xs text-primary">{exportFrameRate(input?.frameRate ?? null).label}</span>
        </div>
      </div>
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
          {OUTPUTS.filter((option) => option.height === 0 || canUpscale).map((option) => {
            const id = `${resolutionLabel}-${option.height}`;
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
                  <span className="mt-0.5 block text-xs text-muted-foreground">{option.height > 0 ? "GPU upscale · " : ""}{option.detail}</span>
                </span>
              </label>
            );
          })}
        </RadioGroup>
      </div>
      <div className="space-y-3 border-t border-border pt-4">
        <div data-testid="output-dimensions" className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs tabular-nums">
          <span className="text-muted-foreground">{formatResolution(width, height)}</span>
          <ArrowRight aria-hidden className="size-3.5 text-muted-foreground" />
          <span>{formatResolution(output.width, output.height)}</span>
        </div>
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <AudioLines aria-hidden className="size-3.5" />
          H.264 MP4 · Source audio retained
        </p>
      </div>
    </div>
  );
}
