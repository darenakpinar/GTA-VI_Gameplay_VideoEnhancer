import { cn } from "@/lib/utils";

export type GlyphKind = "resolution" | "denoise" | "artifacts" | "detail";

/** Background pattern for the bottom ("before") and top ("after") tiles. */
const PATTERNS: Record<GlyphKind, { before: string; after: string }> = {
  resolution: {
    before:
      "bg-[linear-gradient(#94a3b8_1px,transparent_1px),linear-gradient(90deg,#94a3b8_1px,transparent_1px)] bg-[length:14px_14px] bg-slate-200",
    after:
      "bg-[linear-gradient(rgb(255_255_255/0.5)_1px,transparent_1px),linear-gradient(90deg,rgb(255_255_255/0.5)_1px,transparent_1px)] bg-[length:5px_5px] bg-primary",
  },
  denoise: {
    before:
      "bg-[radial-gradient(#64748b_1.1px,transparent_1.4px),radial-gradient(#94a3b8_1px,transparent_1.3px)] bg-[length:7px_7px,5px_9px] bg-[position:0_0,3px_4px] bg-slate-200",
    after: "bg-gradient-to-br from-cyan to-primary",
  },
  artifacts: {
    before:
      "bg-[conic-gradient(#cbd5e1_25%,#94a3b8_0_50%,#cbd5e1_0_75%,#94a3b8_0)] bg-[length:18px_18px]",
    after: "bg-[radial-gradient(circle_at_30%_30%,#67e8f9,#2563eb_70%)]",
  },
  detail: {
    before: "bg-slate-200",
    after:
      "bg-[repeating-linear-gradient(45deg,rgb(255_255_255/0.55)_0_1px,transparent_1px_4px)] bg-primary",
  },
};

/**
 * Small isometric illustration: a rough "before" tile, a glass tile and a
 * refined "after" tile stacked in 3D. Pure CSS, no images.
 */
export function FeatureGlyph({ kind, className }: { kind: GlyphKind; className?: string }) {
  const pattern = PATTERNS[kind];
  const tile = "absolute top-1/2 left-1/2 size-[3.75rem] rounded-[0.7rem] [transform-style:preserve-3d]";
  const iso = "translate(-50%,-50%) rotateX(58deg) rotateZ(-45deg)";

  return (
    <div aria-hidden className={cn("relative h-28 w-32", className)}>
      <div
        className={cn(tile, "bg-blue-900/15 blur-[6px]")}
        style={{ transform: `${iso} translateZ(-26px)` }}
      />
      <div
        className={cn(tile, "border border-slate-300", pattern.before)}
        style={{ transform: `${iso} translateZ(-14px)` }}
      />
      <div
        className={cn(tile, "border border-white bg-white/55 shadow-[0_0_0_1px_rgb(37_99_235/0.12)] backdrop-blur-[2px]")}
        style={{ transform: `${iso} translateZ(8px)` }}
      />
      <div
        className={cn(
          tile,
          "border border-white/70 shadow-[0_8px_18px_-6px_rgb(37_99_235/0.5)] transition-transform duration-500 ease-out group-hover/feature:[--lift:38px]",
          pattern.after,
        )}
        style={{ transform: `${iso} translateZ(var(--lift, 30px))` }}
      />
    </div>
  );
}
