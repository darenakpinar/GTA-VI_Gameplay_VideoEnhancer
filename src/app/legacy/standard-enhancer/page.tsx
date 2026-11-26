import type { Metadata } from "next";
import Link from "next/link";
import { StudioWorkspace } from "@/components/studio/studio-workspace";

// Legacy: the conventional FFmpeg enhancer is no longer part of the product. It stays reachable here (unlinked,
// noindex) for existing jobs and backend regression tests; /studio/standard redirects to Gameplay Studio.
export const metadata: Metadata = {
  title: "Legacy Standard Enhancer",
  description: "Legacy conventional video enhancer. Use Gameplay Studio instead.",
  robots: { index: false, follow: false },
};

export default function LegacyStandardEnhancerPage() {
  return (
    <>
      <div role="note" className="border-b border-border bg-accent/50">
        <p className="container-page py-2.5 text-xs leading-relaxed text-muted-foreground">
          <span className="font-medium text-foreground">Legacy tool.</span> The Standard Enhancer is no longer maintained.{" "}
          <Link href="/studio" className="text-primary underline-offset-4 hover:underline">Open Gameplay Studio</Link>
        </p>
      </div>
      <StudioWorkspace mode="standard" />
    </>
  );
}
