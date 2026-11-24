"use client";

import { RouteError } from "@/components/shell/route-error";

/** The card has no shared layout, so the error screen brings its own main. */
export default function LinksError({ reset }: { reset: () => void }) {
  return (
    <main id="main" tabIndex={-1} className="flex flex-1 flex-col">
      <RouteError reset={reset} />
    </main>
  );
}
