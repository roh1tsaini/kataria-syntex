import jsQR from "jsqr";
import { cropBounds, MAX_SCAN_WIDTH } from "./qr-decoder";

/** A crop of the camera image in source pixels. */
export type QrCrop = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type QrRaster = {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
};

// Bitmaps are cropped on the main thread when the shell supports it, so the
// worker builds pixels straight from a transferred bitmap. `region` covers the
// shells where only an uncropped bitmap can be captured.
export type QrWorkerRequest = { id: number } & (
  { bitmap: ImageBitmap; region?: QrCrop } | { raster: QrRaster }
);

export type QrWorkerResponse =
  { id: number; values: readonly string[] } | { ready: true };

// Scans are one at a time, so a single canvas serves every frame.
let canvas: OffscreenCanvas | undefined;

/** Crop, downscale and read back one bitmap without touching the main thread. */
function bitmapPixels(
  bitmap: ImageBitmap,
  region?: QrCrop,
): QrRaster | undefined {
  const bounds = cropBounds(bitmap.width, bitmap.height, region);
  if (!bounds) return;
  const scale = Math.min(1, MAX_SCAN_WIDTH / bounds.width);
  const width = Math.max(1, Math.round(bounds.width * scale));
  const height = Math.max(1, Math.round(bounds.height * scale));
  if (!canvas) canvas = new OffscreenCanvas(width, height);
  else if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return;
  context.clearRect(0, 0, width, height);
  context.drawImage(
    bitmap,
    bounds.x,
    bounds.y,
    bounds.width,
    bounds.height,
    0,
    0,
    width,
    height,
  );
  const raster = context.getImageData(0, 0, width, height);
  return { width: raster.width, height: raster.height, pixels: raster.data };
}

self.addEventListener("message", (event: MessageEvent<QrWorkerRequest>) => {
  const request = event.data;
  let values: readonly string[] = [];
  try {
    const raster =
      "bitmap" in request
        ? bitmapPixels(request.bitmap, request.region)
        : request.raster;
    if (raster) {
      const qr = jsQR(raster.pixels, raster.width, raster.height);
      if (qr?.data) values = [qr.data];
    }
  } catch {
    // A corrupt or oversized frame can be followed by a valid one.
  } finally {
    if ("bitmap" in request) request.bitmap.close();
  }
  const response: QrWorkerResponse = { id: request.id, values };
  self.postMessage(response);
});
self.postMessage({ ready: true } satisfies QrWorkerResponse);
