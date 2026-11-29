import type { Metadata } from "next";
import { GuideSection, ProductGuide } from "@/components/layout/product-guide";
import { UPLOAD_LIMITS } from "@/lib/config/limits";
import { formatBytes } from "@/lib/format";

export const metadata: Metadata = { title: "Supported formats", description: "Input formats, upload limits, and capture settings for ClipRescue." };

export default function FormatsPage() {
  const limits = [
    ["Container", "MP4, MOV, MKV, WebM, MPEG-TS"], ["Video codec", "H.264, HEVC, VP9, AV1"],
    ["Maximum duration", `${UPLOAD_LIMITS.maxDurationSeconds} seconds per render`],
    ["Maximum file size", formatBytes(UPLOAD_LIMITS.maxFileSizeBytes)],
  ];
  return (
    <ProductGuide title="Supported formats" section="Help"
      intro="Drop in the file your phone, console or capture app saved. Your GPU renders most captures directly; the rest go to the cloud."
      links={[{ href: "/studio", label: "Gameplay Studio" }, { href: "/technology", label: "Technology" }, { href: "/how-it-works", label: "How it works" }]}>
      <dl className="surface grid grid-cols-2 gap-x-6 gap-y-5 p-6">
        {limits.map(([name, value]) => <div key={name}><dt className="text-sm text-muted-foreground">{name}</dt><dd className="mt-1 font-medium">{value}</dd></div>)}
      </dl>
      <GuideSection title="Gameplay captures">
        <p>Captures at 24, 25 or 30 FPS are doubled (to 48, 50 or 60 FPS). In a 50 or 60 FPS recording where each frame appears twice, the repeats are rebuilt as new in-between frames. A recording with unique frames at 60 FPS already has the motion; it gets cleanup and upscaling only. Phone clips with a variable frame rate are placed on a constant grid.</p>
        <p>Portrait, square and ultrawide clips keep their shape. 1440p and 4K mean the short edge, so a vertical 1080 × 1920 clip upscales to 2160 × 3840. On your GPU, clips up to 5120 × 2880 render locally: anything larger than 1920 × 1080, such as a Retina screen recording or a 4K phone clip, is scaled down on the GPU to fit before frame interpolation, then resized to the export size.</p>
        <p>Longer recordings don&apos;t need editing first. Rendering on your GPU, drag the trim handles under the preview to choose up to {UPLOAD_LIMITS.maxDurationSeconds} seconds, and turn on Crop black bars in export settings if Studio finds letterbox or pillarbox bars.</p>
        <p>Rotated phone video keeps its rotation. Audio that is not AAC (Opus, PCM, FLAC) is converted to AAC.</p>
      </GuideSection>
      <GuideSection title="If a clip is rejected">
        <p>HDR, interlaced and non-square-pixel footage is converted in the cloud; until cloud conversion is available, export an SDR H.264 MP4 from your editor. Cloud rendering takes clips up to {UPLOAD_LIMITS.maxDurationSeconds} seconds; trimming in Studio works when rendering on your GPU.</p>
      </GuideSection>
    </ProductGuide>
  );
}
