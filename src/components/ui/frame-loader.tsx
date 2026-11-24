import { cn } from "@/lib/utils";

export function FrameLoader({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("frame-loader", className)}>
      <span />
      <span />
      <span />
    </span>
  );
}
