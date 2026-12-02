import { framePixels, type ScalePixels } from "./frame";
import { recognizeScale, resetScaleHint } from "./recognize";
import type { ScaleReadResult, ScaleRegion } from "./types";

export type WorkerRequest = { id: number } & (
  { raster: ScalePixels } | { bitmap: ImageBitmap; region?: ScaleRegion }
);
/** Drops the reading remembered between frames; sent by a new scanner open. */
export type WorkerReset = { reset: true };
export type WorkerMessage = WorkerRequest | WorkerReset;
export type WorkerResponse =
  { id: number; result: ScaleReadResult } | { ready: true };

self.addEventListener("message", (event: MessageEvent<WorkerMessage>) => {
  const request = event.data;
  if ("reset" in request) {
    resetScaleHint();
    return;
  }
  let result: ScaleReadResult = { status: "unreadable", candidates: [] };
  try {
    const raster =
      "bitmap" in request
        ? framePixels(request.bitmap, request.region)
        : request.raster;
    if (raster) result = recognizeScale(raster);
  } catch {
    // A corrupt or unavailable frame can be followed by a valid one.
  } finally {
    if ("bitmap" in request) request.bitmap.close();
  }
  const response: WorkerResponse = { id: request.id, result };
  self.postMessage(response);
});
self.postMessage({ ready: true } satisfies WorkerResponse);
