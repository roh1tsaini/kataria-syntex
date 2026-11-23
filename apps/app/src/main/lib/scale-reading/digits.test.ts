import { describe, expect, test } from "bun:test";
import { agree, matchSegments, parseReading } from "./digits";
import { locateDisplays, signal } from "./display";

describe("scale number parsing", () => {
  test("preserves the displayed decimal and leading zeros", () => {
    expect(parseReading("06.900", 0.91)).toEqual({
      text: "06.900",
      kg: 6.9,
      confidence: 0.91,
    });
    expect(parseReading("-12345.6", 0.93)?.kg).toBe(-12345.6);
    expect(parseReading("123456", 0.9)?.kg).toBe(123456);
  });

  test("rejects extra decimal places, misplaced punctuation and oversized readings", () => {
    for (const invalid of [
      "6.9000",
      "18.",
      ".900",
      "6..900",
      "1,400",
      "7e3",
      "12345.67",
      "6.900 kg",
    ]) {
      expect(parseReading(invalid, 0.99)).toBeUndefined();
    }
  });
});

describe("seven-segment evidence", () => {
  test("ignores weak ghost segments instead of interpreting every segment as lit", () => {
    expect(
      matchSegments([0.98, 0.97, 0.99, 0.98, 0.09, 0.98, 0.99])?.digit,
    ).toBe(9);
    expect(
      matchSegments([0.98, 0.97, 0.99, 0.98, 0.98, 0.98, 0.09])?.digit,
    ).toBe(0);
    expect(signal("green", 108, 115, 109, false)).toBe(6);
    expect(signal("green", 108, 220, 112, false)).toBe(108);
  });

  test("abstains when a faint stroke could change a nine to an eight", () => {
    expect(
      matchSegments([0.98, 0.97, 0.99, 0.98, 0.48, 0.98, 0.99]),
    ).toBeUndefined();
  });

  test("recognizes the hooked seven when the extra upper-left stroke is clear", () => {
    const evidence = [1, 1, 1, 0, 0, 1, 0];
    expect(matchSegments(evidence)).toBeUndefined();
    expect(matchSegments(evidence, true)?.digit).toBe(7);
    expect(matchSegments([1, 1, 1, 0.49, 0, 1, 0], true)).toBeUndefined();
  });

  test("a uniform neutral frame contains no display in any channel", () => {
    const width = 96;
    const height = 72;
    const pixels = new Uint8ClampedArray(width * height * 4).fill(120);
    expect(
      locateDisplays({ width, height, pixels }, [
        "green",
        "red",
        "blue",
        "light",
        "dark",
      ]),
    ).toEqual([]);
  });

  test("local contrast finds dark LCD strokes on a bright panel", () => {
    const width = 240;
    const height = 100;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const panel = x >= 20 && x < 220 && y >= 15 && y < 85;
        const stroke =
          x >= 55 && x < 185 && (x - 55) % 24 < 6 && y >= 30 && y < 70;
        const value = stroke ? 28 : panel ? 220 : 18;
        pixels.fill(value, 4 * (y * width + x), 4 * (y * width + x) + 4);
      }
    }
    expect(locateDisplays({ width, height, pixels }, ["dark"], true)).toEqual(
      expect.arrayContaining([expect.objectContaining({ tone: "dark" })]),
    );
  });
});

describe("scale candidate voting", () => {
  const correct = { text: "6.900", kg: 6.9, confidence: 0.91 };

  test("requires multiple agreeing readings", () => {
    expect(agree([undefined, correct, undefined]).reading).toBeUndefined();
    expect(
      agree([correct, { ...correct, confidence: 0.92 }, undefined]).reading
        ?.confidence,
    ).toBe(0.92);
  });

  test("does not resolve a conflicting decimal position by majority or score", () => {
    const wrongPoint = { text: "69.00", kg: 69, confidence: 0.96 };
    const result = agree([correct, correct, wrongPoint]);
    expect(result.reading).toBeUndefined();
    expect(result.candidates.map((reading) => reading.text)).toEqual([
      "69.00",
      "6.900",
    ]);
  });
});
