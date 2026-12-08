import { framePixels } from "./frame";
import type {
  WorkerMessage,
  WorkerRequest,
  WorkerResponse,
} from "./reader-worker";
import type {
  ScaleFrame,
  ScaleReadOptions,
  ScaleReadResult,
  ScaleReader,
} from "./types";

/** Longest a single frame may take before the worker is replaced. */
const workerTimeout = 3000;
/** An unused warm worker is stopped after this long. */
const warmIdleMs = 120_000;

function unreadable(): ScaleReadResult {
  return { status: "unreadable", candidates: [] };
}

type Handlers = {
  onMessage(data: WorkerResponse): void;
  /** Startup failure, `onmessageerror`, or a runtime error. */
  onFailure(): void;
};

/**
 * What the pool needs from a worker. The default builds a module worker around
 * `reader-worker.ts`; tests pass a scripted stand-in so they need no browser.
 */
export type ScaleWorkerLike = {
  postMessage(message: WorkerMessage, transfer?: Transferable[]): void;
  terminate(): void;
  listen(handlers: Handlers): void;
};

/** Page events used to stop the worker on unload. `window` fits as it is. */
export type ScaleEventTarget = {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
};

type Pending = {
  resolve: (result: ScaleReadResult) => void;
  timer: ReturnType<typeof setTimeout>;
};

type Slot = {
  worker: ScaleWorkerLike;
  ready: Promise<void>;
  /** Answers the start-up wait; cleared once the worker reports ready. */
  startup?: ReturnType<typeof setTimeout>;
  /** Settles `ready`, or answers a later failure of a worker already running. */
  settleReady: (error?: Error) => void;
  leases: number;
  nextId: number;
  pending: Map<number, Pending>;
  closed: boolean;
  forgetUnload: () => void;
};

export type ScaleReaderPool = {
  /** A lease on the shared warm worker, started on first use. */
  acquire(): Promise<ScaleReader>;
  /** Stops the warm worker now and forgets it. */
  stop(): void;
};

export type ScaleReaderPoolOptions = {
  createWorker: () => ScaleWorkerLike;
  /** How long an unused worker is kept warm. */
  idleDisposeMs?: number;
  /** How long a new worker may take to report itself ready. */
  startupTimeoutMs?: number;
  /** How long one frame may take before the worker is replaced. */
  readTimeoutMs?: number;
  /** Where `pagehide`, `beforeunload` and `pageshow` are watched; omit for no watching. */
  events?: ScaleEventTarget;
};

/**
 * Holds one warm recognition worker shared by every scanner open. Leases keep
 * the worker alive while a scanner is open; when the last lease is released the
 * worker is stopped after the idle delay, so opening the scanner again skips
 * the start-up cost. A worker that fails or times out is stopped at once, so
 * the next lease starts a clean one; an open lease moves to that clean worker
 * once, so a single worker death mid-scan costs one frame.
 */
export function createScaleReaderPool({
  createWorker,
  idleDisposeMs: idleDelay = warmIdleMs,
  startupTimeoutMs = workerTimeout,
  readTimeoutMs = workerTimeout,
  events = typeof window === "undefined" ? undefined : window,
}: ScaleReaderPoolOptions): ScaleReaderPool {
  let slot: Slot | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  /** Set once the page unloads, so no worker is started after it. */
  let unloading = false;
  // A back-forward-cache restore revives the page after pagehide stopped
  // the worker and removed its listeners, so this reset lives on the pool.
  events?.addEventListener("pageshow", () => {
    unloading = false;
  });

  function clearIdle() {
    if (idleTimer === undefined) return;
    clearTimeout(idleTimer);
    idleTimer = undefined;
  }

  /** Ends one worker for good and answers anything still waiting on it. */
  function stopSlot(ended: Slot) {
    if (ended.closed) return;
    ended.closed = true;
    ended.settleReady(new Error("Scale reader stopped"));
    if (ended.startup !== undefined) clearTimeout(ended.startup);
    ended.forgetUnload();
    ended.worker.terminate();
    for (const [id, request] of ended.pending) {
      ended.pending.delete(id);
      clearTimeout(request.timer);
      request.resolve(unreadable());
    }
    if (slot !== ended) return;
    slot = undefined;
    clearIdle();
  }

  function stop() {
    if (slot) stopSlot(slot);
  }

  function watchUnload(created: Slot) {
    if (!events) return () => {};
    const close = () => {
      unloading = true;
      if (slot === created) stopSlot(created);
    };
    events.addEventListener("pagehide", close);
    events.addEventListener("beforeunload", close);
    return () => {
      events.removeEventListener("pagehide", close);
      events.removeEventListener("beforeunload", close);
    };
  }

  function start(): Slot {
    const worker = createWorker();
    let settle: (error?: Error) => void = () => {};
    const ready = new Promise<void>((resolve, reject) => {
      settle = (error) => (error ? reject(error) : resolve());
    });
    const created: Slot = {
      worker,
      ready,
      settleReady: settle,
      leases: 0,
      nextId: 0,
      pending: new Map(),
      closed: false,
      forgetUnload: () => {},
    };
    created.startup = setTimeout(
      () => settle(new Error("Scale reader could not start")),
      startupTimeoutMs,
    );
    created.forgetUnload = watchUnload(created);
    worker.listen({
      onMessage(data) {
        if ("ready" in data) {
          if (created.startup !== undefined) clearTimeout(created.startup);
          created.startup = undefined;
          settle();
          return;
        }
        const request = created.pending.get(data.id);
        if (!request) return;
        created.pending.delete(data.id);
        clearTimeout(request.timer);
        request.resolve(data.result);
      },
      onFailure() {
        // A worker that fails mid-frame cannot be trusted with the next one.
        settle(new Error("Scale reader stopped"));
        stopSlot(created);
      },
    });
    return created;
  }

  async function send(
    attached: Slot,
    frame: ScaleFrame,
    options: ScaleReadOptions | undefined,
  ): Promise<ScaleReadResult> {
    if (attached.closed) return unreadable();
    const id = ++attached.nextId;
    const transfer: Transferable[] = [];
    let message: WorkerRequest;
    if (
      typeof OffscreenCanvas !== "undefined" &&
      frame instanceof ImageBitmap
    ) {
      // The camera path keeps crop, resize and pixel readback in the worker.
      // A clone leaves the caller's bitmap open; `transfer` hands it over.
      message = { id, bitmap: frame, region: options?.region };
      if (options?.transfer === true) transfer.push(frame);
    } else {
      const raster = framePixels(frame, options?.region);
      if (!raster) return unreadable();
      transfer.push(raster.pixels.buffer);
      message = { id, raster };
    }
    return new Promise<ScaleReadResult>((resolve) => {
      attached.pending.set(id, {
        resolve,
        timer: setTimeout(() => stopSlot(attached), readTimeoutMs),
      });
      try {
        attached.worker.postMessage(message, transfer);
      } catch {
        const request = attached.pending.get(id);
        if (request) {
          attached.pending.delete(id);
          clearTimeout(request.timer);
        }
        resolve(unreadable());
      }
    });
  }

  /** Starts or reuses the warm slot and waits until it is running. */
  async function attach(): Promise<Slot> {
    if (unloading) throw new Error("Scale reader stopped");
    clearIdle();
    // A worker can stop while its start-up is awaited, so a slot that closed in
    // the meantime gets one fresh try instead of being handed out dead.
    for (let attempt = 0; attempt < 2; attempt++) {
      const attached = slot ?? (slot = start());
      try {
        await attached.ready;
      } catch (error) {
        stopSlot(attached);
        throw error;
      }
      if (!attached.closed) return attached;
      stopSlot(attached);
    }
    throw new Error("Scale reader could not start");
  }

  function lease(started: Slot): ScaleReader {
    let attached = started;
    let released = false;
    /** Set once the lease has moved on, so a broken worker is not retried per frame. */
    let recovered = false;

    /** Moves the lease to a fresh worker after the one it held died. */
    async function reattach(): Promise<boolean> {
      recovered = true;
      attached.leases = Math.max(0, attached.leases - 1);
      try {
        const fresh = await attach();
        // Disposed while attaching: hand the lease straight back instead of
        // leaking a count nobody will ever release.
        if (released) return false;
        fresh.leases += 1;
        // The fresh worker remembers nothing, so every scanner still starts cold.
        fresh.worker.postMessage({ reset: true });
        attached = fresh;
        return true;
      } catch {
        return false;
      }
    }

    return {
      // A closed scanner reads nothing, even if a frame was already sampled.
      read: (frame, options) => {
        if (released) return Promise.resolve(unreadable());
        if (!attached.closed) return send(attached, frame, options);
        if (recovered) return Promise.resolve(unreadable());
        return reattach().then((moved) =>
          moved ? send(attached, frame, options) : unreadable(),
        );
      },
      reset() {
        if (!attached.closed) attached.worker.postMessage({ reset: true });
      },
      dispose() {
        if (released) return;
        released = true;
        attached.leases = Math.max(0, attached.leases - 1);
        if (attached.closed || attached.leases > 0) return;
        clearIdle();
        idleTimer = setTimeout(() => {
          if (slot === attached && attached.leases === 0) stopSlot(attached);
        }, idleDelay);
      },
    };
  }

  return {
    async acquire() {
      const attached = await attach();
      attached.leases += 1;
      // A new scanner open must not reuse a reading remembered by the last one.
      attached.worker.postMessage({ reset: true });
      return lease(attached);
    },
    stop,
  };
}

function defaultWorker(): ScaleWorkerLike {
  const worker = new Worker(new URL("./reader-worker.ts", import.meta.url), {
    type: "module",
  });
  return {
    postMessage: (message, transfer) =>
      worker.postMessage(message, transfer ?? []),
    terminate: () => worker.terminate(),
    listen(handlers) {
      worker.onmessage = (event: MessageEvent<WorkerResponse>) =>
        handlers.onMessage(event.data);
      worker.onerror = () => handlers.onFailure();
      worker.onmessageerror = () => handlers.onFailure();
    },
  };
}

/** The app-wide warm worker; every scanner open shares it. */
export const scaleReaders = createScaleReaderPool({
  createWorker: defaultWorker,
  idleDisposeMs: warmIdleMs,
});
