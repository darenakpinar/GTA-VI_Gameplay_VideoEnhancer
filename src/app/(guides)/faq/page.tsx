import type { Metadata } from "next";
import { FaqQuestions } from "@/components/landing/faq";
import { ProductGuide } from "@/components/layout/product-guide";

export const metadata: Metadata = { title: "FAQ", description: "Answers about formats, processing, pricing, and access to your clips." };

export default function FaqPage() {
  return (
    <ProductGuide title="Frequently asked questions" section="Help"
      intro="Find answers about working with clips, choosing an enhancement mode, and accessing your results."
      links={[{ href: "/supported-formats", label: "Supported formats" }, { href: "/privacy", label: "Privacy" }, { href: "/pricing", label: "Pricing" }]}>
      <FaqQuestions />
    </ProductGuide>
  );
}
