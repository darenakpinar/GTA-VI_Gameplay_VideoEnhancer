import { API_BASE_URL, browserApiUrl } from "@/lib/config/site";
import { DemoEnhancementClient } from "@/lib/mock/demo-client";
import type { EnhancementApi } from "./client";
import { HttpEnhancementClient } from "./http-client";

export * from "./client";

let instance: EnhancementApi | null = null;

/**
 * The one place that decides which backend the app talks to.
 * Set NEXT_PUBLIC_FORGE_API_URL to switch from the demo service to the gateway.
 */
export function getEnhancementApi(): EnhancementApi {
  if (!instance) {
    const url = browserApiUrl();
    instance = url ? new HttpEnhancementClient(url) : new DemoEnhancementClient();
  }
  return instance;
}

/** Narrow to the demo client where demo-only controls are needed. */
export function asDemoClient(api: EnhancementApi): DemoEnhancementClient | null {
  return api instanceof DemoEnhancementClient ? api : null;
}

/** True when no gateway is configured (statically known, safe during prerender). */
export const IS_DEMO_MODE = !API_BASE_URL;
