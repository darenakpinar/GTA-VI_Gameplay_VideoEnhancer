import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Check, Clock, Cpu, Layers, Maximize, MonitorPlay, ShieldAlert } from "lucide-react";
import { Reveal } from "@/components/layout/reveal";
import { PageHero, SectionHeader } from "@/components/layout/section";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { API_BASE_URL } from "@/lib/config/site";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Pricing",
  description: "How ClipRescue plans and credits are expected to work. Commercial pricing has not been set.",
};

/** True when a processing backend is configured; false in demo mode. Known at build time. */
const LIVE = API_BASE_URL !== null;

const PLANS = [
  {
    name: "Free Trial",
    audience: "For trying the product.",
    price: "Free",
    priceNote: LIVE ? "Preview available now" : "Demo available now",
    featured: false,
    features: [
      "A starter allowance of credits",
      "2× upscaling on short clips",
      "All three enhancement presets",
      "Before/after comparison player",
    ],
    cta: { label: LIVE ? "Try the Studio" : "Try the Studio demo", href: "/studio" },
  },
  {
    name: "Creator",
    audience: "For occasional content creators.",
    price: "Coming soon",
    priceNote: "Monthly subscription",
    featured: true,
    features: [
      "A monthly credit allowance",
      "Longer clips and larger inputs",
      "Standard processing queue",
      "Top up with extra credits when needed",
    ],
    cta: null,
  },
  {
    name: "Pro",
    audience: "For frequent video processing.",
    price: "Coming soon",
    priceNote: "Monthly subscription",
    featured: false,
    features: [
      "A larger monthly credit allowance",
      "Priority processing queue",
      "Batch submissions",
      "API access as it becomes available",
    ],
    cta: null,
  },
] as const;

const FACTORS = [
  {
    icon: Clock,
    title: "Video duration",
    body: "Longer clips contain more frames, and every frame is processed.",
  },
  {
    icon: MonitorPlay,
    title: "Input resolution",
    body: "Larger source frames take more memory and time to analyse.",
  },
  {
    icon: Maximize,
    title: "Output resolution",
    body: "Higher upscaling targets mean more pixels to generate and encode.",
  },
  {
    icon: Layers,
    title: "Enhancement complexity",
    body: "Presets that combine several restoration passes cost more than a single pass.",
  },
  {
    icon: Cpu,
    title: "GPU processing consumption",
    body: "Credits ultimately track the GPU time a job actually uses.",
  },
] as const;

export default function PricingPage() {
  return (
    <>
      <PageHero
        eyebrow="Pricing"
        title="Plans built around the work your video needs."
        description="Commercial pricing has not been set. This page shows how plans and credits are expected to be structured, so you know what to expect when ClipRescue opens."
      >
        <StatusPill tone="amber" dot>
          Pricing coming soon
        </StatusPill>
      </PageHero>

      <section aria-label="Plans" className="container-page">
        <ul className="grid gap-5 lg:grid-cols-3">
          {PLANS.map((plan, index) => (
            <Reveal as="li" key={plan.name} delay={index * 0.08} className="flex">
              <article
                className={cn(
                  "surface relative flex w-full flex-col p-7",
                  plan.featured && "border-primary/40 shadow-lift",
                )}
              >
                {plan.featured && (
                  <span aria-hidden className="absolute inset-x-7 top-0 h-px bg-gradient-to-r from-transparent via-primary to-transparent" />
                )}
                <h2 className="text-lg font-semibold text-foreground">{plan.name}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{plan.audience}</p>

                <p className="mt-7 text-4xl font-semibold tracking-[-0.03em] text-foreground">{plan.price}</p>
                <p className="mt-1.5 font-mono text-xs text-muted-foreground">{plan.priceNote}</p>

                <p className="mt-7 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  Planned to include
                </p>
                <ul className="mt-3 flex flex-1 flex-col gap-2.5">
                  {plan.features.map((feature) => (
                    <li key={feature} className="flex gap-2.5 text-sm leading-relaxed text-slate-700">
                      <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
                      {feature}
                    </li>
                  ))}
                </ul>

                <div className="mt-8">
                  {plan.cta ? (
                    <Button asChild size="lg" className="w-full">
                      <Link href={plan.cta.href}>
                        {plan.cta.label}
                        <ArrowRight />
                      </Link>
                    </Button>
                  ) : (
                    <Button type="button" size="lg" variant="outline" className="w-full" disabled>
                      Not available yet
                    </Button>
                  )}
                </div>
              </article>
            </Reveal>
          ))}
        </ul>
        <p className="mt-5 text-center text-sm text-muted-foreground">
          Plan contents are proposals and may change before launch. No prices are shown because none have been decided.
        </p>
      </section>

      <section className="container-page py-20 sm:py-24">
        <div className="grid gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
          <div>
            <SectionHeader
              eyebrow="Credits"
              title="What a job is expected to cost"
              description="ClipRescue is planned to be credit-based: each enhancement job consumes credits in proportion to the GPU work it requires. Five things drive that."
            />
            <div className="mt-8 flex gap-3 rounded-2xl border border-border-tint bg-card p-5 shadow-hairline">
              <ShieldAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
              <div className="text-sm leading-relaxed">
                <p className="font-medium text-foreground">Nothing can be purchased yet.</p>
                <p className="mt-1 text-muted-foreground">
                  There are no accounts, checkout, subscriptions or payment processing yet. The Studio{" "}
                  {LIVE ? "preview is free to use" : "demo is free to explore"} and does not consume anything.
                </p>
              </div>
            </div>
          </div>

          <ol className="flex flex-col">
            {FACTORS.map((factor, index) => (
              <Reveal as="li" key={factor.title} delay={index * 0.05} className="flex gap-5 border-b border-border py-5 first:pt-0 last:border-b-0">
                <span
                  aria-hidden
                  className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-border-tint bg-card text-primary shadow-hairline"
                >
                  <factor.icon className="size-5" />
                </span>
                <div>
                  <h3 className="text-base font-semibold text-foreground">{factor.title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{factor.body}</p>
                </div>
              </Reveal>
            ))}
          </ol>
        </div>
      </section>
    </>
  );
}
