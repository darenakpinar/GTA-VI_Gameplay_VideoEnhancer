import type { Metadata } from "next";
import { GuideSection, ProductGuide } from "@/components/layout/product-guide";
import { UPLOAD_LIMITS } from "@/lib/config/limits";
import { formatBytes, formatResolution } from "@/lib/format";

export const metadata: Metadata = { title: "Supported formats", description: "Input formats, upload limits, and capture settings for ClipRescue." };

export default function FormatsPage() {
  const limits = [
    ["Container", "MP4 (.mp4)"], ["Video codec", "H.264 (AVC)"],
    ["Maximum duration", `${UPLOAD_LIMITS.maxDurationSeconds} seconds`],
    ["Maximum file size", formatBytes(UPLOAD_LIMITS.maxFileSizeBytes)],
  ];
  return (
    <ProductGuide title="Supported formats" section="Help"
      intro="Export your clip as an H.264 MP4. Choose the capture settings below for the Studio mode you plan to use."
      links={[{ href: "/studio", label: "Gameplay Studio" }, { href: "/studio/standard", label: "Standard Enhancer" }, { href: "/how-it-works", label: "How it works" }]}>
      <dl className="surface grid grid-cols-2 gap-x-6 gap-y-5 p-6">
        {limits.map(([name, value]) => <div key={name}><dt className="text-sm text-muted-foreground">{name}</dt><dd className="mt-1 font-medium">{value}</dd></div>)}
      </dl>
      <GuideSection title="Standard video">
        <p>Use a clip up to {formatResolution(UPLOAD_LIMITS.maxLongEdge, UPLOAD_LIMITS.maxShortEdge)} pixels, or the portrait equivalent. Standard Enhancer offers 2× upscaling.</p>
      </GuideSection>
      <GuideSection title="Gameplay captures">
        <p>Use 8-bit SDR footage at a constant 30 or 29.97 FPS. A 60 or 59.94 FPS recording also works when each frame appears twice. Footage with unique frames at 60 FPS already contains the target motion.</p>
        <p>Landscape 720p and 1080p captures can target the original size, 1440p, or 4K. The Studio checks the connected worker for your exact input and output combination. Higher-resolution sources require a matching worker profile.</p>
      </GuideSection>
      <GuideSection title="If a clip is rejected">
        <p>For MOV, MKV, WebM, or HEVC footage, export a new H.264 MP4 from your editor. Trim long recordings before uploading and check the exported file against the limits above.</p>
      </GuideSection>
    </ProductGuide>
  );
}
