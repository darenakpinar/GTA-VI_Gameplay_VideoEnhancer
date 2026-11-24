"use client";

import { useId } from "react";
import { ArrowRight, Info } from "lucide-react";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { computeOutputDimensions, ENHANCEMENT_PRESETS } from "@/features/enhancement/presets";
import {
  formatBytes,
  formatCodec,
  formatDuration,
  formatFrameRate,
  formatResolution,
} from "@/lib/format";
import { cn } from "@/lib/utils";
import type {
  EnhancementPresetId,
  EnhancementSettings,
  ProcessingModeOption,
  VideoMetadata,
} from "@/types/enhancement";

function Panel({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="surface p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function VideoInfoPanel({ metadata }: { metadata: VideoMetadata | null }) {
  const rows: [string, string, string][] = [
    ["File name", metadata?.fileName ?? "—", "info-name"],
    ["Size", metadata ? formatBytes(metadata.fileSize) : "—", "info-size"],
    ["Duration", metadata ? formatDuration(metadata.duration) : "—", "info-duration"],
    ["Resolution", metadata ? formatResolution(metadata.width, metadata.height) : "—", "info-resolution"],
    ["Codec", metadata ? formatCodec(metadata.codec) : "—", "info-codec"],
    ["Frame rate", metadata ? formatFrameRate(metadata.frameRate) : "—", "info-fps"],
  ];

  return (
    <Panel title="Video information">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2.5 text-sm">
        {rows.map(([term, value, testId]) => (
          <div key={term} className="contents">
            <dt className="text-muted-foreground">{term}</dt>
            <dd
              data-testid={testId}
              title={value}
              className={cn(
                "truncate text-right font-mono text-[0.8125rem] tabular-nums",
                metadata ? "text-foreground" : "text-slate-400",
              )}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {!metadata && (
        <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
          Details appear here once a video is loaded. They are read in your browser.
        </p>
      )}
    </Panel>
  );
}

export function SettingsPanel({
  settings,
  onChange,
  metadata,
  disabled,
  demoMode,
  modes = [],
}: {
  settings: EnhancementSettings;
  onChange: (settings: EnhancementSettings) => void;
  metadata: VideoMetadata | null;
  disabled: boolean;
  demoMode: boolean;
  /** Processing modes reported by the backend. Empty in demo mode. */
  modes?: readonly ProcessingModeOption[];
}) {
  const presetLabelId = useId();
  // Real jobs run in the standard mode; its presets describe exactly what each one applies.
  const standard = modes.find((mode) => mode.id === "standard");
  const presetDetail = (id: string) => standard?.presets.find((preset) => preset.id === id)?.detail;
  const output = metadata ? computeOutputDimensions(metadata.width, metadata.height, settings.scale) : null;

  return (
    <Panel title="Enhancement settings">
      <div className="flex flex-col gap-6">
        {modes.length > 0 && (
          <div>
            <p className="mb-2.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Processing mode
            </p>
            <ul className="flex flex-col gap-2" data-testid="processing-modes">
              {modes.map((mode) => (
                <li
                  key={mode.id}
                  data-mode={mode.id}
                  data-available={mode.available}
                  className={cn(
                    "rounded-xl border px-3.5 py-3",
                    mode.available ? "border-primary/50 bg-accent" : "border-dashed border-border bg-background",
                  )}
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className={cn("text-sm font-medium", mode.available ? "text-foreground" : "text-muted-foreground")}>
                      {mode.label}
                    </span>
                    <span
                      className={cn(
                        "shrink-0 font-mono text-xs",
                        mode.available ? "text-accent-foreground" : "text-muted-foreground",
                      )}
                    >
                      {mode.available ? (mode.kind === "ai" ? "AI model" : "Conventional") : "Not available"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {!mode.available
                      ? mode.unavailableReason
                      : mode.kind === "ai"
                        ? mode.technology
                        : `${mode.technology}. No AI model is used.`}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div>
          <p id={presetLabelId} className="mb-2.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Preset
          </p>
          <RadioGroup
            aria-labelledby={presetLabelId}
            value={settings.preset}
            onValueChange={(value) => onChange({ ...settings, preset: value as EnhancementPresetId })}
            disabled={disabled}
            className="gap-2"
          >
            {ENHANCEMENT_PRESETS.map((preset) => {
              const selected = preset.id === settings.preset;
              const itemId = `preset-${preset.id}`;
              return (
                <label
                  key={preset.id}
                  htmlFor={itemId}
                  className={cn(
                    "flex cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-3 transition-colors",
                    selected
                      ? "border-primary/50 bg-accent"
                      : "border-border bg-card hover:border-primary/30",
                    disabled && "cursor-not-allowed opacity-60",
                  )}
                >
                  <RadioGroupItem id={itemId} value={preset.id} className="mt-0.5 border-slate-400 bg-card" />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-foreground">{preset.name}</span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                      {presetDetail(preset.id) ?? preset.summary}
                    </span>
                  </span>
                </label>
              );
            })}
          </RadioGroup>
        </div>

        <div>
          <p className="mb-2.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Output scaling
          </p>
          <div className="flex items-center justify-between gap-3 rounded-xl border border-primary/50 bg-accent px-3.5 py-3">
            <span className="text-sm font-medium text-foreground">2× upscale</span>
            <span className="font-mono text-xs text-accent-foreground">Selected</span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            2× is the only factor in this phase. Further options are planned.
          </p>
        </div>

        <div>
          <p className="mb-2.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Intended output
          </p>
          <div
            data-testid="output-dimensions"
            className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background px-3.5 py-3 font-mono text-[0.8125rem] tabular-nums"
          >
            <span className={metadata ? "text-muted-foreground" : "text-slate-400"}>
              {metadata ? formatResolution(metadata.width, metadata.height) : "—"}
            </span>
            <ArrowRight aria-hidden className="size-3.5 shrink-0 text-slate-400" />
            <span className={cn("font-medium", output ? "text-foreground" : "text-slate-400")}>
              {output ? formatResolution(output.width, output.height) : "—"}
            </span>
          </div>
          <p className="mt-2 flex gap-2 text-xs leading-relaxed text-muted-foreground">
            <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span>
              {demoMode
                ? "These are the dimensions the processed file would have. Producing it requires the backend, which is not connected in demo mode."
                : "Dimensions of the output file. The server measures your upload and checks the result against this."}
            </span>
          </p>
        </div>
      </div>
    </Panel>
  );
}
