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
        <p>Drop an MP4, MOV, MKV or WebM capture into the Studio. Your browser reads its duration and dimensions and shows a preview before you submit it. If a check fails, the Studio explains what to change.</p>
      </GuideSection>
      <GuideSection title="2. Choose your export">
        <p>Choose where to render (your GPU or the cloud) and the output resolution: the original size, 1440p or 4K. Captures up to 30 FPS export at twice their rate (60, or 59.94 for 29.97 FPS); 50 and 60 FPS captures keep their rate.</p>
      </GuideSection>
      <GuideSection title="3. Follow your job">
        {API_BASE_URL ? <p>Start processing to upload your clip. The Dashboard shows the job as it moves through the queue. When it finishes, compare the source and result in the Studio and download the video before it expires.</p>
          : <p>Choose Run demo to follow a simulated job. Your clip stays in the browser and you can review the run in the Dashboard. Downloadable enhanced files require a connected processing backend.</p>}
      </GuideSection>
    </ProductGuide>
  );
}
