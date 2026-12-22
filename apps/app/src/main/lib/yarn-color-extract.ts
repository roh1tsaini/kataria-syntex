/**
 * Color-accurate yarn extraction from a camera frame or a shade-card photo.
 * Pure TypeScript: linear sRGB math, OKLab clustering and no external
 * dependencies, so it runs offline on a phone inside a few milliseconds.
 */

export type ColorRegion = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type ColorPoint = {
  x: number;
  y: number;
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

/** Per-channel linear RGB multipliers that neutralise a white-card tap. */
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
  /** Zero to one; how cleanly one yarn body filled the sampled patch. */
  confidence: number;
  /** Pixels averaged into the final color. */
  sampleCount: number;
  /** Weighted share of sampled pixels rejected as clipped or glossy sheen. */
  glareFraction: number;
  /** Weighted OKLab root-mean-square spread of the final cluster. */
  spread: number;
};

const MAX_SAMPLES_PER_AXIS = 64;
const KMEANS_K = 3;
const KMEANS_MAX_ITERATIONS = 12;
const KMEANS_SEED = 0x9e3779b9;
const GAUSSIAN_SIGMA = 0.45;
const COLORED_CHROMA = 0.045;
const GLARE_RAW_MAX = 248;
const SHADOW_RAW_MAX = 12;
const WIDE_LIGHTNESS_SPREAD = 0.1;
const DARK_LIGHTNESS = 0.15;
const GLARE_FRACTION_COLORED = 0.16;
const GLARE_FRACTION_NEUTRAL = 0.35;
const MIXED_SECOND_RATIO = 0.42;
const MIXED_DISTANCE = 0.07;
const WB_GAIN_MIN = 0.5;
const WB_GAIN_MAX = 2;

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
 * Linear RGB gains that make a tapped white card neutral, clamped to
 * [0.5, 2.0] per channel so a bad tap can never blow out a color.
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

type LinearSample = {
  r: number;
  g: number;
  b: number;
  luminance: number;
};

/**
 * Samples a small patch around a tapped white card point and returns the
 * white-balance gain. The middle half by luminance is averaged in linear RGB
 * so printed lines, borders and shadows inside the patch drop out.
 */
export function sampleWhiteBalanceFromImageData(
  imageData: RgbaImage,
  point: ColorPoint,
): WhiteBalanceGain {
  const { width, height, data } = imageData;
  if (width <= 0 || height <= 0) return { r: 1, g: 1, b: 1 };
  const cx = clamp(Math.round(point.x), 0, width - 1);
  const cy = clamp(Math.round(point.y), 0, height - 1);
  const radius = clamp(Math.round(Math.min(width, height) * 0.008), 4, 24);
  const samples: LinearSample[] = [];
  for (
    let y = Math.max(0, cy - radius);
    y <= Math.min(height - 1, cy + radius);
    y += 1
  ) {
    for (
      let x = Math.max(0, cx - radius);
      x <= Math.min(width - 1, cx + radius);
      x += 1
    ) {
      const offset = (y * width + x) * 4;
      if (data[offset + 3] !== undefined && data[offset + 3] < 128) continue;
      const r = srgbToLinear((data[offset] ?? 0) / 255);
      const g = srgbToLinear((data[offset + 1] ?? 0) / 255);
      const b = srgbToLinear((data[offset + 2] ?? 0) / 255);
      samples.push({
        r,
        g,
        b,
        luminance: 0.2126 * r + 0.7152 * g + 0.0722 * b,
      });
    }
  }
  if (samples.length === 0) return { r: 1, g: 1, b: 1 };
  samples.sort((a, b) => a.luminance - b.luminance);
  const from = Math.floor(samples.length * 0.25);
  const to = Math.max(from + 1, Math.ceil(samples.length * 0.75));
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let index = from; index < to && index < samples.length; index += 1) {
    const sample = samples[index];
    if (!sample) continue;
    r += sample.r;
    g += sample.g;
    b += sample.b;
    count += 1;
  }
  if (count === 0) return { r: 1, g: 1, b: 1 };
  return computeWhiteBalanceGain({
    r: linearToSrgb(r / count) * 255,
    g: linearToSrgb(g / count) * 255,
    b: linearToSrgb(b / count) * 255,
  });
}

type PixelSample = {
  L: number;
  a: number;
  b: number;
  chroma: number;
  weight: number;
  rawMax: number;
};

function weightOf(sample: PixelSample): number {
  return sample.weight;
}

function totalWeight(samples: readonly PixelSample[]): number {
  let sum = 0;
  for (const sample of samples) sum += sample.weight;
  return sum;
}

function weightedQuantile(
  samples: readonly PixelSample[],
  valueOf: (sample: PixelSample) => number,
  quantile: number,
): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => valueOf(a) - valueOf(b));
  const total = totalWeight(sorted);
  if (total <= 0) {
    const index = Math.min(
      sorted.length - 1,
      Math.max(0, Math.floor((sorted.length - 1) * quantile)),
    );
    return valueOf(sorted[index] ?? sorted[0]);
  }
  const target = total * quantile;
  let accumulated = 0;
  for (const sample of sorted) {
    accumulated += sample.weight;
    if (accumulated >= target) return valueOf(sample);
  }
  return valueOf(sorted[sorted.length - 1] ?? sorted[0]);
}

function quantileFromSorted(
  sorted: readonly PixelSample[],
  quantile: number,
): number {
  if (sorted.length === 0) return 0;
  let total = 0;
  for (const sample of sorted) total += sample.weight;
  if (total <= 0) {
    const index = Math.min(
      sorted.length - 1,
      Math.max(0, Math.floor((sorted.length - 1) * quantile)),
    );
    return sorted[index]?.L ?? 0;
  }
  const target = total * quantile;
  let accumulated = 0;
  for (const sample of sorted) {
    accumulated += sample.weight;
    if (accumulated >= target) return sample.L;
  }
  return sorted[sorted.length - 1]?.L ?? 0;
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

function distance(a: Oklab, b: Oklab): number {
  return Math.sqrt(distanceSq(a, b));
}

type Cluster = {
  centroid: Oklab;
  chroma: number;
  weight: number;
  spread: number;
  members: number[];
};

function pickWeightedIndex(
  samples: readonly PixelSample[],
  weightOfIndex: (index: number) => number,
  random: () => number,
): number {
  let total = 0;
  for (let index = 0; index < samples.length; index += 1) {
    total += weightOfIndex(index);
  }
  if (!(total > 0)) {
    return Math.min(samples.length - 1, Math.floor(random() * samples.length));
  }
  let target = random() * total;
  for (let index = 0; index < samples.length; index += 1) {
    target -= weightOfIndex(index);
    if (target <= 0) return index;
  }
  return samples.length - 1;
}

/**
 * Deterministic seeded, Gaussian-weighted OKLab k-means. Centroids start with
 * k-means++ and Lloyd updates stop after 12 iterations or a settled step.
 */
function clusterSamples(samples: readonly PixelSample[]): Cluster[] {
  if (samples.length === 0) return [];
  const k = Math.min(KMEANS_K, samples.length);
  const random = mulberry32(KMEANS_SEED);
  const centroids: Oklab[] = [];
  const first = pickWeightedIndex(
    samples,
    (i) => samples[i]?.weight ?? 0,
    random,
  );
  const firstSample = samples[first] ?? samples[0];
  if (!firstSample) return [];
  centroids.push({ L: firstSample.L, a: firstSample.a, b: firstSample.b });
  while (centroids.length < k) {
    const minDistances = samples.map((sample) => {
      let nearest = Number.POSITIVE_INFINITY;
      for (const centroid of centroids) {
        nearest = Math.min(nearest, distanceSq(sample, centroid));
      }
      return nearest;
    });
    const nextIndex = pickWeightedIndex(
      samples,
      (index) => (samples[index]?.weight ?? 0) * (minDistances[index] ?? 0),
      random,
    );
    const nextSample = samples[nextIndex] ?? samples[0];
    if (!nextSample) break;
    centroids.push({ L: nextSample.L, a: nextSample.a, b: nextSample.b });
  }

  const assignments = new Int32Array(samples.length);
  for (let iteration = 0; iteration < KMEANS_MAX_ITERATIONS; iteration += 1) {
    const sums = centroids.map(() => ({ L: 0, a: 0, b: 0, weight: 0 }));
    for (let index = 0; index < samples.length; index += 1) {
      const sample = samples[index];
      if (!sample) continue;
      let nearest = 0;
      let nearestDistance = Number.POSITIVE_INFINITY;
      for (let cluster = 0; cluster < centroids.length; cluster += 1) {
        const centroid = centroids[cluster];
        if (!centroid) continue;
        const current = distanceSq(sample, centroid);
        if (current < nearestDistance) {
          nearestDistance = current;
          nearest = cluster;
        }
      }
      assignments[index] = nearest;
      const sum = sums[nearest];
      if (!sum) continue;
      sum.L += sample.L * sample.weight;
      sum.a += sample.a * sample.weight;
      sum.b += sample.b * sample.weight;
      sum.weight += sample.weight;
    }
    let maxShift = 0;
    for (let cluster = 0; cluster < centroids.length; cluster += 1) {
      const sum = sums[cluster];
      const previous = centroids[cluster];
      if (!sum || !previous || sum.weight <= 0) continue;
      const next = {
        L: sum.L / sum.weight,
        a: sum.a / sum.weight,
        b: sum.b / sum.weight,
      };
      maxShift = Math.max(maxShift, distance(previous, next));
      centroids[cluster] = next;
    }
    if (maxShift < 1e-4) break;
  }

  const memberLists: number[][] = centroids.map(() => []);
  for (let index = 0; index < samples.length; index += 1) {
    const cluster = assignments[index] ?? 0;
    memberLists[cluster]?.push(index);
  }
  const clusters: Cluster[] = [];
  for (let cluster = 0; cluster < centroids.length; cluster += 1) {
    const centroid = centroids[cluster];
    const members = memberLists[cluster];
    if (!centroid || !members || members.length === 0) continue;
    let weight = 0;
    let weightedDistance = 0;
    for (const index of members) {
      const sample = samples[index];
      if (!sample) continue;
      weight += sample.weight;
      weightedDistance += sample.weight * distanceSq(sample, centroid);
    }
    if (weight <= 0) continue;
    clusters.push({
      centroid,
      chroma: Math.hypot(centroid.a, centroid.b),
      weight,
      spread: Math.sqrt(weightedDistance / weight),
      members,
    });
  }
  return clusters;
}

function unreadableReading(): YarnColorReading {
  return {
    hex: "#808080",
    quality: "mixed",
    hint: "Could not read a color. Aim at one yarn strip.",
    confidence: 0,
    sampleCount: 0,
    glareFraction: 0,
    spread: 0,
  };
}

/**
 * Extracts the dominant yarn color from a source-pixel crop.
 *
 * Pixels are sampled on a center-weighted Gaussian grid, converted through
 * linear sRGB into OKLab and clustered deterministically. Colored yarn trims
 * clipped sheen and deep creases before clustering; neutral yarn (white,
 * ivory, cream, silver, grey and black) keeps its true tones and only drops
 * extreme outliers through the dominant tight cluster.
 */
export function extractYarnColorFromImageData(
  imageData: RgbaImage,
  region: ColorRegion,
  whiteBalanceGain?: WhiteBalanceGain | null,
): YarnColorReading {
  const { width, height, data } = imageData;
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return unreadableReading();
  }
  const left = Math.max(0, Math.floor(region.x));
  const top = Math.max(0, Math.floor(region.y));
  const right = Math.min(width, Math.ceil(region.x + region.width));
  const bottom = Math.min(height, Math.ceil(region.y + region.height));
  const cropWidth = right - left;
  const cropHeight = bottom - top;
  if (cropWidth <= 0 || cropHeight <= 0) return unreadableReading();

  const gain = sanitizeGain(whiteBalanceGain);
  const columns = Math.max(
    1,
    Math.min(MAX_SAMPLES_PER_AXIS, Math.round(cropWidth)),
  );
  const rows = Math.max(
    1,
    Math.min(MAX_SAMPLES_PER_AXIS, Math.round(cropHeight)),
  );
  const sigmaSquared = GAUSSIAN_SIGMA * GAUSSIAN_SIGMA;
  const samples: PixelSample[] = [];
  for (let row = 0; row < rows; row += 1) {
    const py = Math.min(
      bottom - 1,
      Math.floor(top + ((row + 0.5) * cropHeight) / rows),
    );
    const dy = ((row + 0.5) / rows) * 2 - 1;
    for (let column = 0; column < columns; column += 1) {
      const px = Math.min(
        right - 1,
        Math.floor(left + ((column + 0.5) * cropWidth) / columns),
      );
      const offset = (py * width + px) * 4;
      if (data[offset + 3] !== undefined && data[offset + 3] < 128) continue;
      const rawR = data[offset] ?? 0;
      const rawG = data[offset + 1] ?? 0;
      const rawB = data[offset + 2] ?? 0;
      const dx = ((column + 0.5) / columns) * 2 - 1;
      const weight = Math.exp((-0.5 * (dx * dx + dy * dy)) / sigmaSquared);
      const linear = {
        r: clampUnit(srgbToLinear(rawR / 255) * gain.r),
        g: clampUnit(srgbToLinear(rawG / 255) * gain.g),
        b: clampUnit(srgbToLinear(rawB / 255) * gain.b),
      };
      const lab = linearRgbToOklab(linear);
      samples.push({
        L: lab.L,
        a: lab.a,
        b: lab.b,
        chroma: Math.hypot(lab.a, lab.b),
        weight,
        rawMax: Math.max(rawR, rawG, rawB),
      });
    }
  }
  if (samples.length === 0) return unreadableReading();

  const totalWeightAll = totalWeight(samples);
  const medianChroma = weightedQuantile(
    samples,
    (sample) => sample.chroma,
    0.5,
  );
  const colored = medianChroma >= COLORED_CHROMA;
  const sortedL = [...samples].sort((a, b) => a.L - b.L);
  const p10 = quantileFromSorted(sortedL, 0.1);
  const p12 = quantileFromSorted(sortedL, 0.12);
  const p88 = quantileFromSorted(sortedL, 0.88);
  const p90 = quantileFromSorted(sortedL, 0.9);
  const wideSpread = p90 - p10 > WIDE_LIGHTNESS_SPREAD;

  let kept = samples;
  if (colored) {
    kept = samples.filter((sample) => {
      if (sample.rawMax >= GLARE_RAW_MAX || sample.rawMax <= SHADOW_RAW_MAX) {
        return false;
      }
      if (wideSpread && (sample.L > p88 || sample.L < p12)) return false;
      return true;
    });
    if (kept.length < Math.max(8, Math.floor(samples.length * 0.15))) {
      kept = samples.filter(
        (sample) => sample.rawMax < 254 && sample.rawMax > 4,
      );
      if (kept.length === 0) kept = samples;
    }
  }

  let glareWeight = 0;
  for (const sample of samples) {
    const clipped = sample.rawMax >= GLARE_RAW_MAX;
    const sheen =
      colored &&
      wideSpread &&
      sample.L > p88 &&
      sample.chroma < medianChroma * 0.9;
    if (clipped || sheen) glareWeight += sample.weight;
  }
  const glareFraction = totalWeightAll > 0 ? glareWeight / totalWeightAll : 0;

  const clusters = clusterSamples(kept);
  if (clusters.length === 0) return unreadableReading();

  const scoreCluster = (cluster: Cluster): number => {
    const tightness = 1 / (1 + cluster.spread * 8);
    let score = cluster.weight * tightness;
    if (colored) {
      if (cluster.chroma < medianChroma * 0.35) score *= 0.12;
      else if (cluster.chroma < medianChroma * 0.55) score *= 0.6;
    } else if (cluster.chroma > Math.max(0.06, medianChroma * 2.5)) {
      score *= 0.2;
    }
    return score;
  };

  let winnerIndex = 0;
  let winnerScore = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < clusters.length; index += 1) {
    const cluster = clusters[index];
    if (!cluster) continue;
    const score = scoreCluster(cluster);
    if (score > winnerScore) {
      winnerScore = score;
      winnerIndex = index;
    }
  }
  if (colored) {
    // Lustrous colored yarn splits into a dark base, a mid body and a bright
    // strand cluster. All three are the same yarn, so prefer the yarn-like
    // cluster nearest the weighted body mean instead of the darkest or
    // brightest band.
    let keptMeanL = 0;
    let keptMeanA = 0;
    let keptMeanB = 0;
    let keptMeanWeight = 0;
    for (const sample of kept) {
      keptMeanL += sample.L * sample.weight;
      keptMeanA += sample.a * sample.weight;
      keptMeanB += sample.b * sample.weight;
      keptMeanWeight += sample.weight;
    }
    if (keptMeanWeight > 0) {
      const bodyMean: Oklab = {
        L: keptMeanL / keptMeanWeight,
        a: keptMeanA / keptMeanWeight,
        b: keptMeanB / keptMeanWeight,
      };
      let maxWeight = 0;
      for (const cluster of clusters)
        maxWeight = Math.max(maxWeight, cluster.weight);
      let nearestDistance = Number.POSITIVE_INFINITY;
      for (let index = 0; index < clusters.length; index += 1) {
        const cluster = clusters[index];
        if (!cluster) continue;
        if (cluster.weight < maxWeight * 0.3) continue;
        if (cluster.chroma < medianChroma * 0.55) continue;
        const toMean = distance(cluster.centroid, bodyMean);
        if (toMean < nearestDistance) {
          nearestDistance = toMean;
          winnerIndex = index;
        }
      }
    }
  }
  const winner = clusters[winnerIndex];
  if (!winner) return unreadableReading();

  let second: Cluster | undefined;
  for (let index = 0; index < clusters.length; index += 1) {
    if (index === winnerIndex) continue;
    const cluster = clusters[index];
    if (!cluster) continue;
    if (!second || cluster.weight > second.weight) second = cluster;
  }
  const mixed =
    second !== undefined &&
    second.weight >= winner.weight * MIXED_SECOND_RATIO &&
    distance(winner.centroid, second.centroid) >= MIXED_DISTANCE &&
    (colored || distance(winner.centroid, second.centroid) >= 0.12);

  const memberDistances = winner.members
    .map((sampleIndex) => {
      const sample = kept[sampleIndex];
      if (!sample) return null;
      return {
        sample,
        distance: distance(sample, winner.centroid),
      };
    })
    .filter(
      (entry): entry is { sample: PixelSample; distance: number } =>
        entry !== null,
    );
  memberDistances.sort((a, b) => a.distance - b.distance);
  const totalMemberWeight = memberDistances.reduce(
    (sum, entry) => sum + entry.sample.weight,
    0,
  );
  const cutoffTarget = totalMemberWeight * 0.8;
  let accumulatedWeight = 0;
  let cutoffDistance = memberDistances.at(-1)?.distance ?? 0;
  for (const entry of memberDistances) {
    accumulatedWeight += entry.sample.weight;
    cutoffDistance = entry.distance;
    if (accumulatedWeight >= cutoffTarget) break;
  }
  let meanL = 0;
  let meanA = 0;
  let meanB = 0;
  let meanWeight = 0;
  let sampleCount = 0;
  for (const entry of memberDistances) {
    if (entry.distance > cutoffDistance) continue;
    meanL += entry.sample.L * entry.sample.weight;
    meanA += entry.sample.a * entry.sample.weight;
    meanB += entry.sample.b * entry.sample.weight;
    meanWeight += entry.sample.weight;
    sampleCount += 1;
  }
  if (meanWeight <= 0) return unreadableReading();
  const finalLab: Oklab = {
    L: meanL / meanWeight,
    a: meanA / meanWeight,
    b: meanB / meanWeight,
  };
  let spreadWeight = 0;
  let spreadSum = 0;
  for (const entry of memberDistances) {
    if (entry.distance > cutoffDistance) continue;
    spreadWeight += entry.sample.weight;
    spreadSum += entry.sample.weight * distanceSq(entry.sample, finalLab);
  }
  const spread = spreadWeight > 0 ? Math.sqrt(spreadSum / spreadWeight) : 0;
  const hex = oklabToHex(finalLab);

  let quality: YarnColorQuality = "good";
  if (finalLab.L < DARK_LIGHTNESS) quality = "dark";
  else if (mixed) quality = "mixed";
  else if (
    glareFraction >= (colored ? GLARE_FRACTION_COLORED : GLARE_FRACTION_NEUTRAL)
  ) {
    quality = "glare";
  }

  const dominance = totalWeightAll > 0 ? winner.weight / totalWeightAll : 0;
  const tightness = 1 / (1 + spread * 10);
  let confidence = clamp(
    dominance * 0.55 + tightness * 0.45 - glareFraction * 0.6,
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
    sampleCount,
    glareFraction,
    spread,
  };
}
