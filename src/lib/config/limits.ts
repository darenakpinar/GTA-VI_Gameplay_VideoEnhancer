export const FREE_CLIP_SECONDS = 10;

/**
 * Phase 1 input limits. The backend will enforce the same values; keeping them
 * in one place lets the Studio, the FAQ and the pricing copy stay in sync.
 */
export const UPLOAD_LIMITS = {
  /** Accepted container. */
  mimeTypes: ["video/mp4"] as readonly string[],
  extensions: [".mp4"] as readonly string[],
  /** Preferred sample-entry codes (H.264). Others load but show a warning. */
  preferredCodecs: ["avc1", "avc3"] as readonly string[],
  maxDurationSeconds: 30,
  maxFileSizeBytes: 300 * 1024 * 1024,
  /** Long edge / short edge, so portrait 720×1280 clips are accepted too. */
  maxLongEdge: 1280,
  maxShortEdge: 720,
} as const;

export const SCALE_FACTORS = [2] as const;

export function supportsGameplayUpscaling(width: number, height: number): boolean {
  return (width === 1280 && height === 720) || (width === 1920 && height === 1080);
}
