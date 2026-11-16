"use client";

import Link from "next/link";
import { useState } from "react";
import { AlertCircle, CheckCircle2, Download, LayoutDashboard, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { VideoComparison } from "@/components/video/video-comparison";
import { DEMO_PAIR } from "@/lib/config/demo-assets";
import { formatBytes, formatResolution } from "@/lib/format";
import type { EnhancementJob } from "@/types/enhancement";
import { StageList } from "./processing-panel";

/** Shown when a job has failed. */
export function FailurePanel({ job, onRetry, retrying }: { job: EnhancementJob; onRetry: () => void; retrying: boolean }) {
  return (
    <section aria-label="Processing failed" className="surface overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div className="flex items-center gap-3">
          <AlertCircle aria-hidden className="size-5 text-red-600" />
          <h2 className="text-sm font-semibold text-foreground">
            {job.simulated ? "Demo run failed" : "Processing failed"}
          </h2>
        </div>
        {job.simulated && <StatusPill tone="lime" dot>Simulated</StatusPill>}
      </header>
      <div className="px-5 py-5">
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <p className="font-medium">{job.error?.message ?? "The job stopped unexpectedly."}</p>
          {job.error?.code && <p className="mt-1 font-mono text-xs text-red-700">{job.error.code}</p>}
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

/** Shown when a job has completed. */
export function ResultPanel({ job, onRunAgain, running }: { job: EnhancementJob; onRunAgain: () => void; running: boolean }) {
  const [showSample, setShowSample] = useState(false);
  const result = job.result;

  // A real backend result: genuine before/after and a genuine download.
  if (result) {
    return (
      <section aria-label="Result" className="surface overflow-hidden">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-center gap-3">
            <CheckCircle2 aria-hidden className="size-5 text-success" />
            <h2 className="text-sm font-semibold text-foreground">Enhanced video ready</h2>
          </div>
          <span className="font-mono text-xs text-muted-foreground">
            {formatResolution(result.width, result.height)} · {formatBytes(result.fileSize)}
          </span>
        </header>
        <div className="flex flex-col gap-5 p-5">
          <VideoComparison
            original={{ src: result.originalUrl }}
            enhanced={{ src: result.outputUrl }}
            aspectRatio={result.width / result.height}
          />
          <div className="flex flex-wrap gap-3">
            <Button asChild>
              <a href={result.outputUrl} download>
                <Download />
                Download enhanced video
              </a>
            </Button>
            <Button type="button" variant="outline" onClick={onRunAgain} disabled={running}>
              <RotateCcw />
              Enhance again
            </Button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Demo result" className="surface overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div className="flex items-center gap-3">
          <CheckCircle2 aria-hidden className="size-5 text-primary" />
          <h2 className="text-sm font-semibold text-foreground">Demo run complete</h2>
        </div>
        <StatusPill tone="lime" dot>No enhanced file</StatusPill>
      </header>

      <div className="flex flex-col gap-5 p-5">
        <div className="rounded-xl border border-border bg-background px-4 py-4">
          <p className="text-sm font-medium text-foreground">Nothing was enhanced.</p>
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
            The walkthrough finished, but no AI model ran and no output video exists, so there is
            nothing to compare or download. With the GPU backend connected, this panel will show
            your original next to the enhanced result at{" "}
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
