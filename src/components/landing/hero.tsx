import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { HeroVisual } from "@/components/three/hero-visual";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";

const FACTS = [
  ["Input", "MP4 · H.264"],
  ["Upscale", "2×"],
  ["Presets", "3"],
] as const;

export function Hero() {
  return (
    <section className="relative overflow-hidden">
      <div aria-hidden className="grid-backdrop pointer-events-none absolute inset-0" />
      <div
        aria-hidden
        className="pointer-events-none absolute top-[-12%] right-[-8%] h-[46rem] w-[46rem] rounded-full bg-[radial-gradient(closest-side,rgb(37_99_235/0.09),transparent)]"
      />

      <div className="container-page relative grid items-center gap-x-10 gap-y-6 pt-12 pb-10 sm:pt-16 lg:grid-cols-[minmax(0,1.02fr)_minmax(0,1fr)] lg:pt-16 lg:pb-14">
        {/* CSS entrance animation: visible without waiting for hydration. */}
        <div className="relative z-10 max-w-xl">
          <div className="animate-in fade-in slide-in-from-bottom-3 fill-mode-both duration-700">
            <StatusPill tone="blue" dot>
              ClipRescue · Phase 1 preview
            </StatusPill>
          </div>

          <h1 className="mt-6 animate-in text-[2.75rem] leading-[1.02] font-semibold tracking-[-0.045em] text-foreground delay-100 duration-700 fill-mode-both fade-in slide-in-from-bottom-3 sm:text-6xl lg:text-[4.5rem]">
            Make Every{" "}
            <span className="bg-gradient-to-r from-primary to-cyan bg-clip-text text-transparent">Frame</span>{" "}
            Count.
          </h1>

          <p className="mt-6 max-w-md animate-in text-lg leading-relaxed text-muted-foreground delay-200 duration-700 fill-mode-both fade-in slide-in-from-bottom-3 sm:text-xl">
            Upscale, restore, and enhance your videos with intelligent AI processing.
          </p>

          <div className="mt-9 flex animate-in flex-col gap-3 delay-300 duration-700 fill-mode-both fade-in slide-in-from-bottom-3 sm:flex-row">
            <Button asChild size="lg">
              <Link href="/studio">
                Start Enhancing
                <ArrowRight className="transition-transform group-hover/button:translate-x-0.5" />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/#technology">Explore Technology</Link>
            </Button>
          </div>

          <dl className="mt-12 flex animate-in flex-wrap gap-x-10 gap-y-4 border-t border-border-tint pt-6 delay-500 duration-700 fill-mode-both fade-in">
            {FACTS.map(([term, value]) => (
              <div key={term}>
                <dt className="font-mono text-[0.68rem] tracking-[0.14em] text-muted-foreground uppercase">{term}</dt>
                <dd className="mt-1.5 text-sm font-medium text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        </div>

        <HeroVisual className="mx-auto max-w-[34rem] lg:max-w-none xl:w-[116%]" />
      </div>
    </section>
  );
}
