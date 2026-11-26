import Link from "next/link";
import { GAMEPLAY_LINKS } from "@/lib/config/site";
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
  Network,
  Share2,
  SlidersHorizontal,
  Upload,
  VideoOff,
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
    glyph: "resolution",
    title: "AI Super Resolution",
    body: "Upscale low-resolution video to twice its size, reconstructing detail rather than stretching pixels.",
  },
  {
    glyph: "denoise",
    title: "Intelligent Denoising",
    body: "Reduce sensor grain and low-light noise while keeping motion and edges stable.",
  },
  {
    glyph: "artifacts",
    title: "Artifact Reduction",
    body: "Clean up the blocking, banding and smearing left behind by heavy compression.",
  },
  {
    glyph: "detail",
    title: "Detail Restoration",
    body: "Recover perceived clarity in textures, text and fine lines.",
  },
];

export function Features() {
  return (
    <section className="border-y border-border-tint bg-card">
      <div className="container-page py-20 sm:py-28">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <SectionHeader
            eyebrow="Capabilities"
            title="Four kinds of repair, one pass"
            description="The enhancement capabilities ClipRescue is designed around."
          />
          <StatusPill tone="amber" dot>
            In development · not yet functional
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
                Requires GPU backend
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
    title: "Upload your footage",
    body: "Drop in an MP4. It is validated and inspected in your browser before anything else happens.",
    status: "Works today",
    tone: "green",
  },
  {
    icon: SlidersHorizontal,
    title: "Choose your enhancement settings",
    body: "Pick a preset and see the exact output dimensions your clip will be scaled to.",
    status: "Works today",
    tone: "green",
  },
  {
    icon: Download,
    title: "Process and download your result",
    body: LIVE
      ? "Your clip is processed on the FORGE backend with conventional FFmpeg filters (AI restoration on GPU servers comes next), then compared side by side and downloaded."
      : "Your clip is enhanced on GPU servers, then compared side by side and downloaded.",
    status: LIVE ? "Works today · standard mode" : "Simulated in Phase 1",
    tone: LIVE ? "green" : "amber",
  },
] as const;

export function HowItWorks() {
  return (
    <section id="how-it-works" className="container-page scroll-mt-20 py-20 sm:py-28">
      <SectionHeader eyebrow="How it works" title="Three steps from rough to restored" align="center" />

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
  { icon: Gamepad2, title: "Gaming clips", body: "Captures and highlights recorded at low bitrates." },
  { icon: Share2, title: "Social media videos", body: "Clips that have been re-uploaded and recompressed." },
  { icon: Clapperboard, title: "Creator footage", body: "B-roll and inserts that fall short of the main camera." },
  { icon: History, title: "Old personal videos", body: "Family recordings from early phones and camcorders." },
  { icon: VideoOff, title: "Low-quality recordings", body: "Screen shares, webcams and dim, noisy rooms." },
] as const;

export function UseCases() {
  return (
    <section className="container-page pb-20 sm:pb-28">
      <SectionHeader
        eyebrow="Who it is for"
        title="Footage worth a second look"
        description="ClipRescue is aimed at short clips where the moment matters more than the camera that caught it."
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
  { icon: MonitorSmartphone, title: "Studio", detail: "Web client" },
  { icon: Network, title: "API gateway", detail: "Uploads and jobs" },
  { icon: ListOrdered, title: "Job queue", detail: "Ordering and retries" },
  { icon: Cpu, title: "GPU workers", detail: "Restoration models" },
  { icon: Database, title: "Object storage", detail: "Sources and results" },
] as const;

export function Technology() {
  return (
    <section id="technology" className="scroll-mt-20 border-y border-border-tint bg-card">
      <div className="container-page py-20 sm:py-28">
        <div className="grid gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
          <div>
            <SectionHeader
              eyebrow="Technology"
              title="Four edge servers for one frame pipeline"
              description="The FORGE edge cluster is a design for four dedicated AI servers. Each node takes on a different part of a gameplay export."
            />
            <div className="mt-6 flex flex-col gap-4 text-sm leading-relaxed text-muted-foreground">
              <p>
                Frame preparation feeds the interpolation worker. The scaling worker can then
                resize those frames before the export worker encodes the finished clip.
              </p>
              <p>
                This concept budgets 16 GB of GPU memory per worker. Open Studio to see which
                processing profiles currently have a qualified worker online.
              </p>
            </div>
            <Button asChild variant="outline" className="mt-8">
              <Link href={GAMEPLAY_LINKS.workspace}>
                See the workflow in the Studio
                <ArrowRight />
              </Link>
            </Button>
          </div>

          <Reveal ledge className="rounded-3xl border border-border-tint bg-background p-6 sm:p-8">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-foreground">Planned processing path</h3>
              <StatusPill tone="neutral">Planned architecture</StatusPill>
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

            <dl className="mt-6 grid gap-3 border-t border-border pt-6 sm:grid-cols-2">
              {["Frame preparation", "Interpolation", "Upscaling", "Export"].map((role, index) => (
                <div key={role} className="rounded-xl border border-border bg-card px-4 py-3">
                  <dt className="font-mono text-[0.68rem] tracking-[0.1em] text-primary uppercase">Edge AI server 0{index + 1}</dt>
                  <dd className="mt-1 text-sm font-medium text-foreground">{role}</dd>
                  <dd className="mt-1 text-xs text-muted-foreground">GeForce RTX 5090 · 32 GB GDDR7</dd>
                </div>
              ))}
            </dl>
            <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
              Proposed hardware configuration. Studio reports live availability separately.
            </p>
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
              ? "Upload a video, pick a preset and download the processed result. Standard Enhancement is conventional processing, not AI."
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
