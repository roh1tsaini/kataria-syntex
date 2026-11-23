import { framePixels, type ScalePixels } from "./frame";
import { recognizeScale } from "./recognize";
import type { ScaleReadResult, ScaleRegion } from "./types";

export type WorkerRequest = { id: number } & (
  { raster: ScalePixels } | { bitmap: ImageBitmap; region?: ScaleRegion }
);
export type WorkerResponse =
  { id: number; result: ScaleReadResult } | { ready: true };

self.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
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
