import { cropBounds, MAX_SCAN_WIDTH } from "./qr-decoder";

/**
 * jsqr, loaded on the first frame instead of with the worker.
 *
 * A static import here put a second full copy of jsqr inside the worker bundle
 * while the main-thread fallback in `qr-decoder` also pulled one in, and the
 * overlap made the bundler warn that the dynamic import could not be split.
 * Loading it dynamically from both sides leaves one shared chunk and keeps the
 * decoder off the worker's start-up path.
 */
let decoder: Promise<typeof import("jsqr").default> | undefined;

function loadDecoder(): Promise<typeof import("jsqr").default> {
  decoder ??= import("jsqr").then(
    (module) => module.default,
    (error: unknown) => {
      // A rejected import must not stay cached: it would fail every later
      // frame for the life of the worker instead of retrying the load.
      decoder = undefined;
      throw error;
    },
  );
  return decoder;
}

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
  | { id: number; values: readonly string[] }
  // The decoder chunk itself could not be loaded, so this frame and every
  // later one belong to the main thread.
  | { id: number; error: true }
  | { ready: true };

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

/** Values in one frame; a corrupt or oversized frame simply yields none. */
function scanFrame(
  scan: typeof import("jsqr").default,
  request: QrWorkerRequest,
): readonly string[] {
  try {
    const raster =
      "bitmap" in request
        ? bitmapPixels(request.bitmap, request.region)
        : request.raster;
    if (!raster) return [];
    const qr = scan(raster.pixels, raster.width, raster.height);
    return qr?.data ? [qr.data] : [];
  } catch {
    // A corrupt or oversized frame can be followed by a valid one.
    return [];
  }
}

self.addEventListener(
  "message",
  async (event: MessageEvent<QrWorkerRequest>) => {
    const request = event.data;
    let response: QrWorkerResponse;
    try {
      // The decoder is awaited outside the frame `try`: a missing jsqr chunk
      // is the worker's own failure, not a bad frame, and the main thread has
      // to hear about it so this session can decode there instead.
      const scan = await loadDecoder();
      response = { id: request.id, values: scanFrame(scan, request) };
    } catch {
      response = { id: request.id, error: true };
    } finally {
      if ("bitmap" in request) request.bitmap.close();
    }
    self.postMessage(response);
  },
);
self.postMessage({ ready: true } satisfies QrWorkerResponse);
