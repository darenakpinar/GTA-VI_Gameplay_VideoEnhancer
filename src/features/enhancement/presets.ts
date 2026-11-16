import type {
  EnhancementPreset,
  EnhancementPresetId,
  EnhancementSettings,
  ScaleFactor,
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
  scale: ScaleFactor,
): { width: number; height: number } {
  const even = (value: number) => Math.max(2, Math.round((value * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}
