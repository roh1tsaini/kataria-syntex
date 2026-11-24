"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { notifyQueryParamChange } from "@/lib/use-query-param";

/**
 * Reports Next client navigations to the query-param hooks: the same page can
 * stay mounted while the query string changes, and that fires no popstate
 * event. Renders nothing, so the exported HTML keeps its full content; the
 * layout supplies the Suspense boundary the static export needs here.
 */
export function QueryParamSync() {
  const search = useSearchParams().toString();
  useEffect(() => {
    notifyQueryParamChange();
  }, [search]);
  return null;
}
