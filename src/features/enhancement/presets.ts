import type {
  EnhancementPreset,
  EnhancementPresetId,
  EnhancementSettings,
} from "@/types/enhancement";

export const ENHANCEMENT_PRESETS: readonly EnhancementPreset[] = [
  {
    id: "balanced",
    name: "Balanced Enhancement",
    summary: "An even mix of upscaling, cleanup and detail.",
    description:
      "Intended as the default for most footage: moderate denoising and artifact cleanup before upscaling.",
  },
  {
    id: "detail",
    name: "Detail Restoration",
    summary: "Prioritises texture and edge clarity.",
    description:
      "Intended for soft or heavily compressed clips where fine texture matters more than noise removal.",
  },
  {
    id: "denoise",
    name: "Noise Reduction",
    summary: "Prioritises a clean, stable image.",
    description: "Intended for grainy low-light recordings, trading some fine texture for a calmer image.",
  },
];

export const DEFAULT_SETTINGS: EnhancementSettings = { preset: "balanced", scale: 2 };

export function getPreset(id: EnhancementPresetId): EnhancementPreset {
  return ENHANCEMENT_PRESETS.find((preset) => preset.id === id) ?? ENHANCEMENT_PRESETS[0];
}

/** Output dimensions for a scale factor, rounded to even numbers as encoders require. */
export function computeOutputDimensions(
  width: number,
  height: number,
  scale: number,
  targetHeight?: number,
): { width: number; height: number } {
  // A target is the output's short edge; the source shape is kept (16:9 gives 2560×1440, 3840×2160).
  if (targetHeight === 1440 || targetHeight === 2160) {
    const ratio = targetHeight / Math.min(width, height);
    return { width: Math.round((width * ratio) / 2) * 2, height: Math.round((height * ratio) / 2) * 2 };
  }
  const even = (value: number) => Math.max(2, Math.round((value * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}
