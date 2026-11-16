"use client";

import { useEffect } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Route-level error boundary: keeps the header and footer usable if a page throws. */
export default function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <section role="alert" className="container-page flex flex-1 flex-col items-center justify-center py-28 text-center">
      <p className="eyebrow">Something went wrong</p>
      <h1 className="mt-3 text-4xl font-semibold tracking-[-0.03em] text-foreground sm:text-5xl">
        This page hit an unexpected error
      </h1>
      <p className="mt-4 max-w-md text-base leading-relaxed text-muted-foreground">
        Nothing was lost on our side. Reloading this view usually fixes it.
      </p>
      <Button type="button" size="lg" className="mt-8" onClick={() => retry()}>
        <RefreshCw />
        Try again
      </Button>
    </section>
  );
}
