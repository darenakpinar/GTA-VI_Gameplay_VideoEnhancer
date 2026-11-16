import type { Metadata } from "next";
import { StudioWorkspace } from "@/components/studio/studio-workspace";

export const metadata: Metadata = {
  title: "ClipRescue Studio",
  description: "Load a clip, choose enhancement settings and walk through the ClipRescue processing workflow.",
};

export default function StudioPage() {
  return <StudioWorkspace />;
}
