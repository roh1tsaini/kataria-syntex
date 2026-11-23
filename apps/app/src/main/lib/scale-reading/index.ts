export type {
  ScaleFrame,
  ScaleReadResult,
  ScaleReader,
  ScaleReading,
  ScaleRegion,
} from "./types";

/** Lazy entry point: the recognition engine and any model files load only when scanning starts. */
export async function loadScaleReader() {
  const { createScaleReader } = await import("./engine");
  return createScaleReader();
}
