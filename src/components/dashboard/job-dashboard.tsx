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
  PlayCircle,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { measuredProgress, OverallProgress } from "@/components/studio/processing-panel";
import { describeMode } from "@/components/studio/result-panel";
import { Button } from "@/components/ui/button";
import { FrameLoader } from "@/components/ui/frame-loader";
import { StatusPill } from "@/components/ui/status-pill";
import { VideoComparison } from "@/components/video/video-comparison";
import { getPreset } from "@/features/enhancement/presets";
import { stagesFor } from "@/features/enhancement/stages";
import { useJobs } from "@/features/jobs/use-jobs";
import { IS_DEMO_MODE } from "@/lib/api";
import {
  formatBytes,
  formatCodec,
  formatDateTime,
  formatDuration,
  formatFrameRate,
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

/** Seconds between two ISO timestamps, as "4.2 s" or "1 min 12 s". */
function elapsed(from: string | null, to: string | null): string | null {
  if (!from || !to) return null;
  const seconds = (new Date(to).getTime() - new Date(from).getTime()) / 1000;
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  if (seconds < 60) return `${seconds.toFixed(1)} s`;
  return `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
}

function JobCard({
  job,
  onCancel,
  onRemove,
}: {
  job: EnhancementJob;
  onCancel: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const [comparing, setComparing] = useState(false);
  const status = STATUS[job.status];
  const StatusIcon = status.icon;
  const active = isActive(job);
  const stage = stagesFor(job).find((candidate) => candidate.id === job.progress.stage);
  const progress = measuredProgress(job);
  const result = job.result;
  const took = elapsed(job.startedAt, job.completedAt);

  const facts: [string, string][] = [
    ["Input", formatResolution(job.input.width, job.input.height)],
    result
      ? ["Output", formatResolution(result.width, result.height)]
      : ["Intended output", formatResolution(job.output.width, job.output.height)],
    ["Duration", formatDuration(job.input.duration)],
    ["Source", `${formatBytes(job.input.fileSize)} · ${formatCodec(job.input.codec)}`],
  ];
  if (job.settings.mode === "gameplay" && result) {
    facts.push(["Output frame rate", formatFrameRate(result.frameRate)]);
  }
  if (!job.simulated) {
    facts.push(
      ["Submitted", formatDateTime(job.createdAt)],
      ["Finished", job.completedAt ? formatDateTime(job.completedAt) : "—"],
      ["Processing time", took ?? "—"],
      ["Output file", result ? `${formatBytes(result.fileSize)} · ${formatCodec(result.codec)}` : "—"],
    );
  }

  return (
    <li data-agent-ledge data-testid="job-card" data-status={job.status} data-job-id={job.id} className="surface p-5">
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
            {job.settings.mode === "gameplay" ? "Gameplay export" : getPreset(job.settings.preset).name}
            {" · "}{job.settings.targetHeight ? `${job.settings.targetHeight === 2160 ? "4K" : "1440p"} upscale` : job.settings.scale === 1 ? "Original resolution" : `${job.settings.scale}× upscale`}{" · "}
            <time dateTime={job.createdAt}>{formatDateTime(job.createdAt)}</time>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {job.simulated && (
            <StatusPill tone="accent">
              <FlaskConical aria-hidden />
              Simulated
            </StatusPill>
          )}
          {job.mode && (
            <StatusPill tone="blue" title={describeMode(job.mode)}>
              {job.mode.label} · {job.mode.technology}
            </StatusPill>
          )}
          <StatusPill tone={status.tone}>
            <StatusIcon aria-hidden className={cn(job.status === "processing" && "animate-spin")} />
            {job.cancelRequested ? "Stopping" : status.label}
          </StatusPill>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border pt-4 text-xs sm:grid-cols-4">
        {facts.map(([term, value]) => (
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
            {/* A percentage only when one was measured (or, for demo runs, simulated and labeled so). */}
            {progress !== null && active && (
              <span className="font-mono text-foreground tabular-nums">{Math.round(progress * 100)}%</span>
            )}
          </div>
          {(active || job.simulated) && <OverallProgress job={job} className="h-1.5" />}
        </div>
      )}

      {job.status === "failed" && job.error && (
        <p role="alert" className="mt-4 rounded-xl border border-red-400/30 bg-red-950/40 px-3.5 py-2.5 text-xs leading-relaxed text-red-200">
          {job.error.message}
          <span className="mt-1 block font-mono text-red-300">{job.error.code}</span>
        </p>
      )}

      {comparing && result?.originalUrl && (
        <div className="mt-4 border-t border-border pt-4">
          <VideoComparison
            original={{ src: result.originalUrl, label: "Original" }}
            enhanced={{ src: result.outputUrl, label: job.mode?.label ?? "Processed" }}
            aspectRatio={result.width / result.height}
            hasAudio={result.hasAudio}
            loop={false}
            processing={job.mode ? describeMode(job.mode) : undefined}
            download={{ href: result.downloadUrl, fileName: result.fileName }}
          />
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <div className="min-w-0 text-xs text-muted-foreground" data-testid="job-note">
          {job.status === "completed" &&
            (result ? (
              <>
                Ready to download
                {result.expiresAt && (
                  <>
                    . Files are deleted <time dateTime={result.expiresAt}>{formatDateTime(result.expiresAt)}</time>.
                  </>
                )}
              </>
            ) : job.simulated ? (
              "No output file: this was a simulated run, so nothing was processed."
            ) : (
              "The files for this job passed their retention period and were deleted."
            ))}
          {active &&
            (job.simulated
              ? "Simulated run in progress."
              : job.cancelRequested
                ? "Cancellation requested. The worker is stopping."
                : job.status === "queued"
                  ? "Uploaded. Waiting for a worker."
                  : "Processing on the FORGE backend.")}
          {job.status === "failed" && "No output was produced."}
          {job.status === "canceled" && "Canceled before completion. No output was produced."}
          {!job.simulated && job.retryCount > 0 && ` Retried ${job.retryCount}×.`}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {result?.originalUrl && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-expanded={comparing}
              onClick={() => setComparing((value) => !value)}
            >
              <PlayCircle />
              {comparing ? "Hide comparison" : "Compare"}
            </Button>
          )}
          {result && (
            <Button asChild size="sm">
              <a href={result.downloadUrl} download={result.fileName}>
                <Download />
                Download
              </a>
            </Button>
          )}
          {active ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onCancel(job.id)}
              disabled={job.cancelRequested}
            >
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

function Summary({ jobs }: { jobs: EnhancementJob[] }) {
  const tiles: [string, number][] = [
    ["Videos uploaded", new Set(jobs.map((job) => job.videoId)).size],
    ["In progress", jobs.filter(isActive).length],
    ["Completed", jobs.filter((job) => job.status === "completed").length],
    ["Failed", jobs.filter((job) => job.status === "failed").length],
  ];
  return (
    <dl data-testid="job-summary" className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
      {tiles.map(([term, value]) => (
        <div data-agent-ledge key={term} className="surface px-4 py-3">
          <dt className="text-xs text-muted-foreground">{term}</dt>
          <dd className="mt-1 font-mono text-2xl font-medium text-foreground tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function EmptyState({ filtered, onReset }: { filtered: boolean; onReset: () => void }) {
  return (
    <div
      data-agent-ledge data-testid="jobs-empty"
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
            {IS_DEMO_MODE
              ? "Runs you start in the Studio appear here with their status, settings and results."
              : "Videos you process in the Studio appear here with their status, input and output details, and a download link while the files are kept."}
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
    <div role="status" aria-busy>
      <div className="mb-4 flex items-center gap-3 text-sm text-muted-foreground">
        <FrameLoader className="text-primary" />
        Loading jobs…
      </div>
      <ul aria-hidden className="flex flex-col gap-4">
        {[0, 1, 2].map((item) => (
          <li data-agent-ledge key={item} className="surface p-5">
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
    </div>
  );
}

export function JobDashboard() {
  const { status, jobs, error, store, nextPage } = useJobs();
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
      {IS_DEMO_MODE ? (
        <div data-agent-ledge role="note" className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-primary/40 bg-primary/20 px-4 py-3">
          <StatusPill tone="dark">
            <FlaskConical aria-hidden />
            Demo workspace
          </StatusPill>
          <p className="min-w-0 flex-1 basis-64 text-sm leading-relaxed text-accent-foreground">
            Jobs listed here are simulated runs you started, stored only in this browser. No accounts,
            uploads or processing are involved in demo mode.
          </p>
        </div>
      ) : (
        status === "ready" && jobs.length > 0 && <Summary jobs={jobs} />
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
                filter === item.id ? "bg-card text-foreground shadow-hairline" : "text-muted-foreground hover:text-foreground",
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
        <p role="alert" className="mb-4 rounded-xl border border-red-400/30 bg-red-950/40 px-4 py-3 text-sm text-red-200">
          {actionError}
        </p>
      )}

      {status === "error" ? (
        <div
          role="alert"
          data-agent-ledge data-testid="jobs-error"
          className="flex flex-col items-center rounded-2xl border border-red-400/30 bg-red-950/25 px-6 py-14 text-center"
        >
          <AlertCircle aria-hidden className="size-7 text-red-300" />
          <h2 className="mt-4 text-lg font-semibold text-foreground">Your jobs could not be loaded</h2>
          <p className="mt-2 max-w-sm text-sm text-red-200">{error?.message ?? "Something went wrong."}</p>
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
      {nextPage && <Button variant="outline" disabled={status === "loading"} onClick={() => void store.load(true)}>
        Load older jobs
      </Button>}
    </div>
  );
}
