import Link from "next/link";
import {
  ArrowRight,
  ScanLine,
  Clapperboard,
  Cpu,
  Database,
  Download,
  Gamepad2,
  History,
  ListOrdered,
  MonitorSmartphone,
  Share2,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import { Reveal } from "@/components/layout/reveal";
import { API_BASE_URL } from "@/lib/config/site";
import { SectionHeader } from "@/components/layout/section";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { EcosystemSurface } from "./ecosystem-surface";
import { FeatureGlyph, type GlyphKind } from "./feature-glyph";

/* -------------------------------------------------------------------------- */
/* Features                                                                   */
/* -------------------------------------------------------------------------- */

const FEATURES: { glyph: GlyphKind; title: string; body: string }[] = [
  {
    glyph: "detail",
    title: "AI frame interpolation",
    body: "Builds a new in-between frame for every pair, doubling a 30 FPS capture to an exact 60 FPS (59.94 for 29.97).",
  },
  {
    glyph: "resolution",
    title: "GPU upscale to 4K",
    body: "Takes 720p and 1080p captures to 2560 × 1440 or 3840 × 2160 in the same render.",
  },
  {
    glyph: "denoise",
    title: "Hybrid GPU rendering",
    body: "Render on your own graphics card right in the browser, or send the clip to FORGE cloud GPU workers.",
  },
  {
    glyph: "artifacts",
    title: "Verified exports",
    body: "Every export is checked for frame count, timing, size and audio before it can be downloaded.",
  },
];

export function Features() {
  return (
    <section className="border-y border-border-tint bg-card">
      <div className="container-page py-20 sm:py-28">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <SectionHeader
            eyebrow="Capabilities"
            title="Smoother, sharper gameplay in one pass"
            description="What Gameplay Studio does to every export."
          />
          <StatusPill tone="green" dot>
            Live in Gameplay Studio
          </StatusPill>
        </div>

        <ul className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map((feature, index) => (
            <Reveal
              as="li"
              key={feature.title}
              delay={index * 0.07}
              ledge
              className="group/feature flex flex-col rounded-2xl border border-border-tint bg-background p-6 transition-[box-shadow,transform,border-color] duration-300 hover:-translate-y-1 hover:border-primary/30 hover:shadow-lift"
            >
              <FeatureGlyph kind={feature.glyph} className="-ml-3" />
              <h3 className="mt-4 text-base font-semibold text-foreground">{feature.title}</h3>
              <p className="mt-2 flex-1 text-sm leading-relaxed text-muted-foreground">{feature.body}</p>
              <p className="mt-5 font-mono text-[0.68rem] tracking-[0.1em] text-muted-foreground uppercase">
                Gameplay Studio
              </p>
            </Reveal>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* How it works                                                               */
/* -------------------------------------------------------------------------- */

/** True when a processing backend is configured; false in demo mode. Known at build time. */
const LIVE = API_BASE_URL !== null;

const STEPS = [
  {
    icon: Upload,
    title: "Drop in your capture",
    body: "A 720p or 1080p MP4 at 30 FPS, up to 30 seconds. It is checked in your browser before anything renders.",
    status: "Works today",
    tone: "green",
  },
  {
    icon: SlidersHorizontal,
    title: "Choose GPU and output",
    body: "Render on your own GPU or in the cloud, at the original size, 1440p or 4K.",
    status: "Works today",
    tone: "green",
  },
  {
    icon: Download,
    title: "Render, compare, download",
    body: LIVE
      ? "AI interpolation renders the 60 FPS export. Compare it with your original side by side, then download the verified MP4."
      : "AI interpolation renders the 60 FPS export on your GPU. Compare it with your original, then download the verified MP4.",
    status: "Works today",
    tone: "green",
  },
] as const;

export function HowItWorks() {
  return (
    <section id="how-it-works" className="container-page scroll-mt-20 py-20 sm:py-28">
      <SectionHeader eyebrow="How it works" title="Three steps from 30 to 60 FPS" align="center" />

      <ol className="relative mt-14 grid gap-10 md:grid-cols-3 md:gap-6">
        <span
          aria-hidden
          className="absolute top-7 right-[16.66%] left-[16.66%] hidden h-px bg-gradient-to-r from-border-tint via-primary/40 to-border-tint md:block"
        />
        {STEPS.map((step, index) => (
          <Reveal ledge as="li" key={step.title} delay={index * 0.1} className="relative flex flex-col items-center text-center">
            <span className="relative flex size-14 items-center justify-center rounded-2xl border border-border-tint bg-card text-primary shadow-soft">
              <step.icon aria-hidden className="size-6" />
              <span className="absolute -top-2 -right-2 flex size-6 items-center justify-center rounded-full bg-graphite font-mono text-[0.7rem] font-medium text-white">
                {index + 1}
              </span>
            </span>
            <h3 className="mt-6 text-lg font-semibold tracking-tight text-foreground">{step.title}</h3>
            <p className="mt-2 max-w-xs text-sm leading-relaxed text-muted-foreground">{step.body}</p>
            <StatusPill tone={step.tone} className="mt-4">
              {step.status}
            </StatusPill>
          </Reveal>
        ))}
      </ol>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Use cases                                                                  */
/* -------------------------------------------------------------------------- */

const USE_CASES = [
  { icon: Gamepad2, title: "GTA VI captures", body: "Console and PC recordings locked at 30 FPS." },
  { icon: Clapperboard, title: "Highlights & montages", body: "Chases, stunts and set pieces that deserve smooth motion." },
  { icon: Share2, title: "Social clips", body: "Short posts for X, TikTok and YouTube Shorts." },
  { icon: MonitorSmartphone, title: "Creator B-roll", body: "Gameplay inserts for videos, streams and thumbnails." },
  { icon: History, title: "Replays", body: "Re-render favourite moments at 60 FPS and up to 4K." },
] as const;

export function UseCases() {
  return (
    <section className="container-page pb-20 sm:pb-28">
      <SectionHeader
        eyebrow="Who it is for"
        title="Made for gameplay creators"
        description="Gameplay Studio is built for short captures where every frame of motion counts."
      />
      <ul className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {USE_CASES.map((item, index) => (
          <Reveal ledge as="li" key={item.title} delay={index * 0.05} className="surface p-5">
            <item.icon aria-hidden className="size-5 text-primary" />
            <h3 className="mt-4 text-sm font-semibold text-foreground">{item.title}</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
          </Reveal>
        ))}
      </ul>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Technology                                                                 */
/* -------------------------------------------------------------------------- */

const PIPELINE = [
  { icon: MonitorSmartphone, title: "Gameplay Studio", detail: "Checks your capture in the browser" },
  { icon: Cpu, title: "Your GPU or cloud GPU", detail: "Hybrid rendering" },
  { icon: ScanLine, title: "AI interpolation + upscale", detail: "60 FPS, up to 4K" },
  { icon: ListOrdered, title: "Verification", detail: "Frames, timing, size, audio" },
  { icon: Database, title: "Your export", detail: "Download or Dashboard" },
] as const;

export function Technology() {
  return (
    <section id="technology" className="scroll-mt-20 border-y border-border-tint bg-card">
      <div className="container-page py-20 sm:py-28">
        <div className="grid gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
          <div>
            <SectionHeader
              eyebrow="Technology"
              title="One hybrid GPU pipeline for every frame"
              description="Every export follows the same path, whether it renders on your own graphics card or on FORGE cloud GPU workers."
            />
            <div className="mt-6 flex flex-col gap-4 text-sm leading-relaxed text-muted-foreground">
              <p>
                On your GPU, the clip never leaves your device: the browser runs the model and
                encodes the MP4 locally. In the cloud, a FORGE GPU worker renders the same export
                and Gameplay Studio shows which output sizes are available right now.
              </p>
              <p>
                The Technology page lets you step through the pipeline in 3D.
              </p>
            </div>
            <Button asChild variant="outline" className="mt-8">
              <Link href="/technology">
                Explore the technology
                <ArrowRight />
              </Link>
            </Button>
          </div>

          <Reveal ledge className="rounded-3xl border border-border-tint bg-background p-6 sm:p-8">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-foreground">Processing path</h3>
              <StatusPill tone="green" dot>Live</StatusPill>
            </div>

            <ol className="mt-6 flex flex-col">
              {PIPELINE.map((node, index) => (
                <li key={node.title} className="relative flex items-center gap-4 pb-4 last:pb-0">
                  {index < PIPELINE.length - 1 && (
                    <span aria-hidden className="absolute top-11 bottom-0 left-[1.3125rem] w-px bg-gradient-to-b from-primary/50 to-cyan/40" />
                  )}
                  <span
                    aria-hidden
                    className="relative flex size-[2.625rem] shrink-0 items-center justify-center rounded-xl border border-border-tint bg-card text-primary shadow-hairline"
                  >
                    <node.icon className="size-[1.125rem]" />
                  </span>
                  <div className="flex flex-1 flex-wrap items-baseline justify-between gap-x-4 rounded-xl border border-border bg-card px-4 py-2.5">
                    <span className="text-sm font-medium text-foreground">{node.title}</span>
                    <span className="font-mono text-xs text-muted-foreground">{node.detail}</span>
                  </div>
                </li>
              ))}
            </ol>

          </Reveal>
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Ecosystem introduction                                                     */
/* -------------------------------------------------------------------------- */

export function EcosystemIntro() {
  return (
    <section className="container-page py-20 sm:py-28">
      <Reveal ledge>
        <EcosystemSurface>
          <div className="relative grid gap-10 lg:grid-cols-[1.1fr_0.9fr] lg:items-center">
            <div>
              <p className="eyebrow">Ecosystem</p>
              <h2 className="mt-3 text-3xl leading-[1.12] font-semibold tracking-[-0.03em] text-foreground sm:text-[2.5rem]">
                How FORGE agents learn together
              </h2>
              <p className="mt-4 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
                In Model Lab, one agent cleans a batch of frames and passes it to a trainer.
                An evaluator checks the next model for flicker and sends difficult scenes back
                for another pass. Sharing prepared frames and retrying only the misses is how
                FORGE aims to cut GPU time and training costs.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-5">
                <Button asChild variant="outline">
                  <Link href="/model-lab">Explore Model Lab <ArrowRight /></Link>
                </Button>
                <Link className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" href="/ecosystem">Read the roadmap</Link>
              </div>
            </div>

            <ul className="flex flex-col gap-3">
              {[
                { icon: Database, name: "Dataset agents", detail: "Clean, deduplicate and share frame batches" },
                { icon: Cpu, name: "Training agents", detail: "Train model candidates on shared batches" },
                { icon: ScanLine, name: "Evaluation agents", detail: "Score the motion and return difficult frames" },
              ].map((item) => (
                <li
                  key={item.name}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-border bg-background px-4 py-3.5"
                >
                  <item.icon aria-hidden className="size-5 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1 basis-40">
                    <p className="text-sm font-semibold text-foreground">{item.name}</p>
                    <p className="text-xs text-muted-foreground">{item.detail}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </EcosystemSurface>
      </Reveal>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Closing call to action                                                     */
/* -------------------------------------------------------------------------- */

export function FinalCta() {
  return (
    <section className="container-page pb-24 sm:pb-32">
      <Reveal ledge className="relative overflow-hidden rounded-[2rem] bg-graphite px-8 py-14 text-center sm:px-12 sm:py-20">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_80%_at_50%_0%,rgb(37_99_235/0.5),transparent_70%)]"
        />
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan to-transparent" />
        <div className="relative mx-auto max-w-2xl">
          <h2 className="text-3xl leading-[1.1] font-semibold tracking-[-0.03em] text-white sm:text-5xl">
            Try the Studio with your own clip
          </h2>
          <p className="mx-auto mt-4 max-w-lg text-base leading-relaxed text-slate-300 sm:text-lg">
            {LIVE
              ? "Drop in a 30 FPS gameplay capture, choose your GPU or the cloud, and download a smooth 60 FPS export."
              : "Load a video, explore the settings and walk through the workflow. It runs in demo mode, entirely in your browser."}
          </p>
          <div className="mt-9 flex flex-col justify-center gap-3 sm:flex-row">
            <Button asChild size="lg" className="shadow-none">
              <Link href="/studio">
                Start Enhancing
                <ArrowRight />
              </Link>
            </Button>
            <Button
              asChild
              size="lg"
              variant="outline"
              className="border-white/20 bg-white/5 text-white shadow-none hover:border-white/40 hover:bg-white/10 hover:text-white"
            >
              <Link href="/pricing">View pricing plans</Link>
            </Button>
          </div>
        </div>
      </Reveal>
    </section>
  );
}
