"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { Component, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useReducedMotion } from "motion/react";
import { ChevronLeft, ChevronRight, Cloud, Cpu, Pause, Play } from "lucide-react";
import { UPLOAD_LIMITS } from "@/lib/config/limits";
import { cn } from "@/lib/utils";
import type { Output, Target } from "./pipeline-scene";

// three.js is large and needs the DOM: load it client-side, after first paint.
const PipelineScene = dynamic(() => import("./pipeline-scene"), { ssr: false });

let webglSupport: boolean | null = null;
function detectWebGL(): boolean {
  if (webglSupport === null) {
    try {
      const canvas = document.createElement("canvas");
      webglSupport = Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
    } catch {
      webglSupport = false;
    }
  }
  return webglSupport;
}
const subscribeNever = () => () => {};

class SceneBoundary extends Component<{ onError: () => void; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const { maxDurationSeconds } = UPLOAD_LIMITS;
const maxSizeMb = UPLOAD_LIMITS.maxFileSizeBytes / (1024 * 1024);

export const STEPS = [
  {
    label: "Capture",
    title: "Your capture goes in",
    body: `A landscape 720p or 1080p H.264 MP4 at 30 or 29.97 FPS, up to ${maxDurationSeconds} seconds and ${maxSizeMb} MB. Studio checks it in the browser before anything renders.`,
  },
  {
    label: "Read the motion",
    title: "Motion is read between every pair of frames",
    body: "For each pair of neighbouring frames, the AI model estimates where every pixel moves. Hard scene cuts are detected and held, so two different shots are never blended together.",
  },
  {
    label: "Interpolate",
    title: "A new frame is predicted halfway",
    body: "The model renders a brand-new frame exactly halfway between each pair. 30 FPS becomes 60, and 29.97 becomes 59.94, so the timing stays exact.",
  },
  {
    label: "Upscale",
    title: "Upscaled on the GPU in the same pass",
    body: "Keep the original size, or export at 2560 × 1440 or 3840 × 2160. Upscaling runs on the same GPU, in the same render, with no second upload.",
  },
  {
    label: "Verify & export",
    title: "Checked before you can download it",
    body: "The H.264 MP4 is verified for frame count, frame timing, dimensions and audio. The source audio is kept. Only a passing export is offered for download.",
  },
] as const;

const TARGETS: Record<Target, { icon: typeof Cpu; title: string; points: string[] }> = {
  local: {
    icon: Cpu,
    title: "Your GPU",
    points: [
      "Chrome or Edge on a desktop computer, using WebGPU",
      `Free for clips up to ${maxDurationSeconds} seconds`,
      "The clip never leaves your device",
      "Render effort slider trades speed for headroom",
    ],
  },
  cloud: {
    icon: Cloud,
    title: "FORGE cloud GPU",
    points: [
      "Dedicated NVIDIA workers render the same pipeline",
      "Jobs queue, then appear in your Dashboard",
      "Works from any device, phones included",
      "Longer clips for $FORGE holders at launch",
    ],
  },
};

const OUTPUTS: { value: Output; label: string }[] = [
  { value: 0, label: "Original" },
  { value: 1440, label: "1440p" },
  { value: 2160, label: "4K" },
];

const AUTOPLAY_MS = 5200;

export function PipelineDemo() {
  const containerRef = useRef<HTMLDivElement>(null);
  const supported = useSyncExternalStore(subscribeNever, detectWebGL, () => false);
  const reducedMotion = useReducedMotion() ?? false;
  const [step, setStep] = useState(0);
  const [target, setTarget] = useState<Target>("local");
  const [output, setOutput] = useState<Output>(2160);
  const [playing, setPlaying] = useState(true);
  const [inView, setInView] = useState(false);
  const [ready, setReady] = useState(false);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { rootMargin: "160px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const autoplay = playing && !reducedMotion && inView;
  useEffect(() => {
    if (!autoplay) return;
    const id = window.setTimeout(() => setStep((s) => (s + 1) % STEPS.length), AUTOPLAY_MS);
    return () => window.clearTimeout(id);
  }, [autoplay, step]);

  const go = (next: number) => {
    setPlaying(false);
    setStep((next + STEPS.length) % STEPS.length);
  };

  const live = supported && !broken;
  const current = STEPS[step];
  const where = TARGETS[target];

  return (
    <div ref={containerRef} className="grid gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
      {/* Stage */}
      <div className="surface relative isolate self-start overflow-hidden rounded-3xl [overflow-anchor:none]">
        <div
          data-testid="pipeline-stage"
          data-mode={live && ready ? "webgl" : "static"}
          className="relative aspect-[4/3] w-full sm:aspect-[16/11]"
        >
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_35%,rgba(213,180,255,0.16),transparent_62%)]" />
          {(!live || !ready) && (
            <div className="absolute inset-0 flex items-center justify-center p-8">
              <div className="relative w-full max-w-md overflow-hidden rounded-xl border border-border">
                <Image src="/gameplay/after-midnight.webp" alt="" width={960} height={540} className="h-auto w-full" priority={false} />
                <span className="absolute top-3 left-3 rounded-full bg-black/60 px-2.5 py-1 font-mono text-[11px] text-white">
                  {current.label}
                </span>
              </div>
            </div>
          )}
          {live && (
            <div className={cn("absolute inset-0 transition-opacity duration-700", ready ? "opacity-100" : "opacity-0")}>
              <SceneBoundary onError={() => setBroken(true)}>
                <PipelineScene
                  step={step}
                  target={target}
                  output={output}
                  reducedMotion={reducedMotion}
                  paused={!inView}
                  onTarget={setTarget}
                  onReady={() => setReady(true)}
                />
              </SceneBoundary>
            </div>
          )}
        </div>

        {/* Stage controls */}
        <div className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3 sm:px-5">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => go(step - 1)}
              aria-label="Previous step"
              className="inline-flex size-9 items-center justify-center rounded-full border border-border text-muted-foreground transition hover:text-foreground"
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              aria-label={playing ? "Pause walkthrough" : "Play walkthrough"}
              disabled={reducedMotion}
              className="inline-flex size-9 items-center justify-center rounded-full border border-border text-muted-foreground transition hover:text-foreground disabled:opacity-40"
            >
              {playing && !reducedMotion ? <Pause className="size-4" /> : <Play className="size-4" />}
            </button>
            <button
              type="button"
              onClick={() => go(step + 1)}
              aria-label="Next step"
              className="inline-flex size-9 items-center justify-center rounded-full border border-border text-muted-foreground transition hover:text-foreground"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
          <div className="flex flex-1 items-center gap-1.5" aria-hidden>
            {STEPS.map((s, i) => (
              <span key={s.label} className="h-1 flex-1 overflow-hidden rounded-full bg-border">
                <span
                  className={cn("block h-full rounded-full bg-primary", i < step ? "w-full" : i === step ? "w-full" : "w-0", i === step && autoplay && "pipeline-progress")}
                  style={i === step && autoplay ? { animationDuration: `${AUTOPLAY_MS}ms` } : undefined}
                />
              </span>
            ))}
          </div>
          <p className="font-mono text-[11px] tracking-[0.08em] text-muted-foreground uppercase">
            {step + 1} / {STEPS.length}
          </p>
        </div>
      </div>

      {/* Panel */}
      <div className="flex flex-col gap-4">
        <ol className="surface flex flex-col gap-1 rounded-3xl p-2" aria-label="Pipeline steps">
          {STEPS.map((s, i) => (
            <li key={s.label}>
              <button
                type="button"
                onClick={() => go(i)}
                aria-current={i === step ? "step" : undefined}
                className={cn(
                  "flex w-full items-start gap-3 rounded-2xl px-3.5 py-3 text-left transition",
                  i === step ? "bg-accent" : "hover:bg-secondary",
                )}
              >
                <span
                  className={cn(
                    "mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full font-mono text-[11px]",
                    i === step ? "bg-primary text-primary-foreground" : "border border-border text-muted-foreground",
                  )}
                >
                  {i + 1}
                </span>
                <span className="min-w-0">
                  <span className={cn("block text-sm font-medium", i === step ? "text-foreground" : "text-muted-foreground")}>
                    {s.label}
                  </span>
                  {i === step && <span className="mt-1 block text-sm leading-relaxed text-muted-foreground">{s.body}</span>}
                </span>
              </button>
            </li>
          ))}
        </ol>
        <p className="sr-only" aria-live="polite">
          Step {step + 1} of {STEPS.length}: {current.title}
        </p>

        <div className="surface rounded-3xl p-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-medium text-foreground">Where it renders</p>
            <div role="radiogroup" aria-label="Render location" className="flex rounded-full border border-border p-0.5">
              {(Object.keys(TARGETS) as Target[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={target === key}
                  onClick={() => setTarget(key)}
                  className={cn(
                    "rounded-full px-3 py-1.5 text-xs font-medium transition",
                    target === key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {key === "local" ? "Your GPU" : "Cloud GPU"}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-3 flex items-center gap-2 text-sm font-medium text-foreground">
            <where.icon className="size-4 text-primary" aria-hidden />
            {where.title}
          </div>
          <ul className="mt-2 flex flex-col gap-1.5 text-sm text-muted-foreground">
            {where.points.map((point) => (
              <li key={point} className="flex gap-2">
                <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-primary" />
                {point}
              </li>
            ))}
          </ul>

          <div className="mt-4 flex items-center justify-between gap-3 border-t border-border pt-4">
            <p className="text-sm font-medium text-foreground">Output size</p>
            <div role="radiogroup" aria-label="Output size" className="flex rounded-full border border-border p-0.5">
              {OUTPUTS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  role="radio"
                  aria-checked={output === o.value}
                  onClick={() => {
                    setOutput(o.value);
                    setPlaying(false);
                    setStep(3);
                  }}
                  className={cn(
                    "rounded-full px-3 py-1.5 text-xs font-medium transition",
                    output === o.value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        <p className="px-1 text-xs leading-relaxed text-muted-foreground">
          Drag the scene to look around. Click a device in the scene to switch where the clip renders.
        </p>
      </div>
    </div>
  );
}
