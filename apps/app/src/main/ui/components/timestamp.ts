import { fmtDateTime } from "@kataria-syntex/app-core";

/** Formats a saved moment in the app's date style without seconds:
 *  "24 Nov 2026, 3:45 pm". Delegates to `@kataria-syntex/app-core`. */
export function formatTimestamp(iso: string): string {
  return fmtDateTime(iso);
}
