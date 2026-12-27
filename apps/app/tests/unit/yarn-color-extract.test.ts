import { describe, expect, test } from "bun:test";
import {
  YARN_COLOR_ADJUST_DEFAULT,
  YARN_COLOR_ADJUST_LIMITS,
  adjustYarnColor,
  computeWhiteBalanceGain,
  detectYarnColorAuto,
  hexToLinearRgb,
  hexToOklab,
  linearRgbToOklab,
  linearToSrgb,
  oklabToHex,
  oklabToLinearRgb,
  smoothYarnColorReading,
  srgbToLinear,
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

function srgbToLab(hex: string): [number, number, number] {
  const [red, green, blue] = parseHex(hex);
  const r = srgbToLinear(red / 255);
  const g = srgbToLinear(green / 255);
  const b = srgbToLinear(blue / 255);
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t: number) =>
    t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116;
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** CIEDE2000 color difference between two lowercase hex colors. */
function deltaE2000(firstHex: string, secondHex: string): number {
  const [L1, a1, b1] = srgbToLab(firstHex);
  const [L2, a2, b2] = srgbToLab(secondHex);
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cbar ** 7 / (Cbar ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const h1p = (Math.atan2(b1, a1p) * 180) / Math.PI;
  const h2p = (Math.atan2(b2, a2p) * 180) / Math.PI;
  const h1 = (h1p + 360) % 360;
  const h2 = (h2p + 360) % 360;
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    if (Math.abs(h2 - h1) <= 180) dhp = h2 - h1;
    else if (h2 - h1 > 180) dhp = h2 - h1 - 360;
    else dhp = h2 - h1 + 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * (Math.PI / 180));
  const Lbarp = (L1 + L2) / 2;
  const Cbarp = (C1p + C2p) / 2;
  let hbarp = h1 + h2;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1 - h2) <= 180) hbarp = (h1 + h2) / 2;
    else if (h1 + h2 < 360) hbarp = (h1 + h2 + 360) / 2;
    else hbarp = (h1 + h2 - 360) / 2;
  }
  const T =
    1 -
    0.17 * Math.cos(((hbarp - 30) * Math.PI) / 180) +
    0.24 * Math.cos((2 * hbarp * Math.PI) / 180) +
    0.32 * Math.cos(((3 * hbarp + 6) * Math.PI) / 180) -
    0.2 * Math.cos(((4 * hbarp - 63) * Math.PI) / 180);
  const dTheta = 30 * Math.exp(-(((hbarp - 275) / 25) ** 2));
  const RC = 2 * Math.sqrt(Cbarp ** 7 / (Cbarp ** 7 + 25 ** 7));
  const SL =
    1 + (0.015 * (Lbarp - 50) ** 2) / Math.sqrt(20 + (Lbarp - 50) ** 2);
  const SC = 1 + 0.045 * Cbarp;
  const SH = 1 + 0.015 * Cbarp * T;
  const RT = -Math.sin((2 * dTheta * Math.PI) / 180) * RC;
  return Math.sqrt(
    (dLp / SL) ** 2 +
      (dCp / SC) ** 2 +
      (dHp / SH) ** 2 +
      RT * (dCp / SC) * (dHp / SH),
  );
}

type Cast = "neutral" | "warm" | "cool";

function applyCast(
  rgb: readonly [number, number, number],
  cast: Cast,
): [number, number, number] {
  const gains =
    cast === "warm"
      ? [1.14, 1, 0.78]
      : cast === "cool"
        ? [0.82, 0.98, 1.16]
        : [1, 1, 1];
  const linear = rgb.map(
    (value, index) => srgbToLinear(value / 255) * (gains[index] ?? 1),
  );
  return [
    clampByte(linearToSrgb(linear[0] ?? 0) * 255),
    clampByte(linearToSrgb(linear[1] ?? 0) * 255),
    clampByte(linearToSrgb(linear[2] ?? 0) * 255),
  ];
}

/**
 * Generated yarn-like photo: a large wound-yarn body with strand crowns,
 * deep groove shadows, sheen and glare, surrounded by a busy background of
 * paper, wood table, cloth, cutting mat, a hand and a dark cone tube, all
 * under the requested light cast.
 */
function yarnScene(baseHex: string, cast: Cast, seed: number): RgbaImage {
  const width = 320;
  const height = 240;
  const base = parseHex(baseHex);
  const skin: [number, number, number] = [201, 146, 112];
  const wood: [number, number, number] = [132, 90, 55];
  const cloth: [number, number, number] = [56, 88, 126];
  const mat: [number, number, number] = [64, 112, 78];
  const tube: [number, number, number] = [48, 50, 56];
  const paper: [number, number, number] = [214, 212, 206];
  const cx = 168;
  const cy = 122;
  const rx = 104;
  const ry = 82;
  return createImage(width, height, (x, y) => {
    const inYarn =
      ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1 &&
      noise(x, y, seed + 900) > 0.01;
    if (inYarn) {
      const phase = y * 1.05 + 0.28 * Math.sin(x * 0.085 + 0.4) + x * 0.06;
      const strand = Math.sin(phase);
      const grain = noise(x, y, seed + 3);
      let color: [number, number, number];
      if (strand < -0.52) {
        const factor = 0.56 + 0.12 * grain;
        color = [base[0] * factor, base[1] * factor, base[2] * factor];
      } else if (strand > 0.8) {
        const factor = 1.04 + 0.06 * grain;
        color = [base[0] * factor, base[1] * factor, base[2] * factor];
      } else {
        const factor = 0.95 + 0.1 * grain;
        color = [base[0] * factor, base[1] * factor, base[2] * factor];
      }
      const sheen = noise(x, y, seed + 11);
      if (sheen > 0.935) {
        const mix = 0.35 + 0.45 * noise(x, y, seed + 12);
        color = [
          color[0] + (255 - color[0]) * mix,
          color[1] + (255 - color[1]) * mix,
          color[2] + (255 - color[2]) * mix,
        ];
      } else if (sheen > 0.9) {
        color = [
          color[0] + (250 - color[0]) * 0.22,
          color[1] + (246 - color[1]) * 0.22,
          color[2] + (238 - color[2]) * 0.22,
        ];
      }
      return applyCast(
        [clampByte(color[0]), clampByte(color[1]), clampByte(color[2])],
        cast,
      );
    }
    const region = Math.floor(
      noise(Math.floor(x / 40), Math.floor(y / 40), seed + 21) * 5,
    );
    let color: [number, number, number];
    if (x < 58 && y < 52) {
      const variation = noise(x, y, seed + 31) * 6 - 3;
      color = [
        paper[0] + variation,
        paper[1] + variation,
        paper[2] + variation,
      ];
    } else if (y > 190) {
      const grain = 0.88 + 0.16 * noise(x * 0.1, y * 0.9, seed + 32);
      color = [wood[0] * grain, wood[1] * grain, wood[2] * grain];
    } else if (x > 285) {
      const variation = noise(x, y, seed + 33) * 8 - 4;
      color = [
        cloth[0] + variation,
        cloth[1] + variation,
        cloth[2] + variation,
      ];
    } else if (region === 0) {
      const variation = noise(x, y, seed + 34) * 8 - 4;
      color = [mat[0] + variation, mat[1] + variation, mat[2] + variation];
    } else if (x < 105 && y > 110) {
      const variation = noise(x, y, seed + 35) * 6 - 3;
      color = [skin[0] + variation, skin[1] + variation, skin[2] + variation];
    } else if (y < 26 && x > 70 && x < 290) {
      const variation = noise(x, y, seed + 36) * 4 - 2;
      color = [tube[0] + variation, tube[1] + variation, tube[2] + variation];
    } else {
      const variation = noise(x, y, seed + 37) * 10 - 5;
      color = [
        paper[0] - 18 + variation,
        paper[1] - 16 + variation,
        paper[2] - 12 + variation,
      ];
    }
    return applyCast(
      [clampByte(color[0]), clampByte(color[1]), clampByte(color[2])],
      cast,
    );
  });
}

function resizeImage(
  source: RgbaImage,
  width: number,
  height: number,
): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.floor((y * source.height) / height);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * source.height) / height));
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.floor((x * source.width) / width);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * source.width) / width));
      let r = 0;
      let g = 0;
      let b = 0;
      let count = 0;
      for (let sy = y0; sy < y1; sy += 1) {
        for (let sx = x0; sx < x1; sx += 1) {
          const offset = (sy * source.width + sx) * 4;
          r += source.data[offset] ?? 0;
          g += source.data[offset + 1] ?? 0;
          b += source.data[offset + 2] ?? 0;
          count += 1;
        }
      }
      const offset = (y * width + x) * 4;
      data[offset] = r / Math.max(1, count);
      data[offset + 1] = g / Math.max(1, count);
      data[offset + 2] = b / Math.max(1, count);
      data[offset + 3] = 255;
    }
  }
  return { data, width, height };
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

  test("white-balance gain clamps bad references to [0.5, 2.0]", () => {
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

describe("generated yarn color accuracy", () => {
  const colors = [
    { name: "dark navy", hex: "#26324f" },
    { name: "light cream", hex: "#e6d6b4" },
    { name: "saturated red", hex: "#b4373a" },
    { name: "saturated gold", hex: "#c9a22f" },
    { name: "white", hex: "#f2efe6" },
    { name: "black", hex: "#17181a" },
  ];
  const casts: Cast[] = ["neutral", "warm", "cool"];

  test("dark, light, saturated, white and black yarn stay under delta E 5 with shadows, glare, busy background and cast", () => {
    let worst = 0;
    for (const color of colors) {
      for (const cast of casts) {
        const image = yarnScene(color.hex, cast, 17);
        const reading = detectYarnColorAuto(image);
        const delta = deltaE2000(color.hex, reading.hex);
        worst = Math.max(worst, delta);
        expect(reading.sampleCount).toBeGreaterThan(1000);
        expect(reading.coverage).toBeGreaterThan(0.2);
        expect(reading.coverage).toBeLessThan(0.55);
        expect(delta).toBeLessThan(5);
        expect(reading.quality).not.toBe("mixed");
      }
    }
    expect(worst).toBeLessThan(5);
  }, 30_000);

  test("camera-sized frames use the same detector and keep the color", () => {
    for (const color of colors) {
      for (const cast of ["warm", "cool"] as const) {
        const frame = resizeImage(yarnScene(color.hex, cast, 17), 120, 120);
        const reading = detectYarnColorAuto(frame, { maxGridSize: 120 });
        expect(reading.sampleCount).toBeGreaterThan(500);
        expect(deltaE2000(color.hex, reading.hex)).toBeLessThan(6);
      }
    }
  }, 30_000);

  test("live frame smoothing reduces frame-to-frame noise while following a real color change", () => {
    const baseFrame = resizeImage(
      yarnScene("#b4373a", "neutral", 17),
      120,
      120,
    );
    const readings = [];
    for (let frame = 0; frame < 10; frame += 1) {
      const exposure = 0.97 + 0.06 * (((frame * 7) % 5) / 4);
      const jittered = createImage(120, 120, (x, y) => {
        const offset = (y * 120 + x) * 4;
        const grain = (noise(x, y, 90 + frame) - 0.5) * 14;
        return [
          clampByte((baseFrame.data[offset] ?? 0) * exposure + grain),
          clampByte((baseFrame.data[offset + 1] ?? 0) * exposure + grain),
          clampByte((baseFrame.data[offset + 2] ?? 0) * exposure + grain),
        ];
      });
      readings.push(detectYarnColorAuto(jittered, { maxGridSize: 120 }));
    }
    let previous = null;
    const rawLabs = [];
    const smoothLabs = [];
    for (const reading of readings) {
      rawLabs.push(hexToOklab(reading.hex));
      previous = smoothYarnColorReading(previous, reading);
      smoothLabs.push(hexToOklab(previous.hex));
    }
    const spread = (labs: Array<{ L: number; a: number; b: number }>) => {
      const mean = {
        L: labs.reduce((sum, lab) => sum + lab.L, 0) / labs.length,
        a: labs.reduce((sum, lab) => sum + lab.a, 0) / labs.length,
        b: labs.reduce((sum, lab) => sum + lab.b, 0) / labs.length,
      };
      return Math.sqrt(
        labs.reduce(
          (sum, lab) =>
            sum +
            (lab.L - mean.L) ** 2 +
            (lab.a - mean.a) ** 2 +
            (lab.b - mean.b) ** 2,
          0,
        ) / labs.length,
      );
    };
    const rawSpread = spread(rawLabs);
    const smoothSpread = spread(smoothLabs);
    expect(smoothSpread).toBeLessThan(rawSpread);
    expect(smoothSpread).toBeLessThan(0.012);

    const red = readings[0];
    const blueFrame = resizeImage(
      yarnScene("#2f5aa8", "neutral", 17),
      120,
      120,
    );
    const blue = detectYarnColorAuto(blueFrame, { maxGridSize: 120 });
    const followed = smoothYarnColorReading(red ?? null, blue);
    expect(oklabDistance(followed.hex, blue.hex)).toBeLessThan(
      oklabDistance(red?.hex ?? "#b4373a", blue.hex),
    );
  });
});

describe("automatic yarn detection", () => {
  test("solid color photos keep their exact hex", () => {
    const solid = createImage(64, 64, () => [198, 119, 54]);
    const auto = detectYarnColorAuto(solid);
    expect(auto.hex).toBe("#c67736");
    expect(auto.quality).toBe("good");
  });

  test("pure white and pure black yarn stay exact and safe", () => {
    const white = detectYarnColorAuto(
      createImage(32, 32, () => [255, 255, 255]),
    );
    expect(white.hex).toBe("#ffffff");
    expect(white.quality).toBe("good");
    const black = detectYarnColorAuto(createImage(32, 32, () => [0, 0, 0]));
    expect(black.hex).toBe("#000000");
  });

  test("red cone with white glare keeps the red body and warns about shine", () => {
    const body = "#8e3031";
    const image = createImage(64, 64, (x, y) => {
      if (noise(x, y, 1) < 0.22) return [255, 255, 255];
      return shade(body, 0.82 + 0.32 * noise(x, y, 2));
    });
    const reading = detectYarnColorAuto(image);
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
    const reading = detectYarnColorAuto(image);
    expect(oklabDistance(reading.hex, body)).toBeLessThan(0.06);
    expect(reading.quality).toBe("good");
    expect(reading.glareFraction).toBeLessThan(0.05);
  });

  test("red patch beside a green cone tube ignores the tube", () => {
    const red = "#a12c32";
    const image = createImage(64, 64, (x, y) =>
      x >= 48 ? [47, 138, 106] : shade(red, 0.85 + 0.3 * noise(x, y, 5)),
    );
    const reading = detectYarnColorAuto(image);
    expect(oklabDistance(reading.hex, red)).toBeLessThan(0.05);
    expect(reading.quality).not.toBe("mixed");
    expect(oklabDistance(reading.hex, "#2f8a6a")).toBeGreaterThan(0.2);
  });

  test("white and black yarn stay accurate on contrasting backgrounds", () => {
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
  });

  test("multi-strip card picks the dominant yarn strip and never the paper", () => {
    const red = "#b4373a";
    const blue = "#2f5aa8";
    const image = createImage(240, 120, (x, y) => {
      if (y >= 10 && y < 110) {
        if (x >= 20 && x < 110) return shade(red, 0.9 + 0.2 * noise(x, y, 30));
        if (x >= 150 && x < 220)
          return shade(blue, 0.9 + 0.2 * noise(x, y, 31));
      }
      return [240, 240, 238];
    });
    const reading = detectYarnColorAuto(image);
    expect(oklabDistance(reading.hex, red)).toBeLessThan(0.08);
    expect(oklabDistance(reading.hex, "#f0f0ee")).toBeGreaterThan(0.2);
    let paperMasked = 0;
    let paperTotal = 0;
    let yarnMasked = 0;
    let yarnTotal = 0;
    const { width: gridWidth, height: gridHeight, cells } = reading.mask;
    for (let gy = 0; gy < gridHeight; gy += 1) {
      for (let gx = 0; gx < gridWidth; gx += 1) {
        const nx = (gx + 0.5) / gridWidth;
        const ny = (gy + 0.5) / gridHeight;
        const value = cells[gy * gridWidth + gx] ?? 0;
        if (nx > 0.1 && nx < 0.45 && ny > 0.1 && ny < 0.9) {
          yarnTotal += 1;
          yarnMasked += value;
        } else if (nx > 0.65 && nx < 0.9) {
          paperTotal += 1;
          paperMasked += value;
        }
      }
    }
    expect(yarnTotal).toBeGreaterThan(0);
    expect(paperTotal).toBeGreaterThan(0);
    expect(yarnMasked / yarnTotal).toBeGreaterThan(0.6);
    expect(paperMasked / paperTotal).toBeLessThan(0.2);
  });

  test("quality hints name good, glare, mixed and dark readings", () => {
    const goodImage = createImage(48, 48, (x, y) =>
      shade("#b74932", 0.9 + 0.2 * noise(x, y, 9)),
    );
    const good = detectYarnColorAuto(goodImage);
    expect(good.quality).toBe("good");
    expect(good.hint).toBe("Good reading");

    const mixedImage = createImage(64, 64, (x, y) =>
      x < 32
        ? shade("#b4373a", 0.92 + 0.16 * noise(x, y, 10))
        : shade("#324fa3", 0.92 + 0.16 * noise(x, y, 11)),
    );
    const mixed = detectYarnColorAuto(mixedImage);
    expect(mixed.quality).toBe("mixed");
    expect(mixed.hint).toContain("Mixed colors");

    const darkImage = createImage(48, 48, (x, y) => {
      const value = Math.round(noise(x, y, 12) * 3);
      return [6 + value, 6 + value, 8 + value];
    });
    const dark = detectYarnColorAuto(darkImage);
    expect(dark.quality).toBe("dark");
    expect(dark.hint).toContain("Low light");
  });

  test("white-card gain neutralises a warm lighting tint when supplied", () => {
    const gain = computeWhiteBalanceGain({ r: 236, g: 222, b: 178 });
    const tinted = createImage(96, 96, (x, y) => {
      const variation = -3 + Math.round(6 * noise(x, y, 60));
      return [215 + variation, 202 + variation, 162 + variation];
    });
    const plain = detectYarnColorAuto(tinted, {
      whiteBalanceGain: { r: 1, g: 1, b: 1 },
    });
    const balanced = detectYarnColorAuto(tinted, { whiteBalanceGain: gain });
    expect(oklabChroma(plain.hex)).toBeGreaterThan(0.035);
    expect(oklabChroma(balanced.hex)).toBeLessThan(0.02);
  });

  test("is deterministic and handles invalid, empty and NaN images", () => {
    const image = createImage(64, 64, (x, y) =>
      shade("#c65f65", 0.85 + 0.3 * noise(x, y, 13)),
    );
    const first = detectYarnColorAuto(image);
    const second = detectYarnColorAuto(image);
    expect(second.hex).toBe(first.hex);
    expect(second.bounds).toEqual(first.bounds);
    expect(Array.from(second.mask.cells)).toEqual(Array.from(first.mask.cells));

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

    const nanData = {
      width: 8,
      height: 8,
      data: new Array<number>(8 * 8 * 4).fill(Number.NaN),
    };
    const safe = detectYarnColorAuto(nanData, { maxGridSize: Number.NaN });
    expect(safe.hex).toMatch(/^#[0-9a-f]{6}$/);
  });

  test("extracts a camera frame and a photo-sized image quickly", () => {
    const camera = createImage(120, 120, (x, y) => {
      const strand = 0.5 + 0.5 * Math.sin(y * 0.9 + x * 0.1);
      const grain = noise(x, y, 70);
      const factor = 0.75 + 0.3 * strand + 0.1 * grain;
      return [
        clampByte(180 * factor),
        clampByte(55 * factor),
        clampByte(58 * factor),
      ];
    });
    detectYarnColorAuto(camera, { maxGridSize: 120 });
    const cameraRuns = 10;
    const cameraStart = performance.now();
    for (let index = 0; index < cameraRuns; index += 1) {
      detectYarnColorAuto(camera, { maxGridSize: 120 });
    }
    const cameraAverage = (performance.now() - cameraStart) / cameraRuns;
    expect(cameraAverage).toBeLessThan(100);

    const photo = createImage(600, 450, (x, y) => {
      const strand = 0.5 + 0.5 * Math.sin(y * 0.7 + x * 0.03);
      const grain = noise(x, y, 70);
      const factor = 0.75 + 0.3 * strand + 0.1 * grain;
      return [
        clampByte(180 * factor),
        clampByte(55 * factor),
        clampByte(58 * factor),
      ];
    });
    const started = performance.now();
    detectYarnColorAuto(photo);
    const average = performance.now() - started;
    expect(average).toBeLessThan(250);
  });
});

describe("single shade adjustment", () => {
  test("zero or non-finite adjustment returns the exact base hex", () => {
    expect(adjustYarnColor("#c0ba5b", YARN_COLOR_ADJUST_DEFAULT)).toBe(
      "#c0ba5b",
    );
    expect(adjustYarnColor("#C0BA5B", { lightness: 0 })).toBe("#C0BA5B");
    expect(
      adjustYarnColor("#c0ba5b", {
        lightness: Number.NaN,
      }),
    ).toBe("#c0ba5b");
    expect(adjustYarnColor("#c0ba5b")).toBe("#c0ba5b");
  });

  test("lightness moves in OKLab and clamps safely", () => {
    const base = "#c0ba5b";
    const baseLab = hexToOklab(base);
    const lighter = hexToOklab(adjustYarnColor(base, { lightness: 0.1 }));
    const darker = hexToOklab(adjustYarnColor(base, { lightness: -0.1 }));
    expect(lighter.L).toBeCloseTo(baseLab.L + 0.1, 2);
    expect(darker.L).toBeCloseTo(baseLab.L - 0.1, 2);
    expect(lighter.a).toBeCloseTo(baseLab.a, 2);
    expect(lighter.b).toBeCloseTo(baseLab.b, 2);
    expect(adjustYarnColor(base, { lightness: 9 })).toBe(
      adjustYarnColor(base, {
        lightness: YARN_COLOR_ADJUST_LIMITS.lightness,
      }),
    );
    expect(adjustYarnColor(base, { lightness: -9 })).toBe(
      adjustYarnColor(base, {
        lightness: -YARN_COLOR_ADJUST_LIMITS.lightness,
      }),
    );
    for (const hex of ["#000000", "#ffffff", "#c0ba5b", "#123456"]) {
      for (const lightness of [9, -9, 0.05, -0.04]) {
        expect(adjustYarnColor(hex, { lightness })).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
    expect(adjustYarnColor("not-a-color", { lightness: 0.05 })).toMatch(
      /^#[0-9a-f]{6}$/,
    );
  });
});
