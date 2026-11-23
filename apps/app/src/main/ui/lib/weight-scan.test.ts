import { describe, expect, test } from "bun:test";
import {
  createReadingLock,
  fitScannedWeight,
  LOCK_MAX_GAP_MS,
  LOCK_MIN_SPAN_MS,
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

  test("a settling scale restarts the count and shows the newest reading", () => {
    const lock = createReadingLock();
    lock.push(reading("18.380"), 0);
    lock.push(reading("18.380"), 300);
    const changed = lock.push(reading("18.400"), 450);
    expect(changed).toEqual({ live: reading("18.400"), locked: null });
    lock.push(reading("18.400"), 700);
    expect(lock.push(reading("18.400"), 900).locked).toBeNull();
    expect(lock.push(reading("18.400"), 1000).locked).toEqual(
      reading("18.400"),
    );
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
