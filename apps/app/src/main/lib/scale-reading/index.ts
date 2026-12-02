import type { ScaleReader } from "./types";

export type {
  ScaleFrame,
  ScaleReadOptions,
  ScaleReadResult,
  ScaleReader,
  ScaleReading,
  ScaleRegion,
} from "./types";

/**
 * Lazy entry point: the recognition engine and its worker load only when
 * scanning starts. Each call takes a lease on the shared warm worker; dispose
 * the lease to hand it back for the next scan.
 */
export async function loadScaleReader(): Promise<ScaleReader> {
  const { scaleReaders } = await import("./engine");
  return scaleReaders.acquire();
}
