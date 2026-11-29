import { TOKEN_CONTRACT_URL } from "@/lib/config/site";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Timer, Wallet } from "lucide-react";
import { PageHero } from "@/components/layout/section";
import { ClipCalculator } from "@/components/pricing/clip-calculator";
import { PricingHolderAccess } from "@/components/pricing/holder-access";
import { Button } from "@/components/ui/button";
import { FREE_CLIP_SECONDS } from "@/lib/config/limits";

export const metadata: Metadata = {
  title: "Pricing",
  description: `Enhance clips up to ${FREE_CLIP_SECONDS} seconds for free. Longer exports require a verified FORGE token balance.`,
};

export default function PricingPage() {
  return (
    <>
      <PageHero eyebrow="Pricing" title={`Clips up to ${FREE_CLIP_SECONDS} seconds are free.`}
        description="Access is based on each clip’s full duration. Choose a short capture for a free export or use holder access for a longer take." />
      <ClipCalculator />
      <section id="clip-access" aria-label="Clip access" className="container-page grid scroll-mt-24 gap-5 pb-20 md:grid-cols-2">
        <article className="surface flex flex-col items-start border-primary/35 p-7 sm:p-9">
          <Timer aria-hidden className="mb-6 size-6 text-primary" />
          <h2 className="text-2xl font-semibold">Free clips</h2>
          <p className="mt-2 text-lg text-primary">Up to and including {FREE_CLIP_SECONDS} seconds</p>
          <p className="mt-5 mb-8 max-w-md leading-relaxed text-muted-foreground">Select a clip and start an available enhancement directly in the Studio. Free exports work without a wallet.</p>
          <Button asChild className="mt-auto"><Link href="/studio">Open Studio <ArrowRight /></Link></Button>
        </article>
        <article id="wallet-preview" className="surface flex scroll-mt-24 flex-col items-start p-7 sm:p-9">
          <Wallet aria-hidden className="mb-6 size-6 text-primary" />
          <h2 className="text-2xl font-semibold">FORGE holder access</h2>
          <p className="mt-2 text-lg text-primary">Over {FREE_CLIP_SECONDS} seconds</p>
          <div className="mt-5">
            {TOKEN_CONTRACT_URL ? (
              <Button asChild variant="outline"><a href={TOKEN_CONTRACT_URL} target="_blank" rel="noopener noreferrer">View token contract <ArrowRight /></a></Button>
            ) : (
              <>
                <Button variant="outline" disabled>View token contract</Button>
                <p className="mt-2 text-sm text-muted-foreground">The official contract link has yet to be published.</p>
              </>
            )}
          </div>
          <PricingHolderAccess />
        </article>
      </section>
    </>
  );
}
