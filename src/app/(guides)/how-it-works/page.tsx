import type { Metadata } from "next";
import { GuideSection, ProductGuide } from "@/components/layout/product-guide";
import { API_BASE_URL } from "@/lib/config/site";

export const metadata: Metadata = { title: "How it works", description: "Take a clip from local preview through export in FORGE Studio." };

export default function WorkflowPage() {
  return (
    <ProductGuide title="How it works" section="FORGE"
      intro="Start with a short clip. The Studio guides you through inspecting the source, choosing an output, and reviewing the result."
      links={[{ href: "/studio", label: "Open Gameplay Studio" }, { href: "/supported-formats", label: "Supported formats" }, { href: "/dashboard", label: "View your jobs" }]}>
      <GuideSection title="1. Inspect your clip">
        <p>Drop an H.264 MP4 into the Studio. Your browser reads its duration and dimensions and shows a preview before you submit it. If a check fails, the Studio explains what to change.</p>
      </GuideSection>
      <GuideSection title="2. Choose your export">
        <p>Choose where to render (your GPU or the cloud) and the output resolution: the original size, 1440p or 4K. The export is always 60 FPS, or 59.94 FPS for 29.97 FPS captures.</p>
      </GuideSection>
      <GuideSection title="3. Follow your job">
        {API_BASE_URL ? <p>Start processing to upload your clip. The Dashboard shows the job as it moves through the queue. When it finishes, compare the source and result in the Studio and download the video before it expires.</p>
          : <p>Choose Run demo to follow a simulated job. Your clip stays in the browser and you can review the run in the Dashboard. Downloadable enhanced files require a connected processing backend.</p>}
      </GuideSection>
    </ProductGuide>
  );
}
