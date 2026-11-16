export const SITE = {
  name: "FORGE",
  product: "ClipRescue",
  token: "$FORGE",
  tagline: "Make Every Frame Count.",
  description:
    "FORGE is building ClipRescue, an AI video-enhancement platform for upscaling, restoring and cleaning up footage.",
} as const;

export interface NavItem {
  label: string;
  href: string;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { label: "Product", href: "/#product" },
  { label: "Technology", href: "/#technology" },
  { label: "Pricing", href: "/pricing" },
  { label: "Ecosystem", href: "/ecosystem" },
  { label: "Dashboard", href: "/dashboard" },
];

/**
 * Base URL of the FORGE API gateway. When unset the app runs entirely on the
 * local demo service and nothing leaves the browser.
 */
export const API_BASE_URL: string | null = process.env.NEXT_PUBLIC_FORGE_API_URL?.trim() || null;
