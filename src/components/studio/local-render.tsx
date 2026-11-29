"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, Check, Cloud, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FrameLoader } from "@/components/ui/frame-loader";
import { FIRST_RUN_DOWNLOAD_MB, formatEta, LOCAL_STAGES } from "@/features/enhancement/local-render";
import { isLocalRenderFinished, LOCAL_RENDER_SCOPE, saveLocalRenderRecord, type LocalRenderRecord } from "@/features/jobs/local-render-history";
import { cn } from "@/lib/utils";
import type { CropRect, RenderStyle, TrimRange } from "@/types/enhancement";

type Event = {
  id: string;
  stage: string;
  completed?: number;
  total?: number;
  eta?: number | null;
  error?: string;
  result?: File;
  upscaleMethod?: "bicubic" | "ai";
};
const worker = () => new Worker("/browser-gpu/worker.mjs", { type: "module" });
const STEP_LABELS = ["Model", "Warm-up", "Render", "Finalize"];
const STAGE_TITLE: Record<string, string> = {
  "Checking capture": "Checking capture",
  "Model download": "Loading the model",
  "AI model download": "Downloading AI detail model",
  "Warm-up": "Warming up the GPU",
  Rendering: "Rendering",
  Finalizing: "Finalizing",
};
const STAGE_HINT: Record<string, string> = {
  "Checking capture": "Reading timestamps and tracks from your clip.",
  "Model download": `The first run downloads about ${FIRST_RUN_DOWNLOAD_MB} MB. Later runs load it from this browser.`,
  "Warm-up": "Compiling shaders and checking the model output against the reference.",
  Rendering: "Keep Studio open while your device renders. Reloading stops this run.",
  Finalizing: "Writing the MP4 and verifying frames, timing and audio.",
};

export function useLocalProbe(enabled: boolean, height: number) {
  const [answer, setAnswer] = useState<{
    height: number;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    if (!window.isSecureContext || typeof Worker === "undefined") {
      queueMicrotask(() =>
        setAnswer({
          height,
          error: "Open Studio over HTTPS in desktop Chrome or Edge.",
        }),
      );
      return;
    }
    const w = worker();
    const id = crypto.randomUUID();
    const finish = (error: string | null) => {
      setAnswer({ height, error });
      w.terminate();
    };
    w.onmessage = ({ data }: MessageEvent<Event>) => {
      if (data.id === id) finish(data.error ?? null);
    };
    w.onerror = () =>
      finish("The local renderer could not load. Refresh Studio and retry.");
    w.postMessage({ command: "probe", id, height });
    return () => w.terminate();
  }, [enabled, height]);
  return enabled && answer?.height === height ? answer : null;
}

async function removeScratch(id: string) {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle(LOCAL_RENDER_SCOPE);
  for (let attempt = 0; ; attempt++) {
    try {
      await dir.removeEntry(id);
      return;
    } catch (error) {
      if (
        !(error instanceof DOMException) ||
        error.name !== "NoModificationAllowedError" ||
        attempt >= 5
      )
        throw error;
      // The browser can release the worker's OPFS write lock after terminate() returns.
      await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
    }
  }
}

export function LocalRender({
  file,
  onResult,
  height,
  style = "standard",
  trim = null,
  crop = null,
  disabled,
  issue,
  onPhase,
  onUseCloud,
  allowAiDetail,
}: {
  file: File | null;
  onResult: (url: string, aiDetail?: boolean) => void;
  allowAiDetail: boolean;
  height: number;
  /** "cinematic" adds the film-look grade. */
  style?: RenderStyle;
  /** Part of the clip to render, in seconds from its first frame. */
  trim?: TrimRange | null;
  /** Picture rectangle in coded pixels (Crop black bars), or null for the whole frame. */
  crop?: CropRect | null;
  disabled: boolean;
  issue: string | null;
  onPhase: (value: "PROCESSING" | "COMPLETE" | "ERROR" | null) => void;
  /** Switches Studio to cloud rendering after a local failure. */
  onUseCloud?: () => void;
}) {
  const [upscaleMethod, setUpscaleMethod] = useState<"bicubic" | "ai">("ai");
  const [effort, setEffort] = useState(50);
  const [event, setEvent] = useState<Event | null>(null);
  const active = useRef<{ w: Worker; id: string; release: () => void; record: LocalRenderRecord } | null>(
    null,
  );
  const resultUrl = useRef("");
  const effortId = useId();
  const effortHint = useId();
  const busy = Boolean(event && !isLocalRenderFinished(event.stage));

  function dispose() {
    const run = active.current;
    active.current = null;
    if (resultUrl.current) URL.revokeObjectURL(resultUrl.current);
    resultUrl.current = "";
    if (run) {
      if (!isLocalRenderFinished(run.record.stage)) {
        saveLocalRenderRecord({ ...run.record, interrupted: true, updatedAt: Date.now() });
      }
      run.w.terminate();
      void removeScratch(run.id)
        .catch(() => {})
        .finally(run.release);
    }
  }
  useEffect(() => {
    return () => {
      // Runs on unmount and when Next hides Studio with <Activity> during
      // in-app navigation. The worker stops either way, so reset to a clean
      // idle state instead of showing a stale "Rendering" when the page returns.
      dispose();
      setEvent(null);
      onPhase(null);
    };
    // dispose reads refs only; onPhase is a stable state setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Closing or reloading the tab would discard a render in progress.
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  function start(method = allowAiDetail ? upscaleMethod : "bicubic") {
    if (!file || busy || issue || disabled) return;
    dispose();
    onResult("");
    const id = crypto.randomUUID(),
      w = worker();
    let release!: () => void;
    const lifetime = new Promise<void>((resolve) => {
      release = resolve;
    });
    const startedAt = Date.now();
    const record: LocalRenderRecord = { id, fileName: file.name, startedAt, updatedAt: startedAt, stage: "Checking capture" };
    active.current = { id, w, release, record };
    onPhase("PROCESSING");
    setEvent({ id, stage: "Checking capture" });
    const fail = (error: string) => {
      if (active.current?.id !== id) return;
      record.lastStage = record.stage;
      record.stage = "Failed";
      saveLocalRenderRecord({ ...record, error, updatedAt: Date.now() });
      dispose();
      setEvent({ id, stage: "Failed", error });
      onPhase("ERROR");
    };
    w.onmessage = ({ data }: MessageEvent<Event>) => {
      if (active.current?.id !== id || data.id !== id) return;
      if (data.stage === "Failed") {
        fail(data.error ?? "Render failed.");
        return;
      }
      const now = Date.now();
      const persist = data.stage !== record.stage || now - record.updatedAt >= 1000;
      record.stage = data.stage;
      record.completed = data.completed;
      record.total = data.total;
      if (persist) {
        record.updatedAt = now;
        saveLocalRenderRecord(record);
      }
      if (data.result) {
        resultUrl.current = URL.createObjectURL(data.result);
        onResult(resultUrl.current, data.upscaleMethod === "ai");
        w.terminate();
        onPhase("COMPLETE");
      }
      setEvent({ ...data, result: undefined });
    };
    w.onerror = () =>
      fail("The GPU worker stopped. Retry or select a smaller output.");
    void navigator.locks
      .request(LOCAL_RENDER_SCOPE + "-" + id, async () => {
        if (active.current?.id === id) {
          saveLocalRenderRecord(record);
          w.postMessage({ command: "start", id, file, height, effort, style, upscaleMethod: method, trim, crop });
        }
        await lifetime;
      })
      .catch((e) => fail(String(e)));
  }

  function cancel() {
    const run = active.current;
    if (run) {
      run.record.lastStage = run.record.stage;
      run.record.stage = "Canceled";
      saveLocalRenderRecord({ ...run.record, updatedAt: Date.now() });
      run.w.postMessage({ command: "cancel", id: run.id });
    }
    dispose();
    onPhase(null);
    setEvent({ id: "", stage: "Canceled" });
  }

  const stageIndex = event ? LOCAL_STAGES.indexOf((event.stage === "AI model download" ? "Model download" : event.stage) as (typeof LOCAL_STAGES)[number]) : -1;
  const completed = event?.completed ?? 0;
  const total = event?.total ?? 0;
  const percent = total ? Math.min(100, Math.round((completed / total) * 100)) : 0;

  return (
    <div className="mt-5 space-y-5 border-t border-border pt-5">
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor={effortId} className="text-sm font-medium">
            Render effort
          </label>
          <output htmlFor={effortId} className="font-mono text-xs text-primary tabular-nums">
            {effort}%
          </output>
        </div>
        <input
          id={effortId}
          className="range mt-1 block w-full"
          style={{ "--range-fill": `${((effort - 25) / 75) * 100}%` } as React.CSSProperties}
          type="range"
          min="25"
          max="100"
          step="5"
          value={effort}
          aria-valuetext={`${effort}% effort`}
          aria-describedby={effortHint}
          onChange={(e) => {
            const value = Number(e.target.value);
            setEffort(value);
            const run = active.current;
            run?.w.postMessage({
              command: "setEffort",
              id: run.id,
              effort: value,
            });
          }}
        />
        <div aria-hidden className="mt-0.5 flex justify-between font-mono text-[0.65rem] text-muted-foreground uppercase">
          <span>Gentle</span>
          <span>Full speed</span>
        </div>
        <p id={effortHint} className="mt-2 text-xs leading-relaxed text-muted-foreground">
          Lower effort adds breaks between frame pairs so other apps stay responsive. GPU use can still peak during each
          pair. {busy && "Changes apply from the next pair."}
        </p>
      </div>

      {busy && event ? (
        <div className="space-y-4 rounded-xl border border-border bg-background p-4" data-testid="local-progress">
          <ol aria-label="Render stages" className="grid grid-cols-4 gap-1.5">
            {STEP_LABELS.map((label, index) => {
              const state = index < stageIndex ? "done" : index === stageIndex ? "current" : "pending";
              return (
                <li key={label} aria-current={state === "current" ? "step" : undefined} className="min-w-0">
                  <span
                    className={cn(
                      "block h-1 rounded-full transition-colors",
                      state === "done" && "bg-primary",
                      state === "current" && "bg-gradient-to-r from-primary to-cyan",
                      state === "pending" && "bg-secondary",
                    )}
                  />
                  <span
                    className={cn(
                      "mt-1.5 block truncate text-[0.68rem]",
                      state === "pending" ? "text-muted-foreground" : "text-foreground",
                    )}
                  >
                    {label}
                    <span className="sr-only">{state === "done" ? " (done)" : state === "current" ? " (in progress)" : ""}</span>
                  </span>
                </li>
              );
            })}
          </ol>

          <div className="flex items-start gap-3">
            <span className="mt-0.5 text-primary">
              <FrameLoader />
            </span>
            <div className="min-w-0 flex-1" role="status" aria-live="polite">
              <p className="text-sm font-semibold">
                {event.stage === "Rendering" ? (
                  <>
                    Rendering · {completed.toLocaleString()} / {total.toLocaleString()} frames
                  </>
                ) : (
                  STAGE_TITLE[event.stage] ?? event.stage
                )}
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                {STAGE_HINT[event.stage]}
              </p>
            </div>
          </div>

          {(event.stage === "Rendering" || event.stage === "Finalizing" || event.stage === "AI model download") && (
            <div>
              <div
                role="progressbar"
                aria-label={event.stage === "AI model download" ? "AI model download" : "Frames rendered"}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                aria-valuetext={event.stage === "AI model download" ? `${percent}% downloaded` : `${completed} of ${total} frames`}
                className="h-1.5 overflow-hidden rounded-full bg-secondary"
              >
                <div
                  className="h-full rounded-full bg-gradient-to-r from-primary to-cyan transition-[width] duration-300 ease-out"
                  style={{ width: `${percent}%` }}
                />
              </div>
              <div className="mt-1.5 flex justify-between gap-3 font-mono text-xs text-muted-foreground tabular-nums">
                <span>{percent}%</span>
                <span>
                  {event.stage === "AI model download" ? "Downloading model" : event.stage === "Finalizing" ? "Verifying export" : event.eta == null ? "Estimating…" : formatEta(event.eta)}
                </span>
              </div>
            </div>
          )}

          <Button type="button" variant="outline" className="w-full" onClick={cancel}>
            Cancel render
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          {event?.stage === "Complete" && (
            <p role="status" className="flex items-start gap-2 rounded-lg bg-primary/8 px-3 py-2.5 text-sm">
              <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
              <span>
                Export verified · {total.toLocaleString()} frames. Play it or download it from the comparison.
              </span>
            </p>
          )}
          {event?.stage === "Canceled" && (
            <p role="status" className="rounded-lg bg-secondary px-3 py-2 text-xs text-foreground">
              Render canceled. No export was created.
            </p>
          )}
          {event?.stage === "Failed" && (
            <div role="alert" className="rounded-lg border border-red-400/30 bg-red-950/40 px-3 py-2.5 text-sm text-red-200">
              <p className="flex items-start gap-2">
                <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span>{event.error}</span>
              </p>
              {onUseCloud && (
                <Button type="button" variant="outline" size="sm" className="mt-2.5" onClick={onUseCloud}>
                  <Cloud />
                  Render in the cloud instead
                </Button>
              )}
            </div>
          )}
          {allowAiDetail && (
            <label className="grid gap-1 text-sm">
              Upscale quality
              <select className="rounded-lg border border-border bg-background p-2" value={upscaleMethod}
                onChange={(e) => setUpscaleMethod(e.target.value === "ai" ? "ai" : "bicubic")}>
                <option value="bicubic">Fast upscale</option>
                <option value="ai">AI detail</option>
              </select>
            </label>
          )}
          {event?.stage === "Failed" && allowAiDetail && upscaleMethod === "ai" && (
            <Button type="button" variant="outline" disabled={disabled || !!issue} onClick={() => {
              setUpscaleMethod("bicubic");
              start("bicubic");
            }}>Retry with Fast upscale</Button>
          )}
          <Button
            type="button"
            size="lg"
            className="gameplay-render w-full"
            disabled={disabled || !file || !!issue}
            onClick={() => start()}
          >
            {event?.stage === "Failed" ? "Retry: Render on my GPU" : "Render on my GPU"}
          </Button>
          {issue ? (
            <p role="status" className="text-xs leading-relaxed text-muted-foreground" data-testid="local-issue">
              {issue}
            </p>
          ) : (
            event?.stage !== "Complete" && (
              <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
                <Download aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                First run downloads about {FIRST_RUN_DOWNLOAD_MB} MB (model and runtime). Your clip stays on this device.
              </p>
            )
          )}
        </div>
      )}
    </div>
  );
}
