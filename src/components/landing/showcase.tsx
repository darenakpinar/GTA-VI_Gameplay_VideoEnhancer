import { Grid3x3, ScanLine, Waves } from "lucide-react";
import { Reveal } from "@/components/layout/reveal";
import { SectionHeader } from "@/components/layout/section";
import { VideoComparison } from "@/components/video/video-comparison";
import { BOULEVARD_PAIR } from "@/lib/config/demo-assets";

const LOOK_FOR = [
  {
    icon: ScanLine,
    title: "Resolution",
    body: "Follow the palm fronds against the skyline. Drag from the 384 × 216 copy to the 1280 × 720 reference to see their edges resolve.",
  },
  {
    icon: Waves,
    title: "Noise",
    body: "Watch the shadows below the palms. Fine grain breaks up the smooth tones in the compressed copy.",
  },
  {
    icon: Grid3x3,
    title: "Compression",
    body: "Look at the taillights and their reflections on the wet boulevard. The low-bitrate copy blends nearby shades into blocks.",
  },
] as const;

export function Showcase() {
  return (
    <section id="product" className="container-page scroll-mt-20 py-20 sm:py-28">
      <SectionHeader
        eyebrow="Before and after"
        title="Drag across the frame"
        description="Move the divider across a sunset drive. Watch the neon trim, palm leaves and reflections as the scene moves."
      />

      <Reveal ledge className="mt-10">
        <VideoComparison
          original={BOULEVARD_PAIR.original}
          enhanced={BOULEVARD_PAIR.reference}
          autoPlayWhenVisible
          stageOnly
          badge={BOULEVARD_PAIR.badge}
          hasAudio={false}
        />
      </Reveal>

      <p className="mt-6 border-l-2 border-primary/60 pl-4 text-base leading-relaxed text-accent-foreground">
        “Follow the glow of the taillights. How far can you trace it across the wet street?”
      </p>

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
