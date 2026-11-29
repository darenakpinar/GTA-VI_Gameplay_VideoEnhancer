import Link from "next/link";
import { API_BASE_URL } from "@/lib/config/site";
import { Logo } from "./logo";

const COLUMNS = [
  {
    title: "ClipRescue",
    links: [
      { label: "Studio", href: "/studio" },
      { label: "Dashboard", href: "/dashboard" },
      { label: "Pricing", href: "/pricing" },
    ],
  },
  {
    title: "FORGE",
    links: [
      { label: "Technology", href: "/technology" },
      { label: "Ecosystem", href: "/ecosystem" },
      { label: "How it works", href: "/how-it-works" },
    ],
  },
  {
    title: "Help",
    links: [
      { label: "FAQ", href: "/faq" },
      { label: "Supported formats", href: "/supported-formats" },
      { label: "Privacy", href: "/privacy" },
    ],
  },
] as const;

export function SiteFooter() {
  return (
    <footer className="site-footer mt-auto border-t border-border-tint bg-card">
      <div className="container-page py-14">
        <div className="grid gap-10 md:grid-cols-[1.4fr_2fr]">
          <div className="max-w-sm">
            <Link href="/" aria-label="FORGE home" className="inline-block rounded-lg">
              <Logo />
            </Link>
            <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
              FORGE builds AI media-restoration technology. ClipRescue, our video-enhancement
              platform, is the first product.
            </p>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground" data-testid="rockstar-disclaimer">
              FORGE is an independent project. We are not affiliated with, endorsed by or sponsored by
              Rockstar Games or Take-Two Interactive.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3">
            {COLUMNS.map((column) => (
              <nav key={column.title} aria-label={column.title}>
                <h2 className="text-sm font-semibold text-foreground">{column.title}</h2>
                <ul className="mt-3 flex flex-col gap-1">
                  {column.links.map((link) => (
                    <li key={link.label}>
                      <Link
                        href={link.href}
                        className="inline-flex min-h-9 items-center rounded-md text-sm text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>
        </div>

        <div className="mt-12 grid gap-4 border-t border-border pt-6 text-xs leading-relaxed text-muted-foreground md:grid-cols-2">
          {API_BASE_URL !== null ? (
            <p>
              Gameplay Studio exports AI-interpolated 60 FPS gameplay with optional 1440p or 4K
              upscaling, rendered on your GPU or on FORGE cloud GPU workers.
            </p>
          ) : (
            <p>
              <strong className="font-medium text-foreground">Phase 1 preview.</strong> ClipRescue runs in
              demo mode: processing is simulated in your browser, no AI enhancement is performed and no
              enhanced video is produced.
            </p>
          )}
          <p>
            <Link href="/pricing#wallet-preview" className="font-medium text-foreground underline underline-offset-4">$FORGE contract and holder access</Link>. Nothing on this site is financial advice or a promise of future
            value.
          </p>
        </div>
        <p className="mt-6 text-xs leading-relaxed text-muted-foreground">
          © 2026 FORGE. All rights reserved. Grand Theft Auto and GTA are trademarks of Take-Two
          Interactive Software, Inc.
        </p>
      </div>
    </footer>
  );
}
