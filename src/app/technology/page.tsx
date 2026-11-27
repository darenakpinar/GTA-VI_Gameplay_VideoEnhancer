import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, AudioLines, BadgeCheck, Cloud, Cpu, Gauge, Layers, Scissors, ShieldCheck } from "lucide-react";
import { Reveal } from "@/components/layout/reveal";
import { PageHero, SectionHeader } from "@/components/layout/section";
import { GameplayShowcase } from "@/components/studio/gameplay-showcase";
import { PipelineDemo } from "@/components/technology/pipeline-demo";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { UPLOAD_LIMITS } from "@/lib/config/limits";

export const metadata: Metadata = {
  title: "Technology",
  description:
    "An interactive walkthrough of the FORGE pipeline: AI frame interpolation from 30 to 60 FPS, GPU upscaling to 4K and verified exports, rendered on your GPU or on FORGE cloud GPU workers.",
};

const maxSizeMb = UPLOAD_LIMITS.maxFileSizeBytes / (1024 * 1024);

/* Every number here is enforced in the product (src/lib/config/limits.ts, the browser renderer and the cloud worker). */
const SPECS = [
  { value: "30 → 60", unit: "FPS", label: "29.97 FPS sources export at 59.94" },
  { value: "4K", unit: "max", label: "Original, 2560 × 1440 or 3840 × 2160" },
  { value: `${UPLOAD_LIMITS.maxDurationSeconds}s`, unit: "per clip", label: `Up to ${maxSizeMb} MB · MP4, MOV, MKV, WebM` },
  { value: "4", unit: "checks", label: "Frames, timing, dimensions, audio" },
];

const DETAILS = [
  {
    icon: Layers,
    title: "One pass, two jobs",
    body: "Interpolation and upscaling run in the same GPU render, so a 4K 60 FPS export never needs a second trip.",
  },
  {
    icon: Scissors,
    title: "Scene cuts are held",
    body: "When the picture changes completely between two frames, the pipeline holds the frame instead of morphing one shot into the next.",
  },
  {
    icon: Gauge,
    title: "Exact frame timing",
    body: "The new frame lands exactly halfway between its neighbours. NTSC captures stay NTSC, so editors and platforms read the timing correctly.",
  },
  {
    icon: AudioLines,
    title: "Source audio kept",
    body: "The original audio track is carried into the export untouched and checked in the finished export.",
  },
  {
    icon: ShieldCheck,
    title: "Private by default",
    body: "On your GPU, the clip is decoded, rendered and encoded inside the browser tab. Nothing is uploaded.",
  },
  {
    icon: BadgeCheck,
    title: "Verified, or not offered",
    body: "An export that fails a frame-count, timing, dimension or audio check is never offered for download.",
  },
];

const PATHS = [
  {
    icon: Cpu,
    title: "Your GPU",
    tag: "Free",
    body: `Desktop Chrome or Edge renders the full pipeline through WebGPU on your own graphics card. Clips up to ${UPLOAD_LIMITS.maxDurationSeconds} seconds render free, and a render effort slider lets you keep your machine responsive while it works. The first run downloads the model once; later runs start straight away.`,
  },
  {
    icon: Cloud,
    title: "FORGE cloud GPU",
    tag: "Any device",
    body: "Dedicated NVIDIA workers run the same interpolation and upscaling. Jobs queue, report their progress, and land in your Dashboard to compare and download. Phones and laptops without a capable GPU use this path.",
  },
];

export default function TechnologyPage() {
  return (
    <>
      <PageHero
        eyebrow="Technology"
        title="See every frame being made."
        description="Gameplay Studio doubles your frame rate with AI frame interpolation, upscales on the GPU to 4K and verifies the result. Step through the pipeline below, exactly as it runs on your clip."
      >
        <div className="flex flex-wrap gap-2">
          <StatusPill tone="green" dot>Live in Gameplay Studio</StatusPill>
          <StatusPill tone="cyan">Your GPU or cloud GPU</StatusPill>
        </div>
      </PageHero>

      <section aria-labelledby="pipeline-title" className="container-page pb-16 sm:pb-20">
        <h2 id="pipeline-title" className="sr-only">Interactive pipeline walkthrough</h2>
        <PipelineDemo />
      </section>

      <section aria-label="Key numbers" className="border-y border-border bg-card/40">
        <dl className="container-page grid grid-cols-2 gap-px py-10 lg:grid-cols-4">
          {SPECS.map((spec, i) => (
            <Reveal key={spec.label} delay={i * 0.05} className="px-2 py-3 sm:px-4">
              <dt className="sr-only">{spec.label}</dt>
              <dd>
                <span className="text-3xl font-semibold tracking-[-0.03em] text-foreground sm:text-4xl">{spec.value}</span>
                <span className="ml-2 font-mono text-xs tracking-[0.08em] text-primary uppercase">{spec.unit}</span>
                <span className="mt-1.5 block text-sm text-muted-foreground">{spec.label}</span>
              </dd>
            </Reveal>
          ))}
        </dl>
      </section>

      <section className="container-page py-16 sm:py-20" aria-labelledby="paths-title">
        <SectionHeader
          eyebrow="Hybrid GPU"
          title={<span id="paths-title">One pipeline, two places to run it</span>}
          description="Both paths produce the same verified export. Studio picks the best default for your device, and you can switch before every render."
        />
        <div className="mt-10 grid gap-4 md:grid-cols-2">
          {PATHS.map((path, i) => (
            <Reveal key={path.title} delay={i * 0.06} className="surface rounded-3xl p-6 sm:p-7">
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex size-11 items-center justify-center rounded-2xl bg-accent text-primary">
                  <path.icon className="size-5" aria-hidden />
                </span>
                <StatusPill tone="green">{path.tag}</StatusPill>
              </div>
              <h3 className="mt-5 text-lg font-semibold text-foreground">{path.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{path.body}</p>
            </Reveal>
          ))}
        </div>
      </section>

      <section className="container-page pb-16 sm:pb-20" aria-labelledby="details-title">
        <SectionHeader
          eyebrow="Under the hood"
          title={<span id="details-title">Details that keep gameplay looking right</span>}
        />
        <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {DETAILS.map((detail, i) => (
            <Reveal as="li" key={detail.title} delay={i * 0.04} className="surface rounded-2xl p-5">
              <detail.icon className="size-5 text-primary" aria-hidden />
              <h3 className="mt-4 text-base font-semibold text-foreground">{detail.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{detail.body}</p>
            </Reveal>
          ))}
        </ul>
      </section>

      <section className="container-page pb-16 sm:pb-20" aria-labelledby="compare-title">
        <SectionHeader
          eyebrow="Compare"
          title={<span id="compare-title">Drag to compare</span>}
          description="Move the divider across a gameplay reference to see the difference in motion and detail."
        />
        <GameplayShowcase />
      </section>

      <section className="container-page pb-20">
        <div className="flex flex-col items-start justify-between gap-6 rounded-3xl border border-border-tint bg-card p-8 shadow-soft sm:flex-row sm:items-center">
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-foreground">Run it on your own clip</h2>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Drop in a 30 FPS capture and get a verified 60 FPS export, up to 4K.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link href="/studio">
                Open Gameplay Studio
                <ArrowRight />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/ecosystem">View the ecosystem</Link>
            </Button>
          </div>
        </div>
      </section>
    </>
  );
}
