import type { Metadata } from "next";
import { StudioWorkspace } from "@/components/studio/studio-workspace";

export const metadata: Metadata = {
  title: "GTA 6 Gameplay Enhancer",
  description: "Turn GTA 6 gameplay captures into smoother 60 FPS clips with an optional 1440p upscale in FORGE Studio.",
};

export default function StudioPage() {
  return <StudioWorkspace mode="gameplay" />;
}
