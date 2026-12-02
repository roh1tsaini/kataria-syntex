import { beforeEach, describe, expect, test } from "bun:test";
import { resetScaleHint, scanRemembered } from "./recognize";
import {
  renderDisplay,
  renderDisplays,
  type DisplayOptions,
} from "./render-display.test-support";

const display = (options: Omit<DisplayOptions, "text"> = {}) =>
  renderDisplay({ text: "18.400", ...options });

const shown = (result: ReturnType<typeof scanRemembered>["result"]) =>
  result.status === "read" ? result.reading.text : null;

beforeEach(() => {
  resetScaleHint();
});

describe("reading a frame", () => {
  test("reads a display with a full scan and remembers it", () => {
    const scan = scanRemembered(display(), 0);
    expect(shown(scan.result)).toBe("18.400");
    expect(scan.path).toBe("full");
    expect(scan.hint?.tone).toBe("green");
    expect(scan.hint?.at).toBe(0);
  });

  test("re-reads a steady display from the last reading", () => {
    const first = scanRemembered(display(), 0);
    const steady = scanRemembered(display({ offsetX: 4 }), 700);
    expect(steady.path).toBe("remembered");
    expect(shown(steady.result)).toBe("18.400");
    // The remembered reading follows the display as it settles.
    expect(steady.hint?.at).toBe(700);
  });

  test("a remembered reading is much faster than a full scan", () => {
    scanRemembered(display(), 0);
    const cold: number[] = [];
    const warm: number[] = [];
    for (let round = 0; round < 9; round++) {
      resetScaleHint();
      const startCold = performance.now();
      scanRemembered(display(), round * 3000);
      cold.push(performance.now() - startCold);
      const startWarm = performance.now();
      const steady = scanRemembered(display(), round * 3000 + 200);
      warm.push(performance.now() - startWarm);
      expect(steady.path).toBe("remembered");
    }
    // The fastest read on each side is compared: the work per frame is what
    // matters, so one scheduling stall cannot decide a loaded machine.
    expect(Math.min(...warm)).toBeLessThan(Math.min(...cold) * 0.8);
  });

  test("ignores a reading older than 1.5 seconds", () => {
    scanRemembered(display(), 0);
    expect(scanRemembered(display(), 1400).path).toBe("remembered");
    resetScaleHint();
    scanRemembered(display(), 0);
    expect(scanRemembered(display(), 1600).path).toBe("full");
  });

  test("ignores a reading from a different frame size", () => {
    scanRemembered(display(), 0);
    const smaller = scanRemembered(display({ width: 480, height: 270 }), 100);
    expect(smaller.path).toBe("full");
    expect(shown(smaller.result)).toBe("18.400");
  });

  test("a reset makes the next frame a full scan", () => {
    scanRemembered(display(), 0);
    expect(scanRemembered(display(), 100).path).toBe("remembered");
    resetScaleHint();
    expect(scanRemembered(display(), 200).path).toBe("full");
  });

  test("reads a display that changed tone with a full scan", () => {
    expect(shown(scanRemembered(display(), 0).result)).toBe("18.400");
    const red = scanRemembered(display({ tone: "red" }), 400);
    expect(red.path).toBe("full");
    expect(shown(red.result)).toBe("18.400");
    expect(red.hint?.tone).toBe("red");
    const lcd = scanRemembered(
      renderDisplay({ text: "12.345", tone: "lcd" }),
      500,
    );
    expect(lcd.path).toBe("full");
    expect(shown(lcd.result)).toBe("12.345");
    // The newest reading is what the next frame starts from; an LCD reads
    // through a neutral tone, dark digits on a light panel.
    expect(["light", "dark"]).toContain(lcd.hint?.tone ?? "");
  });
});

describe("a display that changes", () => {
  // A frame wide enough for a second display beside the remembered one.
  const wide = { width: 1100, height: 360 };
  const reading: Omit<DisplayOptions, "text"> = {
    ...wide,
    tone: "green",
    offsetX: -270,
    digitHeight: 96,
  };
  const beside: Omit<DisplayOptions, "text"> = {
    ...wide,
    tone: "red",
    offsetX: 380,
    digitHeight: 60,
  };

  test("keeps the fast path while the remembered digits repeat", () => {
    expect(
      shown(
        scanRemembered(renderDisplay({ ...reading, text: "18.400" }), 0).result,
      ),
    ).toBe("18.400");
    const steady = scanRemembered(
      renderDisplays([
        { ...reading, text: "18.400" },
        { ...beside, text: "12.000" },
      ]),
      300,
    );
    expect(steady.path).toBe("remembered");
    expect(shown(steady.result)).toBe("18.400");
    expect(steady.hint?.text).toBe("18.400");
  });

  test("is confirmed by a full scan and remembered", () => {
    scanRemembered(renderDisplay({ ...reading, text: "18.400" }), 0);
    const changed = scanRemembered(
      renderDisplay({ ...reading, text: "18.500" }),
      300,
    );
    expect(changed.path).toBe("full");
    expect(shown(changed.result)).toBe("18.500");
    expect(changed.hint?.text).toBe("18.500");
    // The new digits are the steady reading for the frames after it.
    expect(
      scanRemembered(renderDisplay({ ...reading, text: "18.500" }), 400).path,
    ).toBe("remembered");
  });

  test("abstains when the frame also shows a conflicting display", () => {
    expect(
      shown(
        scanRemembered(renderDisplay({ ...reading, text: "18.400" }), 0).result,
      ),
    ).toBe("18.400");
    const changed = scanRemembered(
      renderDisplays([
        { ...reading, text: "18.500" },
        { ...beside, text: "12.000" },
      ]),
      300,
    );
    // The new number is checked across the whole frame, which holds two displays.
    expect(changed.path).toBe("full");
    expect(changed.result.status).toBe("unreadable");
    expect(shown(changed.result)).toBeNull();
    expect(changed.result.candidates).toHaveLength(2);
  });
});

describe("a display that moves after a reading", () => {
  const moves = [60, 120, 180, 230, 290, -60, -120, -180, -230, -290];

  test("is never read wrongly when it moves or is cut off", () => {
    for (const offsetX of moves) {
      resetScaleHint();
      expect(shown(scanRemembered(display(), 0).result)).toBe("18.400");
      const moved = scanRemembered(display({ offsetX }), 400);
      const reading = shown(moved.result);
      // A whole number only, or nothing at all: never a clipped suffix.
      if (reading !== null) expect(reading).toBe("18.400");
    }
  });

  test("is not read once a digit is cut off by the frame edge", () => {
    resetScaleHint();
    scanRemembered(display(), 0);
    expect(
      shown(scanRemembered(display({ offsetX: 290 }), 400).result),
    ).toBeNull();
    resetScaleHint();
    scanRemembered(display(), 0);
    expect(
      shown(scanRemembered(display({ offsetX: -290 }), 400).result),
    ).toBeNull();
  });

  test("is still found by the full scan when it leaves the remembered window", () => {
    scanRemembered(display(), 0);
    const far = scanRemembered(display({ offsetY: 90 }), 400);
    expect(shown(far.result)).toBe("18.400");
  });
});
