import Link from "next/link";
import { GAMEPLAY_LINKS } from "@/lib/config/site";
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
    <section className="landing-orbit relative isolate overflow-hidden">
      <div aria-hidden className="grid-backdrop pointer-events-none absolute inset-0" />


      <div className="container-page relative grid items-center gap-x-10 gap-y-6 pt-12 pb-10 sm:pt-16 lg:grid-cols-[minmax(0,1.02fr)_minmax(0,1fr)] lg:pt-16 lg:pb-14">
        {/* CSS entrance animation: visible without waiting for hydration. */}
        <div className="relative z-10 max-w-xl">
          <div className="animate-in fade-in slide-in-from-bottom-3 fill-mode-both duration-700">
            <StatusPill tone="blue" dot>
              GTA VI · Special Edition
            </StatusPill>
          </div>

          <h1 className="landing-edition-title mt-6 font-semibold text-foreground">
            <span className="block">Experience GTA VI</span>
            <span className="landing-edition-glow">in 4K at 60 FPS.</span>
          </h1>

          <p className="mt-6 max-w-md animate-in text-lg leading-relaxed text-muted-foreground delay-200 duration-700 fill-mode-both fade-in slide-in-from-bottom-3 sm:text-xl">
            A special-edition AI video enhancer for GTA VI gameplay. Explore smoother motion and sharper captures. Studio shows which export profiles are available.
          </p>

          <div className="mt-9 flex animate-in flex-col gap-3 delay-300 duration-700 fill-mode-both fade-in slide-in-from-bottom-3 sm:flex-row">
            <Button asChild size="lg">
              <Link href="/studio">
                Start Enhancing
                <ArrowRight className="transition-transform group-hover/button:translate-x-0.5" />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href={GAMEPLAY_LINKS.technology}>Explore Technology</Link>
            </Button>
          </div>

          <dl data-agent-ledge className="mt-12 flex animate-in flex-wrap gap-x-10 gap-y-4 border-t border-border-tint pt-6 delay-500 duration-700 fill-mode-both fade-in">
            {FACTS.map(([term, value]) => (
              <div key={term}>
                <dt className="font-mono text-[0.68rem] tracking-[0.14em] text-muted-foreground uppercase">{term}</dt>
                <dd className="mt-1.5 text-sm font-medium text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        </div>

      </div>
      <HeroVisual className="landing-orbit-art" />
    </section>
  );
}
