import Image from "next/image";
import { ArrowDownRight, Clapperboard, SplitSquareHorizontal } from "lucide-react";
import { HeroVisual } from "@/components/three/hero-visual";
import { FREE_CLIP_SECONDS } from "@/lib/config/limits";

export function GameplayHero() {
  return (
    <header className="gameplay-hero relative isolate flex min-h-[25rem] overflow-hidden rounded-2xl sm:min-h-[28rem]">
      <Image
        src="/gameplay/after-midnight.webp"
        alt=""
        fill
        sizes="(min-width: 1440px) 1344px, 100vw"
        preload
        className="gameplay-hero-art object-cover object-[63%_center] sm:object-center"
      />
      <div className="gameplay-hero-shade absolute inset-0" aria-hidden />
      <div className="gameplay-hero-content relative flex w-full flex-col items-start justify-end px-6 py-8 sm:justify-center sm:px-12 sm:py-12 xl:px-16">
        <p className="flex items-center gap-2 font-mono text-[0.7rem] font-medium tracking-[0.14em] text-primary uppercase">
          <Clapperboard aria-hidden className="size-4" />
          Gameplay Studio
        </p>
        <h1 className="mt-4 text-[clamp(2.6rem,6.6vw,5.6rem)] leading-[0.99] font-semibold tracking-[-0.07em] text-white">
          GTA 6 gameplay{" "}
          <br />
          <span className="text-primary">at 60 FPS.</span>
        </h1>
        <p className="mt-5 max-w-[23rem] text-sm leading-relaxed text-white/80 sm:text-base">
          Smooth out 30 FPS captures and upscale them to 1440p or 4K.
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          <a
            href="#gameplay-workspace"
            className="inline-flex min-h-11 items-center gap-2.5 rounded-lg border border-white/35 bg-black/25 px-4 text-sm font-medium text-white transition hover:border-primary hover:text-primary"
          >
            Open workspace
            <ArrowDownRight aria-hidden className="size-4" />
          </a>
          <a
            href="#gameplay-showcase"
            className="inline-flex min-h-11 items-center gap-2.5 rounded-lg px-3 text-sm font-medium text-white transition hover:text-primary"
          >
            <SplitSquareHorizontal aria-hidden className="size-4" />
            Compare footage
          </a>
        </div>
      </div>
    </header>
  );
}

export function GameplayCaptureGuide() {
  return (
    <section className="mt-8 grid overflow-hidden rounded-2xl border border-border bg-card md:grid-cols-[17rem_1fr] xl:grid-cols-[17rem_1fr_15rem]">
      <div className="relative min-h-40 overflow-hidden">
        <Image
          src="/gameplay/coastal-bend.webp"
          alt=""
          fill
          sizes="(min-width: 768px) 272px, 100vw"
          className="object-cover"
        />
      </div>
      <div className="px-6 py-6 sm:px-8">
        <h2 className="text-xl font-semibold tracking-tight">Which captures work?</h2>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
          Phone, console and capture-app files (MP4, MOV, MKV, WebM) at 24 to 60 FPS. Captures up to 30 FPS are doubled; repeated frames in 60 FPS recordings are rebuilt.
        </p>
        <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground">
          Footage that already has 60 unique frames per second contains the target motion, so it gets cleanup and upscaling without interpolation.
        </p>
        <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground">
          Raw recordings work as they are. On your GPU, anything larger than 1080p is scaled down to fit, long clips are trimmed to {FREE_CLIP_SECONDS} seconds right under the preview, and black bars can be cropped in one click.
        </p>
      </div>
      <div className="gameplay-guide-visual relative hidden xl:block">
        <HeroVisual compact className="absolute inset-0 m-auto max-w-52" />
      </div>
    </section>
  );
}
