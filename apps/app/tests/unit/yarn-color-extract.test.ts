import { describe, expect, test } from "bun:test";
import {
  computeWhiteBalanceGain,
  extractYarnColorFromImageData,
  hexToLinearRgb,
  hexToOklab,
  linearRgbToOklab,
  linearToSrgb,
  oklabToHex,
  oklabToLinearRgb,
  sampleWhiteBalanceFromImageData,
  srgbToLinear,
  type RgbChannels,
  type RgbaImage,
} from "../../src/main/lib/yarn-color-extract";

function createImage(
  width: number,
  height: number,
  pixel: (x: number, y: number) => readonly [number, number, number],
): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixel(x, y);
      const offset = (y * width + x) * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = 255;
    }
  }
  return { data, width, height };
}

/** Deterministic 0..1 noise so every synthetic swatch is repeatable. */
function noise(x: number, y: number, seed = 1): number {
  const value = Math.sin(x * 12.9898 + y * 78.233 + seed * 37.719) * 43758.5453;
  return value - Math.floor(value);
}

function parseHex(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function shade(hex: string, factor: number): [number, number, number] {
  const [r, g, b] = parseHex(hex);
  return [clampByte(r * factor), clampByte(g * factor), clampByte(b * factor)];
}

function oklabDistance(a: string, b: string): number {
  const first = hexToOklab(a);
  const second = hexToOklab(b);
  return Math.hypot(first.L - second.L, first.a - second.a, first.b - second.b);
}

function oklabChroma(hex: string): number {
  const lab = hexToOklab(hex);
  return Math.hypot(lab.a, lab.b);
}

function fullRegion(image: RgbaImage) {
  return { x: 0, y: 0, width: image.width, height: image.height };
}

describe("yarn color extractor color math", () => {
  test("linear sRGB and OKLab round-trip exactly for saved swatch colors", () => {
    for (const hex of [
      "#000000",
      "#ffffff",
      "#ff0000",
      "#00ff00",
      "#0000ff",
      "#7e2026",
      "#c67736",
      "#b65b65",
      "#9ac58d",
      "#141514",
      "#808080",
    ]) {
      expect(oklabToHex(hexToOklab(hex))).toBe(hex);
    }
    for (const hex of ["#336699", "#c67736", "#f2efe6"]) {
      const linear = hexToLinearRgb(hex);
      const back = oklabToLinearRgb(linearRgbToOklab(linear));
      expect(back.r).toBeCloseTo(linear.r, 6);
      expect(back.g).toBeCloseTo(linear.g, 6);
      expect(back.b).toBeCloseTo(linear.b, 6);
    }
    for (const value of [0, 0.02, 0.25, 0.5, 0.75, 1]) {
      expect(linearToSrgb(srgbToLinear(value))).toBeCloseTo(value, 6);
    }
  });

  test("white-balance gain clamps bad taps to [0.5, 2.0]", () => {
    const neutral = computeWhiteBalanceGain({ r: 255, g: 255, b: 255 });
    expect(neutral.r).toBeCloseTo(1, 5);
    expect(neutral.g).toBeCloseTo(1, 5);
    expect(neutral.b).toBeCloseTo(1, 5);
    const warm = computeWhiteBalanceGain({ r: 250, g: 240, b: 20 });
    for (const channel of [warm.r, warm.g, warm.b]) {
      expect(channel).toBeGreaterThanOrEqual(0.5);
      expect(channel).toBeLessThanOrEqual(2);
    }
    expect(warm.r).toBeLessThan(1);
    expect(warm.b).toBeGreaterThan(1);
    const extreme = computeWhiteBalanceGain({ r: 4, g: 4, b: 255 });
    expect(extreme.r).toBe(2);
    expect(extreme.b).toBe(0.5);
  });
});

describe("yarn color extractor readings", () => {
  test("red cone with specular white glare keeps the red body and warns about shine", () => {
    const body = "#8e3031";
    const image = createImage(64, 64, (x, y) => {
      if (noise(x, y, 1) < 0.22) return [255, 255, 255];
      const factor = 0.82 + 0.32 * noise(x, y, 2);
      return shade(body, factor);
    });
    const reading = extractYarnColorFromImageData(image, fullRegion(image));
    expect(oklabDistance(reading.hex, body)).toBeLessThan(0.05);
    expect(reading.quality).toBe("glare");
    expect(reading.hint).toContain("Lots of shine");
    expect(reading.glareFraction).toBeGreaterThan(0.15);
    expect(reading.sampleCount).toBeGreaterThan(200);
    expect(reading.confidence).toBeGreaterThan(0.2);
  });

  test("maroon with deep shadow creases keeps the maroon body", () => {
    const body = "#6b1a22";
    const image = createImage(64, 64, (x, y) => {
      const value = noise(x, y, 3);
      if (value < 0.16) return [5, 5, 6];
      if (value > 0.9) return [190, 80, 88];
      return shade(body, 0.85 + 0.3 * noise(x, y, 4));
    });
    const reading = extractYarnColorFromImageData(image, fullRegion(image));
    expect(oklabDistance(reading.hex, body)).toBeLessThan(0.06);
    expect(reading.quality).toBe("good");
    expect(reading.hint).toBe("Good reading");
    expect(reading.glareFraction).toBeLessThan(0.05);
  });

  test("red patch with a green cone tube edge ignores the green outlier", () => {
    const red = "#a12c32";
    const image = createImage(64, 64, (x, y) => {
      if (x >= 48) return [47, 138, 106];
      return shade(red, 0.85 + 0.3 * noise(x, y, 5));
    });
    const reading = extractYarnColorFromImageData(image, fullRegion(image));
    expect(oklabDistance(reading.hex, red)).toBeLessThan(0.05);
    expect(reading.quality).not.toBe("mixed");
    expect(oklabDistance(reading.hex, "#2f8a6a")).toBeGreaterThan(0.2);
  });

  test("white yarn stays white and is not discarded as glare or a dark border", () => {
    const white = "#f2efe6";
    const image = createImage(64, 64, (x, y) => {
      if (x < 3) return [30, 30, 34];
      const value = noise(x, y, 6);
      if (value < 0.12) return [255, 255, 255];
      return shade(white, 0.88 + 0.14 * value);
    });
    const reading = extractYarnColorFromImageData(image, fullRegion(image));
    expect(hexToOklab(reading.hex).L).toBeGreaterThan(0.88);
    expect(oklabDistance(reading.hex, white)).toBeLessThan(0.06);
    expect(reading.quality).not.toBe("glare");
    expect(reading.sampleCount).toBeGreaterThan(200);
  });

  test("black yarn stays black and ignores a white card border", () => {
    const black = "#141514";
    const image = createImage(64, 64, (x, y) => {
      if (x >= 58) return [240, 238, 230];
      return shade(black, 0.7 + 0.6 * noise(x, y, 7));
    });
    const reading = extractYarnColorFromImageData(image, fullRegion(image));
    expect(hexToOklab(reading.hex).L).toBeLessThan(0.25);
    expect(oklabDistance(reading.hex, black)).toBeLessThan(0.06);
    expect(reading.quality).toBe("good");
  });

  test("a yellow-tinted white card calibrates the lighting tint back to neutral", () => {
    const card = createImage(32, 32, () => [236, 222, 178]);
    const gain = sampleWhiteBalanceFromImageData(card, { x: 16, y: 16 });
    expect(gain.b).toBeGreaterThan(gain.r);
    expect(gain.r).toBeGreaterThanOrEqual(0.5);
    expect(gain.b).toBeLessThanOrEqual(2);

    // Neutral yarn under the same warm light captures yellow-tinted.
    const yarn = createImage(64, 64, (x, y) => {
      const variation = -3 + Math.round(6 * noise(x, y, 8));
      return [218 + variation, 205 + variation, 165 + variation];
    });
    const plain = extractYarnColorFromImageData(yarn, fullRegion(yarn));
    const balanced = extractYarnColorFromImageData(
      yarn,
      fullRegion(yarn),
      gain,
    );
    expect(oklabChroma(plain.hex)).toBeGreaterThan(0.035);
    expect(oklabChroma(balanced.hex)).toBeLessThan(0.02);
    const [r, g, b] = parseHex(balanced.hex);
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(12);
  });

  test("quality hints name good, glare, mixed and dark readings", () => {
    const goodImage = createImage(48, 48, (x, y) =>
      shade("#b74932", 0.9 + 0.2 * noise(x, y, 9)),
    );
    const good = extractYarnColorFromImageData(
      goodImage,
      fullRegion(goodImage),
    );
    expect(good.quality).toBe("good");
    expect(good.hint).toBe("Good reading");

    const mixedImage = createImage(64, 64, (x, y) =>
      x < 32
        ? shade("#b4373a", 0.92 + 0.16 * noise(x, y, 10))
        : shade("#324fa3", 0.92 + 0.16 * noise(x, y, 11)),
    );
    const mixed = extractYarnColorFromImageData(
      mixedImage,
      fullRegion(mixedImage),
    );
    expect(mixed.quality).toBe("mixed");
    expect(mixed.hint).toContain("Mixed colors");

    const darkImage = createImage(48, 48, (x, y) => {
      const value = Math.round(noise(x, y, 12) * 3);
      return [6 + value, 6 + value, 8 + value];
    });
    const dark = extractYarnColorFromImageData(
      darkImage,
      fullRegion(darkImage),
    );
    expect(dark.quality).toBe("dark");
    expect(dark.hint).toContain("Low light");
  });

  test("is deterministic and returns no reading for an empty crop", () => {
    const image = createImage(64, 64, (x, y) =>
      shade("#c65f65", 0.85 + 0.3 * noise(x, y, 13)),
    );
    const first = extractYarnColorFromImageData(image, fullRegion(image));
    const second = extractYarnColorFromImageData(image, fullRegion(image));
    expect(second).toEqual(first);

    const empty = extractYarnColorFromImageData(image, {
      x: 100,
      y: 100,
      width: 20,
      height: 20,
    });
    expect(empty.sampleCount).toBe(0);
    expect(empty.confidence).toBe(0);
  });

  test("extracts a full camera sample in under 50 ms on average", () => {
    const image = createImage(128, 128, (x, y) => {
      const base = noise(x, y, 14);
      return [
        clampByte(70 + base * 130),
        clampByte(30 + noise(x, y, 15) * 70),
        clampByte(40 + noise(x, y, 16) * 60),
      ];
    });
    const region = fullRegion(image);
    extractYarnColorFromImageData(image, region);
    const runs = 20;
    const started = performance.now();
    for (let index = 0; index < runs; index += 1) {
      extractYarnColorFromImageData(image, region);
    }
    const average = (performance.now() - started) / runs;
    expect(average).toBeLessThan(50);
  });
});
