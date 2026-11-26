import { FrameLoader } from "@/components/ui/frame-loader";

export default function Loading() {
  return (
    <div className="flex flex-1 items-center justify-center px-5 py-24">
      <div role="status" className="flex items-center gap-3 text-sm text-muted-foreground">
        <FrameLoader className="text-primary" />
        Opening Studio…
      </div>
    </div>
  );
}
