import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  Bot,
  Check,
  Cloud,
  Cpu,
  Expand,
  Film,
  LayoutDashboard,
  Minus,
  MonitorPlay,
  Wallet,
} from "lucide-react";
import { Reveal } from "@/components/layout/reveal";
import { PageHero, SectionHeader } from "@/components/layout/section";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { FREE_CLIP_SECONDS, UPLOAD_LIMITS } from "@/lib/config/limits";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Ecosystem",
  description:
    "Gameplay Studio, hybrid GPU rendering and Model Lab are live. $FORGE, the last piece of the FORGE ecosystem, is launching soon.",
};

type Tone = React.ComponentProps<typeof StatusPill>["tone"];

/* What is live today — every item below exists in the product (Gameplay Studio, browser + cloud GPU rendering,
   verified exports, Dashboard, Model Lab, wallet holder access). Only the token itself is not launched. */
const LIVE_TODAY: {
  icon: typeof Film;
  title: string;
  body: string;
  status: string;
  tone: Tone;
  wide?: boolean;
  /** Spans the whole last row (the one item that waits on the token). */
  full?: boolean;
}[] = [
  {
    icon: Film,
    title: "Gameplay Studio",
    body: "AI frame interpolation doubles a 30 FPS capture to an exact 60 FPS, with the source audio kept. Drop in a clip, render, compare and download.",
    status: "Live",
    tone: "green",
    wide: true,
  },
  {
    icon: Expand,
    title: "GPU upscale to 4K",
    body: "720p and 1080p captures export at the original size, 2560 × 1440 or 3840 × 2160 in the same render.",
    status: "Live",
    tone: "green",
  },
  {
    icon: Cpu,
    title: "Hybrid GPU rendering",
    body: `Render free on your own graphics card in Chrome or Edge, up to ${UPLOAD_LIMITS.maxDurationSeconds} seconds, without the clip leaving your device. Or send it to FORGE cloud GPU workers.`,
    status: "Live",
    tone: "green",
  },
  {
    icon: BadgeCheck,
    title: "Verified exports",
    body: "Every export is checked for frame count, timing, dimensions and audio before it can be downloaded.",
    status: "Live",
    tone: "green",
  },
  {
    icon: LayoutDashboard,
    title: "Dashboard",
    body: "Follow cloud jobs as they move through the queue, cancel them, compare results and download while files are kept.",
    status: "Live",
    tone: "green",
  },
  {
    icon: Bot,
    title: "Model Lab",
    body: "A live 3D world of AI agents that refine, train, evaluate and upscale, with real worker status from the backend.",
    status: "Live",
    tone: "green",
  },
  {
    icon: Wallet,
    title: "Holder access",
    body: `Wallet signature plus a read-only balance check unlocks cloud exports longer than ${FREE_CLIP_SECONDS} seconds. Built and tested; it switches on with $FORGE.`,
    status: "Ready at launch",
    tone: "amber",
    full: true,
  },
];

const UTILITY: { title: string; body: string; status: string; tone: Tone }[] = [
  {
    title: "Longer clip exports",
    body: `Holders with the minimum balance export cloud clips longer than ${FREE_CLIP_SECONDS} seconds. This is already built into Gameplay Studio.`,
    status: "Ready at launch",
    tone: "amber",
  },
  {
    title: "Premium ecosystem features",
    body: "Access to eligible premium features across FORGE products as they ship.",
    status: "Planned",
    tone: "neutral",
  },
  {
    title: "Settling GPU work",
    body: "A shared unit for paying for cloud GPU rendering and, later, approved third-party GPU capacity.",
    status: "Planned",
    tone: "neutral",
  },
  {
    title: "Creator workflows",
    body: "Rewarding creators who publish enhancement recipes for specific kinds of gameplay footage.",
    status: "Exploring",
    tone: "neutral",
  },
];

const CLEAR = [
  "No token has been issued yet, and there is no sale, presale or airdrop running.",
  "The official contract address will only be published on the FORGE website and official X account. Ignore anything else.",
  "There is no price, supply or market data, because the token does not exist yet.",
  "$FORGE is not an investment product. We make no promise of appreciation or returns.",
] as const;

const PHASES: { label: string; title: string; body: string; status: string; tone: Tone }[] = [
  {
    label: "Phase 1",
    title: "Product foundation",
    body: "Gameplay Studio, the design system and the backend contracts.",
    status: "Done",
    tone: "green",
  },
  {
    label: "Phase 2",
    title: "GPU enhancement backend",
    body: "Cloud GPU workers for AI frame interpolation and 4K upscaling, with verified exports.",
    status: "Done",
    tone: "green",
  },
  {
    label: "Phase 3",
    title: "Hybrid GPU and holder access",
    body: "Rendering on your own GPU in the browser, Model Lab, and wallet-based holder access.",
    status: "Done",
    tone: "green",
  },
  {
    label: "Phase 4",
    title: "$FORGE launch",
    body: "The token goes live and holder access switches on, subject to legal and regulatory review.",
    status: "Next",
    tone: "amber",
  },
  {
    label: "Later",
    title: "Ecosystem expansion",
    body: "Media-processing APIs, image restoration, a workflow marketplace and community GPU capacity.",
    status: "Exploring",
    tone: "neutral",
  },
];

/** Small labelled node used in the "how it fits together" diagram. */
function Node({ icon: Icon, title, detail, accent }: { icon: typeof Film; title: string; detail: string; accent?: boolean }) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-2xl border bg-background px-4 py-3.5",
        accent ? "border-primary/45 shadow-[0_0_32px_rgb(213_180_255/0.14)]" : "border-border",
      )}
    >
      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border-tint bg-card text-primary">
        <Icon className="size-[1.15rem]" />
      </span>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        <p className="text-xs leading-relaxed text-muted-foreground">{detail}</p>
      </div>
    </div>
  );
}

function Connector() {
  return (
    <div aria-hidden className="flex items-center justify-center py-1 lg:py-0">
      <span className="h-8 w-px bg-gradient-to-b from-primary/60 to-cyan/40 lg:h-px lg:w-10 lg:bg-gradient-to-r" />
    </div>
  );
}

export default function EcosystemPage() {
  return (
    <>
      <PageHero
        eyebrow="Ecosystem"
        title="One ecosystem for GTA VI creators."
        description="Gameplay Studio, hybrid GPU rendering and Model Lab are live today. $FORGE is the last piece, and everything it connects to is already built."
      >
        <div className="flex flex-wrap gap-2">
          <StatusPill tone="green" dot>
            Gameplay Studio · Live
          </StatusPill>
          <StatusPill tone="green" dot>
            Hybrid GPU · Live
          </StatusPill>
          <StatusPill tone="amber" dot>
            $FORGE · Launching soon
          </StatusPill>
        </div>
      </PageHero>

      {/* Live today */}
      <section aria-labelledby="live-heading" className="container-page">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 id="live-heading" className="text-2xl font-semibold tracking-[-0.02em] text-foreground sm:text-3xl">
            Live today
          </h2>
          <p className="text-sm text-muted-foreground">Everything except the token launch.</p>
        </div>
        <ul className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {LIVE_TODAY.map((item, index) => (
            <Reveal
              as="li"
              key={item.title}
              delay={(index % 3) * 0.06}
              className={cn(
                "surface group/live relative flex flex-col overflow-hidden p-6 transition-[border-color,transform] duration-300 hover:-translate-y-0.5 hover:border-primary/35",
                item.wide && "sm:col-span-2 lg:row-span-2",
                item.full && "border-dashed sm:col-span-2 lg:col-span-3",
              )}
            >
              {item.wide && (
                <div className="relative -mx-6 -mt-6 mb-6 aspect-[16/8] overflow-hidden border-b border-border-tint">
                  <Image
                    src="/gameplay/after-midnight.webp"
                    alt="A GTA-style night street rendered at 60 FPS in Gameplay Studio"
                    fill
                    sizes="(min-width: 1024px) 66vw, 100vw"
                    className="object-cover transition-transform duration-700 group-hover/live:scale-[1.03]"
                  />
                  <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-card via-card/10 to-transparent" />
                  <span className="absolute bottom-4 left-5 rounded-full bg-black/55 px-3 py-1 font-mono text-[0.68rem] tracking-[0.12em] text-white uppercase backdrop-blur-sm">
                    30 FPS → 60 FPS · up to 4K
                  </span>
                </div>
              )}
              <div className="flex items-start justify-between gap-3">
                <span
                  aria-hidden
                  className="flex size-11 items-center justify-center rounded-xl border border-border-tint bg-background text-primary"
                >
                  <item.icon className="size-5" />
                </span>
                <StatusPill tone={item.tone} dot={item.tone === "green"}>
                  {item.status}
                </StatusPill>
              </div>
              <h3 className={cn("mt-5 font-semibold text-foreground", item.wide ? "text-xl" : "text-base")}>{item.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
              {item.wide && (
                <div className="mt-auto pt-6">
                  <Button asChild size="sm">
                    <Link href="/studio">
                      Open Gameplay Studio
                      <ArrowRight />
                    </Link>
                  </Button>
                </div>
              )}
            </Reveal>
          ))}
        </ul>
      </section>

      {/* How it fits together */}
      <section className="container-page py-20 sm:py-24">
        <SectionHeader
          eyebrow="How it fits together"
          title="From your capture to a verified 60 FPS export"
          description="Gameplay Studio sends every clip down one pipeline. You choose where it renders; Model Lab and $FORGE sit around it."
        />
        <Reveal className="mt-12 rounded-3xl border border-border-tint bg-card p-6 sm:p-8">
          <div className="grid items-center gap-2 lg:grid-cols-[1fr_auto_1.15fr_auto_1fr] lg:gap-0">
            <Node icon={MonitorPlay} title="Gameplay Studio" detail="Checks your capture in the browser" />
            <Connector />
            <div className="flex flex-col gap-3 rounded-2xl border border-dashed border-border-tint p-3">
              <p className="px-1 font-mono text-[0.68rem] tracking-[0.12em] text-muted-foreground uppercase">You choose where it renders</p>
              <Node icon={Cpu} title="Your GPU" detail="In the browser · free · clip stays local" accent />
              <Node icon={Cloud} title="FORGE cloud GPU" detail="NVIDIA workers · queue + Dashboard" accent />
            </div>
            <Connector />
            <Node icon={BadgeCheck} title="Verified export" detail="60 FPS MP4 up to 4K, audio kept" />
          </div>
          <div className="mt-6 grid gap-3 border-t border-border pt-6 sm:grid-cols-2">
            <div className="flex items-start gap-3 rounded-2xl border border-border bg-background px-4 py-3.5">
              <Bot aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
              <div>
                <p className="text-sm font-semibold text-foreground">Model Lab</p>
                <p className="text-xs leading-relaxed text-muted-foreground">Agents refine frames, train and evaluate, so the renders keep getting better.</p>
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-2xl border border-border bg-background px-4 py-3.5">
              <Wallet aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-foreground">$FORGE</p>
                  <StatusPill tone="amber">Launching soon</StatusPill>
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">Holder access for longer exports and, later, settling GPU work.</p>
              </div>
            </div>
          </div>
        </Reveal>
      </section>

      {/* $FORGE */}
      <section className="border-y border-border-tint bg-card">
        <div className="container-page py-20 sm:py-24">
          <div className="grid gap-12 lg:grid-cols-[0.95fr_1.05fr] lg:gap-16">
            <div>
              <StatusPill tone="amber" dot>
                Launching soon
              </StatusPill>
              <h2 className="mt-4 text-3xl leading-[1.12] font-semibold tracking-[-0.03em] text-foreground sm:text-[2.5rem]">
                $FORGE, the last piece
              </h2>
              <p className="mt-4 text-base leading-relaxed text-muted-foreground sm:text-lg">
                $FORGE is the utility token for FORGE products. The product it plugs into is finished:
                holder access is built into Gameplay Studio and switches on the day the token launches.
              </p>

              <div className="mt-8 rounded-2xl border border-border-tint bg-background p-6">
                <h3 className="text-sm font-semibold text-foreground">To be clear before launch</h3>
                <ul className="mt-4 flex flex-col gap-3">
                  {CLEAR.map((item) => (
                    <li key={item} className="flex gap-3 text-sm leading-relaxed text-foreground">
                      <Minus aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Utility</h3>
              <ol className="mt-4 flex flex-col">
                {UTILITY.map((item, index) => (
                  <Reveal
                    as="li"
                    key={item.title}
                    delay={index * 0.05}
                    className="flex gap-5 border-b border-border py-5 first:pt-0 last:border-b-0"
                  >
                    <span aria-hidden className="font-mono text-sm text-primary tabular-nums">
                      0{index + 1}
                    </span>
                    <div className="flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-base font-semibold text-foreground">{item.title}</h4>
                        <StatusPill tone={item.tone}>{item.status}</StatusPill>
                      </div>
                      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
                    </div>
                  </Reveal>
                ))}
              </ol>
            </div>
          </div>
        </div>
      </section>

      {/* Roadmap */}
      <section className="container-page py-20 sm:py-24">
        <SectionHeader
          eyebrow="Roadmap"
          title="Three phases done, one to go"
          description="The product came first. The token launch is the next step, and expansion follows once it is live."
        />
        <ol className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-5">
          {PHASES.map((phase, index) => (
            <Reveal
              as="li"
              key={phase.label}
              delay={index * 0.06}
              className={cn("surface relative flex flex-col p-6", phase.status === "Next" && "border-amber-300/40")}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="font-mono text-xs text-muted-foreground">{phase.label}</span>
                <StatusPill tone={phase.tone} dot={phase.status === "Next"}>
                  {phase.status === "Done" && <Check aria-hidden />}
                  {phase.status}
                </StatusPill>
              </div>
              <h3 className="mt-5 text-base font-semibold text-foreground">{phase.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{phase.body}</p>
            </Reveal>
          ))}
        </ol>

        <div className="mt-14 flex flex-col items-start justify-between gap-6 rounded-3xl border border-border-tint bg-card p-8 shadow-soft sm:flex-row sm:items-center">
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-foreground">Try what is live</h2>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Render a gameplay clip at 60 FPS on your own GPU or in the cloud.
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
              <Link href="/technology">See the technology</Link>
            </Button>
          </div>
        </div>
      </section>
    </>
  );
}
