import { Grid3x3, Info, ScanLine, Waves } from "lucide-react";
import { Reveal } from "@/components/layout/reveal";
import { SectionHeader } from "@/components/layout/section";
import { VideoComparison } from "@/components/video/video-comparison";
import { DEMO_PAIR } from "@/lib/config/demo-assets";

const LOOK_FOR = [
  {
    icon: ScanLine,
    title: "Resolution",
    body: "The left side is 640 × 360, the right 1280 × 720. Compare the caption text and the boat's rigging lines.",
  },
  {
    icon: Waves,
    title: "Noise",
    body: "Grain has been added to the left side. It is easiest to see in the sky and across the water.",
  },
  {
    icon: Grid3x3,
    title: "Compression",
    body: "The left side is starved of bitrate, so blocks and smearing appear along ridgelines and ripples.",
  },
] as const;

export function Showcase() {
  return (
    <section id="product" className="container-page scroll-mt-20 py-20 sm:py-28">
      <SectionHeader
        eyebrow="Before and after"
        title="Drag across the frame"
        description="Low resolution, noise and compression damage are what ClipRescue is being built to repair. This player shows the comparison view you will get for your own clips."
      />

      <Reveal className="mt-10">
        <VideoComparison
          original={DEMO_PAIR.original}
          enhanced={DEMO_PAIR.reference}
          aspectRatio={DEMO_PAIR.aspectRatio}
          badge={DEMO_PAIR.badge}
          hasAudio={false}
        />
      </Reveal>

      <div
        role="note"
        className="mt-5 flex gap-3 rounded-2xl border border-lime-500/40 bg-lime/20 px-4 py-3.5 text-sm leading-relaxed text-lime-950"
      >
        <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
        <p>
          <strong className="font-semibold">Illustrative demo.</strong> {DEMO_PAIR.disclosure}
        </p>
      </div>

      <ul className="mt-10 grid gap-5 md:grid-cols-3">
        {LOOK_FOR.map((item, index) => (
          <Reveal as="li" key={item.title} delay={index * 0.07} className="flex gap-4">
            <span
              aria-hidden
              className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border-tint bg-card text-primary shadow-hairline"
            >
              <item.icon className="size-[1.125rem]" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-foreground">{item.title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
            </div>
          </Reveal>
        ))}
      </ul>
    </section>
  );
}
