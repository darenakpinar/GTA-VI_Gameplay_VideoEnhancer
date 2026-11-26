"use client";

import Link from "next/link";
import { useState } from "react";
import { AlertCircle, CheckCircle2, Clock, Download, LayoutDashboard, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { VideoComparison } from "@/components/video/video-comparison";
import { DEMO_PAIR } from "@/lib/config/demo-assets";
import { formatBytes, formatCodec, formatDateTime, formatDuration, formatFrameRate, formatResolution } from "@/lib/format";
import type { EnhancementJob, ProcessingMode } from "@/types/enhancement";
import { StageList } from "./processing-panel";

/** "Standard Enhancement · FFmpeg (conventional, not AI)" */
export function describeMode(mode: ProcessingMode): string {
  const nature = mode.kind === "ai" ? "AI model" : "conventional, not AI";
  return `${mode.label} · ${mode.technology} (${nature})`;
}

/** Shown when a job has failed. */
export function FailurePanel({ job, onRetry, retrying }: { job: EnhancementJob; onRetry: () => void; retrying: boolean }) {
  return (
    <section aria-label="Processing failed" className="surface overflow-hidden" data-testid="failure-panel">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div className="flex items-center gap-3">
          <AlertCircle aria-hidden className="size-5 text-red-300" />
          <h2 className="text-sm font-semibold text-foreground">
            {job.simulated ? "Demo run failed" : "Processing failed"}
          </h2>
        </div>
        {job.simulated && <StatusPill tone="accent" dot>Simulated</StatusPill>}
      </header>
      <div className="px-5 py-5">
        <div role="alert" className="rounded-xl border border-red-400/30 bg-red-950/40 px-4 py-3 text-sm text-red-200">
          <p className="font-medium">{job.error?.message ?? "The job stopped unexpectedly."}</p>
          {job.error?.code && <p className="mt-1 font-mono text-xs text-red-300">{job.error.code}</p>}
          {!job.simulated && (
            <p className="mt-2 text-red-200">No video was produced, so there is nothing to preview or download.</p>
          )}
        </div>
        <div className="mt-6">
          <StageList job={job} />
        </div>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button type="button" onClick={onRetry} disabled={retrying}>
            <RotateCcw />
            {job.simulated ? "Run demo again" : "Try again"}
          </Button>
          <Button asChild variant="outline">
            <Link href="/dashboard">
              <LayoutDashboard />
              View in Dashboard
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}

function Fact({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{term}</dt>
      <dd className="mt-1 font-mono text-[0.8125rem] text-foreground tabular-nums">{children}</dd>
    </div>
  );
}

/** A real backend result: the genuine before/after and the genuine file. */
function RealResult({ job, onRunAgain, running }: { job: EnhancementJob; onRunAgain: () => void; running: boolean }) {
  const result = job.result!;
  const mode = job.mode;

  return (
    <section aria-label="Result" className="surface overflow-hidden" data-testid="result-panel">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div className="flex items-center gap-3">
          <CheckCircle2 aria-hidden className="size-5 text-success" />
          <h2 className="text-sm font-semibold text-foreground">Your processed video is ready</h2>
        </div>
        {mode && (
          <StatusPill tone="blue" data-testid="result-mode">
            {mode.label} · {mode.technology}
          </StatusPill>
        )}
      </header>

      <div className="flex flex-col gap-5 p-5">
        {result.originalUrl ? (
          <VideoComparison
            original={{ src: result.originalUrl, label: "Original" }}
            enhanced={{ src: result.outputUrl, label: mode?.label ?? "Processed" }}
            aspectRatio={result.width / result.height}
            hasAudio={result.hasAudio}
            loop={false}
            processing={mode ? describeMode(mode) : undefined}
            download={{ href: result.downloadUrl, fileName: result.fileName }}
          />
        ) : (
          <video
            src={result.outputUrl}
            controls
            playsInline
            preload="metadata"
            aria-label="Processed video"
            className="aspect-video w-full rounded-2xl bg-slate-950 object-contain"
          />
        )}

        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-xl border border-border bg-background px-4 py-4 sm:grid-cols-4">
          <Fact term="Original">{formatResolution(job.input.width, job.input.height)}</Fact>
          <Fact term="Output">
            <span data-testid="result-resolution">{formatResolution(result.width, result.height)}</span>
          </Fact>
          <Fact term="Output file">
            {formatBytes(result.fileSize)} · {formatCodec(result.codec)}
          </Fact>
          <Fact term="Duration">
            {formatDuration(result.duration)}
            {result.frameRate ? ` · ${formatFrameRate(result.frameRate)}` : ""}
          </Fact>
          <Fact term="Audio">{result.hasAudio ? "Kept from the original" : "None in the original"}</Fact>
          {result.expiresAt && (
            <Fact term="Files kept until">
              <time dateTime={result.expiresAt}>{formatDateTime(result.expiresAt)}</time>
            </Fact>
          )}
        </dl>

        {mode && (
          <p className="text-xs leading-relaxed text-muted-foreground" data-testid="result-disclosure">
            <strong className="font-medium text-foreground">What was done.</strong> {mode.description}
          </p>
        )}

        <div className="flex flex-wrap gap-3">
          <Button asChild>
            <a href={result.downloadUrl} download={result.fileName} data-testid="download-link">
              <Download />
              Download video
            </a>
          </Button>
          <Button type="button" variant="outline" onClick={onRunAgain} disabled={running}>
            <RotateCcw />
            Process again
          </Button>
          <Button asChild variant="ghost">
            <Link href="/dashboard">
              <LayoutDashboard />
              View in Dashboard
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}

/** A real job that completed, but whose files have since been deleted by retention. */
function ExpiredResult({ onRunAgain, running }: { onRunAgain: () => void; running: boolean }) {
  return (
    <section aria-label="Result expired" className="surface overflow-hidden">
      <header className="flex items-center gap-3 border-b border-border px-5 py-4">
        <Clock aria-hidden className="size-5 text-muted-foreground" />
        <h2 className="text-sm font-semibold text-foreground">This result has been deleted</h2>
      </header>
      <div className="flex flex-col gap-4 p-5">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Processing finished, but the stored files have passed their retention period and were
          removed. Process the video again to get a new copy.
        </p>
        <div>
          <Button type="button" onClick={onRunAgain} disabled={running}>
            <RotateCcw />
            Process again
          </Button>
        </div>
      </div>
    </section>
  );
}

/** Shown when a job has completed. */
export function ResultPanel({ job, onRunAgain, running }: { job: EnhancementJob; onRunAgain: () => void; running: boolean }) {
  const [showSample, setShowSample] = useState(false);

  if (job.result) return <RealResult job={job} onRunAgain={onRunAgain} running={running} />;
  if (!job.simulated) return <ExpiredResult onRunAgain={onRunAgain} running={running} />;

  return (
    <section aria-label="Demo result" className="surface overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div className="flex items-center gap-3">
          <CheckCircle2 aria-hidden className="size-5 text-primary" />
          <h2 className="text-sm font-semibold text-foreground">Demo run complete</h2>
        </div>
        <StatusPill tone="accent" dot>No enhanced file</StatusPill>
      </header>

      <div className="flex flex-col gap-5 p-5">
        <div className="rounded-xl border border-border bg-background px-4 py-4">
          <p className="text-sm font-medium text-foreground">Nothing was enhanced.</p>
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
            The walkthrough finished, but nothing was uploaded or processed and no output video
            exists, so there is nothing to compare or download. With the backend connected, this
            panel shows your original next to the real result at{" "}
            <span className="font-mono text-[0.8125rem] text-foreground">
              {formatResolution(job.output.width, job.output.height)}
            </span>
            .
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" disabled aria-describedby="download-unavailable">
            <Download />
            Download enhanced video
          </Button>
          <Button type="button" variant="outline" onClick={onRunAgain} disabled={running}>
            <RotateCcw />
            Run demo again
          </Button>
          <Button asChild variant="ghost">
            <Link href="/dashboard">
              <LayoutDashboard />
              View in Dashboard
            </Link>
          </Button>
        </div>
        <p id="download-unavailable" className="-mt-2 text-xs text-muted-foreground">
          Download is unavailable: demo mode does not produce an enhanced file.
        </p>

        <div className="border-t border-border pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Preview the comparison view</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Uses a bundled sample clip, not your video.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-expanded={showSample}
              onClick={() => setShowSample((value) => !value)}
            >
              {showSample ? "Hide sample" : "Show sample comparison"}
            </Button>
          </div>
          {showSample && (
            <div className="mt-4 flex flex-col gap-3">
              <VideoComparison
                original={DEMO_PAIR.original}
                enhanced={DEMO_PAIR.reference}
                aspectRatio={DEMO_PAIR.aspectRatio}
                badge={DEMO_PAIR.badge}
                hasAudio={false}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">{DEMO_PAIR.disclosure}</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
