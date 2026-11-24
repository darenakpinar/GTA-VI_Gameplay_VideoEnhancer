"use client";

import { Check, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FrameLoader } from "@/components/ui/frame-loader";
import { StatusPill } from "@/components/ui/status-pill";
import { stageIndex, stagesFor } from "@/features/enhancement/stages";
import { cn } from "@/lib/utils";
import type { EnhancementJob } from "@/types/enhancement";
import { isActive } from "@/types/enhancement";

type StageState = "done" | "active" | "failed" | "stopped" | "pending";

function stageState(job: EnhancementJob, index: number, current: number): StageState {
  if (job.status === "completed") return "done";
  if (index < current) return "done";
  if (index === current) {
    if (job.status === "failed") return "failed";
    if (job.status === "canceled") return "stopped";
    return isActive(job) ? "active" : "pending";
  }
  return "pending";
}

/** A track with a sliding segment: progress is happening but cannot be measured. */
function IndeterminateBar({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("overflow-hidden rounded-full bg-secondary", className)}>
      <div className="h-full w-2/5 animate-indeterminate rounded-full bg-gradient-to-r from-primary to-cyan" />
    </div>
  );
}

export function StageList({ job }: { job: EnhancementJob }) {
  const stages = stagesFor(job);
  const current = stageIndex(job.progress.stage, stages);
  const measured = job.progress.stageProgress;

  return (
    <ol className="flex flex-col">
      {stages.map((stage, index) => {
        const state = stageState(job, index, current);
        const last = index === stages.length - 1;
        return (
          <li
            key={stage.id}
            data-stage={stage.id}
            data-state={state}
            aria-current={state === "active" ? "step" : undefined}
            className="relative flex gap-4 pb-5 last:pb-0"
          >
            {!last && (
              <span
                aria-hidden
                className={cn(
                  "absolute top-7 bottom-0 left-[0.8125rem] w-px",
                  state === "done" ? "bg-primary/40" : "bg-border",
                )}
              />
            )}
            <span
              aria-hidden
              className={cn(
                "relative z-[1] flex size-[1.6875rem] shrink-0 items-center justify-center rounded-full border transition-colors duration-300",
                state === "done" && "border-primary bg-primary text-primary-foreground",
                state === "active" && "border-primary bg-card text-primary",
                state === "failed" && "border-red-500 bg-red-950/40 text-red-300",
                state === "stopped" && "border-slate-400 bg-secondary text-muted-foreground",
                state === "pending" && "border-border bg-card text-slate-300",
              )}
            >
              {state === "done" && <Check className="size-3.5" strokeWidth={3} />}
              {state === "active" && <Loader2 className="size-3.5 animate-spin" />}
              {(state === "failed" || state === "stopped") && <X className="size-3.5" strokeWidth={3} />}
              {state === "pending" && <span className="size-1.5 rounded-full bg-current" />}
            </span>

            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex items-baseline justify-between gap-3">
                <p
                  className={cn(
                    "text-sm font-medium",
                    state === "pending" ? "font-normal text-muted-foreground" : state === "failed" ? "text-red-300" : "text-foreground",
                  )}
                >
                  {stage.label}
                </p>
                {/* A percentage only when the backend measured one. */}
                {state === "active" && measured !== null && (
                  <span data-testid="stage-percent" className="font-mono text-xs text-primary tabular-nums">
                    {Math.round(measured * 100)}%
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                {stage.description}
              </p>
              {state === "active" &&
                (measured !== null ? (
                  <div aria-hidden className="mt-2.5 h-1 overflow-hidden rounded-full bg-secondary">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-primary to-cyan transition-[width] duration-300 ease-linear"
                      style={{ width: `${measured * 100}%` }}
                    />
                  </div>
                ) : (
                  <IndeterminateBar className="mt-2.5 h-1" />
                ))}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The figure a progress bar may show for a job, or null when there is none.
 * Simulated jobs have a timed overall figure. Real jobs only ever have what
 * the backend measured for the current stage.
 */
export function measuredProgress(job: EnhancementJob): number | null {
  return job.progress.overall ?? job.progress.stageProgress;
}

export function OverallProgress({ job, className }: { job: EnhancementJob; className?: string }) {
  const value = measuredProgress(job);
  const label = job.simulated ? "Simulated progress" : "Processing progress";

  if (value === null && isActive(job)) {
    return (
      <div role="progressbar" aria-label={label} aria-valuetext="In progress" className={className}>
        <IndeterminateBar className="h-full min-h-1.5" />
      </div>
    );
  }

  const percent = Math.round((value ?? 0) * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={cn("h-2 overflow-hidden rounded-full bg-secondary", className)}
    >
      <div
        className={cn(
          "h-full rounded-full transition-[width] duration-300 ease-linear",
          job.status === "failed"
            ? "bg-red-400"
            : job.status === "canceled"
              ? "bg-slate-300"
              : "bg-gradient-to-r from-primary to-cyan",
        )}
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}

export function ProcessingPanel({
  job,
  onCancel,
  canceling,
  animatedFrames = false,
}: {
  job: EnhancementJob;
  onCancel: () => void;
  canceling: boolean;
  animatedFrames?: boolean;
}) {
  const active = isActive(job);
  const stages = stagesFor(job);
  const activeStage = stages.find((stage) => stage.id === job.progress.stage);
  const value = measuredProgress(job);
  const stopping = canceling || job.cancelRequested;

  const summary = job.cancelRequested
    ? "Stopping…"
    : job.status === "queued"
      ? job.simulated
        ? "Queued…"
        : "Queued. Waiting for a worker…"
      : activeStage
        ? `${activeStage.label}…`
        : job.status === "failed"
          ? "Stopped"
          : "Wrapping up…";

  return (
    <section aria-label="Processing" className="surface overflow-hidden" data-testid="processing-panel">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div className="flex items-center gap-3">
          {active && animatedFrames && <FrameLoader className="text-primary" />}
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              {job.simulated ? "Demo processing" : "Processing"}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground" data-testid="processing-summary">
              {summary}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {job.simulated && (
            <StatusPill tone="accent" dot>
              Simulated progress
            </StatusPill>
          )}
          {job.mode && (
            <StatusPill tone="blue" data-testid="processing-mode">
              {job.mode.label} · {job.mode.technology}
            </StatusPill>
          )}
          {active && (
            <Button type="button" variant="outline" size="sm" onClick={onCancel} disabled={stopping}>
              {stopping ? <Loader2 className="animate-spin" /> : <X />}
              {stopping ? "Stopping" : "Cancel"}
            </Button>
          )}
        </div>
      </header>

      <div className="px-5 py-5">
        <div className="mb-2 flex items-baseline justify-between">
          <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {job.simulated ? "Overall" : (activeStage?.label ?? "Status")}
          </span>
          <span data-testid="overall-percent" className="font-mono text-sm font-medium text-foreground tabular-nums">
            {value !== null ? `${Math.round(value * 100)}%` : job.status === "queued" ? "Queued" : "Working"}
          </span>
        </div>
        <OverallProgress job={job} className={value === null ? "h-2" : undefined} />

        {/* Polite summary for screen readers; the visual list below updates far more often. */}
        <p className="sr-only" role="status">
          {activeStage ? `${activeStage.label}.` : ""}
        </p>

        <div className="mt-6">
          <StageList job={job} />
        </div>

        {job.simulated ? (
          <p className="mt-6 rounded-xl border border-border bg-background px-4 py-3 text-xs leading-relaxed text-muted-foreground">
            This is a timed walkthrough of the planned pipeline. Your video is not being uploaded,
            analysed or enhanced, and no output file will be created.
          </p>
        ) : (
          job.mode && (
            <p className="mt-6 rounded-xl border border-border bg-background px-4 py-3 text-xs leading-relaxed text-muted-foreground">
              {job.mode.description} A percentage is shown only where it is measured from the encoder;
              other stages show activity without a figure.
            </p>
          )
        )}
      </div>
    </section>
  );
}
