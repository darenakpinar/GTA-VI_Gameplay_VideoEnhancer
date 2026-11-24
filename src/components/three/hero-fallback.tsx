import "@/components/model-lab/ledge-runner.css";
import { cn } from "@/lib/utils";

/** A lightweight still of the same workflow for devices without a 3D context. */
export function HeroFallback({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("orbit-poster", className)}>
      <div className="orbit-poster-stage">
        <i className="orbit-poster-path" />
        <i className="orbit-poster-core" />
        <i className="orbit-poster-ring" /><i className="orbit-poster-ring cross" />
        <div className="orbit-poster-frame source" />
        <div className="orbit-poster-frame output" />
        <div className="orbit-poster-guide">
          <i className="ledge-head"><span className="ledge-face" /></i>
          <i className="ledge-body" /><i className="orbit-poster-book" />
        </div>
      </div>
    </div>
  );
}
