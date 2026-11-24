import { VideoComparison } from "@/components/video/video-comparison";
import { BOULEVARD_PAIR, BRIGHTWATER_PAIR } from "@/lib/config/demo-assets";

export function GameplayShowcase({ scene = "boulevard" }: { scene?: "boulevard" | "brightwater" }) {
  const pair = scene === "brightwater" ? BRIGHTWATER_PAIR : BOULEVARD_PAIR;
  return (
    <section
      id="gameplay-showcase"
      aria-labelledby="gameplay-showcase-title"
      className="relative mt-8 scroll-mt-20"
    >
      <h2 id="gameplay-showcase-title" className="sr-only">
        {pair.title}
      </h2>
      <VideoComparison
        original={pair.original}
        enhanced={pair.reference}
        badge={pair.badge}
        hasAudio={false}
        autoPlayWhenVisible
        stageOnly
      />
    </section>
  );
}
