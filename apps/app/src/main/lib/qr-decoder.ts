import { parseQrScanId } from "@kataria-syntex/shared/next-path";
import { loginQrOrigins } from "./platform-origin";
import type {
  QrCrop,
  QrRaster,
  QrWorkerRequest,
  QrWorkerResponse,
} from "./qr-reader-worker";

// jsqr reads a narrow guide crop; a wider frame costs scan time without
// finding codes the guide cannot see.
export const MAX_SCAN_WIDTH = 640;

const DEFAULT_WORKER_TIMEOUT_MS = 2000;

type BarcodeResult = { rawValue: string };
type BarcodeDetectorLike = {
  detect: (source: CanvasImageSource) => Promise<readonly BarcodeResult[]>;
};
type BarcodeDetectorClass = {
  new (options?: { formats?: readonly string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<readonly string[]>;
};

export type QrDecoder = {
  /** Runs capability detection and warms the jsqr worker before frame 1. */
  preload: () => void;
  /**
   * Raw values of every QR code inside the guide region. Rejects with
   * `QrDecoderUnavailableError` when no decoder can scan (the platform
   * detector is absent or broken and the worker is dead or unsupported), so
   * the caller can end the scan instead of previewing forever.
   */
  decode: (
    video: HTMLVideoElement,
    region: QrCrop,
    signal: AbortSignal,
  ) => Promise<readonly string[]>;
  dispose: () => void;
};

/** No decoder can scan a frame: every path to a code is broken. */
export class QrDecoderUnavailableError extends Error {
  constructor() {
    super("QR decoder unavailable");
    this.name = "QrDecoderUnavailableError";
  }
}

/**
 * QR-login request id in a scanned payload, or null for any other code. A code
 * is only a login code when it points at this app's own origin, so a hostile
 * sticker cannot make the app query its server about an attacker's request.
 */
export function loginRequestId(data: string): string | null {
  try {
    const url = new URL(data);
    if (
      !/^https?:$/.test(url.protocol) ||
      !/^\/login\/scan\/[^/]+\/?$/.test(url.pathname) ||
      !loginQrOrigins().includes(url.origin)
    )
      return null;
    return parseQrScanId(data);
  } catch {
    return null;
  }
}

/**
 * The login code inside any payload in the frame, so a nearby sticker with an
 * unrelated QR code cannot hide the login QR.
 */
export function loginCode(values: readonly string[]): string | null {
  for (const value of values) {
    const id = loginRequestId(value);
    if (id) return id;
  }
  return null;
}

/** The platform detector is not in the DOM types, so it is read at runtime. */
function detectorClass(): BarcodeDetectorClass | null {
  const candidate = Reflect.get(globalThis, "BarcodeDetector") as unknown;
  return typeof candidate === "function"
    ? (candidate as BarcodeDetectorClass)
    : null;
}

async function supportedDetector(
  ctor: BarcodeDetectorClass,
): Promise<BarcodeDetectorLike | null> {
  if (typeof ctor.getSupportedFormats !== "function") return null;
  try {
    const formats = await ctor.getSupportedFormats();
    if (!formats.includes("qr_code")) return null;
  } catch {
    return null;
  }
  try {
    return new ctor({ formats: ["qr_code"] });
  } catch {
    return null;
  }
}

/**
 * Integer-clamped crop inside a frame, or undefined when it is too small to
 * hold a code. The worker reuses this so both scan paths crop identically.
 */
export function cropBounds(
  width: number,
  height: number,
  region?: QrCrop,
): QrCrop | undefined {
  const x = Math.max(0, Math.floor(region?.x ?? 0));
  const y = Math.max(0, Math.floor(region?.y ?? 0));
  const right = Math.min(
    width,
    Math.ceil(region ? region.x + region.width : width),
  );
  const bottom = Math.min(
    height,
    Math.ceil(region ? region.y + region.height : height),
  );
  const crop = { x, y, width: right - x, height: bottom - y };
  if (!Number.isFinite(crop.width * crop.height)) return;
  if (crop.width < 16 || crop.height < 16) return;
  return crop;
}

async function croppedBitmap(
  video: HTMLVideoElement,
  region: QrCrop,
): Promise<ImageBitmap | undefined> {
  if (typeof createImageBitmap !== "function") return;
  const bounds = cropBounds(video.videoWidth, video.videoHeight, region);
  if (!bounds) return;
  try {
    return await createImageBitmap(
      video,
      bounds.x,
      bounds.y,
      bounds.width,
      bounds.height,
    );
  } catch {
    return;
  }
}

function valuesOf(results: readonly BarcodeResult[]): readonly string[] {
  const values: string[] = [];
  for (const result of results) {
    if (result.rawValue) values.push(result.rawValue);
  }
  return values;
}

type Frame = { request: QrWorkerRequest; transfer: Transferable[] };

/**
 * Scans live camera frames with the platform `BarcodeDetector` and keeps the
 * `jsqr` worker as the fallback. The worker owns the only jsQR copy in the
 * bundle, so a worker that cannot start or crashes ends the scan (a thrown
 * `QrDecoderUnavailableError`) instead of decoding on the main thread. One
 * decoder per scan session: it caches the capability result, the worker and
 * its canvases.
 */
export function createQrDecoder(
  options: { workerTimeoutMs?: number } = {},
): QrDecoder {
  const workerTimeoutMs = options.workerTimeoutMs ?? DEFAULT_WORKER_TIMEOUT_MS;
  let detecting: Promise<BarcodeDetectorLike | null> | undefined;
  let nativeBroken = false;
  let worker: Worker | undefined;
  let workerFailed = false;
  let nextId = 0;
  let pending:
    | {
        id: number;
        resolve: (values: readonly string[] | undefined) => void;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  let disposed = false;
  // Scan frames arrive continuously, so both canvases are reused.
  let canvas: HTMLCanvasElement | undefined;
  let context: CanvasRenderingContext2D | null = null;

  /** Resolves to the ready detector, or null when jsqr has to scan. */
  function detector(): Promise<BarcodeDetectorLike | null> {
    detecting ??= (async () => {
      const ctor = detectorClass();
      return ctor ? await supportedDetector(ctor) : null;
    })().catch(() => null);
    return detecting;
  }

  function finish(values: readonly string[] | undefined) {
    const request = pending;
    pending = undefined;
    if (!request) return;
    clearTimeout(request.timer);
    request.resolve(values);
  }

  /** A broken worker is dropped for the session; `decode` then throws. */
  function failWorker() {
    workerFailed = true;
    const current = worker;
    worker = undefined;
    if (current) {
      current.onmessage = null;
      current.onerror = null;
      current.onmessageerror = null;
      current.terminate();
    }
    finish(undefined);
  }

  function onWorkerMessage(event: MessageEvent<QrWorkerResponse>) {
    const data = event.data;
    if ("ready" in data) return;
    if (data.id !== pending?.id) return;
    if ("error" in data) {
      // The worker could not load its decoder at all, so it is no use for
      // this session: fail the frame, and `decode` surfaces the failure.
      failWorker();
      return;
    }
    finish(data.values);
  }

  function ensureWorker(): Worker | undefined {
    if (worker) return worker;
    if (workerFailed || disposed || typeof Worker !== "function") {
      workerFailed = true;
      return;
    }
    try {
      worker = new Worker(new URL("./qr-reader-worker.ts", import.meta.url), {
        type: "module",
      });
      worker.onmessage = onWorkerMessage;
      worker.onerror = failWorker;
      worker.onmessageerror = failWorker;
    } catch {
      // No worker support: the worker owns the only decoder, so no scan runs.
      workerFailed = true;
      return;
    }
    return worker;
  }

  function drawRegion(
    video: HTMLVideoElement,
    region: QrCrop,
    maxWidth?: number,
  ): HTMLCanvasElement | undefined {
    const bounds = cropBounds(video.videoWidth, video.videoHeight, region);
    if (!bounds) return;
    canvas ??= document.createElement("canvas");
    context ??= canvas.getContext("2d", { willReadFrequently: true });
    const active = context;
    if (!active) return;
    const scale = maxWidth ? Math.min(1, maxWidth / bounds.width) : 1;
    const width = Math.max(1, Math.round(bounds.width * scale));
    const height = Math.max(1, Math.round(bounds.height * scale));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    active.clearRect(0, 0, width, height);
    active.drawImage(
      video,
      bounds.x,
      bounds.y,
      bounds.width,
      bounds.height,
      0,
      0,
      width,
      height,
    );
    return canvas;
  }

  function raster(
    video: HTMLVideoElement,
    region: QrCrop,
  ): QrRaster | undefined {
    const source = drawRegion(video, region, MAX_SCAN_WIDTH);
    if (!source || !context) return;
    const pixels = context.getImageData(0, 0, source.width, source.height);
    return { width: pixels.width, height: pixels.height, pixels: pixels.data };
  }

  async function nativeValues(
    active: BarcodeDetectorLike,
    video: HTMLVideoElement,
    region: QrCrop,
  ): Promise<readonly string[]> {
    const bitmap = await croppedBitmap(video, region);
    if (bitmap) {
      try {
        return valuesOf(await active.detect(bitmap));
      } finally {
        bitmap.close();
      }
    }
    // Cropped capture is unsupported here, so the reused canvas is scanned.
    const source = drawRegion(video, region);
    if (!source) return [];
    return valuesOf(await active.detect(source));
  }

  /** Builds the worker request, preferring zero-copy cropped bitmaps. */
  async function workerFrame(
    video: HTMLVideoElement,
    region: QrCrop,
  ): Promise<Frame | undefined> {
    const id = ++nextId;
    if (
      typeof OffscreenCanvas !== "undefined" &&
      typeof createImageBitmap === "function"
    ) {
      const cropped = await croppedBitmap(video, region);
      if (cropped)
        return { request: { id, bitmap: cropped }, transfer: [cropped] };
      try {
        const whole = await createImageBitmap(video);
        return { request: { id, bitmap: whole, region }, transfer: [whole] };
      } catch {
        // Fall through to pixels captured on this thread.
      }
    }
    const pixels = raster(video, region);
    if (!pixels) return;
    return {
      request: { id, raster: pixels },
      transfer: [pixels.pixels.buffer],
    };
  }

  /** True once no worker can scan a frame, so no bitmap is captured for it. */
  function workerUnavailable(): boolean {
    return workerFailed || disposed || typeof Worker !== "function";
  }

  /** Releases a captured bitmap that the worker never took. */
  function discard(frame: Frame | undefined) {
    if (frame && "bitmap" in frame.request) frame.request.bitmap.close();
  }

  /** undefined means the worker is unusable, which `decode` surfaces. */
  function postWorkerFrame(
    frame: Frame,
  ): Promise<readonly string[] | undefined> {
    const target = ensureWorker();
    if (!target) {
      discard(frame);
      return Promise.resolve(undefined);
    }
    return new Promise<readonly string[] | undefined>((resolve) => {
      pending = {
        id: frame.request.id,
        resolve,
        timer: setTimeout(failWorker, workerTimeoutMs),
      };
      try {
        target.postMessage(frame.request, frame.transfer);
      } catch {
        // The frame never reached the worker, so its bitmap is still ours.
        discard(frame);
        failWorker();
      }
    });
  }

  return {
    preload() {
      if (disposed) return;
      // Without the platform detector the fallback worker is known to be
      // needed, so it loads in parallel with the camera permission prompt.
      if (!detectorClass()) {
        ensureWorker();
        return;
      }
      void detector().then((active) => {
        if (active || disposed) return;
        ensureWorker();
      });
    },

    async decode(video, region, signal) {
      if (disposed || signal.aborted || pending) return [];
      const active = nativeBroken ? null : await detector();
      if (signal.aborted) return [];
      if (active) {
        try {
          return await nativeValues(active, video, region);
        } catch {
          // A broken platform decoder must not break the camera preview.
          nativeBroken = true;
        }
      }
      // A dead worker or missing worker support skips the capture altogether,
      // so no bitmap is made and dropped on every frame. The worker owns the
      // only decoder copy, so there is no main-thread scan behind it.
      if (!workerUnavailable()) {
        const frame = await workerFrame(video, region);
        if (signal.aborted) {
          discard(frame);
          return [];
        }
        // No raster this frame (a crop too small to hold a code) is a miss,
        // not a failure: nothing was ever posted to the worker.
        if (!frame) return [];
        const values = await postWorkerFrame(frame);
        if (disposed || signal.aborted) return [];
        if (values) return values;
        // The worker died on this frame (crash, timeout or a decoder it
        // could not load): fall through to the throw below.
      }
      // No decoder can scan: the platform detector is absent or broken and
      // the worker is dead or unsupported. Throwing ends the camera stream
      // into its error state instead of previewing forever over a scanner
      // that can never read a code.
      throw new QrDecoderUnavailableError();
    },

    dispose() {
      disposed = true;
      failWorker();
      canvas = undefined;
      context = null;
    },
  };
}
