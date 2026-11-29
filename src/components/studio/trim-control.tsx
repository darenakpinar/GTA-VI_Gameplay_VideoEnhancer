"use client";

import { useId } from "react";
import { Scissors } from "lucide-react";
import type { TrimRange } from "@/types/enhancement";
import { MAX_SECONDS, trimWindow } from "../../../public/browser-gpu/source.mjs";

/** 75.25 → "1:15.3". */
export function formatClock(seconds: number): string {
  const tenths = Math.round(Math.max(0, seconds) * 10);
  const minutes = Math.floor(tenths / 600);
  const rest = (tenths % 600) / 10;
  return `${minutes}:${rest < 10 ? "0" : ""}${rest.toFixed(1)}`;
}

/**
 * Start and end handles under the preview. The window is at most `max` seconds long; moving
 * one handle past that drags the other along. `onSeek` shows the frame under the handle.
 */
export function TrimControl({
  duration,
  value,
  onChange,
  onSeek,
  disabled,
  max = MAX_SECONDS,
}: {
  duration: number;
  value: TrimRange;
  onChange: (value: TrimRange) => void;
  onSeek?: (seconds: number) => void;
  disabled?: boolean;
  /** Longest window allowed; defaults to the engine's MAX_SECONDS. */
  max?: number;
}) {
  const hint = useId();
  const minimum = Math.min(1, duration);
  const long = duration > max + 0.05;
  const percent = (t: number) => `${(t / duration) * 100}%`;
  const move = (edge: "start" | "end", seconds: number) => {
    let { start, end } = value;
    if (edge === "start") {
      start = Math.min(seconds, duration - minimum);
      if (end - start > max) end = start + max;
      if (end - start < minimum) end = start + minimum;
    } else {
      end = Math.max(seconds, minimum);
      if (end - start > max) start = end - max;
      if (end - start < minimum) start = end - minimum;
    }
    const next = trimWindow(duration, { start, end }, max);
    onChange(next);
    onSeek?.(edge === "start" ? next.start : Math.max(next.start, next.end - 0.05));
  };
  const length = value.end - value.start;

  return (
    <div className="border-t border-border px-4 py-3" data-testid="trim-control">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="flex items-center gap-2 text-sm font-medium">
          <Scissors aria-hidden className="size-3.5 text-primary" />
          Trim
        </span>
        <span className="font-mono text-xs text-muted-foreground tabular-nums" data-testid="trim-window">
          {formatClock(value.start)} – {formatClock(value.end)} · <span className="text-foreground">{length.toFixed(1)} s</span>
        </span>
      </div>
      <div className="relative mt-2 h-6">
        <div aria-hidden className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-border" />
        <div
          aria-hidden
          className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-primary"
          style={{ left: percent(value.start), width: percent(length) }}
        />
        <input
          type="range"
          className="range trim-range"
          aria-label="Trim start"
          aria-describedby={hint}
          aria-valuetext={formatClock(value.start)}
          min={0}
          max={duration}
          step={0.1}
          value={value.start}
          disabled={disabled}
          onChange={(event) => move("start", Number(event.target.value))}
        />
        <input
          type="range"
          className="range trim-range"
          aria-label="Trim end"
          aria-describedby={hint}
          aria-valuetext={formatClock(value.end)}
          min={0}
          max={duration}
          step={0.1}
          value={value.end}
          disabled={disabled}
          onChange={(event) => move("end", Number(event.target.value))}
        />
      </div>
      <p id={hint} className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
        {long
          ? `This clip runs ${formatClock(duration)}. Each render covers up to ${max} seconds, so drag the handles to choose which part.`
          : "Drag the handles to render only part of the clip."}{" "}
        Only that part is decoded; nothing is uploaded.
      </p>
    </div>
  );
}
