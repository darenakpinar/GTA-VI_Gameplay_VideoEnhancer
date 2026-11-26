import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { SectionHeader } from "./section";

type GuideLink = { href: string; label: string };

export function ProductGuide({ title, section, intro, links, children }: {
  title: string;
  section: "Help" | "FORGE";
  intro: string;
  links: GuideLink[];
  children: ReactNode;
}) {
  return (
    <article className="container-page py-14 sm:py-20">
      <header className="border-b border-border pb-10">
        <SectionHeader as="h1" eyebrow={section} title={title} description={intro} />
      </header>
      <div className="mt-9 grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_17rem] lg:gap-20">
        <div className="min-w-0 space-y-10">{children}</div>
        <aside aria-label="Related pages" className="surface px-5 py-4">
          <h2 className="eyebrow">Related pages</h2>
          <ul className="mt-2 divide-y divide-border">
            {links.map(({ href, label }) => (
              <li key={href}>
                <Link href={href} className="flex min-h-12 items-center justify-between gap-4 text-sm font-medium hover:text-primary">
                  {label}<ArrowUpRight aria-hidden className="size-4 text-primary" />
                </Link>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </article>
  );
}

export function GuideSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-xl font-semibold tracking-tight sm:text-2xl">{title}</h2>
      <div className="max-w-prose space-y-3 leading-relaxed text-muted-foreground">{children}</div>
    </section>
  );
}
