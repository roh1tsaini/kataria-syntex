"use client";

import { RouteError } from "@/components/shell/route-error";

export default function MainError({ reset }: { reset: () => void }) {
  return <RouteError reset={reset} />;
}
