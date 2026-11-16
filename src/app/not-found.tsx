import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <section className="container-page flex flex-1 flex-col items-center justify-center py-28 text-center">
      <p className="eyebrow">404</p>
      <h1 className="mt-3 text-4xl font-semibold tracking-[-0.03em] text-foreground sm:text-5xl">
        This page does not exist
      </h1>
      <p className="mt-4 max-w-md text-base leading-relaxed text-muted-foreground">
        The link may be out of date. The Studio and the rest of the site are still where you left them.
      </p>
      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <Button asChild size="lg">
          <Link href="/">
            Back to home
            <ArrowRight />
          </Link>
        </Button>
        <Button asChild size="lg" variant="outline">
          <Link href="/studio">Open the Studio</Link>
        </Button>
      </div>
    </section>
  );
}
