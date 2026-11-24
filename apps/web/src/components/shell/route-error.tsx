"use client";

import { RotateCw } from "lucide-react";
import { copy } from "@/content/copy";
import { ThreadKnot } from "@/components/thread/thread-knot";
import { Button, ButtonLink } from "@/components/ui/button";
import { Container } from "@/components/ui/container";

/**
 * Shared route error screen for App Router `error.tsx` files: the site
 * thread caught in a knot, a short body, retry and a link home.
 */
export function RouteError({ reset }: { reset: () => void }) {
  const { errors } = copy;
  return (
    <div className="flex flex-1 flex-col justify-center overflow-x-clip py-12 md:py-20">
      <Container wide>
        <p className="font-mono text-sm text-ink-soft">{errors.routeLabel}</p>
        <h1 className="mt-4 max-w-4xl type-display-2">{errors.routeHeading}</h1>
      </Container>
      <ThreadKnot className="my-6 md:my-10" />
      <Container wide>
        <p className="max-w-xl type-lede text-ink-soft">{errors.routeBody}</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Button size="lg" onClick={() => reset()}>
            <RotateCw aria-hidden="true" />
            {errors.retry}
          </Button>
          <ButtonLink href="/" size="lg" variant="ghost">
            {errors.homeCta}
          </ButtonLink>
        </div>
      </Container>
    </div>
  );
}
