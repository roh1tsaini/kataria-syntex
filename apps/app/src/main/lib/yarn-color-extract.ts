/**
 * On-device yarn color extraction from a camera frame or a photo.
 * Pure TypeScript: linear sRGB math, OKLab clustering, automatic neutral
 * lighting correction and a trimmed body estimate. No network or external
 * dependencies, so it runs in web, Electron and Android.
 */

export type ColorRegion = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** The fields of ImageData the extractor reads. */
export type RgbaImage = {
  readonly data: ArrayLike<number>;
  readonly width: number;
  readonly height: number;
};

export type RgbChannels = {
  r: number;
  g: number;
  b: number;
};

/** Per-channel linear RGB multipliers that neutralise a lighting cast. */
export type WhiteBalanceGain = RgbChannels;

export type Oklab = {
  L: number;
  a: number;
  b: number;
};

export type YarnColorQuality = "good" | "glare" | "mixed" | "dark";

export type YarnColorReading = {
  /** Lowercase `#rrggbb` color of the dominant yarn body. */
  hex: string;
  quality: YarnColorQuality;
  hint: string;
  /** Zero to one; how cleanly one yarn body filled the sampled area. */
  confidence: number;
  /** Pixel samples averaged into the final color. */
  sampleCount: number;
  /** Weighted share of sampled pixels rejected as clipped or glossy sheen. */
  glareFraction: number;
  /** Weighted OKLab root-mean-square spread of the final body cells. */
  spread: number;
};

export type YarnColorAdjust = {
  /** Lightness shift in OKLab, clamped to -0.20..0.20. */
  lightness: number;
};

export const YARN_COLOR_ADJUST_LIMITS = {
  lightness: 0.2,
} as const;

export const YARN_COLOR_ADJUST_DEFAULT: YarnColorAdjust = {
  lightness: 0,
};

export type YarnPreviewMask = {
  width: number;
  height: number;
  /** Row-major grid cells, 1 where the detected yarn sits. */
  cells: Uint8Array;
};

export type YarnColorAutoReading = YarnColorReading & {
  /** Low resolution preview mask of the detected yarn region. */
  mask: YarnPreviewMask;
  /** Normalized bounds (0..1) of the detected yarn region. */
  bounds: ColorRegion;
  /** Share of the analysis grid covered by the detected yarn region. */
  coverage: number;
};

export type YarnAutoDetectOptions = {
  /** Optional explicit linear RGB gain. When omitted, neutral surfaces in the image set the gain automatically. */
  whiteBalanceGain?: WhiteBalanceGain | null;
  /** Longest side of the analysis grid, clamped to 24..160. */
  maxGridSize?: number;
};

const AUTO_MAX_GRID = 128;
const KMEANS_K = 5;
const KMEANS_MAX_ITERATIONS = 12;
const KMEANS_SEED = 0x9e3779b9;
const GLARE_RAW_MIN = 242;
const DEAD_RAW_MAX = 12;
const COLORED_CHROMA = 0.035;
const TEXTURE_FLOOR = 0.005;
const TEXTURE_FULL = 0.035;
const TEXTURE_MASK = 0.15;
const TRIM_HIGH = 0.85;
const DARK_LIGHTNESS = 0.15;
const GLARE_FRACTION_COLORED = 0.16;
const GLARE_FRACTION_NEUTRAL = 0.35;
const MIXED_SCORE_RATIO = 0.45;
const MIXED_DISTANCE = 0.08;
const WB_GAIN_MIN = 0.5;
const WB_GAIN_MAX = 2;
const WB_NEUTRAL_CHROMA = 0.05;
const WB_MIN_LIGHTNESS = 0.6;
const WB_MIN_AREA_SHARE = 0.008;

const HINTS: Record<YarnColorQuality, string> = {
  good: "Good reading",
  glare: "Lots of shine. Move away from the light or tilt the phone.",
  mixed: "Mixed colors. Aim at one yarn strip, away from edges.",
  dark: "Low light. Move to a brighter spot or turn on the torch.",
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampUnit(value: number): number {
  return clamp(value, 0, 1);
}

/** sRGB transfer function, input and output in 0..1. */
export function srgbToLinear(channel: number): number {
  const value = clampUnit(channel);
  return value <= 0.04045
    ? value / 12.92
    : Math.pow((value + 0.055) / 1.055, 2.4);
}

/** Inverse sRGB transfer function, input and output in 0..1. */
export function linearToSrgb(channel: number): number {
  const value = clampUnit(channel);
  return value <= 0.0031308
    ? value * 12.92
    : 1.055 * Math.pow(value, 1 / 2.4) - 0.055;
}

/** Linear sRGB to OKLab (Björn Ottosson's matrix constants). */
export function linearRgbToOklab(rgb: RgbChannels): Oklab {
  const r = Math.max(0, rgb.r);
  const g = Math.max(0, rgb.g);
  const b = Math.max(0, rgb.b);
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  const lRoot = Math.cbrt(l);
  const mRoot = Math.cbrt(m);
  const sRoot = Math.cbrt(s);
  return {
    L: 0.2104542553 * lRoot + 0.793617785 * mRoot - 0.0040720468 * sRoot,
    a: 1.9779984951 * lRoot - 2.428592205 * mRoot + 0.4505937099 * sRoot,
    b: 0.0259040371 * lRoot + 0.7827717662 * mRoot - 0.808675766 * sRoot,
  };
}

/** OKLab back to linear sRGB; channels may fall slightly outside 0..1. */
export function oklabToLinearRgb(lab: Oklab): RgbChannels {
  const lRoot = lab.L + 0.3963377774 * lab.a + 0.2158037573 * lab.b;
  const mRoot = lab.L - 0.1055613458 * lab.a - 0.0638541728 * lab.b;
  const sRoot = lab.L - 0.0894841775 * lab.a - 1.291485548 * lab.b;
  const l = lRoot * lRoot * lRoot;
  const m = mRoot * mRoot * mRoot;
  const s = sRoot * sRoot * sRoot;
  return {
    r: 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  };
}

function byteToHex(value: number): string {
  return Math.round(clamp(value, 0, 255))
    .toString(16)
    .padStart(2, "0");
}

/** OKLab to lowercase `#rrggbb`, clamped into sRGB. */
export function oklabToHex(lab: Oklab): string {
  const linear = oklabToLinearRgb(lab);
  return `#${byteToHex(linearToSrgb(linear.r) * 255)}${byteToHex(
    linearToSrgb(linear.g) * 255,
  )}${byteToHex(linearToSrgb(linear.b) * 255)}`;
}

/** Parses `#rgb` or `#rrggbb` into linear sRGB channels. */
export function hexToLinearRgb(hex: string): RgbChannels {
  const raw = hex.trim().replace(/^#/, "");
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((char) => char + char)
          .join("")
      : raw;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return { r: 0.2158, g: 0.2158, b: 0.2158 };
  }
  const value = Number.parseInt(full, 16);
  return {
    r: srgbToLinear(((value >> 16) & 255) / 255),
    g: srgbToLinear(((value >> 8) & 255) / 255),
    b: srgbToLinear((value & 255) / 255),
  };
}

export function hexToOklab(hex: string): Oklab {
  return linearRgbToOklab(hexToLinearRgb(hex));
}

/**
 * Linear RGB gains that make a neutral surface neutral, clamped to
 * [0.5, 2.0] per channel so a bad reference can never blow out a color.
 * Input channels are sRGB values in 0..255.
 */
export function computeWhiteBalanceGain(rgb: RgbChannels): WhiteBalanceGain {
  const r = srgbToLinear(clamp(rgb.r, 0, 255) / 255);
  const g = srgbToLinear(clamp(rgb.g, 0, 255) / 255);
  const b = srgbToLinear(clamp(rgb.b, 0, 255) / 255);
  const target = (r + g + b) / 3;
  if (!Number.isFinite(target) || target <= 1e-5) {
    return { r: 1, g: 1, b: 1 };
  }
  return {
    r: clamp(target / Math.max(r, 1e-4), WB_GAIN_MIN, WB_GAIN_MAX),
    g: clamp(target / Math.max(g, 1e-4), WB_GAIN_MIN, WB_GAIN_MAX),
    b: clamp(target / Math.max(b, 1e-4), WB_GAIN_MIN, WB_GAIN_MAX),
  };
}

function sanitizeGain(
  gain: WhiteBalanceGain | null | undefined,
): WhiteBalanceGain {
  if (!gain) return { r: 1, g: 1, b: 1 };
  const channel = (value: number) =>
    Number.isFinite(value) ? clamp(value, WB_GAIN_MIN, WB_GAIN_MAX) : 1;
  return {
    r: channel(gain.r),
    g: channel(gain.g),
    b: channel(gain.b),
  };
}

const SRGB_TO_LINEAR_LUT = new Float32Array(256);
for (let index = 0; index < 256; index += 1) {
  SRGB_TO_LINEAR_LUT[index] = srgbToLinear(index / 255);
}

type AnalysisGrid = {
  width: number;
  height: number;
  usable: Uint8Array;
  meanR: Float32Array;
  meanG: Float32Array;
  meanB: Float32Array;
  pixelWeight: Float32Array;
  glare: Float32Array;
  dead: Float32Array;
  rawL: Float32Array;
  withinStd: Float32Array;
  texture: Float32Array;
  baseWeight: Float32Array;
  L: Float32Array;
  a: Float32Array;
  b: Float32Array;
  chroma: Float32Array;
  hasTexture: boolean;
};

function emptyAutoReading(): YarnColorAutoReading {
  return {
    hex: "#808080",
    quality: "mixed",
    hint: "Could not read a color. Aim at one yarn strip.",
    confidence: 0,
    sampleCount: 0,
    glareFraction: 0,
    spread: 0,
    mask: { width: 0, height: 0, cells: new Uint8Array(0) },
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    coverage: 0,
  };
}

function buildAnalysisGrid(
  imageData: RgbaImage,
  maxGridSize: number,
): AnalysisGrid {
  const { width, height, data } = imageData;
  const scale = Math.min(1, maxGridSize / Math.max(width, height));
  const gridWidth = Math.max(1, Math.round(width * scale));
  const gridHeight = Math.max(1, Math.round(height * scale));
  const total = gridWidth * gridHeight;
  const grid: AnalysisGrid = {
    width: gridWidth,
    height: gridHeight,
    usable: new Uint8Array(total),
    meanR: new Float32Array(total),
    meanG: new Float32Array(total),
    meanB: new Float32Array(total),
    pixelWeight: new Float32Array(total),
    glare: new Float32Array(total),
    dead: new Float32Array(total),
    rawL: new Float32Array(total),
    withinStd: new Float32Array(total),
    texture: new Float32Array(total),
    baseWeight: new Float32Array(total),
    L: new Float32Array(total),
    a: new Float32Array(total),
    b: new Float32Array(total),
    chroma: new Float32Array(total),
    hasTexture: false,
  };

  const sampleR = new Float32Array(9);
  const sampleG = new Float32Array(9);
  const sampleB = new Float32Array(9);
  const sampleLuma = new Float32Array(9);
  const order = new Int32Array(9);

  for (let gy = 0; gy < gridHeight; gy += 1) {
    const yStart = Math.floor((gy * height) / gridHeight);
    const yEnd = Math.max(
      yStart + 1,
      Math.min(height, Math.floor(((gy + 1) * height) / gridHeight)),
    );
    const cellHeight = yEnd - yStart;
    const sampleRows = Math.min(cellHeight, 3);
    for (let gx = 0; gx < gridWidth; gx += 1) {
      const xStart = Math.floor((gx * width) / gridWidth);
      const xEnd = Math.max(
        xStart + 1,
        Math.min(width, Math.floor(((gx + 1) * width) / gridWidth)),
      );
      const cellWidth = xEnd - xStart;
      const sampleCols = Math.min(cellWidth, 3);
      let allCount = 0;
      let clipped = 0;
      let dead = 0;
      let lumaSum = 0;
      let lumaSum2 = 0;

      for (let sy = 0; sy < sampleRows; sy += 1) {
        const py = Math.min(
          yEnd - 1,
          yStart + Math.floor(((sy + 0.5) * cellHeight) / sampleRows),
        );
        for (let sx = 0; sx < sampleCols; sx += 1) {
          const px = Math.min(
            xEnd - 1,
            xStart + Math.floor(((sx + 0.5) * cellWidth) / sampleCols),
          );
          const offset = (py * width + px) * 4;
          const alpha = data[offset + 3];
          if (alpha !== undefined && alpha < 128) continue;
          const rawByte = (value: number | undefined): number =>
            typeof value === "number" && Number.isFinite(value)
              ? clamp(Math.round(value), 0, 255)
              : 0;
          const rawR = rawByte(data[offset]);
          const rawG = rawByte(data[offset + 1]);
          const rawB = rawByte(data[offset + 2]);
          const rawMin = Math.min(rawR, rawG, rawB);
          const rawMax = Math.max(rawR, rawG, rawB);
          const r = SRGB_TO_LINEAR_LUT[rawR] ?? 0;
          const g = SRGB_TO_LINEAR_LUT[rawG] ?? 0;
          const b = SRGB_TO_LINEAR_LUT[rawB] ?? 0;
          const luma = Math.cbrt(0.2126 * r + 0.7152 * g + 0.0722 * b);
          const sampleIndex = allCount;
          sampleR[sampleIndex] = r;
          sampleG[sampleIndex] = g;
          sampleB[sampleIndex] = b;
          sampleLuma[sampleIndex] = luma;
          allCount += 1;
          lumaSum += luma;
          lumaSum2 += luma * luma;
          if (rawMin >= GLARE_RAW_MIN) {
            clipped += 1;
          } else if (rawMax <= DEAD_RAW_MAX) {
            dead += 1;
          }
        }
      }

      const index = gy * gridWidth + gx;
      if (allCount <= 0) continue;
      grid.usable[index] = 1;
      grid.glare[index] = clipped / allCount;
      grid.dead[index] = dead / allCount;

      // Sort the samples inside the cell by lightness and keep the
      // upper-middle body band. Deep groove samples are more common than
      // sheen, so a cell that crosses a groove still reports the lit strand
      // body instead of averaging the dark gap into it.
      const orderCount = allCount;
      for (let i = 0; i < orderCount; i += 1) order[i] = i;
      for (let i = 1; i < orderCount; i += 1) {
        const key = order[i]!;
        const keyLuma = sampleLuma[key] ?? 0;
        let j = i - 1;
        while (j >= 0 && (sampleLuma[order[j]!] ?? 0) > keyLuma) {
          order[j + 1] = order[j]!;
          j -= 1;
        }
        order[j + 1] = key;
      }
      let from = orderCount <= 2 ? 0 : Math.floor(orderCount * 0.45);
      let to = orderCount <= 2 ? orderCount : Math.ceil(orderCount * 0.65);
      if (to <= from) {
        from = Math.max(0, Math.floor(orderCount / 2));
        to = Math.min(orderCount, from + 1);
      }
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let kept = 0;
      for (let i = from; i < to && i < orderCount; i += 1) {
        const sampleIndex = order[i]!;
        rSum += sampleR[sampleIndex] ?? 0;
        gSum += sampleG[sampleIndex] ?? 0;
        bSum += sampleB[sampleIndex] ?? 0;
        kept += 1;
      }
      if (kept <= 0) {
        for (let i = 0; i < orderCount; i += 1) {
          const sampleIndex = order[i]!;
          rSum += sampleR[sampleIndex] ?? 0;
          gSum += sampleG[sampleIndex] ?? 0;
          bSum += sampleB[sampleIndex] ?? 0;
          kept += 1;
        }
      }
      grid.meanR[index] = rSum / kept;
      grid.meanG[index] = gSum / kept;
      grid.meanB[index] = bSum / kept;
      grid.pixelWeight[index] = kept;

      if (allCount > 1) {
        const mean = lumaSum / allCount;
        grid.rawL[index] = mean;
        grid.withinStd[index] = Math.sqrt(
          Math.max(0, lumaSum2 / allCount - mean * mean),
        );
      } else {
        grid.rawL[index] = lumaSum;
      }
      const nx = (gx + 0.5) / gridWidth;
      const ny = (gy + 0.5) / gridHeight;
      const edge = Math.min(nx, 1 - nx, ny, 1 - ny);
      const border = clampUnit(edge / 0.12);
      grid.baseWeight[index] =
        (0.6 + 0.4 * border) *
        (1 - 0.5 * (grid.glare[index] ?? 0)) *
        (1 - 0.5 * (grid.dead[index] ?? 0));
    }
  }

  const ripple = new Float32Array(total);
  for (let gy = 0; gy < gridHeight; gy += 1) {
    for (let gx = 0; gx < gridWidth; gx += 1) {
      const index = gy * gridWidth + gx;
      if (!grid.usable[index]) continue;
      const center = grid.rawL[index] ?? 0;
      let sum = 0;
      let maxDiff = 0;
      let count = 0;
      for (const [dx, dy] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ] as const) {
        const nx = gx + dx;
        const ny = gy + dy;
        if (nx < 0 || ny < 0 || nx >= gridWidth || ny >= gridHeight) continue;
        const next = ny * gridWidth + nx;
        if (!grid.usable[next]) continue;
        const diff = Math.abs(center - (grid.rawL[next] ?? 0));
        sum += diff;
        if (diff > maxDiff) maxDiff = diff;
        count += 1;
      }
      // Drop the single largest neighbour step so a flat color boundary reads
      // as an edge, not as strand texture.
      if (count > 1) ripple[index] = (sum - maxDiff) / (count - 1);
    }
  }

  let textured = 0;
  for (let index = 0; index < total; index += 1) {
    if (!grid.usable[index]) continue;
    const rawTexture = Math.max(
      grid.withinStd[index] ?? 0,
      (ripple[index] ?? 0) * 0.9,
    );
    const texture = clampUnit(
      (rawTexture - TEXTURE_FLOOR) / (TEXTURE_FULL - TEXTURE_FLOOR),
    );
    grid.texture[index] = texture;
    if (texture >= TEXTURE_MASK) textured += 1;
  }
  grid.hasTexture = textured >= Math.max(4, Math.round(total * 0.04));
  return grid;
}

function applyGain(grid: AnalysisGrid, gain: WhiteBalanceGain): void {
  const total = grid.width * grid.height;
  for (let index = 0; index < total; index += 1) {
    if (!grid.usable[index]) continue;
    const lab = linearRgbToOklab({
      r: clampUnit((grid.meanR[index] ?? 0) * gain.r),
      g: clampUnit((grid.meanG[index] ?? 0) * gain.g),
      b: clampUnit((grid.meanB[index] ?? 0) * gain.b),
    });
    grid.L[index] = lab.L;
    grid.a[index] = lab.a;
    grid.b[index] = lab.b;
    grid.chroma[index] = Math.hypot(lab.a, lab.b);
  }
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function distanceSq(a: Oklab, b: Oklab): number {
  const dL = a.L - b.L;
  const da = a.a - b.a;
  const db = a.b - b.b;
  return dL * dL + da * da + db * db;
}

type Cluster = {
  centroid: Oklab;
  cells: number[];
  weight: number;
};

function pickWeightedIndex(
  weights: readonly number[],
  random: () => number,
): number {
  let total = 0;
  for (const weight of weights) total += weight;
  if (!(total > 0))
    return Math.min(weights.length - 1, Math.floor(random() * weights.length));
  let target = random() * total;
  for (let index = 0; index < weights.length; index += 1) {
    target -= weights[index] ?? 0;
    if (target <= 0) return index;
  }
  return weights.length - 1;
}

function clusterGrid(grid: AnalysisGrid): Cluster[] {
  const total = grid.width * grid.height;
  const indices: number[] = [];
  const weights: number[] = [];
  for (let index = 0; index < total; index += 1) {
    if (!grid.usable[index]) continue;
    const texture = grid.texture[index] ?? 0;
    if (grid.hasTexture && texture < TEXTURE_MASK) continue;
    indices.push(index);
    weights.push(
      (grid.baseWeight[index] ?? 0) *
        (grid.hasTexture ? 0.3 + 0.7 * texture : 1),
    );
  }
  if (indices.length === 0) return [];
  const k = Math.min(KMEANS_K, indices.length);
  const random = mulberry32(KMEANS_SEED);
  const centroids: Oklab[] = [];
  const firstIndex = indices[pickWeightedIndex(weights, random)] ?? indices[0]!;
  centroids.push({
    L: grid.L[firstIndex] ?? 0,
    a: grid.a[firstIndex] ?? 0,
    b: grid.b[firstIndex] ?? 0,
  });
  while (centroids.length < k) {
    const minDistances = indices.map((index) => {
      const sample: Oklab = {
        L: grid.L[index] ?? 0,
        a: grid.a[index] ?? 0,
        b: grid.b[index] ?? 0,
      };
      let nearest = Number.POSITIVE_INFINITY;
      for (const centroid of centroids) {
        nearest = Math.min(nearest, distanceSq(sample, centroid));
      }
      return nearest;
    });
    const scores = weights.map(
      (weight, index) => weight * (minDistances[index] ?? 0),
    );
    const nextIndex = indices[pickWeightedIndex(scores, random)] ?? indices[0]!;
    centroids.push({
      L: grid.L[nextIndex] ?? 0,
      a: grid.a[nextIndex] ?? 0,
      b: grid.b[nextIndex] ?? 0,
    });
  }

  const assignments = new Int32Array(indices.length);
  for (let iteration = 0; iteration < KMEANS_MAX_ITERATIONS; iteration += 1) {
    const sums = centroids.map(() => ({ L: 0, a: 0, b: 0, weight: 0 }));
    for (let position = 0; position < indices.length; position += 1) {
      const index = indices[position]!;
      const sample: Oklab = {
        L: grid.L[index] ?? 0,
        a: grid.a[index] ?? 0,
        b: grid.b[index] ?? 0,
      };
      let nearest = 0;
      let nearestDistance = Number.POSITIVE_INFINITY;
      for (let cluster = 0; cluster < centroids.length; cluster += 1) {
        const centroid = centroids[cluster]!;
        const current = distanceSq(sample, centroid);
        if (current < nearestDistance) {
          nearestDistance = current;
          nearest = cluster;
        }
      }
      assignments[position] = nearest;
      const sum = sums[nearest]!;
      const weight = weights[position] ?? 0;
      sum.L += sample.L * weight;
      sum.a += sample.a * weight;
      sum.b += sample.b * weight;
      sum.weight += weight;
    }
    let maxShift = 0;
    for (let cluster = 0; cluster < centroids.length; cluster += 1) {
      const sum = sums[cluster]!;
      const previous = centroids[cluster]!;
      if (sum.weight <= 0) continue;
      const next: Oklab = {
        L: sum.L / sum.weight,
        a: sum.a / sum.weight,
        b: sum.b / sum.weight,
      };
      maxShift = Math.max(maxShift, Math.sqrt(distanceSq(previous, next)));
      centroids[cluster] = next;
    }
    if (maxShift < 1e-4) break;
  }

  const clusters: Cluster[] = centroids.map((centroid) => ({
    centroid,
    cells: [],
    weight: 0,
  }));
  for (let position = 0; position < indices.length; position += 1) {
    const cluster = clusters[assignments[position] ?? 0];
    if (!cluster) continue;
    cluster.cells.push(indices[position]!);
    cluster.weight += weights[position] ?? 0;
  }
  return clusters;
}

type RegionStats = {
  cells: number[];
  weight: number;
  meanL: number;
  meanA: number;
  meanB: number;
  meanTexture: number;
  centerX: number;
  score: number;
};

function regionStats(
  grid: AnalysisGrid,
  cells: number[],
  meanTexture: number,
  weight: number,
): RegionStats {
  let sumL = 0;
  let sumA = 0;
  let sumB = 0;
  let sumW = 0;
  let minX = grid.width;
  let minY = grid.height;
  let maxX = -1;
  let maxY = -1;
  let borderCells = 0;
  for (const index of cells) {
    const w = grid.baseWeight[index] ?? 0;
    if (w <= 0) continue;
    sumL += (grid.L[index] ?? 0) * w;
    sumA += (grid.a[index] ?? 0) * w;
    sumB += (grid.b[index] ?? 0) * w;
    sumW += w;
    const gx = index % grid.width;
    const gy = Math.floor(index / grid.width);
    minX = Math.min(minX, gx);
    maxX = Math.max(maxX, gx);
    minY = Math.min(minY, gy);
    maxY = Math.max(maxY, gy);
    if (
      gx === 0 ||
      gy === 0 ||
      gx === grid.width - 1 ||
      gy === grid.height - 1
    ) {
      borderCells += 1;
    }
  }
  const cellCount = Math.max(1, cells.length);
  const boxArea = Math.max(1, (maxX - minX + 1) * (maxY - minY + 1));
  const fill = cells.length / boxArea;
  const edgeFraction = borderCells / cellCount;
  const textureFactor = grid.hasTexture
    ? 0.05 + 0.95 * Math.pow(clampUnit(meanTexture), 1.1)
    : 1;
  const edgePenalty = 1 / (1 + edgeFraction * 10);
  const fillFactor = 0.65 + 0.35 * fill;
  return {
    cells,
    weight,
    meanL: sumW > 0 ? sumL / sumW : 0,
    meanA: sumW > 0 ? sumA / sumW : 0,
    meanB: sumW > 0 ? sumB / sumW : 0,
    meanTexture,
    centerX: (minX + maxX) / 2,
    score: weight * textureFactor * edgePenalty * fillFactor,
  };
}

const HUE_COS_MIN = 0.97;
const COLORED_FAMILY_CHROMA = 0.02;
const COLORED_L_RANGE = 0.3;
const FAMILY_NEUTRAL_CHROMA = 0.025;
const NEUTRAL_L_RANGE = 0.25;

function sameColorFamily(
  cell: { L: number; a: number; b: number; chroma: number },
  seed: Oklab,
): boolean {
  const seedChroma = Math.hypot(seed.a, seed.b);
  const cellChroma = cell.chroma;
  if (seedChroma >= COLORED_FAMILY_CHROMA) {
    if (cellChroma < Math.max(0.012, seedChroma * 0.2)) return false;
    if (Math.abs(cell.L - seed.L) > COLORED_L_RANGE) return false;
    const cos =
      (cell.a * seed.a + cell.b * seed.b) /
      Math.max(1e-6, cellChroma * seedChroma);
    return cos >= HUE_COS_MIN;
  }
  if (cellChroma > FAMILY_NEUTRAL_CHROMA) return false;
  return Math.abs(cell.L - seed.L) <= NEUTRAL_L_RANGE;
}

function collectRegions(grid: AnalysisGrid): RegionStats[] {
  const { width, height } = grid;
  const total = width * height;
  const clusters = clusterGrid(grid);
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const regions: RegionStats[] = [];
  const centroids: Oklab[] = [];
  for (const cluster of clusters) {
    if (
      centroids.some(
        (other) => Math.sqrt(distanceSq(cluster.centroid, other)) < 0.02,
      )
    ) {
      continue;
    }
    centroids.push(cluster.centroid);
  }

  for (const centroid of centroids) {
    const member = new Uint8Array(total);
    for (let index = 0; index < total; index += 1) {
      if (!grid.usable[index]) continue;
      if (
        !sameColorFamily(
          {
            L: grid.L[index] ?? 0,
            a: grid.a[index] ?? 0,
            b: grid.b[index] ?? 0,
            chroma: grid.chroma[index] ?? 0,
          },
          centroid,
        )
      ) {
        continue;
      }
      member[index] = 1;
    }
    visited.fill(0);
    for (let start = 0; start < total; start += 1) {
      if (!member[start] || visited[start]) continue;
      const cells: number[] = [];
      let head = 0;
      let tail = 0;
      queue[tail] = start;
      tail += 1;
      visited[start] = 1;
      let weight = 0;
      let textureSum = 0;
      while (head < tail) {
        const index = queue[head]!;
        head += 1;
        cells.push(index);
        const base = grid.baseWeight[index] ?? 0;
        weight += base;
        textureSum += base * (grid.texture[index] ?? 0);
        const gx = index % width;
        const gy = Math.floor(index / width);
        for (const [dx, dy] of [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ] as const) {
          const nx = gx + dx;
          const ny = gy + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const next = ny * width + nx;
          if (!member[next] || visited[next]) continue;
          visited[next] = 1;
          queue[tail] = next;
          tail += 1;
        }
      }
      if (weight <= 0) continue;
      regions.push(regionStats(grid, cells, textureSum / weight, weight));
    }
  }
  regions.sort(
    (first, second) =>
      second.score - first.score || first.centerX - second.centerX,
  );
  return regions;
}

function fillRegionHoles(
  grid: AnalysisGrid,
  regionCells: number[],
): Uint8Array {
  const { width, height } = grid;
  const total = width * height;
  const mask = new Uint8Array(total);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (const index of regionCells) {
    mask[index] = 1;
    const gx = index % width;
    const gy = Math.floor(index / width);
    minX = Math.min(minX, gx);
    maxX = Math.max(maxX, gx);
    minY = Math.min(minY, gy);
    maxY = Math.max(maxY, gy);
  }
  if (maxX < minX || maxY < minY) return mask;
  const outside = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  const push = (gx: number, gy: number) => {
    const index = gy * width + gx;
    if (mask[index] || outside[index]) return;
    outside[index] = 1;
    queue[tail] = index;
    tail += 1;
  };
  for (let gx = minX; gx <= maxX; gx += 1) {
    push(gx, minY);
    push(gx, maxY);
  }
  for (let gy = minY; gy <= maxY; gy += 1) {
    push(minX, gy);
    push(maxX, gy);
  }
  while (head < tail) {
    const index = queue[head]!;
    head += 1;
    const gx = index % width;
    const gy = Math.floor(index / width);
    if (gx > minX) push(gx - 1, gy);
    if (gx < maxX) push(gx + 1, gy);
    if (gy > minY) push(gx, gy - 1);
    if (gy < maxY) push(gx, gy + 1);
  }
  for (let gy = minY; gy <= maxY; gy += 1) {
    for (let gx = minX; gx <= maxX; gx += 1) {
      const index = gy * width + gx;
      if (!mask[index] && !outside[index]) mask[index] = 1;
    }
  }
  return mask;
}

function weightedQuantile(
  cells: readonly number[],
  values: Float32Array,
  weights: Float32Array,
  quantile: number,
): number {
  const sorted = [...cells].sort(
    (first, second) => (values[first] ?? 0) - (values[second] ?? 0),
  );
  let total = 0;
  for (const index of sorted) total += weights[index] ?? 0;
  if (total <= 0) {
    const sample = sorted[Math.floor((sorted.length - 1) * quantile)];
    return sample === undefined ? 0 : (values[sample] ?? 0);
  }
  const target = total * quantile;
  let accumulated = 0;
  for (const index of sorted) {
    accumulated += weights[index] ?? 0;
    if (accumulated >= target) return values[index] ?? 0;
  }
  const last = sorted[sorted.length - 1];
  return last === undefined ? 0 : (values[last] ?? 0);
}

type BodyEstimate = {
  lab: Oklab;
  sampleCount: number;
  spread: number;
};

function dominantClusterCells(
  grid: AnalysisGrid,
  cells: readonly number[],
  weights: Float32Array,
): number[] {
  if (cells.length <= 3) return [...cells];
  const k = Math.min(3, cells.length);
  const random = mulberry32(KMEANS_SEED ^ 0x51ed270b);
  const sampleWeights = cells.map((index) => weights[index] ?? 0);
  const centroids: Oklab[] = [];
  const firstIndex =
    cells[pickWeightedIndex(sampleWeights, random)] ?? cells[0]!;
  centroids.push({
    L: grid.L[firstIndex] ?? 0,
    a: grid.a[firstIndex] ?? 0,
    b: grid.b[firstIndex] ?? 0,
  });
  while (centroids.length < k) {
    const minDistances = cells.map((index) => {
      const sample: Oklab = {
        L: grid.L[index] ?? 0,
        a: grid.a[index] ?? 0,
        b: grid.b[index] ?? 0,
      };
      let nearest = Number.POSITIVE_INFINITY;
      for (const centroid of centroids) {
        nearest = Math.min(nearest, distanceSq(sample, centroid));
      }
      return nearest;
    });
    const scores = cells.map(
      (_, index) => (weights[cells[index]!] ?? 0) * (minDistances[index] ?? 0),
    );
    const nextIndex = cells[pickWeightedIndex(scores, random)] ?? cells[0]!;
    centroids.push({
      L: grid.L[nextIndex] ?? 0,
      a: grid.a[nextIndex] ?? 0,
      b: grid.b[nextIndex] ?? 0,
    });
  }
  const assignments = new Int32Array(cells.length);
  for (let iteration = 0; iteration < KMEANS_MAX_ITERATIONS; iteration += 1) {
    const sums = centroids.map(() => ({ L: 0, a: 0, b: 0, weight: 0 }));
    for (let position = 0; position < cells.length; position += 1) {
      const index = cells[position]!;
      const sample: Oklab = {
        L: grid.L[index] ?? 0,
        a: grid.a[index] ?? 0,
        b: grid.b[index] ?? 0,
      };
      let nearest = 0;
      let nearestDistance = Number.POSITIVE_INFINITY;
      for (let cluster = 0; cluster < centroids.length; cluster += 1) {
        const current = distanceSq(sample, centroids[cluster]!);
        if (current < nearestDistance) {
          nearestDistance = current;
          nearest = cluster;
        }
      }
      assignments[position] = nearest;
      const sum = sums[nearest]!;
      const weight = weights[index] ?? 0;
      sum.L += sample.L * weight;
      sum.a += sample.a * weight;
      sum.b += sample.b * weight;
      sum.weight += weight;
    }
    let maxShift = 0;
    for (let cluster = 0; cluster < centroids.length; cluster += 1) {
      const sum = sums[cluster]!;
      const previous = centroids[cluster]!;
      if (sum.weight <= 0) continue;
      const next: Oklab = {
        L: sum.L / sum.weight,
        a: sum.a / sum.weight,
        b: sum.b / sum.weight,
      };
      maxShift = Math.max(maxShift, Math.sqrt(distanceSq(previous, next)));
      centroids[cluster] = next;
    }
    if (maxShift < 1e-4) break;
  }
  for (let position = 0; position < cells.length; position += 1) {
    const index = cells[position]!;
    const sample: Oklab = {
      L: grid.L[index] ?? 0,
      a: grid.a[index] ?? 0,
      b: grid.b[index] ?? 0,
    };
    let nearest = 0;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (let cluster = 0; cluster < centroids.length; cluster += 1) {
      const current = distanceSq(sample, centroids[cluster]!);
      if (current < nearestDistance) {
        nearestDistance = current;
        nearest = cluster;
      }
    }
    assignments[position] = nearest;
  }
  const clusterWeights = new Array<number>(centroids.length).fill(0);
  for (let position = 0; position < cells.length; position += 1) {
    const cluster = assignments[position] ?? 0;
    clusterWeights[cluster] =
      (clusterWeights[cluster] ?? 0) + (weights[cells[position]!] ?? 0);
  }
  let winner = 0;
  for (let cluster = 1; cluster < clusterWeights.length; cluster += 1) {
    if ((clusterWeights[cluster] ?? 0) > (clusterWeights[winner] ?? 0)) {
      winner = cluster;
    }
  }
  const winnerCentroid = centroids[winner]!;
  let winnerSpreadSum = 0;
  let winnerSpreadWeight = 0;
  for (let position = 0; position < cells.length; position += 1) {
    if ((assignments[position] ?? 0) !== winner) continue;
    const index = cells[position]!;
    const weight = weights[index] ?? 0;
    winnerSpreadSum +=
      weight *
      distanceSq(
        {
          L: grid.L[index] ?? 0,
          a: grid.a[index] ?? 0,
          b: grid.b[index] ?? 0,
        },
        winnerCentroid,
      );
    winnerSpreadWeight += weight;
  }
  const winnerSpread =
    winnerSpreadWeight > 0
      ? Math.sqrt(winnerSpreadSum / winnerSpreadWeight)
      : 0;
  const mergeDistance = Math.max(0.06, winnerSpread * 3);
  const mergedClusters = centroids
    .map((centroid, cluster) => ({
      cluster,
      distance: Math.sqrt(distanceSq(centroid, winnerCentroid)),
    }))
    .filter((entry) => entry.distance <= mergeDistance)
    .map((entry) => entry.cluster);
  const members: number[] = [];
  for (let position = 0; position < cells.length; position += 1) {
    if (mergedClusters.includes(assignments[position] ?? 0)) {
      members.push(cells[position]!);
    }
  }
  return members.length > 0 ? members : [...cells];
}

function estimateBodyColor(
  grid: AnalysisGrid,
  regionCells: readonly number[],
): BodyEstimate | null {
  const cells = regionCells.filter(
    (index) => (grid.pixelWeight[index] ?? 0) > 0,
  );
  if (cells.length === 0) return null;

  let goodPixelWeight = 0;
  for (const index of cells) {
    if ((grid.glare[index] ?? 0) < 1 && (grid.dead[index] ?? 0) < 1) {
      goodPixelWeight += grid.pixelWeight[index] ?? 0;
    }
  }
  const allClippedOrDead = goodPixelWeight <= 0;

  const weights = new Float32Array(grid.width * grid.height);
  let totalWeight = 0;
  for (const index of cells) {
    const weight = grid.pixelWeight[index] ?? 0;
    const glare = allClippedOrDead ? 0 : (grid.glare[index] ?? 0);
    const dead = allClippedOrDead ? 0 : (grid.dead[index] ?? 0);
    const textureWeight = grid.hasTexture
      ? 0.05 + (grid.texture[index] ?? 0)
      : 1;
    const w = weight * textureWeight * (1 - 0.35 * glare) * (1 - 0.35 * dead);
    weights[index] = w;
    totalWeight += w;
  }
  if (totalWeight <= 0) return null;

  const bodyCells = dominantClusterCells(grid, cells, weights);
  let sumL = 0;
  let sumA = 0;
  let sumB = 0;
  let sumWeight = 0;
  let sampleCount = 0;
  for (const index of bodyCells) {
    const w = weights[index] ?? 0;
    sumL += (grid.L[index] ?? 0) * w;
    sumA += (grid.a[index] ?? 0) * w;
    sumB += (grid.b[index] ?? 0) * w;
    sumWeight += w;
    sampleCount += grid.pixelWeight[index] ?? 0;
  }
  if (sumWeight <= 0) return null;
  const finalLab: Oklab = {
    L: sumL / sumWeight,
    a: sumA / sumWeight,
    b: sumB / sumWeight,
  };
  let spreadSum = 0;
  for (const index of bodyCells) {
    const w = weights[index] ?? 0;
    spreadSum +=
      w *
      distanceSq(
        {
          L: grid.L[index] ?? 0,
          a: grid.a[index] ?? 0,
          b: grid.b[index] ?? 0,
        },
        finalLab,
      );
  }
  const spread = Math.sqrt(spreadSum / sumWeight);
  return {
    lab: finalLab,
    sampleCount: Math.round(sampleCount),
    spread,
  };
}

function estimateGlareFraction(
  grid: AnalysisGrid,
  mask: Uint8Array,
  bodyLab: Oklab,
): number {
  const cells: number[] = [];
  const weights = new Float32Array(grid.width * grid.height);
  let goodPixelWeight = 0;
  let pixelTotal = 0;
  for (let index = 0; index < mask.length; index += 1) {
    if (!mask[index]) continue;
    const weight = grid.pixelWeight[index] ?? 0;
    if (weight <= 0) continue;
    cells.push(index);
    weights[index] = weight;
    pixelTotal += weight;
    if ((grid.glare[index] ?? 0) < 1 && (grid.dead[index] ?? 0) < 1) {
      goodPixelWeight += weight;
    }
  }
  if (pixelTotal <= 0 || goodPixelWeight <= 0) return 0;
  const pHigh = weightedQuantile(cells, grid.L, weights, TRIM_HIGH);
  const medianChroma = weightedQuantile(cells, grid.chroma, weights, 0.5);
  const chroma = Math.hypot(bodyLab.a, bodyLab.b);
  let clippedWeight = 0;
  let sheenWeight = 0;
  for (const index of cells) {
    const weight = grid.pixelWeight[index] ?? 0;
    clippedWeight += weight * (grid.glare[index] ?? 0);
    if (chroma >= COLORED_CHROMA) {
      const L = grid.L[index] ?? 0;
      const cellChroma = grid.chroma[index] ?? 0;
      if (L > pHigh && cellChroma < medianChroma * 0.85) {
        sheenWeight += weight;
      }
    }
  }
  return clampUnit((clippedWeight + sheenWeight * 0.5) / pixelTotal);
}

function estimateAutoWhiteBalance(
  grid: AnalysisGrid,
  yarnMask: Uint8Array,
): WhiteBalanceGain | null {
  const total = grid.width * grid.height;
  let totalPixelWeight = 0;
  for (let index = 0; index < total; index += 1) {
    if (grid.usable[index]) totalPixelWeight += grid.pixelWeight[index] ?? 0;
  }
  if (totalPixelWeight <= 0) return null;
  let candidateWeight = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let weightedSum = 0;
  for (let index = 0; index < total; index += 1) {
    if (!grid.usable[index] || yarnMask[index]) continue;
    const L = grid.L[index] ?? 0;
    const chroma = grid.chroma[index] ?? 0;
    if (L < WB_MIN_LIGHTNESS || L > 0.985) continue;
    if (chroma > WB_NEUTRAL_CHROMA) continue;
    if ((grid.glare[index] ?? 0) > 0.35) continue;
    if ((grid.dead[index] ?? 0) > 0.5) continue;
    const texture = grid.texture[index] ?? 0;
    const pixelWeight = grid.pixelWeight[index] ?? 0;
    const neutral = clampUnit(1 - chroma / WB_NEUTRAL_CHROMA);
    const smooth = 1 / (1 + texture * 4);
    const brightness = Math.pow(L, 8);
    const w = pixelWeight * smooth * brightness * neutral;
    if (w <= 0) continue;
    candidateWeight += pixelWeight;
    sumR += (grid.meanR[index] ?? 0) * w;
    sumG += (grid.meanG[index] ?? 0) * w;
    sumB += (grid.meanB[index] ?? 0) * w;
    weightedSum += w;
  }
  if (weightedSum <= 0) return null;
  if (candidateWeight < totalPixelWeight * WB_MIN_AREA_SHARE) return null;
  const r = sumR / weightedSum;
  const g = sumG / weightedSum;
  const b = sumB / weightedSum;
  const target = (r + g + b) / 3;
  if (!Number.isFinite(target) || target <= 1e-5) return null;
  const gain: WhiteBalanceGain = {
    r: clamp(target / Math.max(r, 1e-4), WB_GAIN_MIN, WB_GAIN_MAX),
    g: clamp(target / Math.max(g, 1e-4), WB_GAIN_MIN, WB_GAIN_MAX),
    b: clamp(target / Math.max(b, 1e-4), WB_GAIN_MIN, WB_GAIN_MAX),
  };
  // A near-neutral image needs no correction.
  if (
    Math.abs(gain.r - 1) < 0.015 &&
    Math.abs(gain.g - 1) < 0.015 &&
    Math.abs(gain.b - 1) < 0.015
  ) {
    return null;
  }
  return gain;
}

type Segmentation = {
  winner: RegionStats;
  second: RegionStats | null;
};

function segmentYarn(grid: AnalysisGrid): Segmentation | null {
  const regions = collectRegions(grid);
  if (regions.length === 0) return null;
  const winner = regions[0]!;
  const winnerLab: Oklab = {
    L: winner.meanL,
    a: winner.meanA,
    b: winner.meanB,
  };
  const winnerSet = new Uint8Array(grid.width * grid.height);
  for (const index of winner.cells) winnerSet[index] = 1;
  let second: RegionStats | null = null;
  for (let index = 1; index < regions.length; index += 1) {
    const region = regions[index]!;
    const distance = Math.sqrt(
      distanceSq(
        { L: region.meanL, a: region.meanA, b: region.meanB },
        winnerLab,
      ),
    );
    if (distance < MIXED_DISTANCE) continue;
    let overlap = 0;
    for (const cell of region.cells) {
      if (winnerSet[cell]) overlap += 1;
    }
    if (overlap > region.cells.length * 0.2) continue;
    second = region;
    break;
  }
  return { winner, second };
}

const MASK_COLOR_RADIUS = 0.12;

function buildRegionMask(
  grid: AnalysisGrid,
  regionCells: readonly number[],
  bodyLab: Oklab,
  textureGate: number,
): Uint8Array {
  const { width, height } = grid;
  const total = width * height;
  const seed = new Uint8Array(total);
  let seedCount = 0;
  for (const index of regionCells) {
    if ((grid.texture[index] ?? 0) < textureGate) continue;
    const distance = Math.sqrt(
      distanceSq(
        {
          L: grid.L[index] ?? 0,
          a: grid.a[index] ?? 0,
          b: grid.b[index] ?? 0,
        },
        bodyLab,
      ),
    );
    if (distance > MASK_COLOR_RADIUS) continue;
    seed[index] = 1;
    seedCount += 1;
  }
  if (seedCount === 0) return fillRegionHoles(grid, [...regionCells]);
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const components: number[][] = [];
  for (let start = 0; start < total; start += 1) {
    if (!seed[start] || visited[start]) continue;
    const cells: number[] = [];
    let head = 0;
    let tail = 0;
    queue[tail] = start;
    tail += 1;
    visited[start] = 1;
    while (head < tail) {
      const index = queue[head]!;
      head += 1;
      cells.push(index);
      const gx = index % width;
      const gy = Math.floor(index / width);
      for (const [dx, dy] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ] as const) {
        const nx = gx + dx;
        const ny = gy + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const next = ny * width + nx;
        if (!seed[next] || visited[next]) continue;
        visited[next] = 1;
        queue[tail] = next;
        tail += 1;
      }
    }
    components.push(cells);
  }
  let largest = 0;
  for (const component of components) {
    largest = Math.max(largest, component.length);
  }
  const keep: number[] = [];
  for (const component of components) {
    if (component.length >= largest * 0.25) keep.push(...component);
  }
  return fillRegionHoles(grid, keep.length > 0 ? keep : [...regionCells]);
}

function dilateMask(
  grid: AnalysisGrid,
  mask: Uint8Array,
  radius: number,
): Uint8Array {
  const { width, height } = grid;
  const total = width * height;
  const out = new Uint8Array(total);
  for (let index = 0; index < total; index += 1) {
    if (!mask[index]) continue;
    const gx = index % width;
    const gy = Math.floor(index / width);
    for (let dy = -radius; dy <= radius; dy += 1) {
      const ny = gy + dy;
      if (ny < 0 || ny >= height) continue;
      for (let dx = -radius; dx <= radius; dx += 1) {
        const nx = gx + dx;
        if (nx < 0 || nx >= width) continue;
        out[ny * width + nx] = 1;
      }
    }
  }
  return out;
}

function readingFromGrid(
  grid: AnalysisGrid,
  segmentation: Segmentation,
): YarnColorAutoReading {
  const estimate = estimateBodyColor(grid, segmentation.winner.cells);
  if (!estimate) return emptyAutoReading();
  const hex = oklabToHex(estimate.lab);
  const chroma = Math.hypot(estimate.lab.a, estimate.lab.b);
  const mixed =
    segmentation.second !== null &&
    segmentation.second.score >= segmentation.winner.score * MIXED_SCORE_RATIO;
  const mask = buildRegionMask(
    grid,
    segmentation.winner.cells,
    estimate.lab,
    grid.hasTexture
      ? Math.max(0.05, segmentation.winner.meanTexture * 0.25)
      : 0,
  );
  const glareFraction = estimateGlareFraction(grid, mask, estimate.lab);
  let quality: YarnColorQuality = "good";
  if (estimate.lab.L < DARK_LIGHTNESS) quality = "dark";
  else if (mixed) quality = "mixed";
  else if (
    glareFraction >=
    (chroma >= COLORED_CHROMA ? GLARE_FRACTION_COLORED : GLARE_FRACTION_NEUTRAL)
  ) {
    quality = "glare";
  }
  let maskCount = 0;
  let minX = grid.width;
  let minY = grid.height;
  let maxX = -1;
  let maxY = -1;
  for (let gy = 0; gy < grid.height; gy += 1) {
    for (let gx = 0; gx < grid.width; gx += 1) {
      if (!mask[gy * grid.width + gx]) continue;
      maskCount += 1;
      minX = Math.min(minX, gx);
      maxX = Math.max(maxX, gx);
      minY = Math.min(minY, gy);
      maxY = Math.max(maxY, gy);
    }
  }
  const total = grid.width * grid.height;
  const coverage = total > 0 ? maskCount / total : 0;
  const bounds: ColorRegion =
    maxX < minX || maxY < minY
      ? { x: 0, y: 0, width: 0, height: 0 }
      : {
          x: minX / grid.width,
          y: minY / grid.height,
          width: (maxX - minX + 1) / grid.width,
          height: (maxY - minY + 1) / grid.height,
        };

  const totalWeight = segmentation.winner.weight;
  const dominance =
    totalWeight > 0
      ? totalWeight / (totalWeight + (segmentation.second?.weight ?? 0))
      : 0;
  const tightness = 1 / (1 + estimate.spread * 10);
  let confidence = clamp(
    coverage * 1.4 * 0.3 +
      dominance * 0.25 +
      tightness * 0.35 +
      segmentation.winner.meanTexture * 0.1 -
      glareFraction * 0.5,
    0,
    1,
  );
  if (quality === "mixed") confidence *= 0.65;
  if (quality === "dark") confidence *= 0.75;

  return {
    hex,
    quality,
    hint: HINTS[quality],
    confidence,
    sampleCount: estimate.sampleCount,
    glareFraction,
    spread: estimate.spread,
    mask: {
      width: grid.width,
      height: grid.height,
      cells: mask,
    },
    bounds,
    coverage,
  };
}

/**
 * Detects the dominant yarn region and returns its body color.
 *
 * The image is reduced to an OKLab analysis grid with a strand texture
 * measure. Cells are clustered in OKLab, connected regions are scored by
 * pixel mass, strand texture, edge contact and compactness, and the winning
 * region is refined with a trimmed OKLab body estimate that drops bright
 * sheen and deep shadow gaps. When neutral surfaces are visible outside the
 * yarn, their color automatically neutralises a warm or cool light cast.
 */
export function detectYarnColorAuto(
  imageData: RgbaImage,
  options: YarnAutoDetectOptions = {},
): YarnColorAutoReading {
  const width = Math.floor(imageData.width);
  const height = Math.floor(imageData.height);
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    !imageData.data ||
    imageData.data.length < width * height * 4
  ) {
    return emptyAutoReading();
  }
  const requestedGrid = Number.isFinite(options.maxGridSize)
    ? Math.round(options.maxGridSize ?? AUTO_MAX_GRID)
    : AUTO_MAX_GRID;
  const maxGridSize = clamp(requestedGrid, 24, 160);
  const grid = buildAnalysisGrid(
    { width, height, data: imageData.data },
    maxGridSize,
  );
  applyGain(grid, { r: 1, g: 1, b: 1 });
  const provisional = segmentYarn(grid);
  if (!provisional) return emptyAutoReading();

  let gain: WhiteBalanceGain = { r: 1, g: 1, b: 1 };
  if (options.whiteBalanceGain) {
    gain = sanitizeGain(options.whiteBalanceGain);
  } else {
    const provisionalBody = estimateBodyColor(grid, provisional.winner.cells);
    const provisionalMask = provisionalBody
      ? buildRegionMask(
          grid,
          provisional.winner.cells,
          provisionalBody.lab,
          grid.hasTexture
            ? Math.max(0.05, provisional.winner.meanTexture * 0.25)
            : 0,
        )
      : fillRegionHoles(grid, provisional.winner.cells);
    const excludeMask = dilateMask(grid, provisionalMask, 4);
    const autoGain = estimateAutoWhiteBalance(grid, excludeMask);
    if (autoGain) gain = autoGain;
  }
  if (gain.r !== 1 || gain.g !== 1 || gain.b !== 1) {
    applyGain(grid, gain);
  }
  const segmentation =
    gain.r !== 1 || gain.g !== 1 || gain.b !== 1
      ? segmentYarn(grid)
      : provisional;
  if (!segmentation) return emptyAutoReading();
  return readingFromGrid(grid, segmentation);
}

function sanitizeAdjust(
  adjust: Partial<YarnColorAdjust> | null | undefined,
): YarnColorAdjust {
  const value = (input: unknown, limit: number): number =>
    typeof input === "number" && Number.isFinite(input)
      ? clamp(input, -limit, limit)
      : 0;
  return {
    lightness: value(adjust?.lightness, YARN_COLOR_ADJUST_LIMITS.lightness),
  };
}

/**
 * Temporal smoothing for live camera frames. Small frame-to-frame noise is
 * held steady with a deadband and gentle OKLab blend, while a real change of
 * yarn responds quickly.
 */
export function smoothYarnColorReading(
  previous: YarnColorAutoReading | null,
  next: YarnColorAutoReading,
): YarnColorAutoReading {
  if (!previous || previous.sampleCount <= 0 || next.sampleCount <= 0) {
    return next;
  }
  const previousLab = hexToOklab(previous.hex);
  const nextLab = hexToOklab(next.hex);
  const distance = Math.hypot(
    previousLab.L - nextLab.L,
    previousLab.a - nextLab.a,
    previousLab.b - nextLab.b,
  );
  if (distance < 0.01 && previous.quality === next.quality) return previous;
  const alpha = distance > 0.1 ? 0.7 : distance > 0.04 ? 0.38 : 0.14;
  const hex = oklabToHex({
    L: previousLab.L + (nextLab.L - previousLab.L) * alpha,
    a: previousLab.a + (nextLab.a - previousLab.a) * alpha,
    b: previousLab.b + (nextLab.b - previousLab.b) * alpha,
  });
  return { ...next, hex };
}

/**
 * Non-destructive OKLab lightness adjustment for a scanned yarn color.
 * Zero or non-finite adjustment returns `baseHex` unchanged, the shift is
 * clamped and the result is always a lowercase `#rrggbb` sRGB color.
 */
export function adjustYarnColor(
  baseHex: string,
  adjust?: Partial<YarnColorAdjust> | null,
): string {
  const safe = sanitizeAdjust(adjust);
  if (safe.lightness === 0) return baseHex;
  const lab = hexToOklab(baseHex);
  return oklabToHex({
    L: clamp(lab.L + safe.lightness, 0, 1),
    a: lab.a,
    b: lab.b,
  });
}
