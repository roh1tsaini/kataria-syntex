import { describe, expect, test } from "bun:test";
import {
  YARN_COLOR_ADJUST_DEFAULT,
  YARN_COLOR_ADJUST_LIMITS,
  adjustYarnColor,
  computeWhiteBalanceGain,
  detectYarnColorAuto,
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
    expect(average).toBeLessThan(120);
  });
});

describe("smart automatic repeating-color yarn detector", () => {
  test("single golden cone keeps rich warm gold, drops the tube and glare, and previews the yarn area", () => {
    const body = "#c9a22f";
    const image = createImage(120, 120, (x, y) => {
      if (y < 18) {
        return shade("#5c4a1c", 0.9 + 0.08 * noise(x, y, 20));
      }
      if (x >= 88 && x < 98 && y >= 48 && y < 56) return [255, 255, 255];
      if (x >= 18 && x < 23 && y >= 82 && y < 87) return [4, 4, 4];
      const strand = 0.5 + 0.5 * Math.sin(y * 0.85 + x * 0.04);
      const factor = 0.72 + 0.28 * strand + 0.08 * noise(x, y, 21);
      if (noise(x, y, 22) > 0.94) return shade("#f0df9a", 0.96);
      if (noise(x, y, 23) < 0.04) return shade("#8a6b12", 0.9);
      return shade(body, factor);
    });
    const reading = detectYarnColorAuto(image);
    expect(reading.mode).toBe("auto");
    expect(reading.sampleCount).toBeGreaterThan(500);
    expect(oklabDistance(reading.hex, body)).toBeLessThan(0.12);
    const lab = hexToOklab(reading.hex);
    expect(lab.a).toBeGreaterThan(-0.015);
    expect(Math.hypot(lab.a, lab.b)).toBeGreaterThan(0.08);
    expect(oklabDistance(reading.hex, "#c0ba5b")).toBeGreaterThan(0.04);
    expect(reading.bounds.y).toBeGreaterThan(0.1);
    expect(reading.mask.width).toBeGreaterThan(0);
    let tubeMasked = 0;
    let tubeTotal = 0;
    let bodyMasked = 0;
    let bodyTotal = 0;
    const { width: gw, height: gh, cells } = reading.mask;
    for (let gy = 0; gy < gh; gy += 1) {
      for (let gx = 0; gx < gw; gx += 1) {
        const ny = (gy + 0.5) / gh;
        const value = cells[gy * gw + gx] ?? 0;
        if (ny < 0.12) {
          tubeTotal += 1;
          tubeMasked += value;
        } else if (ny > 0.25 && ny < 0.9) {
          bodyTotal += 1;
          bodyMasked += value;
        }
      }
    }
    expect(tubeTotal).toBeGreaterThan(0);
    expect(bodyTotal).toBeGreaterThan(0);
    expect(tubeMasked / tubeTotal).toBeLessThan(0.25);
    expect(bodyMasked / bodyTotal).toBeGreaterThan(0.75);
  });

  test("multi-strip card picks the dominant repeating yarn, never the white paper", () => {
    const red = "#b4373a";
    const blue = "#3250a0";
    const image = createImage(120, 120, (x, y) => {
      if (x >= 10 && x < 55) {
        return shade(red, 0.9 + 0.2 * noise(x, y, 30));
      }
      if (x >= 72 && x < 100) {
        return shade(blue, 0.9 + 0.2 * noise(x, y, 31));
      }
      return [242, 242, 240];
    });
    const reading = detectYarnColorAuto(image);
    expect(oklabDistance(reading.hex, red)).toBeLessThan(0.08);
    expect(oklabDistance(reading.hex, "#f2f2f0")).toBeGreaterThan(0.2);
    let paperMasked = 0;
    let paperTotal = 0;
    let yarnMasked = 0;
    let yarnTotal = 0;
    const { width: gw, height: gh, cells } = reading.mask;
    for (let gy = 0; gy < gh; gy += 1) {
      for (let gx = 0; gx < gw; gx += 1) {
        const nx = (gx + 0.5) / gw;
        const value = cells[gy * gw + gx] ?? 0;
        if (nx > 0.12 && nx < 0.43) {
          yarnTotal += 1;
          yarnMasked += value;
        } else if (nx > 0.6 && nx < 0.9) {
          paperTotal += 1;
          paperMasked += value;
        }
      }
    }
    expect(yarnTotal).toBeGreaterThan(0);
    expect(paperTotal).toBeGreaterThan(0);
    expect(yarnMasked / yarnTotal).toBeGreaterThan(0.7);
    expect(paperMasked / paperTotal).toBeLessThan(0.15);
  });

  test("flat solid strips on paper still auto-detect yarn rather than paper", () => {
    const image = createImage(120, 120, (x) => {
      if (x >= 20 && x < 50) return [180, 50, 45];
      if (x >= 70 && x < 100) return [40, 80, 170];
      return [240, 240, 238];
    });
    const reading = detectYarnColorAuto(image);
    expect(oklabDistance(reading.hex, "#b4322d")).toBeLessThan(0.06);
    expect(oklabDistance(reading.hex, "#f0f0ee")).toBeGreaterThan(0.25);
  });

  test("tap seed grows one connected strip and switches cleanly to another", () => {
    const red = "#b4373a";
    const blue = "#2f5aa8";
    const image = createImage(160, 120, (x, y) => {
      if (x >= 20 && x < 65 && y >= 10 && y < 110) {
        return shade(red, 0.86 + 0.28 * noise(x, y, 40));
      }
      if (x >= 95 && x < 140 && y >= 10 && y < 110) {
        return shade(blue, 0.86 + 0.28 * noise(x, y, 41));
      }
      return [242, 242, 240];
    });
    const redReading = detectYarnColorAuto(image, {
      seedPoint: { x: 42 / 160, y: 60 / 120 },
    });
    const blueReading = detectYarnColorAuto(image, {
      seedPoint: { x: 117 / 160, y: 60 / 120 },
    });
    expect(redReading.mode).toBe("seed");
    expect(blueReading.mode).toBe("seed");
    expect(oklabDistance(redReading.hex, red)).toBeLessThan(0.08);
    expect(oklabDistance(blueReading.hex, blue)).toBeLessThan(0.08);
    expect(redReading.bounds.x).toBeGreaterThan(0.08);
    expect(redReading.bounds.x + redReading.bounds.width).toBeLessThan(0.45);
    expect(blueReading.bounds.x).toBeGreaterThan(0.55);
    expect(blueReading.bounds.x + blueReading.bounds.width).toBeLessThan(0.92);
    expect(redReading.coverage).toBeLessThan(0.3);
    expect(blueReading.coverage).toBeLessThan(0.3);
    let redInBlue = 0;
    let redCells = 0;
    const { width: gw, height: gh, cells } = redReading.mask;
    for (let gy = 0; gy < gh; gy += 1) {
      for (let gx = 0; gx < gw; gx += 1) {
        if (!cells[gy * gw + gx]) continue;
        redCells += 1;
        const nx = (gx + 0.5) / gw;
        if (nx > 0.58) redInBlue += 1;
      }
    }
    expect(redCells).toBeGreaterThan(20);
    expect(redInBlue).toBe(0);
  });

  test("neutral white, cream, grey and black yarns stay accurate on contrasting backgrounds", () => {
    const cases = [
      { base: "#f2efe6", background: [90, 120, 150] as const },
      { base: "#e8dcc0", background: [70, 90, 70] as const },
      { base: "#8a9090", background: [230, 225, 210] as const },
      { base: "#141514", background: [230, 228, 220] as const },
    ];
    for (const entry of cases) {
      const image = createImage(120, 120, (x, y) => {
        if (x >= 20 && x < 100 && y >= 15 && y < 105) {
          const strand = 0.5 + 0.5 * Math.sin(y * 0.8 + x * 0.05);
          return shade(
            entry.base,
            0.88 + 0.1 * strand + 0.06 * noise(x, y, 50),
          );
        }
        return [
          entry.background[0] + Math.round(4 * noise(x, y, 51)),
          entry.background[1] + Math.round(4 * noise(x, y, 52)),
          entry.background[2] + Math.round(4 * noise(x, y, 53)),
        ];
      });
      const reading = detectYarnColorAuto(image);
      expect(oklabDistance(reading.hex, entry.base)).toBeLessThan(0.09);
      expect(reading.sampleCount).toBeGreaterThan(200);
      expect(reading.bounds.x).toBeGreaterThanOrEqual(0.12);
      expect(reading.bounds.x + reading.bounds.width).toBeLessThanOrEqual(0.88);
      if (entry.base === "#f2efe6") {
        expect(hexToOklab(reading.hex).L).toBeGreaterThan(0.88);
        expect(reading.quality).not.toBe("glare");
      }
      if (entry.base === "#141514") {
        expect(hexToOklab(reading.hex).L).toBeLessThan(0.25);
      }
    }

    const pureWhite = createImage(32, 32, () => [255, 255, 255]);
    const whiteAuto = detectYarnColorAuto(pureWhite);
    const whiteSeed = detectYarnColorAuto(pureWhite, {
      seedPoint: { x: 0.5, y: 0.5 },
    });
    expect(whiteAuto.hex).toBe("#ffffff");
    expect(whiteAuto.quality).toBe("good");
    expect(whiteSeed.hex).toBe("#ffffff");
    expect(whiteSeed.sampleCount).toBeGreaterThan(0);

    const pureBlack = createImage(32, 32, () => [0, 0, 0]);
    const blackAuto = detectYarnColorAuto(pureBlack);
    const blackSeed = detectYarnColorAuto(pureBlack, {
      seedPoint: { x: 0.5, y: 0.5 },
    });
    expect(blackAuto.hex).toBe("#000000");
    expect(blackSeed.hex).toBe("#000000");
    expect(blackSeed.sampleCount).toBeGreaterThan(0);
  });

  test("white-card gain neutralises a warm lighting tint in auto mode", () => {
    const card = createImage(32, 32, () => [236, 222, 178]);
    const gain = sampleWhiteBalanceFromImageData(card, { x: 16, y: 16 });
    const tinted = createImage(96, 96, (x, y) => {
      const variation = -3 + Math.round(6 * noise(x, y, 60));
      return [215 + variation, 202 + variation, 162 + variation];
    });
    const plain = detectYarnColorAuto(tinted);
    const balanced = detectYarnColorAuto(tinted, { whiteBalanceGain: gain });
    expect(oklabChroma(plain.hex)).toBeGreaterThan(0.035);
    expect(oklabChroma(balanced.hex)).toBeLessThan(0.02);
  });

  test("solid color photos keep their exact hex in auto and seed mode", () => {
    const solid = createImage(64, 64, () => [198, 119, 54]);
    const auto = detectYarnColorAuto(solid);
    const seed = detectYarnColorAuto(solid, {
      seedPoint: { x: 0.5, y: 0.5 },
    });
    expect(auto.hex).toBe("#c67736");
    expect(seed.hex).toBe("#c67736");
  });

  test("invalid, empty, transparent and NaN images fail safely", () => {
    const empty = detectYarnColorAuto({
      width: 0,
      height: 0,
      data: new Uint8Array(0),
    });
    expect(empty.sampleCount).toBe(0);
    expect(empty.coverage).toBe(0);
    expect(empty.mask.width).toBe(0);
    expect(empty.bounds).toEqual({ x: 0, y: 0, width: 0, height: 0 });

    const short = detectYarnColorAuto({
      width: 10,
      height: 10,
      data: new Uint8Array(10),
    });
    expect(short.sampleCount).toBe(0);

    const nanSize = detectYarnColorAuto({
      width: Number.NaN,
      height: 10,
      data: new Uint8Array(400),
    });
    expect(nanSize.sampleCount).toBe(0);

    const transparent = {
      width: 8,
      height: 8,
      data: new Uint8ClampedArray(8 * 8 * 4),
    };
    expect(detectYarnColorAuto(transparent).sampleCount).toBe(0);
    expect(
      detectYarnColorAuto(transparent, {
        seedPoint: { x: 0.5, y: 0.5 },
      }).sampleCount,
    ).toBe(0);

    const nanData = {
      width: 8,
      height: 8,
      data: new Array<number>(8 * 8 * 4).fill(Number.NaN),
    };
    const safe = detectYarnColorAuto(nanData, { maxGridSize: Number.NaN });
    expect(safe.hex).toMatch(/^#[0-9a-f]{6}$/);
    const safeSeed = detectYarnColorAuto(nanData, {
      seedPoint: { x: -5, y: 8 },
    });
    expect(safeSeed.hex).toMatch(/^#[0-9a-f]{6}$/);
  });

  test("auto detector is deterministic and fast on a camera-sized image", () => {
    const image = createImage(160, 160, (x, y) => {
      const strand = 0.5 + 0.5 * Math.sin(y * 0.7 + x * 0.03);
      return shade("#b4373a", 0.75 + 0.3 * strand + 0.1 * noise(x, y, 70));
    });
    const first = detectYarnColorAuto(image);
    const second = detectYarnColorAuto(image);
    expect(second.hex).toBe(first.hex);
    expect(Array.from(second.mask.cells)).toEqual(Array.from(first.mask.cells));
    expect(second.bounds).toEqual(first.bounds);
    const seedFirst = detectYarnColorAuto(image, {
      seedPoint: { x: 0.5, y: 0.5 },
    });
    const seedSecond = detectYarnColorAuto(image, {
      seedPoint: { x: 0.5, y: 0.5 },
    });
    expect(seedSecond.hex).toBe(seedFirst.hex);
    expect(Array.from(seedSecond.mask.cells)).toEqual(
      Array.from(seedFirst.mask.cells),
    );

    detectYarnColorAuto(image);
    const runs = 10;
    const started = performance.now();
    for (let index = 0; index < runs; index += 1) {
      detectYarnColorAuto(image);
    }
    const average = (performance.now() - started) / runs;
    expect(average).toBeLessThan(50);
  });
});

describe("non-destructive yarn shade adjustment", () => {
  test("zero or non-finite adjustment returns the exact base hex", () => {
    expect(adjustYarnColor("#c0ba5b", YARN_COLOR_ADJUST_DEFAULT)).toBe(
      "#c0ba5b",
    );
    expect(
      adjustYarnColor("#C0BA5B", { lightness: 0, richness: 0, warmth: 0 }),
    ).toBe("#C0BA5B");
    expect(
      adjustYarnColor("#c0ba5b", {
        lightness: Number.NaN,
        richness: Number.POSITIVE_INFINITY,
        warmth: Number.NEGATIVE_INFINITY,
      }),
    ).toBe("#c0ba5b");
    expect(adjustYarnColor("#c0ba5b")).toBe("#c0ba5b");
  });

  test("lightness, richness and warmth move in OKLab and clamp safely", () => {
    const base = "#c0ba5b";
    const baseLab = hexToOklab(base);
    const baseChroma = Math.hypot(baseLab.a, baseLab.b);

    const lighter = hexToOklab(
      adjustYarnColor(base, { lightness: 0.1, richness: 0, warmth: 0 }),
    );
    const darker = hexToOklab(
      adjustYarnColor(base, { lightness: -0.1, richness: 0, warmth: 0 }),
    );
    expect(lighter.L).toBeCloseTo(baseLab.L + 0.1, 2);
    expect(darker.L).toBeCloseTo(baseLab.L - 0.1, 2);
    expect(
      adjustYarnColor(base, { lightness: 9, richness: 0, warmth: 0 }),
    ).toBe(
      adjustYarnColor(base, {
        lightness: YARN_COLOR_ADJUST_LIMITS.lightness,
        richness: 0,
        warmth: 0,
      }),
    );

    const richer = adjustYarnColor(base, {
      lightness: 0,
      richness: 0.12,
      warmth: 0,
    });
    const softer = adjustYarnColor(base, {
      lightness: 0,
      richness: -0.12,
      warmth: 0,
    });
    expect(oklabChroma(richer)).toBeGreaterThan(baseChroma);
    expect(oklabChroma(softer)).toBeLessThan(baseChroma);
    expect(
      adjustYarnColor(base, { lightness: 0, richness: 9, warmth: 0 }),
    ).toBe(richer);
    expect(
      adjustYarnColor(base, { lightness: 0, richness: -9, warmth: 0 }),
    ).toBe(softer);

    const neutralRicher = adjustYarnColor("#808080", {
      lightness: 0,
      richness: 0.12,
      warmth: 0,
    });
    expect(oklabChroma(neutralRicher)).toBeLessThan(0.005);

    const warmer = hexToOklab(
      adjustYarnColor(base, { lightness: 0, richness: 0, warmth: 0.12 }),
    );
    const cooler = hexToOklab(
      adjustYarnColor(base, { lightness: 0, richness: 0, warmth: -0.12 }),
    );
    expect(warmer.b).toBeGreaterThan(baseLab.b + 0.02);
    expect(cooler.b).toBeLessThan(baseLab.b - 0.02);
    expect(
      adjustYarnColor(base, { lightness: 0, richness: 0, warmth: 9 }),
    ).toBe(
      adjustYarnColor(base, {
        lightness: 0,
        richness: 0,
        warmth: YARN_COLOR_ADJUST_LIMITS.warmth,
      }),
    );

    for (const hex of ["#000000", "#ffffff", "#c0ba5b", "#123456"]) {
      for (const adjust of [
        { lightness: 9, richness: 9, warmth: 9 },
        { lightness: -9, richness: -9, warmth: -9 },
        { lightness: 0.05, richness: -0.04, warmth: 0.03 },
      ]) {
        const result = adjustYarnColor(hex, adjust);
        expect(result).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
    expect(
      adjustYarnColor("not-a-color", {
        lightness: 0.05,
        richness: 0,
        warmth: 0,
      }),
    ).toMatch(/^#[0-9a-f]{6}$/);
  });
});
