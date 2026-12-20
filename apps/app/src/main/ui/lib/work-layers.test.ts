import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import {
  clearWorkLayerScrollOffsets,
  createOverlaySheet,
  OVERLAY_SHEET_PARAM,
  rememberWorkLayerScroll,
  restoreLayerScroll,
  workLayerScrollOffset,
} from "./work-layers";

type Sheet = { kind: "order_status"; id: string };

const sheets = createOverlaySheet<Sheet>(
  (part) => {
    const match = /^order_status:([A-Za-z0-9._-]{1,128})$/.exec(part);
    return match ? { kind: "order_status", id: match[1] } : null;
  },
  (sheet) => `${sheet.kind}:${sheet.id}`,
);

describe("createOverlaySheet", () => {
  test("parses the sheet parameter and rejects a malformed value", () => {
    expect(sheets.parse("order_status:ord-2")).toEqual({
      kind: "order_status",
      id: "ord-2",
    });
    expect(sheets.parse(null)).toBeNull();
    expect(sheets.parse("")).toBeNull();
    expect(sheets.parse("order_status:")).toBeNull();
    expect(sheets.parse("order_status:ord 2")).toBeNull();
    expect(sheets.parse("review:raw-1")).toBeNull();
  });

  test("serializes a sheet next to the layers and every other parameter", () => {
    const params = new URLSearchParams("task=check:raw-1&view=board");
    const next = sheets.withSheet(params, {
      kind: "order_status",
      id: "ord-2",
    });
    expect(next.get(OVERLAY_SHEET_PARAM)).toBe("order_status:ord-2");
    expect(next.get("task")).toBe("check:raw-1");
    expect(next.get("view")).toBe("board");
    // The caller's params object is never mutated in place.
    expect(params.has(OVERLAY_SHEET_PARAM)).toBe(false);
  });

  test("closing deletes only the sheet and keeps an open work layer", () => {
    const params = new URLSearchParams(
      "task=check:raw-1%2Creview:raw-2&sheet=order_status:ord-2&view=board",
    );
    const next = sheets.withSheet(params, null);
    expect(next.has(OVERLAY_SHEET_PARAM)).toBe(false);
    expect(next.get("task")).toBe("check:raw-1,review:raw-2");
    expect(next.get("view")).toBe("board");
  });

  test("opening keeps the task stack untouched", () => {
    const params = new URLSearchParams("task=check:raw-1,review:raw-2");
    const next = sheets.withSheet(params, {
      kind: "order_status",
      id: "ord-2",
    });
    expect(next.get("task")).toBe("check:raw-1,review:raw-2");
    expect(sheets.parse(next.get(OVERLAY_SHEET_PARAM))).toEqual({
      kind: "order_status",
      id: "ord-2",
    });
  });
});

describe("work layer scroll offsets", () => {
  test("the reset leaves no stored offset behind", () => {
    rememberWorkLayerScroll("/orders", 480);
    rememberWorkLayerScroll("/challans?task=check:raw-1", 96);
    expect(workLayerScrollOffset("/orders")).toBe(480);
    expect(workLayerScrollOffset("/challans?task=check:raw-1")).toBe(96);

    clearWorkLayerScrollOffsets();

    // Null is the map's own answer for an absent layer, so both readings prove
    // the entries are gone rather than reset to an offset of zero.
    expect(workLayerScrollOffset("/orders")).toBeNull();
    expect(workLayerScrollOffset("/challans?task=check:raw-1")).toBeNull();
  });

  test("the store keeps at most 64 layers and evicts the oldest", () => {
    clearWorkLayerScrollOffsets();
    for (let index = 0; index < 64; index += 1)
      rememberWorkLayerScroll(`/layer-${index}`, index);
    expect(workLayerScrollOffset("/layer-0")).toBe(0);

    // One more layer drops the oldest offset, never the newest.
    rememberWorkLayerScroll("/layer-64", 64);

    expect(workLayerScrollOffset("/layer-0")).toBeNull();
    expect(workLayerScrollOffset("/layer-1")).toBe(1);
    expect(workLayerScrollOffset("/layer-64")).toBe(64);
  });

  test("remembering an existing layer refreshes its place", () => {
    clearWorkLayerScrollOffsets();
    for (let index = 0; index < 64; index += 1)
      rememberWorkLayerScroll(`/layer-${index}`, index);
    // The oldest layer is scrolled again: it becomes the newest entry.
    rememberWorkLayerScroll("/layer-0", 500);
    rememberWorkLayerScroll("/layer-64", 64);

    expect(workLayerScrollOffset("/layer-0")).toBe(500);
    expect(workLayerScrollOffset("/layer-1")).toBeNull();
    expect(workLayerScrollOffset("/layer-64")).toBe(64);
  });
});

/**
 * The restore loop is one frame at a time, so these checks stand the frame
 * hooks in with fakes and step the loop by hand. The box is the smallest one
 * the loop reads: its connection, its two heights and its offset.
 */
class FakeScrollBox {
  scrollTop = 0;
  scrollHeight = 1000;
  clientHeight = 800;
  isConnected = true;
  readonly listeners = new Map<string, () => void>();

  addEventListener(type: string, listener: () => void) {
    this.listeners.set(type, listener);
  }

  removeEventListener(type: string) {
    this.listeners.delete(type);
  }
}

const restoreGlobals: (() => void)[] = [];

function setGlobal(name: string, value: unknown) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true });
  restoreGlobals.push(() => {
    if (original) Object.defineProperty(globalThis, name, original);
    else Reflect.deleteProperty(globalThis, name);
  });
}

let frames = new Map<number, FrameRequestCallback>();
let nextFrameId = 0;

function flush() {
  const pending = [...frames.values()];
  frames.clear();
  for (const callback of pending) callback(0);
}

beforeAll(() => {
  setGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    nextFrameId += 1;
    frames.set(nextFrameId, callback);
    return nextFrameId;
  });
  setGlobal("cancelAnimationFrame", (id: number) => {
    frames.delete(id);
  });
});

afterAll(() => {
  for (const restore of restoreGlobals.reverse()) restore();
});

beforeEach(() => {
  frames.clear();
});

describe("restoreLayerScroll", () => {
  test("stops once the layer it was started for is no longer the one", () => {
    const box = new FakeScrollBox();
    let key = "/orders";
    restoreLayerScroll(box as unknown as HTMLElement, 600, () => key);
    // The box can hold 200 of the wanted 600, so the loop keeps trying.
    expect(box.scrollTop).toBe(200);
    expect(frames.size).toBe(1);

    // The person navigates: the box repaints the new page at its top.
    key = "/masters";
    box.scrollTop = 0;
    flush();

    expect(box.scrollTop).toBe(0);
    expect(frames.size).toBe(0);
    expect(box.listeners.size).toBe(0);
  });

  test("keeps applying the offset while the layer stays the same", () => {
    const box = new FakeScrollBox();
    const key = "/orders";
    restoreLayerScroll(box as unknown as HTMLElement, 600, () => key);
    expect(box.scrollTop).toBe(200);

    // The pane grows enough to hold the offset it was asked for.
    box.scrollHeight = 2000;
    flush();

    expect(box.scrollTop).toBe(600);
    expect(frames.size).toBe(0);
    expect(box.listeners.size).toBe(0);
  });

  test("marks each programmatic position and releases it on interaction", () => {
    const box = new FakeScrollBox();
    const positions: number[] = [];
    let interactions = 0;
    restoreLayerScroll(box as unknown as HTMLElement, 600, () => "/orders", {
      onPosition: (top) => positions.push(top),
      onInteraction: () => {
        interactions += 1;
      },
    });

    // The first offset is the clamp, not a new position chosen by the person.
    expect(positions).toEqual([200]);
    box.scrollHeight = 2000;
    flush();
    expect(positions).toEqual([200, 600]);

    // A second, still-clamped restore leaves its interaction listener attached.
    box.scrollTop = 0;
    box.scrollHeight = 1000;
    restoreLayerScroll(box as unknown as HTMLElement, 600, () => "/orders", {
      onPosition: (top) => positions.push(top),
      onInteraction: () => {
        interactions += 1;
      },
    });
    // A genuine interaction cancels the remaining loop and lets the outer
    // recorder accept the next native scroll event.
    box.listeners.get("pointerdown")?.();
    expect(interactions).toBe(1);
    expect(frames.size).toBe(0);
    expect(box.listeners.size).toBe(0);
  });
});
