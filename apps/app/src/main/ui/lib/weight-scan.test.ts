import { describe, expect, test } from "bun:test";
import {
  createFrameCapture,
  createReadingLock,
  fitScannedWeight,
  guideCropBox,
  LOCK_MAX_GAP_MS,
  LOCK_MIN_SPAN_MS,
  NO_READ_HELP_MS,
  SCAN_INTERVAL_MS,
} from "./weight-scan";

const reading = (text: string) => ({ text, kg: Number(text) });

describe("reading lock", () => {
  test("locks after three matching reads spread over the minimum time", () => {
    const lock = createReadingLock();
    expect(lock.push(reading("18.400"), 0).locked).toBeNull();
    expect(lock.push(reading("18.400"), 250).locked).toBeNull();
    const state = lock.push(reading("18.400"), LOCK_MIN_SPAN_MS);
    expect(state.locked).toEqual(reading("18.400"));
  });

  test("waits for the minimum time even when reads come quickly", () => {
    const lock = createReadingLock();
    lock.push(reading("18.400"), 0);
    lock.push(reading("18.400"), 100);
    expect(lock.push(reading("18.400"), 200).locked).toBeNull();
    expect(lock.push(reading("18.400"), LOCK_MIN_SPAN_MS).locked).toEqual(
      reading("18.400"),
    );
  });

  test("locks a steady reading in five sampled frames", () => {
    const lock = createReadingLock();
    let frames = 0;
    let lockedAt = 0;
    for (let time = 0; time <= 600; time += SCAN_INTERVAL_MS) {
      frames += 1;
      if (lock.push(reading("18.400"), time).locked) {
        lockedAt = time;
        break;
      }
    }
    // Three matching reads, spread over at least 300 ms of sampling.
    expect(frames).toBe(5);
    expect(lockedAt).toBeGreaterThanOrEqual(LOCK_MIN_SPAN_MS);
    expect(lockedAt).toBeLessThan(LOCK_MIN_SPAN_MS + SCAN_INTERVAL_MS);
  });

  test("keeps the sampling and help timings the spec states", () => {
    expect(SCAN_INTERVAL_MS).toBe(75);
    expect(LOCK_MIN_SPAN_MS).toBe(300);
    expect(LOCK_MAX_GAP_MS).toBe(1000);
    expect(NO_READ_HELP_MS).toBe(4000);
  });

  test("a settling scale restarts the count and shows the newest reading", () => {
    const lock = createReadingLock();
    lock.push(reading("18.380"), 0);
    lock.push(reading("18.380"), 150);
    const changed = lock.push(reading("18.400"), 300);
    expect(changed).toEqual({ live: reading("18.400"), locked: null });
    expect(lock.push(reading("18.400"), 450).locked).toBeNull();
    // The settled reading locks once its own streak reaches 300 ms.
    expect(lock.push(reading("18.400"), 600).locked).toEqual(reading("18.400"));
  });

  test("unreadable frames neither count nor reset a short streak", () => {
    const lock = createReadingLock();
    lock.push(reading("5.250"), 0);
    expect(lock.push(null, 150)).toEqual({
      live: reading("5.250"),
      locked: null,
    });
    lock.push(reading("5.250"), 300);
    expect(lock.push(reading("5.250"), 600).locked).toEqual(reading("5.250"));
  });

  test("a long gap between matching reads starts again", () => {
    const lock = createReadingLock();
    lock.push(reading("5.250"), 0);
    lock.push(reading("5.250"), 300);
    const late = 300 + LOCK_MAX_GAP_MS + 1;
    expect(lock.push(reading("5.250"), late).locked).toBeNull();
    lock.push(reading("5.250"), late + 300);
    expect(lock.push(reading("5.250"), late + 600).locked).toEqual(
      reading("5.250"),
    );
  });

  test("stays frozen once locked until reset", () => {
    const lock = createReadingLock();
    lock.push(reading("1.000"), 0);
    lock.push(reading("1.000"), 300);
    lock.push(reading("1.000"), 600);
    expect(lock.push(reading("2.000"), 700).locked).toEqual(reading("1.000"));
    lock.reset();
    expect(lock.push(reading("2.000"), 800)).toEqual({
      live: reading("2.000"),
      locked: null,
    });
  });
});

describe("fitting a reading into a weight field", () => {
  test("keeps the display digits for kg fields", () => {
    expect(fitScannedWeight(reading("18.400"))).toEqual({
      value: "18.400",
      problem: null,
    });
    expect(fitScannedWeight({ text: "018.4", kg: 18.4 })).toEqual({
      value: "18.4",
      problem: null,
    });
    expect(fitScannedWeight({ text: ".750", kg: 0.75 })).toEqual({
      value: "0.750",
      problem: null,
    });
  });

  test("converts to whole grams for gram fields", () => {
    expect(fitScannedWeight(reading("18.400"), "g")).toEqual({
      value: "18400",
      problem: null,
    });
  });

  test("explains readings the forms would reject without rounding them", () => {
    const fine = fitScannedWeight(reading("2.3455"));
    expect(fine.value).toBe("2.3455");
    expect(fine.problem).toContain("3 decimal places");
    expect(fitScannedWeight(reading("2.3455"), "g").value).toBe("2345.5");
    expect(fitScannedWeight(reading("-0.020")).problem).toContain("negative");
    expect(fitScannedWeight(reading("200000000")).problem).toContain(
      "too large",
    );
  });

  test("allows zero, which some fields accept", () => {
    expect(fitScannedWeight(reading("0.000"))).toEqual({
      value: "0.000",
      problem: null,
    });
  });
});

describe("cutting the guide box out of a camera frame", () => {
  test("uses whole source pixels inside the frame", () => {
    expect(
      guideCropBox(
        { width: 1280, height: 720 },
        {
          x: 120.4,
          y: 210.7,
          width: 640.2,
          height: 320.1,
        },
      ),
    ).toEqual({ x: 120, y: 210, width: 641, height: 321 });
  });

  test("clamps a box that runs past the frame", () => {
    expect(
      guideCropBox(
        { width: 1280, height: 720 },
        {
          x: -40,
          y: 700,
          width: 400,
          height: 100,
        },
      ),
    ).toEqual({ x: 0, y: 700, width: 360, height: 20 });
  });

  test("has no box without a region or when it is too small", () => {
    expect(guideCropBox({ width: 1280, height: 720 }, null)).toBeNull();
    expect(
      guideCropBox(
        { width: 1280, height: 720 },
        {
          x: 10,
          y: 10,
          width: 8,
          height: 400,
        },
      ),
    ).toBeNull();
  });
});

describe("grabbing a frame for the reader", () => {
  const box = { x: 10, y: 20, width: 300, height: 200 };

  test("crops to the box in one step when the browser can", async () => {
    const asked: (string | undefined)[] = [];
    const capture = createFrameCapture<string>({
      createBitmap: async (_source, given) => {
        asked.push(
          given
            ? `${given.x},${given.y},${given.width},${given.height}`
            : undefined,
        );
        return "frame";
      },
    });
    expect(
      await capture.capture("video" as unknown as CanvasImageSource, box),
    ).toEqual({
      frame: "frame",
      cropped: true,
    });
    expect(asked).toEqual(["10,20,300,200"]);
  });

  test("falls back to the whole frame when cropping throws", async () => {
    const asked: (string | undefined)[] = [];
    const capture = createFrameCapture<string>({
      createBitmap: async (_source, given) => {
        asked.push(given ? "box" : undefined);
        if (given) throw new Error("Crop is not supported");
        return "whole";
      },
    });
    expect(
      await capture.capture("video" as unknown as CanvasImageSource, box),
    ).toEqual({ frame: "whole", cropped: false });
    // The failure is remembered, so the next frame is not cropped again.
    expect(
      await capture.capture("video" as unknown as CanvasImageSource, box),
    ).toEqual({ frame: "whole", cropped: false });
    expect(asked).toEqual(["box", undefined, undefined]);
  });

  test("takes the whole frame when there is no box", async () => {
    const capture = createFrameCapture<string>({
      createBitmap: async (_source, given) => (given ? "box" : "whole"),
    });
    expect(
      await capture.capture("video" as unknown as CanvasImageSource, null),
    ).toEqual({ frame: "whole", cropped: false });
  });
});
