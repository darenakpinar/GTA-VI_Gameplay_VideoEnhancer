/**
 * Client-side rules for the "Use my GPU" option in Gameplay Studio.
 *
 * The browser worker's probe says whether a device *can* render. This module
 * decides whether FORGE has *qualified* that platform, which controls the
 * default destination and the copy shown next to the option.
 */

/** Desktop Chrome and Edge on Windows (x86) and Apple-silicon macOS. */
export type LocalPlatformTier = "qualified" | "unqualified" | "mobile";

export type LocalPlatform = {
  tier: LocalPlatformTier;
  /** Short reason shown when the platform is not qualified. */
  note: string | null;
};

export type PlatformSignals = {
  /** `navigator.userAgentData`, when the browser exposes it. */
  brands?: readonly string[];
  mobile?: boolean;
  platform?: string;
  /** From `getHighEntropyValues(["architecture"])`, e.g. "x86" or "arm". */
  architecture?: string;
  userAgent: string;
  maxTouchPoints: number;
};

const QUALIFIED_BRANDS = ["Google Chrome", "Microsoft Edge"];

export const NOT_QUALIFIED_NOTE =
  "FORGE hasn't qualified local rendering on this browser yet. It may be slower or fail. Cloud is the supported path here.";
export const MOBILE_NOTE = "Local GPU rendering needs a desktop computer. Use cloud rendering on this device.";

export function classifyLocalPlatform(signals: PlatformSignals): LocalPlatform {
  const ua = signals.userAgent;
  // iPadOS reports a desktop Safari UA, so touch support is the tell.
  const touchMac = /Macintosh/.test(ua) && signals.maxTouchPoints > 1;
  const mobile = signals.mobile ?? (/Android|iPhone|iPad|iPod|Mobile/i.test(ua) || touchMac);
  if (mobile || touchMac) return { tier: "mobile", note: MOBILE_NOTE };

  // Without User-Agent Client Hints (Safari, Firefox) the platform cannot be
  // checked reliably, so it stays unqualified until FORGE tests it.
  if (!signals.brands) return { tier: "unqualified", note: NOT_QUALIFIED_NOTE };
  const brand = signals.brands.some((name) => QUALIFIED_BRANDS.includes(name));
  const arch = signals.architecture?.toLowerCase();
  const os =
    (signals.platform === "Windows" && arch === "x86") ||
    (signals.platform === "macOS" && arch === "arm");
  return brand && os ? { tier: "qualified", note: null } : { tier: "unqualified", note: NOT_QUALIFIED_NOTE };
}

type UADataLike = {
  brands?: { brand: string }[];
  mobile?: boolean;
  platform?: string;
  getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string }>;
};

/** Reads the signals `classifyLocalPlatform` needs. Call only in the browser. */
export async function readPlatformSignals(nav: Navigator = navigator): Promise<PlatformSignals> {
  const data = (nav as Navigator & { userAgentData?: UADataLike }).userAgentData;
  const base = { userAgent: nav.userAgent, maxTouchPoints: nav.maxTouchPoints ?? 0 };
  if (!data?.brands) return base;
  let architecture: string | undefined;
  try {
    // Mobile is never qualified, so skip the (sometimes slow) high-entropy lookup.
    if (!data.mobile) architecture = (await data.getHighEntropyValues?.(["architecture"]))?.architecture;
  } catch {
    // A refused hint leaves the platform unqualified rather than guessed.
  }
  return {
    ...base,
    brands: data.brands.map((entry) => entry.brand),
    mobile: data.mobile,
    platform: data.platform,
    architecture,
  };
}

/**
 * The export rate for a source rate. Captures up to 30 FPS are doubled (24 → 48, 25 → 50,
 * 29.97 → 59.94); 50 and 60 FPS captures keep their rate (repeated frames are rebuilt,
 * genuine ones only filtered). Unknown rates assume a 30 FPS capture.
 */
export function exportFrameRate(sourceFps: number | null): { label: string; fileSuffix: string } {
  const rate = sourceFps === null ? 60 : sourceFps > 40 ? sourceFps : sourceFps * 2;
  const text = Number.isInteger(Math.round(rate * 100) / 100) ? String(Math.round(rate)) : rate.toFixed(2);
  return { label: `${text} FPS`, fileSuffix: `${text}fps` };
}

/** "About 45s left" / "About 3 min left". */
export function formatEta(seconds: number): string {
  if (seconds < 90) return `About ${Math.max(1, Math.ceil(seconds))}s left`;
  return `About ${Math.ceil(seconds / 60)} min left`;
}

/** Stages the browser worker reports, in order, for the stage indicator. */
export const LOCAL_STAGES = ["Model download", "Warm-up", "Rendering", "Finalizing"] as const;
export type LocalStage = (typeof LOCAL_STAGES)[number];

/** Rough first-run download: two gzip'd FP32 interpolation model packages are ~22 MB each plus a ~28 MB runtime; one package loads per run. */
export const FIRST_RUN_DOWNLOAD_MB = 50;
