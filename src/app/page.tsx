import { Faq } from "@/components/landing/faq";
import { Hero } from "@/components/landing/hero";
import {
  EcosystemIntro,
  Features,
  FinalCta,
  HowItWorks,
  Technology,
  UseCases,
} from "@/components/landing/sections";
import { Showcase } from "@/components/landing/showcase";

export default function HomePage() {
  return (
    <>
      <Hero />
      <Showcase />
      <Features />
      <HowItWorks />
      <UseCases />
      <Technology />
      <EcosystemIntro />
      <Faq />
      <div className="bg-card pt-4">
        <FinalCta />
      </div>
    </>
  );
}
