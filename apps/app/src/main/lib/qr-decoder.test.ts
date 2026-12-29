import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  createQrDecoder,
  loginCode,
  loginRequestId,
  QrDecoderUnavailableError,
} from "./qr-decoder";
import type {
  QrCrop,
  QrWorkerRequest,
  QrWorkerResponse,
} from "./qr-reader-worker";

const APP_ORIGIN = "https://app.kataria.test";
const LOGIN_URL = `${APP_ORIGIN}/login/scan/AbCdEf1234`;

const video = {
  videoWidth: 1280,
  videoHeight: 720,
} as unknown as HTMLVideoElement;
// Fractions in the guide region must be clamped to whole pixels.
const region: QrCrop = { x: 100.4, y: 50.6, width: 300.2, height: 300.4 };
const crop = { x: 100, y: 50, width: 301, height: 301 };

// The decoder reads platform APIs from globals, so tests install stand-ins and
// put the originals back afterwards.
const saved = new Map<string, { exists: boolean; value: unknown }>();

function setGlobal(name: string, value: unknown) {
  if (!saved.has(name)) {
    saved.set(name, {
      exists: name in globalThis,
      value: Reflect.get(globalThis, name),
    });
  }
  Reflect.set(globalThis, name, value);
}

function restoreGlobals() {
  for (const [name, entry] of saved) {
    if (entry.exists) Reflect.set(globalThis, name, entry.value);
    else Reflect.deleteProperty(globalThis, name);
  }
  saved.clear();
}

function flush() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** A dead decoder surfaces instead of silently finding no values. */
async function expectUnavailable(promise: Promise<unknown>) {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(QrDecoderUnavailableError);
}

function fakeBitmap(width: number, height: number) {
  const bitmap = {
    width,
    height,
    closed: false,
    close() {
      bitmap.closed = true;
    },
  };
  return bitmap;
}

function fakeCanvas() {
  const context = {
    clearRect() {},
    drawImage() {},
    getImageData(_x: number, _y: number, width: number, height: number) {
      return { width, height, data: new Uint8ClampedArray(width * height * 4) };
    },
  };
  return { width: 0, height: 0, getContext: () => context };
}

function respond(
  worker: FakeWorker,
  request: QrWorkerRequest,
  values: readonly string[],
) {
  const event = {
    data: { id: request.id, values },
  } as unknown as MessageEvent<QrWorkerResponse>;
  worker.onmessage?.(event);
}

class FakeWorker {
  static instances: FakeWorker[] = [];
  static reply: (worker: FakeWorker, request: QrWorkerRequest) => void =
    () => {};
  onmessage: ((event: MessageEvent<QrWorkerResponse>) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = false;
  readonly requests: QrWorkerRequest[] = [];
  readonly transfers: Transferable[][] = [];

  constructor(_url: URL, _options?: { type: string }) {
    FakeWorker.instances.push(this);
  }

  postMessage(request: QrWorkerRequest, transfer?: Transferable[]) {
    this.requests.push(request);
    this.transfers.push(transfer ?? []);
    FakeWorker.reply(this, request);
  }

  terminate() {
    this.terminated = true;
  }

  /** Signals a broken worker the way a real one would. */
  crash() {
    this.onerror?.();
  }
}

function onlyWorker(): FakeWorker {
  expect(FakeWorker.instances).toHaveLength(1);
  const [worker] = FakeWorker.instances;
  return worker;
}

/** The page origin the web shell compares a scanned login code against. */
function pageOrigin(origin = APP_ORIGIN) {
  setGlobal("window", { location: { origin } });
}

beforeEach(() => {
  FakeWorker.instances = [];
  FakeWorker.reply = (worker, request) => respond(worker, request, []);
  setGlobal("Worker", FakeWorker);
  setGlobal("document", { createElement: () => fakeCanvas() });
  pageOrigin();
});

afterEach(() => {
  restoreGlobals();
});

describe("qr login ids", () => {
  test("accepts only login scan links on this app's own origin", () => {
    expect(loginRequestId(LOGIN_URL)).toBe("AbCdEf1234");
    expect(loginRequestId(`${APP_ORIGIN}/login/scan/AbCdEf1234/`)).toBe(
      "AbCdEf1234",
    );
    for (const rejected of [
      "https://app.kataria.test/login/scan/AbCdEf1234/extra",
      "https://app.kataria.test/promo",
      // A login-shaped link on a foreign host is not this app's login code.
      "https://evil.test/login/scan/AbCdEf1234",
      "http://app.kataria.test/login/scan/AbCdEf1234",
      "threads://login/scan/AbCdEf1234",
      "AbCdEf1234",
      "not a url",
      "",
    ]) {
      expect(loginRequestId(rejected)).toBeNull();
    }
  });

  test("matches the origin the page is served from, port included", () => {
    pageOrigin("http://lan.test:8080");
    expect(loginRequestId("http://lan.test:8080/login/scan/AbCdEf1234/")).toBe(
      "AbCdEf1234",
    );
    expect(loginRequestId(LOGIN_URL)).toBeNull();
  });

  test("finds the login code among unrelated codes", () => {
    expect(loginCode([])).toBeNull();
    expect(loginCode(["https://promo.test/sticker"])).toBeNull();
    expect(loginCode(["https://promo.test/sticker", LOGIN_URL])).toBe(
      "AbCdEf1234",
    );
  });

  test("matches a baked origin written with capitals and a default port", () => {
    // The server prints `new URL(...).origin`, so a baked value that the
    // APP_URL validators accept but the parser rewrites must still match it.
    const saved = process.env.VITE_API_URL;
    process.env.VITE_API_URL = "https://App.Kataria.Test:443";
    try {
      expect(loginRequestId(LOGIN_URL)).toBe("AbCdEf1234");
      expect(
        loginRequestId("https://App.Kataria.Test:443/login/scan/ZyXwVu9876"),
      ).toBe("ZyXwVu9876");
    } finally {
      if (saved === undefined) delete process.env.VITE_API_URL;
      else process.env.VITE_API_URL = saved;
    }
  });

  test("accepts the development API origin in a development build only", () => {
    // Electron in development bakes no origin, so its page sits on the Vite
    // port while the development API prints codes for its own port.
    const savedUrl = process.env.VITE_API_URL;
    const savedDev = process.env.DEV;
    delete process.env.VITE_API_URL;
    process.env.DEV = "true";
    setGlobal("window", {
      desktop: { api: () => Promise.reject(new Error("unused")) },
      location: { origin: "http://localhost:1420", hostname: "localhost" },
    });
    const devCode = "http://localhost:3000/login/scan/AbCdEf1234";
    try {
      expect(loginRequestId(devCode)).toBe("AbCdEf1234");
      // Bun can default an unset DEV to true, so off is written as empty.
      process.env.DEV = "";
      // A production build bakes its origin, so nothing is widened there.
      expect(loginRequestId(devCode)).toBeNull();
    } finally {
      if (savedUrl === undefined) delete process.env.VITE_API_URL;
      else process.env.VITE_API_URL = savedUrl;
      if (savedDev === undefined) delete process.env.DEV;
      else process.env.DEV = savedDev;
    }
  });
});

describe("platform BarcodeDetector", () => {
  test("scans the clamped guide crop and returns decoded values", async () => {
    const crops: number[][] = [];
    const bitmaps: ReturnType<typeof fakeBitmap>[] = [];
    const detected: CanvasImageSource[] = [];
    class FakeDetector {
      static created = 0;
      static async getSupportedFormats() {
        return ["qr_code", "ean_13"];
      }
      constructor(_options?: { formats?: readonly string[] }) {
        FakeDetector.created += 1;
      }
      async detect(source: CanvasImageSource) {
        detected.push(source);
        return [{ rawValue: LOGIN_URL }];
      }
    }
    setGlobal("BarcodeDetector", FakeDetector);
    setGlobal(
      "createImageBitmap",
      async (_source: unknown, ...box: number[]) => {
        crops.push(box);
        const bitmap = fakeBitmap(box[2], box[3]);
        bitmaps.push(bitmap);
        return bitmap;
      },
    );

    const decoder = createQrDecoder();
    const values = await decoder.decode(
      video,
      region,
      new AbortController().signal,
    );

    expect(values).toEqual([LOGIN_URL]);
    expect(crops).toEqual([[crop.x, crop.y, crop.width, crop.height]]);
    expect(detected[0]).toBe(bitmaps[0] as unknown as CanvasImageSource);
    // The crop is released even though the scan succeeded.
    expect(bitmaps[0]?.closed).toBe(true);
    decoder.dispose();
  });

  test("returns every code so a nearby sticker cannot hide the login QR", async () => {
    class FakeDetector {
      static async getSupportedFormats() {
        return ["qr_code"];
      }
      async detect() {
        return [
          { rawValue: "https://promo.test/sticker" },
          { rawValue: LOGIN_URL },
        ];
      }
    }
    setGlobal("BarcodeDetector", FakeDetector);
    setGlobal("createImageBitmap", async () => fakeBitmap(301, 301));

    const decoder = createQrDecoder();
    const values = await decoder.decode(
      video,
      region,
      new AbortController().signal,
    );

    expect(values).toHaveLength(2);
    expect(loginCode(values)).toBe("AbCdEf1234");
    decoder.dispose();
  });

  test("uses the reused canvas when cropped capture is unsupported", async () => {
    const drawn: unknown[][] = [];
    class FakeDetector {
      static async getSupportedFormats() {
        return ["qr_code"];
      }
      async detect(source: CanvasImageSource) {
        return source === undefined ? [] : [{ rawValue: LOGIN_URL }];
      }
    }
    setGlobal("BarcodeDetector", FakeDetector);
    setGlobal("createImageBitmap", () => {
      throw new Error("cropped capture unsupported");
    });
    setGlobal("document", {
      createElement: () => {
        const canvas = fakeCanvas();
        const context = canvas.getContext();
        context.drawImage = (...args: unknown[]) => void drawn.push(args);
        return canvas;
      },
    });

    const decoder = createQrDecoder();
    const values = await decoder.decode(
      video,
      region,
      new AbortController().signal,
    );

    expect(values).toEqual([LOGIN_URL]);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]?.slice(1)).toEqual([
      crop.x,
      crop.y,
      crop.width,
      crop.height,
      0,
      0,
      crop.width,
      crop.height,
    ]);
    decoder.dispose();
  });

  test("starts the jsqr worker when qr_code is not a supported format", async () => {
    class FakeDetector {
      static created = 0;
      static async getSupportedFormats() {
        return ["ean_13"];
      }
      constructor() {
        FakeDetector.created += 1;
      }
      async detect() {
        return [];
      }
    }
    setGlobal("BarcodeDetector", FakeDetector);
    FakeWorker.reply = (worker, request) =>
      respond(worker, request, [LOGIN_URL]);

    const decoder = createQrDecoder();
    const values = await decoder.decode(
      video,
      region,
      new AbortController().signal,
    );

    expect(values).toEqual([LOGIN_URL]);
    expect(FakeDetector.created).toBe(0);
    expect(onlyWorker().requests).toHaveLength(1);
    decoder.dispose();
  });

  test("starts the jsqr worker when the format list rejects", async () => {
    class FakeDetector {
      static async getSupportedFormats(): Promise<readonly string[]> {
        throw new Error("unsupported");
      }
      async detect() {
        return [];
      }
    }
    setGlobal("BarcodeDetector", FakeDetector);
    FakeWorker.reply = (worker, request) =>
      respond(worker, request, [LOGIN_URL]);

    const decoder = createQrDecoder();
    const values = await decoder.decode(
      video,
      region,
      new AbortController().signal,
    );

    expect(values).toEqual([LOGIN_URL]);
    expect(onlyWorker().requests).toHaveLength(1);
    decoder.dispose();
  });

  test("falls back to jsqr for this and later frames when detect throws", async () => {
    let detects = 0;
    class FakeDetector {
      static async getSupportedFormats() {
        return ["qr_code"];
      }
      async detect(): Promise<readonly { rawValue: string }[]> {
        detects += 1;
        throw new Error("broken platform decoder");
      }
    }
    setGlobal("BarcodeDetector", FakeDetector);
    setGlobal("createImageBitmap", async () => fakeBitmap(301, 301));
    FakeWorker.reply = (worker, request) =>
      respond(worker, request, [LOGIN_URL]);

    const decoder = createQrDecoder();
    const controller = new AbortController();
    const first = await decoder.decode(video, region, controller.signal);
    const second = await decoder.decode(video, region, controller.signal);

    expect(first).toEqual([LOGIN_URL]);
    expect(second).toEqual([LOGIN_URL]);
    // The broken detector is never called again in this session.
    expect(detects).toBe(1);
    expect(onlyWorker().requests).toHaveLength(2);
    decoder.dispose();
  });
});

describe("jsqr worker", () => {
  test("preloads the worker before the first frame when no detector exists", async () => {
    Reflect.deleteProperty(globalThis, "BarcodeDetector");
    const decoder = createQrDecoder();
    decoder.preload();

    expect(FakeWorker.instances).toHaveLength(1);
    const worker = onlyWorker();
    expect(worker.requests).toHaveLength(0);

    FakeWorker.reply = (target, request) =>
      respond(target, request, [LOGIN_URL]);
    const values = await decoder.decode(
      video,
      region,
      new AbortController().signal,
    );

    expect(values).toEqual([LOGIN_URL]);
    // The preloaded worker is the one that scans, not a second one.
    expect(onlyWorker()).toBe(worker);
    decoder.dispose();
  });

  test("preloads the worker after capability detection fails", async () => {
    class FakeDetector {
      static async getSupportedFormats() {
        return ["ean_13"];
      }
      async detect() {
        return [];
      }
    }
    setGlobal("BarcodeDetector", FakeDetector);
    const decoder = createQrDecoder();
    decoder.preload();
    await flush();

    expect(FakeWorker.instances).toHaveLength(1);
    decoder.dispose();
  });

  test("transfers a cropped bitmap to the worker when offscreen canvases exist", async () => {
    Reflect.deleteProperty(globalThis, "BarcodeDetector");
    const jobs: unknown[] = [];
    setGlobal(
      "OffscreenCanvas",
      class {
        constructor(width: number, height: number) {
          jobs.push([width, height]);
        }
      },
    );
    const bitmap = fakeBitmap(301, 301);
    setGlobal("createImageBitmap", async () => bitmap);
    FakeWorker.reply = (worker, request) =>
      respond(worker, request, [LOGIN_URL]);

    const decoder = createQrDecoder();
    decoder.preload();
    const values = await decoder.decode(
      video,
      region,
      new AbortController().signal,
    );

    const worker = onlyWorker();
    const [request] = worker.requests;
    expect(request).toEqual({
      id: 1,
      bitmap: bitmap as unknown as ImageBitmap,
    });
    expect(worker.transfers[0]).toEqual([bitmap as unknown as Transferable]);
    expect(values).toEqual([LOGIN_URL]);
    decoder.dispose();
  });

  test("throws when the worker reports a failed decoder load", async () => {
    Reflect.deleteProperty(globalThis, "BarcodeDetector");
    let scanned = 0;
    setGlobal("document", {
      createElement: () => {
        const canvas = fakeCanvas();
        const context = canvas.getContext();
        context.drawImage = () => {
          scanned += 1;
        };
        return canvas;
      },
    });
    // The worker loaded no jsqr chunk, so it answers with an error instead of
    // values; the worker owns the only decoder copy, so the caller is told
    // no decoder can scan, and later frames do not even capture one for the
    // dead worker.
    FakeWorker.reply = (worker, request) =>
      worker.onmessage?.({
        data: { id: request.id, error: true },
      } as unknown as MessageEvent<QrWorkerResponse>);

    const decoder = createQrDecoder();
    decoder.preload();
    const controller = new AbortController();
    await expectUnavailable(decoder.decode(video, region, controller.signal));

    // One raster was captured for the worker frame; no second raster is drawn.
    expect(scanned).toBe(1);
    const worker = onlyWorker();
    expect(worker.terminated).toBe(true);
    expect(worker.requests).toHaveLength(1);
    await expectUnavailable(decoder.decode(video, region, controller.signal));
    expect(scanned).toBe(1);
    expect(worker.requests).toHaveLength(1);
    expect(FakeWorker.instances).toHaveLength(1);
    decoder.dispose();
  });

  test("throws when the worker crashes", async () => {
    Reflect.deleteProperty(globalThis, "BarcodeDetector");
    FakeWorker.reply = (worker) => worker.crash();

    const decoder = createQrDecoder();
    decoder.preload();
    const controller = new AbortController();
    await expectUnavailable(decoder.decode(video, region, controller.signal));
    await expectUnavailable(decoder.decode(video, region, controller.signal));
    const worker = onlyWorker();
    expect(worker.terminated).toBe(true);
    // A dead worker is not restarted and no main-thread scan replaces it.
    expect(worker.requests).toHaveLength(1);
    expect(FakeWorker.instances).toHaveLength(1);
    decoder.dispose();
  });

  test("captures no bitmap once the worker is known broken", async () => {
    Reflect.deleteProperty(globalThis, "BarcodeDetector");
    let captures = 0;
    setGlobal("OffscreenCanvas", class {});
    setGlobal("createImageBitmap", async () => {
      captures += 1;
      return fakeBitmap(301, 301);
    });
    FakeWorker.reply = (worker) => worker.crash();

    const decoder = createQrDecoder();
    decoder.preload();
    const controller = new AbortController();
    await expectUnavailable(decoder.decode(video, region, controller.signal));
    expect(captures).toBe(1);
    // The crashed worker is never used again, so no frame is captured for it.
    await expectUnavailable(decoder.decode(video, region, controller.signal));
    expect(captures).toBe(1);
    expect(onlyWorker().requests).toHaveLength(1);
    decoder.dispose();
  });

  test("captures no bitmap when the browser has no worker", async () => {
    Reflect.deleteProperty(globalThis, "BarcodeDetector");
    Reflect.deleteProperty(globalThis, "Worker");
    let captures = 0;
    setGlobal("OffscreenCanvas", class {});
    setGlobal("createImageBitmap", async () => {
      captures += 1;
      return fakeBitmap(301, 301);
    });

    const decoder = createQrDecoder();
    await expectUnavailable(
      decoder.decode(video, region, new AbortController().signal),
    );
    expect(captures).toBe(0);
    expect(FakeWorker.instances).toHaveLength(0);
    decoder.dispose();
  });

  test("closes a captured bitmap when the scan aborts before the post", async () => {
    Reflect.deleteProperty(globalThis, "BarcodeDetector");
    setGlobal("OffscreenCanvas", class {});
    const controller = new AbortController();
    const captured: ReturnType<typeof fakeBitmap>[] = [];
    setGlobal("createImageBitmap", async () => {
      const bitmap = fakeBitmap(301, 301);
      captured.push(bitmap);
      // The scan stops while the crop is being captured.
      controller.abort();
      return bitmap;
    });

    const decoder = createQrDecoder();
    decoder.preload();
    expect(await decoder.decode(video, region, controller.signal)).toEqual([]);
    expect(captured[0]?.closed).toBe(true);
    expect(onlyWorker().requests).toHaveLength(0);
    decoder.dispose();
  });

  test("closes a captured bitmap the worker refuses to take", async () => {
    Reflect.deleteProperty(globalThis, "BarcodeDetector");
    setGlobal("OffscreenCanvas", class {});
    const bitmap = fakeBitmap(301, 301);
    setGlobal("createImageBitmap", async () => bitmap);

    const decoder = createQrDecoder();
    decoder.preload();
    const worker = onlyWorker();
    worker.postMessage = () => {
      throw new Error("the worker is shutting down");
    };

    await expectUnavailable(
      decoder.decode(video, region, new AbortController().signal),
    );
    expect(bitmap.closed).toBe(true);
    expect(worker.terminated).toBe(true);
    decoder.dispose();
  });

  test("terminates a silent worker on timeout and throws", async () => {
    Reflect.deleteProperty(globalThis, "BarcodeDetector");
    FakeWorker.reply = () => {};

    const decoder = createQrDecoder({ workerTimeoutMs: 10 });
    decoder.preload();
    const controller = new AbortController();
    await expectUnavailable(decoder.decode(video, region, controller.signal));
    await expectUnavailable(decoder.decode(video, region, controller.signal));
    const worker = onlyWorker();
    expect(worker.terminated).toBe(true);
    expect(worker.requests).toHaveLength(1);
    decoder.dispose();
  });

  test("drops frames while a scan is still running", async () => {
    Reflect.deleteProperty(globalThis, "BarcodeDetector");
    let replyWorker: ((values: readonly string[]) => void) | undefined;
    FakeWorker.reply = (worker, request) => {
      replyWorker = (values) => respond(worker, request, values);
    };

    const decoder = createQrDecoder();
    decoder.preload();
    const controller = new AbortController();
    const running = decoder.decode(video, region, controller.signal);
    await flush();
    const dropped = await decoder.decode(video, region, controller.signal);

    expect(dropped).toEqual([]);
    expect(onlyWorker().requests).toHaveLength(1);

    replyWorker?.([LOGIN_URL]);
    expect(await running).toEqual([LOGIN_URL]);
    decoder.dispose();
  });

  test("ignores frames after the scan signal aborts", async () => {
    Reflect.deleteProperty(globalThis, "BarcodeDetector");
    let replyWorker: ((values: readonly string[]) => void) | undefined;
    FakeWorker.reply = (worker, request) => {
      replyWorker = (values) => respond(worker, request, values);
    };

    const decoder = createQrDecoder();
    decoder.preload();
    const controller = new AbortController();
    const stopped = new AbortController();
    stopped.abort();
    expect(await decoder.decode(video, region, stopped.signal)).toEqual([]);
    expect(onlyWorker().requests).toHaveLength(0);

    const running = decoder.decode(video, region, controller.signal);
    await flush();
    controller.abort();
    replyWorker?.([LOGIN_URL]);
    expect(await running).toEqual([]);
    decoder.dispose();
  });

  test("dispose stops the worker and later frames", async () => {
    Reflect.deleteProperty(globalThis, "BarcodeDetector");
    const decoder = createQrDecoder();
    decoder.preload();
    const worker = onlyWorker();
    decoder.dispose();

    expect(worker.terminated).toBe(true);
    expect(
      await decoder.decode(video, region, new AbortController().signal),
    ).toEqual([]);
    expect(worker.requests).toHaveLength(0);
  });

  test("returns nothing without a main-thread scan when disposed during the worker wait", async () => {
    Reflect.deleteProperty(globalThis, "BarcodeDetector");
    let draws = 0;
    setGlobal("document", {
      createElement: () => {
        const canvas = fakeCanvas();
        const context = canvas.getContext();
        context.drawImage = () => {
          draws += 1;
        };
        return canvas;
      },
    });
    // The worker takes the frame but never answers it.
    FakeWorker.reply = () => {};

    const decoder = createQrDecoder();
    decoder.preload();
    const decoding = decoder.decode(
      video,
      region,
      new AbortController().signal,
    );
    for (
      let attempt = 0;
      attempt < 10 && onlyWorker().requests.length === 0;
      attempt++
    ) {
      await flush();
    }
    expect(onlyWorker().requests).toHaveLength(1);
    const drawsAtPost = draws;
    decoder.dispose();

    expect(await decoding).toEqual([]);
    // Disposal ends the frame: no second raster for a main-thread scan.
    expect(draws).toBe(drawsAtPost);
  });
});
