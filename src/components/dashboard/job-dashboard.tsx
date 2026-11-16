"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock,
  Download,
  FileVideo,
  FlaskConical,
  Inbox,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { OverallProgress } from "@/components/studio/processing-panel";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { getPreset } from "@/features/enhancement/presets";
import { JOB_STAGES } from "@/features/enhancement/stages";
import { useJobs } from "@/features/jobs/use-jobs";
import { IS_DEMO_MODE } from "@/lib/api";
import {
  formatBytes,
  formatCodec,
  formatDateTime,
  formatDuration,
  formatResolution,
} from "@/lib/format";
import { cn } from "@/lib/utils";
import type { EnhancementJob, EnhancementStatus } from "@/types/enhancement";
import { isActive } from "@/types/enhancement";

type Filter = "all" | "active" | "completed" | "attention";

const FILTERS: { id: Filter; label: string; match: (job: EnhancementJob) => boolean }[] = [
  { id: "all", label: "All", match: () => true },
  { id: "active", label: "In progress", match: isActive },
  { id: "completed", label: "Completed", match: (job) => job.status === "completed" },
  { id: "attention", label: "Failed or canceled", match: (job) => job.status === "failed" || job.status === "canceled" },
];

const STATUS: Record<
  EnhancementStatus,
  { label: string; tone: React.ComponentProps<typeof StatusPill>["tone"]; icon: typeof Clock }
> = {
  queued: { label: "Queued", tone: "neutral", icon: Clock },
  processing: { label: "Processing", tone: "cyan", icon: Loader2 },
  completed: { label: "Completed", tone: "green", icon: CheckCircle2 },
  failed: { label: "Failed", tone: "red", icon: AlertCircle },
  canceled: { label: "Canceled", tone: "neutral", icon: Ban },
};

function JobCard({
  job,
  onCancel,
  onRemove,
}: {
  job: EnhancementJob;
  onCancel: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const status = STATUS[job.status];
  const StatusIcon = status.icon;
  const active = isActive(job);
  const stage = JOB_STAGES.find((candidate) => candidate.id === job.progress.stage);
  const percent = Math.round(job.progress.overall * 100);

  return (
    <li data-testid="job-card" data-status={job.status} className="surface p-5">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <span
          aria-hidden
          className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-border-tint bg-accent text-primary"
        >
          <FileVideo className="size-5" />
        </span>

        <div className="min-w-0 flex-1 basis-56">
          <h3 className="truncate text-sm font-semibold text-foreground" title={job.input.fileName}>
            {job.input.fileName}
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {getPreset(job.settings.preset).name} · {job.settings.scale}× upscale ·{" "}
            <time dateTime={job.createdAt}>{formatDateTime(job.createdAt)}</time>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {job.simulated && (
            <StatusPill tone="lime">
              <FlaskConical aria-hidden />
              Simulated
            </StatusPill>
          )}
          <StatusPill tone={status.tone}>
            <StatusIcon aria-hidden className={cn(job.status === "processing" && "animate-spin")} />
            {status.label}
          </StatusPill>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border pt-4 text-xs sm:grid-cols-4">
        {[
          ["Input", formatResolution(job.input.width, job.input.height)],
          ["Intended output", formatResolution(job.output.width, job.output.height)],
          ["Duration", formatDuration(job.input.duration)],
          ["Source", `${formatBytes(job.input.fileSize)} · ${formatCodec(job.input.codec)}`],
        ].map(([term, value]) => (
          <div key={term}>
            <dt className="text-muted-foreground">{term}</dt>
            <dd className="mt-1 font-mono text-[0.8125rem] text-foreground tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      {(active || job.status === "failed" || job.status === "canceled") && (
        <div className="mt-4">
          <div className="mb-1.5 flex items-baseline justify-between text-xs">
            <span className="text-muted-foreground">
              {job.status === "queued"
                ? "Waiting to start"
                : stage
                  ? `${active ? "" : "Stopped at: "}${stage.label}`
                  : "Stopped before processing began"}
            </span>
            <span className="font-mono text-foreground tabular-nums">{percent}%</span>
          </div>
          <OverallProgress job={job} className="h-1.5" />
        </div>
      )}

      {job.status === "failed" && job.error && (
        <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs leading-relaxed text-red-800">
          {job.error.message}
          <span className="mt-1 block font-mono text-red-700">{job.error.code}</span>
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <div className="min-w-0 text-xs text-muted-foreground">
          {job.status === "completed" &&
            (job.result ? (
              <span className="font-mono text-foreground">
                {formatResolution(job.result.width, job.result.height)} · {formatBytes(job.result.fileSize)}
              </span>
            ) : (
              "No output file: this was a simulated run, so nothing was enhanced."
            ))}
          {active && (job.simulated ? "Simulated run in progress." : "Processing on FORGE infrastructure.")}
          {job.status === "failed" && "No output was produced."}
          {job.status === "canceled" && "Canceled before completion."}
        </div>

        <div className="flex items-center gap-2">
          {job.result && (
            <Button asChild size="sm">
              <a href={job.result.outputUrl} download>
                <Download />
                Download
              </a>
            </Button>
          )}
          {active ? (
            <Button type="button" variant="outline" size="sm" onClick={() => onCancel(job.id)}>
              <X />
              Cancel
            </Button>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onRemove(job.id)}
              aria-label={`Remove ${job.input.fileName} from history`}
            >
              <Trash2 />
              Remove
            </Button>
          )}
        </div>
      </div>
    </li>
  );
}

function EmptyState({ filtered, onReset }: { filtered: boolean; onReset: () => void }) {
  return (
    <div
      data-testid="jobs-empty"
      className="flex flex-col items-center rounded-2xl border border-dashed border-border-tint bg-card/60 px-6 py-16 text-center"
    >
      <span aria-hidden className="flex size-14 items-center justify-center rounded-2xl border border-border-tint bg-card shadow-soft">
        <Inbox className="size-6 text-primary" />
      </span>
      {filtered ? (
        <>
          <h2 className="mt-5 text-lg font-semibold text-foreground">Nothing matches this filter</h2>
          <p className="mt-2 max-w-sm text-sm text-muted-foreground">Try a different status, or view every job.</p>
          <Button type="button" variant="outline" className="mt-6" onClick={onReset}>
            Show all jobs
          </Button>
        </>
      ) : (
        <>
          <h2 className="mt-5 text-lg font-semibold text-foreground">No enhancement jobs yet</h2>
          <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">
            Runs you start in the Studio appear here with their status, settings and results.
          </p>
          <Button asChild className="mt-6">
            <Link href="/studio">
              Open the Studio
              <ArrowRight />
            </Link>
          </Button>
        </>
      )}
    </div>
  );
}

function LoadingState() {
  return (
    <ul aria-label="Loading jobs" aria-busy className="flex flex-col gap-4">
      {[0, 1, 2].map((item) => (
        <li key={item} className="surface p-5">
          <div className="flex items-center gap-4">
            <div className="size-11 animate-pulse-soft rounded-xl bg-secondary" />
            <div className="flex-1 space-y-2">
              <div className="h-3.5 w-48 max-w-full animate-pulse-soft rounded bg-secondary" />
              <div className="h-3 w-64 max-w-full animate-pulse-soft rounded bg-secondary" />
            </div>
          </div>
          <div className="mt-5 h-12 animate-pulse-soft rounded-xl bg-secondary" />
        </li>
      ))}
    </ul>
  );
}

export function JobDashboard() {
  const { status, jobs, error, store } = useJobs();
  const [filter, setFilter] = useState<Filter>("all");
  const [actionError, setActionError] = useState<string | null>(null);

  const counts = useMemo(
    () => Object.fromEntries(FILTERS.map((f) => [f.id, jobs.filter(f.match).length])) as Record<Filter, number>,
    [jobs],
  );
  const visible = useMemo(() => jobs.filter(FILTERS.find((f) => f.id === filter)!.match), [jobs, filter]);
  const finishedCount = jobs.length - counts.active;

  const guard = (action: Promise<void>) => {
    setActionError(null);
    action.catch((cause: unknown) =>
      setActionError(cause instanceof Error ? cause.message : "That action could not be completed."),
    );
  };

  const loading = status === "idle" || (status === "loading" && jobs.length === 0);

  return (
    <div className="container-page pb-20">
      {IS_DEMO_MODE && (
        <div role="note" className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-lime-500/40 bg-lime/20 px-4 py-3">
          <StatusPill tone="dark">
            <FlaskConical aria-hidden />
            Demo workspace
          </StatusPill>
          <p className="min-w-0 flex-1 basis-64 text-sm leading-relaxed text-lime-950">
            Jobs listed here are simulated runs you started, stored only in this browser. No accounts,
            uploads or GPU processing are involved yet.
          </p>
        </div>
      )}

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Filter jobs by status" className="flex flex-wrap gap-1 rounded-xl bg-secondary p-1">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={filter === item.id}
              onClick={() => setFilter(item.id)}
              className={cn(
                "flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors",
                filter === item.id ? "bg-card text-foreground shadow-hairline" : "text-slate-600 hover:text-foreground",
              )}
            >
              {item.label}
              <span className="font-mono text-xs text-muted-foreground tabular-nums">{counts[item.id]}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={finishedCount === 0}
            onClick={() => guard(store.clearFinished())}
          >
            <Trash2 />
            Clear finished
          </Button>
          <Button asChild size="sm">
            <Link href="/studio">
              New enhancement
              <ArrowRight />
            </Link>
          </Button>
        </div>
      </div>

      {actionError && (
        <p role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {actionError}
        </p>
      )}

      {status === "error" ? (
        <div
          role="alert"
          data-testid="jobs-error"
          className="flex flex-col items-center rounded-2xl border border-red-200 bg-red-50/60 px-6 py-14 text-center"
        >
          <AlertCircle aria-hidden className="size-7 text-red-600" />
          <h2 className="mt-4 text-lg font-semibold text-foreground">Your jobs could not be loaded</h2>
          <p className="mt-2 max-w-sm text-sm text-red-800">{error?.message ?? "Something went wrong."}</p>
          <Button type="button" variant="outline" className="mt-6" onClick={() => void store.load()}>
            <RefreshCw />
            Try again
          </Button>
        </div>
      ) : loading ? (
        <LoadingState />
      ) : visible.length === 0 ? (
        <EmptyState filtered={jobs.length > 0} onReset={() => setFilter("all")} />
      ) : (
        <ul aria-label="Enhancement jobs" className="flex flex-col gap-4">
          {visible.map((job) => (
            <JobCard
              key={job.id}
              job={job}
              onCancel={(id) => guard(store.cancel(id))}
              onRemove={(id) => guard(store.remove(id))}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
