"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { FlaskConical, LayoutDashboard, Loader2, RefreshCw, ServerCrash, Sparkles, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { Switch } from "@/components/ui/switch";
import { deriveStudioPhase, phaseLabel, type StudioPhase } from "@/features/enhancement/phase";
import { DEFAULT_SETTINGS } from "@/features/enhancement/presets";
import { useProcessingModes } from "@/features/enhancement/use-processing-modes";
import { useJobs } from "@/features/jobs/use-jobs";
import { useVideoFile } from "@/features/upload/use-video-file";
import { asDemoClient, getEnhancementApi, IS_DEMO_MODE, toApiError } from "@/lib/api";
import type { APIError, EnhancementSettings } from "@/types/enhancement";
import { ProcessingPanel } from "./processing-panel";
import { FailurePanel, ResultPanel } from "./result-panel";
import { SettingsPanel, VideoInfoPanel } from "./settings-panel";
import { SourcePanel } from "./source-panel";

const PHASE_TONE: Record<StudioPhase, React.ComponentProps<typeof StatusPill>["tone"]> = {
  IDLE: "neutral",
  FILE_SELECTED: "blue",
  READY: "green",
  UPLOADING: "cyan",
  PROCESSING: "cyan",
  COMPLETE: "blue",
  ERROR: "red",
};

const PHASE_HINT: Record<StudioPhase, string> = {
  IDLE: "Load a video to begin.",
  FILE_SELECTED: "Reading your video…",
  READY: "Your video passed validation.",
  UPLOADING: "Sending your video to FORGE.",
  PROCESSING: "A run is in progress.",
  COMPLETE: "The run has finished.",
  ERROR: "Something needs your attention.",
};

export function StudioWorkspace() {
  const { file, inspection, select, clear } = useVideoFile();
  const { jobs, store, status: jobsStatus } = useJobs();
  const modes = useProcessingModes();
  const [settings, setSettings] = useState<EnhancementSettings>(DEFAULT_SETTINGS);
  // The run belongs to the file it was started for; a new file starts clean.
  const [run, setRun] = useState<{ jobId: string; file: File } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Fraction of the file sent, from the browser's own upload events. Null when not uploading.
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const uploadAbort = useRef<AbortController | null>(null);
  const [canceling, setCanceling] = useState(false);
  const [submitError, setSubmitError] = useState<APIError | null>(null);
  const [simulateFailure, setSimulateFailure] = useState(false);
  const failureSwitchId = useId();
  const activityRef = useRef<HTMLDivElement>(null);

  // On small screens the progress panel sits below the settings, so bring it
  // into view when a run starts. "nearest" is a no-op if it is already visible.
  const runId = run?.jobId;
  useEffect(() => {
    if (!runId) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    activityRef.current?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [runId]);

  const job = run && run.file === file ? (jobs.find((candidate) => candidate.id === run.jobId) ?? null) : null;
  const phase = deriveStudioPhase(inspection, job, uploadProgress !== null);
  const simulated = job ? job.simulated : IS_DEMO_MODE;
  const metadata = inspection?.status === "ready" ? inspection.metadata : null;
  const busy = phase === "PROCESSING" || phase === "UPLOADING" || submitting;
  // The mode real jobs run in, as the backend describes it.
  const liveMode = modes?.find((mode) => mode.id === "standard") ?? null;
  const backendDown = !IS_DEMO_MODE && (jobsStatus === "error" || modes === null);
  const canRun = file !== null && metadata !== null && (phase === "READY" || phase === "COMPLETE" || job?.status === "failed");

  const start = async () => {
    if (!file || !metadata) return;
    setSubmitting(true);
    setSubmitError(null);
    const controller = new AbortController();
    uploadAbort.current = controller;
    try {
      asDemoClient(getEnhancementApi())?.setFailNextJob(simulateFailure);
      const created = await store.submit(file, metadata, settings, {
        // Demo mode transfers nothing, so it never reports upload progress.
        onUploadProgress: IS_DEMO_MODE ? undefined : setUploadProgress,
        signal: controller.signal,
      });
      setRun({ jobId: created.id, file });
      setSimulateFailure(false); // one-shot: it applies to the run that was just started
    } catch (cause) {
      const error = toApiError(cause);
      if (error.code !== "ABORTED") setSubmitError(error);
    } finally {
      uploadAbort.current = null;
      setUploadProgress(null);
      setSubmitting(false);
    }
  };

  const cancelUpload = () => uploadAbort.current?.abort();

  const cancel = async () => {
    if (!job) return;
    setCanceling(true);
    try {
      await store.cancel(job.id);
    } catch (cause) {
      setSubmitError(toApiError(cause));
    } finally {
      setCanceling(false);
    }
  };

  const handleSelect = (next: File) => {
    setSubmitError(null);
    select(next);
  };

  const handleRemove = () => {
    setSubmitError(null);
    setRun(null);
    clear();
  };

  return (
    <div className="container-page py-8 sm:py-10">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div>
          <p className="eyebrow">ClipRescue</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">Studio</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2.5" aria-live="polite">
            <span className="text-xs text-muted-foreground">{PHASE_HINT[phase]}</span>
            <StatusPill tone={PHASE_TONE[phase]} dot data-testid="studio-phase">
              {phaseLabel(phase, simulated)}
            </StatusPill>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/dashboard">
              <LayoutDashboard />
              Dashboard
            </Link>
          </Button>
        </div>
      </header>

      {IS_DEMO_MODE && (
        <div
          role="note"
          data-testid="demo-banner"
          className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-lime-500/40 bg-lime/20 px-4 py-3"
        >
          <StatusPill tone="dark">
            <FlaskConical aria-hidden />
            Demo mode
          </StatusPill>
          <p className="min-w-0 flex-1 basis-64 text-sm leading-relaxed text-lime-950">
            Processing is simulated. No AI enhancement is performed, your video never leaves this
            browser, and no enhanced file is produced.
          </p>
        </div>
      )}

      {backendDown && (
        <div
          role="alert"
          data-testid="backend-down"
          className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3"
        >
          <ServerCrash aria-hidden className="size-5 shrink-0 text-red-600" />
          <p className="min-w-0 flex-1 basis-64 text-sm leading-relaxed text-red-900">
            The FORGE processing service cannot be reached, so videos cannot be processed right now.
            Nothing is being simulated in its place.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => window.location.reload()}>
            <RefreshCw />
            Retry
          </Button>
        </div>
      )}

      {!IS_DEMO_MODE && !backendDown && liveMode && (
        <div
          role="note"
          data-testid="mode-banner"
          className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-border-tint bg-accent/60 px-4 py-3"
        >
          <StatusPill tone="blue">
            <Wand2 aria-hidden />
            {liveMode.label}
          </StatusPill>
          <p className="min-w-0 flex-1 basis-64 text-sm leading-relaxed text-slate-700">
            {liveMode.description} AI restoration is not available yet.
          </p>
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:items-start">
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          <SourcePanel
            file={file}
            inspection={inspection}
            locked={busy}
            onSelect={handleSelect}
            onRemove={handleRemove}
          />
        </div>

        <aside className="flex flex-col gap-6 lg:sticky lg:top-24 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <VideoInfoPanel metadata={metadata} />
          <SettingsPanel
            settings={settings}
            onChange={setSettings}
            metadata={metadata}
            disabled={busy}
            demoMode={IS_DEMO_MODE}
            modes={modes ?? []}
          />

          <section aria-label="Run" className="surface p-5">
            <Button
              type="button"
              size="lg"
              className="w-full"
              onClick={start}
              disabled={!canRun || busy || backendDown}
              data-testid="run-button"
            >
              {submitting ? <Loader2 className="animate-spin" /> : <Sparkles />}
              {IS_DEMO_MODE
                ? phase === "COMPLETE" || job?.status === "failed"
                  ? "Run demo again"
                  : "Run demo"
                : phase === "UPLOADING"
                  ? "Uploading…"
                  : phase === "COMPLETE" || job?.status === "failed"
                    ? "Process again"
                    : "Process video"}
            </Button>

            {uploadProgress !== null && (
              <div className="mt-4" data-testid="upload-progress">
                <div className="mb-1.5 flex items-baseline justify-between text-xs">
                  <span className="text-muted-foreground">Uploading to FORGE</span>
                  <span className="font-mono text-foreground tabular-nums">{Math.round(uploadProgress * 100)}%</span>
                </div>
                <div
                  role="progressbar"
                  aria-label="Upload progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(uploadProgress * 100)}
                  className="h-1.5 overflow-hidden rounded-full bg-secondary"
                >
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-primary to-cyan transition-[width] duration-150 ease-linear"
                    style={{ width: `${uploadProgress * 100}%` }}
                  />
                </div>
                <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={cancelUpload}>
                  Cancel upload
                </Button>
              </div>
            )}
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              {phase === "IDLE" && "Load a video to enable this."}
              {phase === "FILE_SELECTED" && "Checking your video…"}
              {phase === "ERROR" && !job && "Resolve the issue with this file, or choose another."}
              {phase === "ERROR" && job && "The last run failed. You can run it again."}
              {phase === "READY" &&
                (IS_DEMO_MODE
                  ? "Starts a simulated run of the processing pipeline."
                  : "Uploads your video to FORGE and queues it for processing.")}
              {phase === "UPLOADING" && "Your video is being uploaded. Processing starts as soon as it arrives."}
              {phase === "PROCESSING" && "A run is in progress. Cancel it to change settings."}
              {phase === "COMPLETE" && "Adjust settings and run again whenever you like."}
            </p>
            {job?.status === "canceled" && phase === "READY" && (
              <p role="status" className="mt-3 rounded-lg bg-secondary px-3 py-2 text-xs text-slate-700">
                The last run was canceled.
              </p>
            )}
            {submitError && (
              <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {submitError.message}
              </p>
            )}

            {IS_DEMO_MODE && (
              <div className="mt-5 border-t border-border pt-4">
                <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Demo options</p>
                <div className="mt-3 flex items-center justify-between gap-4">
                  <label htmlFor={failureSwitchId} className="text-sm text-foreground">
                    Simulate a failure
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      Makes the next run stop mid-way so you can see the error state.
                    </span>
                  </label>
                  <Switch
                    id={failureSwitchId}
                    checked={simulateFailure}
                    onCheckedChange={setSimulateFailure}
                    disabled={busy}
                  />
                </div>
              </div>
            )}
          </section>
        </aside>

        {job && job.status !== "canceled" && (
          <div ref={activityRef} className="min-w-0 scroll-mt-24 scroll-mb-6 lg:col-start-1 lg:row-start-2">
            {phase === "PROCESSING" && <ProcessingPanel job={job} onCancel={cancel} canceling={canceling} />}
            {phase === "COMPLETE" && <ResultPanel job={job} onRunAgain={start} running={busy} />}
            {job.status === "failed" && <FailurePanel job={job} onRetry={start} retrying={busy} />}
          </div>
        )}
      </div>
    </div>
  );
}
