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
      { label: "Technology", href: "/#technology" },
      { label: "Ecosystem", href: "/ecosystem" },
      { label: "How it works", href: "/#how-it-works" },
    ],
  },
  {
    title: "Help",
    links: [
      { label: "FAQ", href: "/#faq" },
      { label: "Supported formats", href: "/#faq" },
      { label: "Privacy", href: "/#faq" },
    ],
  },
] as const;

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-border-tint bg-card">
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
              <strong className="font-medium text-slate-700">Phase 2 preview.</strong> ClipRescue runs
              Standard Enhancement: conventional FFmpeg processing, not AI. AI restoration is not
              available yet.
            </p>
          ) : (
            <p>
              <strong className="font-medium text-slate-700">Phase 1 preview.</strong> ClipRescue runs in
              demo mode: processing is simulated in your browser, no AI enhancement is performed and no
              enhanced video is produced.
            </p>
          )}
          <p>
            <strong className="font-medium text-slate-700">$FORGE is planned, not live.</strong> No token
            has been issued or offered. Nothing on this site is financial advice or a promise of future
            value.
          </p>
        </div>
        <p className="mt-6 text-xs text-muted-foreground">© 2026 FORGE. All rights reserved.</p>
      </div>
    </footer>
  );
}
