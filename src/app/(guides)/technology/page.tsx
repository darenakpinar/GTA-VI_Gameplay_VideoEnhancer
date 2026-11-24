import type { Metadata } from "next";
import { GuideSection, ProductGuide } from "@/components/layout/product-guide";
import { GameplayShowcase } from "@/components/studio/gameplay-showcase";

export const metadata: Metadata = { title: "Technology", description: "How FORGE processes gameplay motion and standard video enhancement." };

export default function TechnologyPage() {
  return (
    <ProductGuide title="Technology" section="FORGE"
      intro="ClipRescue has two processing paths. Choose one for smoother gameplay motion or for cleaning up and enlarging a video."
      links={[{ href: "/studio", label: "Gameplay Studio" }, { href: "/studio/standard", label: "Standard Enhancer" }, { href: "/model-lab", label: "Explore Model Lab" }]}>
      <GuideSection title="How gameplay reaches 60 FPS">
        <p>Practical-RIFE estimates an intermediate frame between two captured frames. A qualified NVIDIA worker checks the source cadence, interpolates the motion, and encodes the export. Gameplay Studio shows which resolutions are available for your clip.</p>
      </GuideSection>
      <GuideSection title="How standard enhancement works">
        <p>A CPU worker runs FFmpeg noise reduction and uses Lanczos resampling to double the frame dimensions. The worker checks the finished video before making it available to download.</p>
      </GuideSection>
      <section aria-label="Illustrative comparison">
        <h2 className="text-xl font-semibold">Compare the reference frames</h2>
        <p className="mt-2 text-muted-foreground">Drag the divider to compare a degraded copy with its clean reference.</p>
        <GameplayShowcase />
      </section>
    </ProductGuide>
  );
}
