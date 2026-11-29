import { FREE_CLIP_SECONDS } from "@/lib/config/limits";
import type { GameplayTargetHeight } from "@/types/enhancement";

export const LOCAL_PRICING_MAX_SECONDS = 30;
export const LOCAL_HOLDER_VALUE_EUR = 4.99;
export const CLOUD_PRICING_MAX_SECONDS = 300;
export const CLOUD_HOLDER_VALUE_EUR = 7.99;

export type RenderDestination = "local" | "cloud";

export function readPricingExport(destination: string | null, output: string | null):
  { destination: RenderDestination; targetHeight?: GameplayTargetHeight } | undefined {
  if (destination !== "local" && destination !== "cloud") return undefined;
  const targetHeight: GameplayTargetHeight | undefined =
    output === "1440" ? 1440 : output === "2160" ? 2160 : undefined;
  return { destination, targetHeight };
}

export function requiresCloudHolder(seconds: number) {
  return seconds > FREE_CLIP_SECONDS;
}

export function estimateClip(seconds: number, destination: RenderDestination) {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > (destination === "local" ? LOCAL_PRICING_MAX_SECONDS : CLOUD_PRICING_MAX_SECONDS)) return null;
  return {
    requiresHolder: seconds > FREE_CLIP_SECONDS,
    tokensSpent: 0,
  };
}
