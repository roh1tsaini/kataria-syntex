/**
 * Browser-test stand-in for `@/lib/scale-reading` (aliased in vite.config.ts
 * only when KC_UI_TEST=1). Each test scripts what the "display" shows through
 * `window.__kcScaleScript`, set with `page.addInitScript`.
 */
import type {
  ScaleReadResult,
  ScaleReader,
} from "../../../src/main/lib/scale-reading/types";

export type {
  ScaleFrame,
  ScaleReadResult,
  ScaleReader,
  ScaleReading,
  ScaleRegion,
} from "../../../src/main/lib/scale-reading/types";

export type ScaleScript = {
  /** Display texts in order; null is an unreadable frame. The last one repeats. */
  reads: (string | null)[];
  loadDelayMs?: number;
  failLoad?: boolean;
};

declare global {
  interface Window {
    __kcScaleScript?: ScaleScript;
  }
}

export async function loadScaleReader(): Promise<ScaleReader> {
  const script = window.__kcScaleScript ?? { reads: [null] };
  if (script.loadDelayMs)
    await new Promise((resolve) => setTimeout(resolve, script.loadDelayMs));
  if (script.failLoad) throw new Error("Scripted reader failure");
  let index = 0;
  return {
    async read(): Promise<ScaleReadResult> {
      const text = script.reads[Math.min(index, script.reads.length - 1)];
      index += 1;
      if (text === null || text === undefined)
        return { status: "unreadable", candidates: [] };
      const reading = { text, kg: Number(text), confidence: 0.95 };
      return { status: "read", reading, candidates: [reading] };
    },
    reset() {},
    dispose() {},
  };
}
