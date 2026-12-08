import { describe, expect, test } from "bun:test";
import {
  createScaleReaderPool,
  type ScaleEventTarget,
  type ScaleWorkerLike,
} from "./engine";
import type { WorkerMessage, WorkerResponse } from "./reader-worker";
import type { ScaleReadResult } from "./types";

const unreadable: ScaleReadResult = { status: "unreadable", candidates: [] };

/**
 * The pool only checks `instanceof`, so a plain class stands in for a captured
 * frame and for the browser's bitmap input type.
 */
class FakeBitmap {
  readonly width = 1280;
  readonly height = 720;
}

Object.defineProperty(globalThis, "ImageBitmap", {
  value: FakeBitmap,
  configurable: true,
});
Object.defineProperty(globalThis, "OffscreenCanvas", {
  value: class FakeOffscreenCanvas {},
  configurable: true,
});

const frame = () => new FakeBitmap() as unknown as ImageBitmap;
const isReset = (message: WorkerMessage) => "reset" in message;

/** A worker the test drives: it answers, stays silent, or fails on demand. */
function scriptedWorker({
  ready = true,
  answer = true,
}: { ready?: boolean; answer?: boolean } = {}) {
  const sent: WorkerMessage[] = [];
  const transfers: (Transferable[] | undefined)[] = [];
  const state = { terminated: false };
  let deliver: (data: WorkerResponse) => void = () => {};
  let fail: () => void = () => {};
  const worker: ScaleWorkerLike = {
    postMessage(message, transfer) {
      sent.push(message);
      transfers.push(transfer);
      if (!answer || !("id" in message)) return;
      deliver({ id: message.id, result: unreadable });
    },
    terminate() {
      state.terminated = true;
    },
    listen(handlers) {
      deliver = handlers.onMessage;
      fail = handlers.onFailure;
      if (ready) handlers.onMessage({ ready: true });
    },
  };
  return {
    worker,
    sent,
    transfers,
    state,
    fail: () => fail(),
    reportReady: () => deliver({ ready: true }),
  };
}

type Scripted = ReturnType<typeof scriptedWorker>;

function poolWith(made: Scripted[], options: Record<string, unknown> = {}) {
  return createScaleReaderPool({
    createWorker: () => {
      const created = scriptedWorker();
      made.push(created);
      return created.worker;
    },
    idleDisposeMs: 40,
    ...options,
  });
}

/** Page events a test can raise itself. */
class PageEvents implements ScaleEventTarget {
  private readonly listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, listener: () => void) {
    const set = this.listeners.get(type) ?? new Set<() => void>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: () => void) {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
  }

  count(type: string) {
    return this.listeners.get(type)?.size ?? 0;
  }
}

describe("scale reader pool", () => {
  test("keeps one worker warm across scanner opens", async () => {
    const made: Scripted[] = [];
    const pool = poolWith(made);
    const first = await pool.acquire();
    expect(await first.read(frame(), { transfer: true })).toEqual(unreadable);
    first.dispose();
    const second = await pool.acquire();
    expect(made).toHaveLength(1);
    expect(made[0].state.terminated).toBe(false);
    // Each open starts cold: the remembered reading is dropped.
    expect(made[0].sent.filter(isReset)).toHaveLength(2);
    second.dispose();
    pool.stop();
    expect(made[0].state.terminated).toBe(true);
  });

  test("keeps the worker while another scanner still holds it", async () => {
    const made: Scripted[] = [];
    const pool = poolWith(made);
    const first = await pool.acquire();
    const second = await pool.acquire();
    first.dispose();
    await Bun.sleep(60);
    expect(made[0].state.terminated).toBe(false);
    expect(made).toHaveLength(1);
    second.dispose();
    await Bun.sleep(60);
    expect(made[0].state.terminated).toBe(true);
  });

  test("stops the warm worker after the idle delay and starts a fresh one", async () => {
    const made: Scripted[] = [];
    const pool = poolWith(made, { idleDisposeMs: 5 });
    const reader = await pool.acquire();
    reader.dispose();
    expect(made[0].state.terminated).toBe(false);
    await Bun.sleep(40);
    expect(made[0].state.terminated).toBe(true);
    const next = await pool.acquire();
    expect(made).toHaveLength(2);
    next.dispose();
    pool.stop();
  });

  test("replaces a worker that fails mid-frame", async () => {
    const made: Scripted[] = [];
    const pool = poolWith(made);
    const reader = await pool.acquire();
    made[0].fail();
    expect(made[0].state.terminated).toBe(true);
    // A lease that loses its worker answers rather than waiting forever.
    expect(await reader.read(frame())).toEqual(unreadable);
    const fresh = await pool.acquire();
    expect(made).toHaveLength(2);
    fresh.dispose();
    pool.stop();
  });

  test("replaces a worker that stops answering in time", async () => {
    const made: Scripted[] = [];
    const pool = createScaleReaderPool({
      createWorker: () => {
        const created = scriptedWorker({ answer: false });
        made.push(created);
        return created.worker;
      },
      idleDisposeMs: 40,
      readTimeoutMs: 10,
    });
    const reader = await pool.acquire();
    const started = performance.now();
    expect(await reader.read(frame())).toEqual(unreadable);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(made[0].state.terminated).toBe(true);
    const fresh = await pool.acquire();
    expect(made).toHaveLength(2);
    fresh.dispose();
    pool.stop();
  });

  test("a worker that never starts is replaced on the next open", async () => {
    const made: Scripted[] = [];
    const pool = createScaleReaderPool({
      createWorker: () => {
        const created = scriptedWorker({ ready: made.length > 0 });
        made.push(created);
        return created.worker;
      },
      startupTimeoutMs: 10,
    });
    await expect(pool.acquire()).rejects.toThrow("could not start");
    expect(made).toHaveLength(1);
    expect(made[0].state.terminated).toBe(true);
    const reader = await pool.acquire();
    expect(made).toHaveLength(2);
    reader.dispose();
    pool.stop();
  });

  test("never hands out a lease on a worker that stopped while starting", async () => {
    const made: Scripted[] = [];
    const pool = createScaleReaderPool({
      createWorker: () => {
        const created = scriptedWorker({ ready: made.length > 0 });
        made.push(created);
        return created.worker;
      },
      startupTimeoutMs: 500,
    });
    const opening = pool.acquire();
    // The first worker reports itself ready and then dies in the same turn.
    made[0].reportReady();
    made[0].fail();
    const reader = await opening;
    expect(made).toHaveLength(2);
    expect(made[0].state.terminated).toBe(true);
    expect(await reader.read(frame())).toEqual(unreadable);
    expect(made[1].sent.some((message) => "id" in message)).toBe(true);
    reader.dispose();
    pool.stop();
  });

  test("an open lease recovers once after its worker dies mid-scan", async () => {
    const made: Scripted[] = [];
    const pool = poolWith(made);
    const reader = await pool.acquire();
    made[0].fail();
    expect(made[0].state.terminated).toBe(true);
    // The open scanner keeps reading on a fresh worker instead of going dead.
    expect(await reader.read(frame())).toEqual(unreadable);
    expect(made).toHaveLength(2);
    expect(made[1].sent.filter(isReset)).toHaveLength(1);
    // One recovery per lease, so a dead environment does not restart a worker
    // on every frame.
    made[1].fail();
    expect(await reader.read(frame())).toEqual(unreadable);
    expect(made).toHaveLength(2);
    reader.dispose();
    pool.stop();
    expect(made[1].state.terminated).toBe(true);
  });

  test("an open lease recovers once after a silent worker times out", async () => {
    const made: Scripted[] = [];
    let silent = true;
    const pool = createScaleReaderPool({
      createWorker: () => {
        const created = scriptedWorker({ answer: !silent });
        made.push(created);
        return created.worker;
      },
      idleDisposeMs: 40,
      readTimeoutMs: 10,
    });
    const reader = await pool.acquire();
    silent = false;
    expect(await reader.read(frame())).toEqual(unreadable);
    expect(made[0].state.terminated).toBe(true);
    expect(await reader.read(frame())).toEqual(unreadable);
    expect(made).toHaveLength(2);
    expect(made[1].sent.some((message) => "id" in message)).toBe(true);
    reader.dispose();
    pool.stop();
  });

  test("stops the worker when the page unloads", async () => {
    const made: Scripted[] = [];
    const events = new PageEvents();
    const pool = poolWith(made, { events });
    const reader = await pool.acquire();
    expect(events.count("pagehide")).toBe(1);
    events.dispatch("pagehide");
    expect(made[0].state.terminated).toBe(true);
    // Both listeners go with the worker.
    expect(events.count("pagehide")).toBe(0);
    expect(events.count("beforeunload")).toBe(0);
    expect(await reader.read(frame())).toEqual(unreadable);
    // An unloading page starts no worker, so the lease simply reads nothing.
    expect(made).toHaveLength(1);
  });

  test("removes the unload listeners when the worker is stopped", async () => {
    const made: Scripted[] = [];
    const events = new PageEvents();
    const pool = poolWith(made, { events });
    const reader = await pool.acquire();
    reader.dispose();
    pool.stop();
    expect(events.count("pagehide")).toBe(0);
    events.dispatch("pagehide");
    expect(made[0].state.terminated).toBe(true);
  });

  test("hands the frame's bitmap over only when asked", async () => {
    const made: Scripted[] = [];
    const pool = poolWith(made);
    const reader = await pool.acquire();
    await reader.read(frame(), {
      region: { x: 0, y: 0, width: 40, height: 20 },
    });
    expect(made[0].transfers.at(-1)).toEqual([]);
    await reader.read(frame(), { transfer: true });
    expect(made[0].transfers.at(-1)).toHaveLength(1);
    reader.dispose();
    pool.stop();
  });

  test("a pageshow after pagehide clears unloading so a restored page can scan again", async () => {
    const made: Scripted[] = [];
    const events = new PageEvents();
    const pool = poolWith(made, { events });
    const first = await pool.acquire();
    events.dispatch("pagehide");
    expect(made[0].state.terminated).toBe(true);
    // The back-forward cache brings this same page back.
    events.dispatch("pageshow");
    const second = await pool.acquire();
    expect(made).toHaveLength(2);
    expect(await second.read(frame())).toEqual(unreadable);
    expect(made[1].sent.some((message) => "id" in message)).toBe(true);
    second.dispose();
    first.dispose();
    pool.stop();
  });

  test("disposing during a reattach hands the fresh lease straight back", async () => {
    const made: Scripted[] = [];
    const pool = createScaleReaderPool({
      createWorker: () => {
        const created = scriptedWorker({ ready: made.length === 0 });
        made.push(created);
        return created.worker;
      },
      idleDisposeMs: 40,
    });
    const reader = await pool.acquire();
    made[0].fail();
    // The read starts a reattach onto a second worker that is not ready yet.
    const reading = reader.read(frame());
    expect(made).toHaveLength(2);
    reader.dispose();
    made[1].reportReady();
    expect(await reading).toEqual(unreadable);
    // Nothing was claimed on the fresh worker: no reset, no frame, no lease.
    expect(made[1].sent).toEqual([]);
    pool.stop();
    expect(made[1].state.terminated).toBe(true);
  });
});
