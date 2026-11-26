import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  Check,
  CircleDashed,
  Code,
  Film,
  Image as ImageIcon,
  Minus,
  Server,
  Store,
  Users,
  Workflow,
} from "lucide-react";
import { Reveal } from "@/components/layout/reveal";
import { PageHero, SectionHeader } from "@/components/layout/section";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { FREE_CLIP_SECONDS } from "@/lib/config/limits";
import { API_BASE_URL } from "@/lib/config/site";

export const metadata: Metadata = {
  title: "Ecosystem",
  description:
    "The FORGE roadmap: ClipRescue today, further AI media products later, and a planned $FORGE token to support them.",
};

type Tone = React.ComponentProps<typeof StatusPill>["tone"];

const VISION: { icon: typeof Film; title: string; body: string; status: string; tone: Tone }[] = [
  {
    icon: Film,
    title: "AI video enhancement",
    body: "ClipRescue: upscaling, denoising, artifact reduction and detail restoration for short clips.",
    status: "In development",
    tone: "blue",
  },
  {
    icon: ImageIcon,
    title: "AI image restoration",
    body: "Applying the same restoration approach to still images.",
    status: "Exploring",
    tone: "neutral",
  },
  {
    icon: Code,
    title: "Media-processing APIs",
    body: "Programmatic access so other products can submit enhancement jobs.",
    status: "Planned",
    tone: "cyan",
  },
  {
    icon: Workflow,
    title: "Creator-made workflows",
    body: "Reusable enhancement recipes tuned by creators for specific kinds of footage.",
    status: "Exploring",
    tone: "neutral",
  },
  {
    icon: Store,
    title: "Enhancement marketplace",
    body: "A place to publish and discover enhancement tools and workflows.",
    status: "Exploring",
    tone: "neutral",
  },
  {
    icon: Server,
    title: "Additional GPU infrastructure",
    body: "More dedicated capacity as demand grows beyond the first two servers.",
    status: "Planned",
    tone: "cyan",
  },
  {
    icon: Users,
    title: "Community GPU workers",
    body: "Potentially allowing vetted third-party operators to contribute processing capacity.",
    status: "Under consideration",
    tone: "neutral",
  },
];

const UTILITY = [
  {
    title: "Longer clip exports",
    body: `A verified wallet holding the minimum FORGE balance qualifies for exports longer than ${FREE_CLIP_SECONDS} seconds.`,
  },
  {
    title: "Premium ecosystem features",
    body: "Access to eligible premium features across FORGE products.",
  },
  {
    title: "Paying creators",
    body: "Compensating creators for specialised enhancement workflows.",
  },
  {
    title: "Supporting a marketplace",
    body: "A shared unit of account for a future marketplace of enhancement tools.",
  },
  {
    title: "Settling GPU work",
    body: "Settling approved processing work if third-party GPU operators are introduced.",
  },
] as const;

const NOT_TODAY = [
  "No token has been issued, and there is no sale, presale or airdrop.",
  "Holder access uses a wallet signature and a read-only balance check.",
  "There is no price, supply, market cap or holder data, because none exists.",
  "$FORGE is not an investment product. We make no promise of appreciation or returns.",
] as const;

/** True when a processing backend is configured; false in demo mode. Known at build time. */
const LIVE = API_BASE_URL !== null;

const TODAY = LIVE
  ? ([
      "ClipRescue Studio with upload, server-side validation and metadata inspection",
      "Standard Enhancement: conventional FFmpeg noise reduction and 2× scaling (not AI)",
      "A job queue with real status, cancellation and verified outputs",
      "A before/after comparison player for your own original and result",
      "A dashboard of your jobs, with downloads while files are kept",
    ] as const)
  : ([
      "ClipRescue Studio with local upload, validation and metadata inspection",
      "Enhancement presets and output-size calculation",
      "A simulated, clearly labeled processing walkthrough",
      "A before/after comparison player with an illustrative sample",
      "A dashboard of your local demo runs",
    ] as const);

const LATER = [
  "Real AI enhancement on dedicated GPU servers",
  "Wallet-based holder access for longer exports",
  "A public API for media processing",
  "Additional products beyond video",
  "$FORGE and any token-based functionality",
] as const;

const PHASES = [
  {
    label: "Phase 1",
    title: "Product foundation",
    body: "The ClipRescue interface, design system and backend contracts, running in demo mode.",
    status: LIVE ? "Done" : "Current",
    tone: (LIVE ? "green" : "blue") as Tone,
  },
  {
    label: "Phase 2",
    title: "GPU enhancement backend",
    body: LIVE
      ? "The processing backend is connected: uploads, a job queue and conventional FFmpeg processing work today. Restoration models on FORGE-owned GPU servers are the remaining step."
      : "Restoration models running on FORGE-owned GPU servers, connected to the Studio.",
    status: LIVE ? "In progress" : "Next",
    tone: "cyan" as Tone,
  },
  {
    label: "Phase 3",
    title: "Accounts, pricing and API",
    body: "Wallet verification for longer exports and programmatic access.",
    status: "Planned",
    tone: "neutral" as Tone,
  },
  {
    label: "Later",
    title: "Ecosystem and $FORGE",
    body: "Further products and token design, subject to legal and regulatory review.",
    status: "Planned",
    tone: "neutral" as Tone,
  },
];

export default function EcosystemPage() {
  return (
    <>
      <PageHero
        eyebrow="Ecosystem"
        title="A technology ecosystem that starts with one product."
        description="FORGE is the parent brand. ClipRescue is its first product. $FORGE is a planned token intended to support the products that follow."
      >
        <div className="flex flex-wrap gap-2">
          <StatusPill tone="blue" dot>
            ClipRescue · Phase 1 preview
          </StatusPill>
          <StatusPill tone="amber" dot>
            $FORGE · Planned / Coming soon
          </StatusPill>
        </div>
      </PageHero>

      {/* Today vs later */}
      <section aria-labelledby="status-heading" className="container-page">
        <h2 id="status-heading" className="sr-only">
          What exists today and what is planned
        </h2>
        <div className="grid gap-5 md:grid-cols-2">
          <Reveal className="surface p-7">
            <StatusPill tone="green" dot>
              Available today
            </StatusPill>
            <ul className="mt-5 flex flex-col gap-3">
              {TODAY.map((item) => (
                <li key={item} className="flex gap-3 text-sm leading-relaxed text-foreground">
                  <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
                  {item}
                </li>
              ))}
            </ul>
          </Reveal>
          <Reveal delay={0.08} className="surface p-7">
            <StatusPill tone="neutral" dot>
              Not built yet
            </StatusPill>
            <ul className="mt-5 flex flex-col gap-3">
              {LATER.map((item) => (
                <li key={item} className="flex gap-3 text-sm leading-relaxed text-foreground">
                  <CircleDashed aria-hidden className="mt-0.5 size-4 shrink-0 text-slate-400" />
                  {item}
                </li>
              ))}
            </ul>
          </Reveal>
        </div>
      </section>

      {/* Long-term vision */}
      <section className="container-page py-20 sm:py-24">
        <SectionHeader
          eyebrow="Long-term vision"
          title="Where FORGE may expand"
          description="These are directions we are considering, not commitments. Each one depends on ClipRescue working well first."
        />
        <ul className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {VISION.map((item, index) => (
            <Reveal as="li" key={item.title} delay={(index % 3) * 0.06} className="surface flex flex-col p-6">
              <div className="flex items-start justify-between gap-3">
                <span
                  aria-hidden
                  className="flex size-11 items-center justify-center rounded-xl border border-border-tint bg-background text-primary"
                >
                  <item.icon className="size-5" />
                </span>
                <StatusPill tone={item.tone}>{item.status}</StatusPill>
              </div>
              <h3 className="mt-5 text-base font-semibold text-foreground">{item.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
            </Reveal>
          ))}
        </ul>
      </section>

      {/* $FORGE */}
      <section className="border-y border-border-tint bg-card">
        <div className="container-page py-20 sm:py-24">
          <div className="grid gap-12 lg:grid-cols-[0.95fr_1.05fr] lg:gap-16">
            <div>
              <StatusPill tone="amber" dot>
                Planned / Coming soon
              </StatusPill>
              <h2 className="mt-4 text-3xl leading-[1.12] font-semibold tracking-[-0.03em] text-foreground sm:text-[2.5rem]">
                $FORGE, the planned ecosystem token
              </h2>
              <p className="mt-4 text-base leading-relaxed text-muted-foreground sm:text-lg">
                $FORGE is intended as a utility token for FORGE products. It does not exist yet. The
                uses listed here are proposals that may change or be dropped as the design, and the
                rules that apply to it, become clearer.
              </p>

              <div className="mt-8 rounded-2xl border border-border-tint bg-background p-6">
                <h3 className="text-sm font-semibold text-foreground">To be clear about today</h3>
                <ul className="mt-4 flex flex-col gap-3">
                  {NOT_TODAY.map((item) => (
                    <li key={item} className="flex gap-3 text-sm leading-relaxed text-foreground">
                      <Minus aria-hidden className="mt-0.5 size-4 shrink-0 text-slate-400" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                Proposed utility
              </h3>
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
                        <StatusPill tone="neutral">Proposed</StatusPill>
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

      {/* Sequence */}
      <section className="container-page py-20 sm:py-24">
        <SectionHeader
          eyebrow="Sequence"
          title="Product first, ecosystem after"
          description="The order matters: each stage has to work before the next one begins. We are not publishing dates."
        />
        <ol className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {PHASES.map((phase, index) => (
            <Reveal as="li" key={phase.label} delay={index * 0.06} className="surface flex flex-col p-6">
              <div className="flex items-center justify-between gap-3">
                <span className="font-mono text-xs text-muted-foreground">{phase.label}</span>
                <StatusPill tone={phase.tone} dot={phase.status === "Current"}>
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
            <h2 className="text-xl font-semibold tracking-tight text-foreground">See what exists today</h2>
            <p className="mt-1.5 text-sm text-muted-foreground">
              {LIVE ? "The ClipRescue Studio is open, running Standard Enhancement." : "The ClipRescue Studio is open in demo mode."}
            </p>
          </div>
          <Button asChild size="lg">
            <Link href="/studio">
              Open the Studio
              <ArrowRight />
            </Link>
          </Button>
        </div>
      </section>
    </>
  );
}
