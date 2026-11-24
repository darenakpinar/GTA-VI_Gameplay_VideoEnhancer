import type { Metadata } from "next";
import { StudioWorkspace } from "@/components/studio/studio-workspace";

export const metadata: Metadata = {
  title: "Standard Video Enhancer",
  description: "Clean up and upscale video clips with FORGE’s standard enhancement pipeline.",
};

export default function StandardStudioPage() {
  return <StudioWorkspace mode="standard" />;
}
