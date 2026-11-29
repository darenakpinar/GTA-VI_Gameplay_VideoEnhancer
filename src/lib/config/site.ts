export const SITE = {
  name: "FORGE",
  product: "ClipRescue",
  token: "$FORGE",
  tagline: "Make Every Frame Count.",
  description:
    "FORGE is building ClipRescue, an AI video-enhancement platform for upscaling, restoring and cleaning up footage.",
} as const;

const contractUrl = process.env.NEXT_PUBLIC_FORGE_TOKEN_CONTRACT_URL?.trim();
export const TOKEN_CONTRACT_URL = contractUrl && /^https:\/\/[^\s]+$/i.test(contractUrl)
  ? contractUrl
  : null;

// Cloudflare Web Analytics site token (cookie-free page-view counting). Unset: no beacon loads.
const analyticsToken = process.env.NEXT_PUBLIC_CF_WEB_ANALYTICS_TOKEN?.trim();
export const CF_WEB_ANALYTICS_TOKEN = analyticsToken && /^[0-9a-f]{32}$/i.test(analyticsToken)
  ? analyticsToken
  : null;

export interface NavItem {
  label: string;
  href: string;
}

export const GAMEPLAY_LINKS = {
  product: "/studio",
  technology: "/technology",
  workspace: "/studio#gameplay-workspace",
} as const;

export const NAV_ITEMS: readonly NavItem[] = [
  { label: "Product", href: GAMEPLAY_LINKS.product },
  { label: "Technology", href: GAMEPLAY_LINKS.technology },
  { label: "Model Lab", href: "/model-lab" },
  { label: "Pricing", href: "/pricing" },
  { label: "Ecosystem", href: "/ecosystem" },
  { label: "Dashboard", href: "/dashboard" },
];

/**
 * Base URL of the FORGE API gateway. When unset the app runs entirely on the
 * local demo service and nothing leaves the browser.
 */
export const API_BASE_URL: string | null = process.env.NEXT_PUBLIC_FORGE_API_URL?.trim() || null;

/**
 * Cloud GPU rendering for Gameplay Studio. Off until a FORGE GPU worker is connected in production;
 * set NEXT_PUBLIC_CLOUD_RENDERING=1 to turn the "Render in the cloud" option back on.
 */
export const CLOUD_RENDERING_ENABLED = TOKEN_CONTRACT_URL !== null || process.env.NEXT_PUBLIC_CLOUD_RENDERING === "1";
export const CLOUD_RENDERING_OFF_NOTE =
  "Cloud rendering isn't connected yet. Render on your own GPU in Chrome or Edge on a desktop computer.";

/** Use the page's loopback host in development so the guest cookie stays same-site. */
export function browserApiUrl(): string | null {
  if (!API_BASE_URL || typeof window === "undefined") return API_BASE_URL;
  return normalizeLoopbackUrl(API_BASE_URL).replace(/\/+$/, "");
}

export function normalizeLoopbackUrl(value: string): string {
  if (typeof window === "undefined") return value;
  const url = new URL(value, window.location.origin);
  const loopback = ["localhost", "127.0.0.1"];
  if (loopback.includes(url.hostname) && loopback.includes(window.location.hostname)) {
    url.hostname = window.location.hostname;
  }
  return url.href;
}
