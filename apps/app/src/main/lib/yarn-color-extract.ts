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

/* --------------------------------------------------------------------------
 * Automatic repeating-color detection and non-destructive shade adjustment.
 * ------------------------------------------------------------------------ */

export type YarnColorAdjust = {
  /** Lightness shift in OKLab, clamped to -0.20..0.20. */
  lightness: number;
  /** Chroma scale in OKLab, clamped to -0.12..0.12. */
  richness: number;
  /** Warm/cool shift in OKLab, clamped to -0.12..0.12. */
  warmth: number;
};

export const YARN_COLOR_ADJUST_LIMITS = {
  lightness: 0.2,
  richness: 0.12,
  warmth: 0.12,
} as const;

export const YARN_COLOR_ADJUST_DEFAULT: YarnColorAdjust = {
  lightness: 0,
  richness: 0,
  warmth: 0,
};

export type YarnPreviewMask = {
  width: number;
  height: number;
  /** Row-major grid cells, 1 where the detected repeating yarn sits. */
  cells: Uint8Array;
};

export type YarnColorAutoReading = YarnColorReading & {
  /** Low resolution preview mask of the detected yarn family. */
  mask: YarnPreviewMask;
  /** Normalized bounds (0..1) of the main connected yarn region. */
  bounds: ColorRegion;
  /** Share of the analysis grid covered by the detected yarn family. */
  coverage: number;
  mode: "auto" | "seed";
};

export type YarnAutoDetectOptions = {
  /** Normalized 0..1 tap point. Omit for whole-photo automatic detection. */
  seedPoint?: ColorPoint | null;
  whiteBalanceGain?: WhiteBalanceGain | null;
  /** Longest side of the analysis grid, clamped to 24..160. */
  maxGridSize?: number;
};

const AUTO_MAX_GRID = 120;
const AUTO_CHROMA_SPLIT = 0.03;
const AUTO_GLARE_MAX = 248;
const AUTO_DEAD_MAX = 12;
const AUTO_GLARE_FRACTION_COLORED = 0.16;
const AUTO_GLARE_FRACTION_NEUTRAL = 0.35;
const AUTO_DARK_LIGHTNESS = 0.15;
const AUTO_TEXTURE_FLOOR = 0.004;
const AUTO_TEXTURE_FULL = 0.045;

const SRGB_TO_LINEAR_LUT = new Float32Array(256);
for (let index = 0; index < 256; index += 1) {
  SRGB_TO_LINEAR_LUT[index] = srgbToLinear(index / 255);
}

function emptyAutoReading(mode: "auto" | "seed"): YarnColorAutoReading {
  return {
    ...unreadableReading(),
    mask: { width: 0, height: 0, cells: new Uint8Array(0) },
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    coverage: 0,
    mode,
  };
}

type AnalysisGrid = {
  width: number;
  height: number;
  L: Float32Array;
  a: Float32Array;
  b: Float32Array;
  fallbackL: Float32Array;
  fallbackA: Float32Array;
  fallbackB: Float32Array;
  chroma: Float32Array;
  rawTexture: Float32Array;
  texture: Float32Array;
  baseWeight: Float32Array;
  glare: Float32Array;
  dead: Float32Array;
  goodCount: Float32Array;
  allCount: Float32Array;
  usable: Uint8Array;
  hasTexture: boolean;
};

function buildAnalysisGrid(
  imageData: RgbaImage,
  maxGridSize: number,
  gain: WhiteBalanceGain,
): AnalysisGrid {
  const { width, height, data } = imageData;
  const scale = Math.min(1, maxGridSize / Math.max(width, height));
  const gridWidth = Math.max(1, Math.round(width * scale));
  const gridHeight = Math.max(1, Math.round(height * scale));
  const total = gridWidth * gridHeight;
  const grid: AnalysisGrid = {
    width: gridWidth,
    height: gridHeight,
    L: new Float32Array(total),
    a: new Float32Array(total),
    b: new Float32Array(total),
    fallbackL: new Float32Array(total),
    fallbackA: new Float32Array(total),
    fallbackB: new Float32Array(total),
    chroma: new Float32Array(total),
    rawTexture: new Float32Array(total),
    texture: new Float32Array(total),
    baseWeight: new Float32Array(total),
    glare: new Float32Array(total),
    dead: new Float32Array(total),
    goodCount: new Float32Array(total),
    allCount: new Float32Array(total),
    usable: new Uint8Array(total),
    hasTexture: false,
  };
  const withinStd = new Float32Array(total);

  for (let gy = 0; gy < gridHeight; gy += 1) {
    const yStart = Math.floor((gy * height) / gridHeight);
    const yEnd = Math.max(
      yStart + 1,
      Math.min(height, Math.floor(((gy + 1) * height) / gridHeight)),
    );
    const y0 = yStart + Math.floor((yEnd - yStart) * 0.25);
    const y1 = yStart + Math.floor((yEnd - yStart) * 0.75);
    const ys = y1 > y0 && y1 < yEnd ? [y0, y1] : [Math.min(yEnd - 1, y0)];
    for (let gx = 0; gx < gridWidth; gx += 1) {
      const xStart = Math.floor((gx * width) / gridWidth);
      const xEnd = Math.max(
        xStart + 1,
        Math.min(width, Math.floor(((gx + 1) * width) / gridWidth)),
      );
      const x0 = xStart + Math.floor((xEnd - xStart) * 0.25);
      const x1 = xStart + Math.floor((xEnd - xStart) * 0.75);
      const xs = x1 > x0 && x1 < xEnd ? [x0, x1] : [Math.min(xEnd - 1, x0)];

      let allSumL = 0;
      let allSumA = 0;
      let allSumB = 0;
      let allCount = 0;
      let goodSumL = 0;
      let goodSumA = 0;
      let goodSumB = 0;
      let goodCount = 0;
      let clipped = 0;
      let dead = 0;
      let sampleSumL = 0;
      let sampleSumL2 = 0;
      let sampleCount = 0;

      for (const py of ys) {
        for (const px of xs) {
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
          const rawMax = Math.max(rawR, rawG, rawB);
          const linear = {
            r: clampUnit(SRGB_TO_LINEAR_LUT[rawR] * gain.r),
            g: clampUnit(SRGB_TO_LINEAR_LUT[rawG] * gain.g),
            b: clampUnit(SRGB_TO_LINEAR_LUT[rawB] * gain.b),
          };
          const lab = linearRgbToOklab(linear);
          allSumL += lab.L;
          allSumA += lab.a;
          allSumB += lab.b;
          allCount += 1;
          sampleSumL += lab.L;
          sampleSumL2 += lab.L * lab.L;
          sampleCount += 1;
          if (rawMax >= AUTO_GLARE_MAX) {
            clipped += 1;
          } else if (rawMax <= AUTO_DEAD_MAX) {
            dead += 1;
          } else {
            goodSumL += lab.L;
            goodSumA += lab.a;
            goodSumB += lab.b;
            goodCount += 1;
          }
        }
      }

      const index = gy * gridWidth + gx;
      if (allCount > 0) {
        grid.usable[index] = 1;
        grid.allCount[index] = allCount;
        grid.goodCount[index] = goodCount;
        grid.fallbackL[index] = allSumL / allCount;
        grid.fallbackA[index] = allSumA / allCount;
        grid.fallbackB[index] = allSumB / allCount;
        grid.L[index] =
          goodCount > 0 ? goodSumL / goodCount : allSumL / allCount;
        grid.a[index] =
          goodCount > 0 ? goodSumA / goodCount : allSumA / allCount;
        grid.b[index] =
          goodCount > 0 ? goodSumB / goodCount : allSumB / allCount;
        grid.chroma[index] = Math.hypot(grid.a[index] ?? 0, grid.b[index] ?? 0);
        grid.glare[index] = clipped / allCount;
        grid.dead[index] = dead / allCount;
        if (sampleCount > 1) {
          const mean = sampleSumL / sampleCount;
          const variance = Math.max(0, sampleSumL2 / sampleCount - mean * mean);
          withinStd[index] = Math.sqrt(variance);
        }
      }
    }
  }

  // High-frequency luminance ripple across neighbouring cells catches the
  // fine strand bands of wound yarn even when one cell is smooth.
  const neighborRipple = new Float32Array(total);
  for (let gy = 0; gy < gridHeight; gy += 1) {
    for (let gx = 0; gx < gridWidth; gx += 1) {
      const index = gy * gridWidth + gx;
      if (!grid.usable[index]) continue;
      const center = grid.L[index] ?? 0;
      let sum = 0;
      let count = 0;
      const neighbours = [
        [gx - 1, gy],
        [gx + 1, gy],
        [gx, gy - 1],
        [gx, gy + 1],
      ] as const;
      for (const [nx, ny] of neighbours) {
        if (nx < 0 || ny < 0 || nx >= gridWidth || ny >= gridHeight) continue;
        const neighbour = ny * gridWidth + nx;
        if (!grid.usable[neighbour]) continue;
        sum += Math.abs(center - (grid.L[neighbour] ?? 0));
        count += 1;
      }
      if (count > 0) neighborRipple[index] = sum / count;
    }
  }

  for (let gy = 0; gy < gridHeight; gy += 1) {
    for (let gx = 0; gx < gridWidth; gx += 1) {
      const index = gy * gridWidth + gx;
      if (!grid.usable[index]) continue;
      const rawTexture = Math.max(
        withinStd[index] ?? 0,
        (neighborRipple[index] ?? 0) * 0.35,
      );
      grid.rawTexture[index] = rawTexture;
      grid.texture[index] = clampUnit(
        (rawTexture - AUTO_TEXTURE_FLOOR) /
          (AUTO_TEXTURE_FULL - AUTO_TEXTURE_FLOOR),
      );
      const nx = (gx + 0.5) / gridWidth;
      const ny = (gy + 0.5) / gridHeight;
      const edge = Math.min(nx, 1 - nx, ny, 1 - ny);
      const border = clampUnit(edge / 0.15);
      const borderWeight = 0.55 + 0.45 * border;
      const glare = grid.glare[index] ?? 0;
      const dead = grid.dead[index] ?? 0;
      const goodFactor = (grid.goodCount[index] ?? 0) > 0 ? 1 : 0.15;
      grid.baseWeight[index] =
        borderWeight * (1 - 0.75 * glare) * (1 - 0.75 * dead) * goodFactor;
    }
  }

  let texturedCells = 0;
  for (let index = 0; index < total; index += 1) {
    if (grid.usable[index] && (withinStd[index] ?? 0) >= 0.012) {
      texturedCells += 1;
    }
  }
  grid.hasTexture = texturedCells >= Math.max(2, Math.round(total * 0.002));
  return grid;
}

type FamilyCandidate = {
  L: number;
  a: number;
  b: number;
  chroma: number;
  colored: boolean;
};

type FamilyResult = {
  candidate: FamilyCandidate;
  members: Uint8Array;
  score: number;
  mass: number;
  meanL: number;
  meanA: number;
  meanB: number;
  meanChroma: number;
  meanTexture: number;
  connectedness: number;
  mainBounds: ColorRegion;
  mainWeight: number;
  memberCount: number;
  strongColoredWeight: number;
};

type BoundingBox = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  weight: number;
  count: number;
};

function largestConnectedComponent(
  grid: AnalysisGrid,
  members: Uint8Array,
  weights: Float32Array,
): { box: BoundingBox; weight: number } {
  const { width, height } = grid;
  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let best: BoundingBox = {
    minX: width,
    minY: height,
    maxX: -1,
    maxY: -1,
    weight: 0,
    count: 0,
  };
  for (let start = 0; start < total; start += 1) {
    if (!members[start] || visited[start]) continue;
    let head = 0;
    let tail = 0;
    queue[tail] = start;
    tail += 1;
    visited[start] = 1;
    const box: BoundingBox = {
      minX: width,
      minY: height,
      maxX: -1,
      maxY: -1,
      weight: 0,
      count: 0,
    };
    while (head < tail) {
      const index = queue[head] ?? 0;
      head += 1;
      const gx = index % width;
      const gy = Math.floor(index / width);
      box.minX = Math.min(box.minX, gx);
      box.maxX = Math.max(box.maxX, gx);
      box.minY = Math.min(box.minY, gy);
      box.maxY = Math.max(box.maxY, gy);
      box.weight += weights[index] ?? 0;
      box.count += 1;
      const neighbours = [
        [gx - 1, gy],
        [gx + 1, gy],
        [gx, gy - 1],
        [gx, gy + 1],
      ] as const;
      for (const [nx, ny] of neighbours) {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const next = ny * width + nx;
        if (!members[next] || visited[next]) continue;
        visited[next] = 1;
        queue[tail] = next;
        tail += 1;
      }
    }
    if (box.weight > best.weight) best = box;
  }
  return { box: best, weight: best.weight };
}

function boundsFromBox(grid: AnalysisGrid, box: BoundingBox): ColorRegion {
  if (box.maxX < box.minX || box.maxY < box.minY) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  return {
    x: box.minX / grid.width,
    y: box.minY / grid.height,
    width: (box.maxX - box.minX + 1) / grid.width,
    height: (box.maxY - box.minY + 1) / grid.height,
  };
}

function smoothHistogram2D(
  histogram: Float32Array,
  size: number,
): Float32Array {
  const temp = new Float32Array(histogram.length);
  const out = new Float32Array(histogram.length);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      temp[index] =
        (histogram[y * size + Math.max(0, x - 1)] ?? 0) * 0.25 +
        (histogram[index] ?? 0) * 0.5 +
        (histogram[y * size + Math.min(size - 1, x + 1)] ?? 0) * 0.25;
    }
  }
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      out[index] =
        (temp[Math.max(0, y - 1) * size + x] ?? 0) * 0.25 +
        (temp[index] ?? 0) * 0.5 +
        (temp[Math.min(size - 1, y + 1) * size + x] ?? 0) * 0.25;
    }
  }
  return out;
}

function smoothHistogram3D(
  histogram: Float32Array,
  sizeL: number,
  sizeAB: number,
): Float32Array {
  const strideL = sizeAB * sizeAB;
  const tempA = new Float32Array(histogram.length);
  const tempB = new Float32Array(histogram.length);
  const out = new Float32Array(histogram.length);
  for (let l = 0; l < sizeL; l += 1) {
    for (let b = 0; b < sizeAB; b += 1) {
      for (let a = 0; a < sizeAB; a += 1) {
        const index = l * strideL + b * sizeAB + a;
        tempA[index] =
          (histogram[l * strideL + b * sizeAB + Math.max(0, a - 1)] ?? 0) *
            0.25 +
          (histogram[index] ?? 0) * 0.5 +
          (histogram[l * strideL + b * sizeAB + Math.min(sizeAB - 1, a + 1)] ??
            0) *
            0.25;
      }
    }
  }
  for (let l = 0; l < sizeL; l += 1) {
    for (let b = 0; b < sizeAB; b += 1) {
      for (let a = 0; a < sizeAB; a += 1) {
        const index = l * strideL + b * sizeAB + a;
        tempB[index] =
          (tempA[l * strideL + Math.max(0, b - 1) * sizeAB + a] ?? 0) * 0.25 +
          (tempA[index] ?? 0) * 0.5 +
          (tempA[l * strideL + Math.min(sizeAB - 1, b + 1) * sizeAB + a] ?? 0) *
            0.25;
      }
    }
  }
  for (let l = 0; l < sizeL; l += 1) {
    for (let b = 0; b < sizeAB; b += 1) {
      for (let a = 0; a < sizeAB; a += 1) {
        const index = l * strideL + b * sizeAB + a;
        out[index] =
          (tempB[Math.max(0, l - 1) * strideL + b * sizeAB + a] ?? 0) * 0.25 +
          (tempB[index] ?? 0) * 0.5 +
          (tempB[Math.min(sizeL - 1, l + 1) * strideL + b * sizeAB + a] ?? 0) *
            0.25;
      }
    }
  }
  return out;
}

function findFamilyCandidates(grid: AnalysisGrid): FamilyCandidate[] {
  const candidates: FamilyCandidate[] = [];
  const total = grid.width * grid.height;

  // Colored families: soft bins in OKLab (a, b), so sheen, body and creases
  // of one yarn share a peak regardless of their lightness.
  const coloredStep = 0.025;
  const coloredSize = 28;
  const coloredOrigin = -0.35;
  const coloredHistogram = new Float32Array(coloredSize * coloredSize);
  for (let index = 0; index < total; index += 1) {
    if (!grid.usable[index]) continue;
    const chroma = grid.chroma[index] ?? 0;
    if (chroma < AUTO_CHROMA_SPLIT) continue;
    if ((grid.glare[index] ?? 0) > 0.75) continue;
    if ((grid.dead[index] ?? 0) > 0.8) continue;
    const weight = grid.baseWeight[index] ?? 0;
    if (weight <= 0) continue;
    const fa = ((grid.a[index] ?? 0) - coloredOrigin) / coloredStep;
    const fb = ((grid.b[index] ?? 0) - coloredOrigin) / coloredStep;
    const a0 = Math.floor(fa);
    const b0 = Math.floor(fb);
    if (a0 < 0 || b0 < 0 || a0 >= coloredSize - 1 || b0 >= coloredSize - 1)
      continue;
    const ta = fa - a0;
    const tb = fb - b0;
    coloredHistogram[b0 * coloredSize + a0] =
      (coloredHistogram[b0 * coloredSize + a0] ?? 0) +
      weight * (1 - ta) * (1 - tb);
    coloredHistogram[b0 * coloredSize + a0 + 1] =
      (coloredHistogram[b0 * coloredSize + a0 + 1] ?? 0) +
      weight * ta * (1 - tb);
    coloredHistogram[(b0 + 1) * coloredSize + a0] =
      (coloredHistogram[(b0 + 1) * coloredSize + a0] ?? 0) +
      weight * (1 - ta) * tb;
    coloredHistogram[(b0 + 1) * coloredSize + a0 + 1] =
      (coloredHistogram[(b0 + 1) * coloredSize + a0 + 1] ?? 0) +
      weight * ta * tb;
  }
  const smoothedColored = smoothHistogram2D(coloredHistogram, coloredSize);
  const coloredPeaks: { x: number; y: number; value: number }[] = [];
  for (let y = 0; y < coloredSize; y += 1) {
    for (let x = 0; x < coloredSize; x += 1) {
      const value = smoothedColored[y * coloredSize + x] ?? 0;
      if (value <= 0) continue;
      coloredPeaks.push({ x, y, value });
    }
  }
  coloredPeaks.sort((first, second) => second.value - first.value);
  const chosenColored: { x: number; y: number }[] = [];
  for (const peak of coloredPeaks) {
    if (chosenColored.length >= 7) break;
    if (
      chosenColored.some(
        (other) => Math.hypot(peak.x - other.x, peak.y - other.y) < 2.2,
      )
    ) {
      continue;
    }
    chosenColored.push({ x: peak.x, y: peak.y });
  }
  for (const peak of chosenColored) {
    const ca = coloredOrigin + (peak.x + 0.5) * coloredStep;
    const cb = coloredOrigin + (peak.y + 0.5) * coloredStep;
    let sumL = 0;
    let sumA = 0;
    let sumB = 0;
    let sumW = 0;
    for (let index = 0; index < total; index += 1) {
      if (!grid.usable[index]) continue;
      const chroma = grid.chroma[index] ?? 0;
      if (chroma < AUTO_CHROMA_SPLIT) continue;
      const a = grid.a[index] ?? 0;
      const b = grid.b[index] ?? 0;
      const dist = Math.hypot(a - ca, b - cb);
      if (dist > 0.034) continue;
      const weight = grid.baseWeight[index] ?? 0;
      sumL += (grid.L[index] ?? 0) * weight;
      sumA += a * weight;
      sumB += b * weight;
      sumW += weight;
    }
    if (sumW <= 0) continue;
    const a = sumA / sumW;
    const b = sumB / sumW;
    candidates.push({
      L: sumL / sumW,
      a,
      b,
      chroma: Math.hypot(a, b),
      colored: true,
    });
  }

  // Neutral families: white, cream, silver, grey and black yarn share low
  // chroma, so lightness and a small tint window define the family.
  const lStep = 0.08;
  const lSize = 13;
  const abStep = 0.02;
  const abSize = 7;
  const abOrigin = -0.07;
  const neutralHistogram = new Float32Array(lSize * abSize * abSize);
  for (let index = 0; index < total; index += 1) {
    if (!grid.usable[index]) continue;
    const chroma = grid.chroma[index] ?? 0;
    if (chroma >= AUTO_CHROMA_SPLIT) continue;
    if ((grid.glare[index] ?? 0) > 0.75) continue;
    if ((grid.dead[index] ?? 0) > 0.8) continue;
    const weight = grid.baseWeight[index] ?? 0;
    if (weight <= 0) continue;
    const fl = (grid.L[index] ?? 0) / lStep;
    const l0 = Math.max(0, Math.min(lSize - 1, Math.floor(fl)));
    const tl = clampUnit(fl - l0);
    const fa = ((grid.a[index] ?? 0) - abOrigin) / abStep;
    const fb = ((grid.b[index] ?? 0) - abOrigin) / abStep;
    const a0 = Math.floor(fa);
    const b0 = Math.floor(fb);
    if (a0 < 0 || b0 < 0 || a0 >= abSize - 1 || b0 >= abSize - 1) continue;
    const ta = fa - a0;
    const tb = fb - b0;
    const l1 = Math.min(lSize - 1, l0 + 1);
    for (const [l, lw] of [
      [l0, 1 - tl],
      [l1, tl],
    ] as const) {
      const base = l * abSize * abSize;
      neutralHistogram[base + b0 * abSize + a0] =
        (neutralHistogram[base + b0 * abSize + a0] ?? 0) +
        weight * lw * (1 - ta) * (1 - tb);
      neutralHistogram[base + b0 * abSize + a0 + 1] =
        (neutralHistogram[base + b0 * abSize + a0 + 1] ?? 0) +
        weight * lw * ta * (1 - tb);
      neutralHistogram[base + (b0 + 1) * abSize + a0] =
        (neutralHistogram[base + (b0 + 1) * abSize + a0] ?? 0) +
        weight * lw * (1 - ta) * tb;
      neutralHistogram[base + (b0 + 1) * abSize + a0 + 1] =
        (neutralHistogram[base + (b0 + 1) * abSize + a0 + 1] ?? 0) +
        weight * lw * ta * tb;
    }
  }
  const smoothedNeutral = smoothHistogram3D(neutralHistogram, lSize, abSize);
  const neutralPeaks: { l: number; a: number; b: number; value: number }[] = [];
  for (let l = 0; l < lSize; l += 1) {
    for (let b = 0; b < abSize; b += 1) {
      for (let a = 0; a < abSize; a += 1) {
        const value =
          smoothedNeutral[l * abSize * abSize + b * abSize + a] ?? 0;
        if (value > 0) neutralPeaks.push({ l, a, b, value });
      }
    }
  }
  neutralPeaks.sort((first, second) => second.value - first.value);
  const chosenNeutral: { l: number; a: number; b: number }[] = [];
  for (const peak of neutralPeaks) {
    if (chosenNeutral.length >= 4) break;
    if (
      chosenNeutral.some(
        (other) =>
          Math.hypot(
            (peak.l - other.l) * lStep,
            (peak.a - other.a) * abStep,
            (peak.b - other.b) * abStep,
          ) < 0.12,
      )
    ) {
      continue;
    }
    chosenNeutral.push({ l: peak.l, a: peak.a, b: peak.b });
  }
  for (const peak of chosenNeutral) {
    const cl = (peak.l + 0.5) * lStep;
    const ca = abOrigin + (peak.a + 0.5) * abStep;
    const cb = abOrigin + (peak.b + 0.5) * abStep;
    let sumL = 0;
    let sumA = 0;
    let sumB = 0;
    let sumW = 0;
    for (let index = 0; index < total; index += 1) {
      if (!grid.usable[index]) continue;
      if ((grid.chroma[index] ?? 0) >= AUTO_CHROMA_SPLIT) continue;
      const dl = (grid.L[index] ?? 0) - cl;
      const da = (grid.a[index] ?? 0) - ca;
      const db = (grid.b[index] ?? 0) - cb;
      if (Math.abs(dl) > 0.06 || Math.hypot(da, db) > 0.035) continue;
      const weight = grid.baseWeight[index] ?? 0;
      sumL += (grid.L[index] ?? 0) * weight;
      sumA += (grid.a[index] ?? 0) * weight;
      sumB += (grid.b[index] ?? 0) * weight;
      sumW += weight;
    }
    if (sumW <= 0) continue;
    const a = sumA / sumW;
    const b = sumB / sumW;
    candidates.push({
      L: sumL / sumW,
      a,
      b,
      chroma: Math.hypot(a, b),
      colored: false,
    });
  }

  // Always keep a whole-image fallback candidate so uniform test images and
  // unusual photos still produce a reading.
  if (candidates.length === 0) {
    let sumL = 0;
    let sumA = 0;
    let sumB = 0;
    let sumW = 0;
    for (let index = 0; index < total; index += 1) {
      if (!grid.usable[index]) continue;
      const weight = Math.max(grid.baseWeight[index] ?? 0, 0.001);
      sumL += (grid.L[index] ?? 0) * weight;
      sumA += (grid.a[index] ?? 0) * weight;
      sumB += (grid.b[index] ?? 0) * weight;
      sumW += weight;
    }
    if (sumW > 0) {
      const a = sumA / sumW;
      const b = sumB / sumW;
      candidates.push({
        L: sumL / sumW,
        a,
        b,
        chroma: Math.hypot(a, b),
        colored: Math.hypot(a, b) >= AUTO_CHROMA_SPLIT,
      });
    }
  }
  return candidates;
}

function medianRawTexture(histogram: Float32Array, maxRaw: number): number {
  let total = 0;
  for (const value of histogram) total += value;
  if (total <= 0) return 0;
  const target = total * 0.5;
  let accumulated = 0;
  const binWidth = maxRaw / histogram.length;
  for (let bin = 0; bin < histogram.length; bin += 1) {
    accumulated += histogram[bin] ?? 0;
    if (accumulated >= target) return (bin + 0.5) * binWidth;
  }
  return maxRaw;
}

const TEXTURE_HISTOGRAM_BINS = 32;
const TEXTURE_HISTOGRAM_MAX = 0.12;

function normalizedTexture(raw: number): number {
  return clampUnit(
    (raw - AUTO_TEXTURE_FLOOR) / (AUTO_TEXTURE_FULL - AUTO_TEXTURE_FLOOR),
  );
}

function candidateCoreTexture(
  grid: AnalysisGrid,
  candidate: FamilyCandidate,
): number {
  const total = grid.width * grid.height;
  const histogram = new Float32Array(TEXTURE_HISTOGRAM_BINS);
  for (let index = 0; index < total; index += 1) {
    if (!grid.usable[index]) continue;
    const chroma = grid.chroma[index] ?? 0;
    if (candidate.colored !== chroma >= AUTO_CHROMA_SPLIT) continue;
    const dL = (grid.L[index] ?? 0) - candidate.L;
    const da = (grid.a[index] ?? 0) - candidate.a;
    const db = (grid.b[index] ?? 0) - candidate.b;
    const distance = Math.sqrt(
      da * da +
        db * db +
        (candidate.colored ? Math.min(Math.abs(dL), 0.35) * 0.22 : dL * 0.85) **
          2,
    );
    const radius = candidate.colored ? 0.05 : 0.06;
    if (distance > radius) continue;
    const weight = grid.baseWeight[index] ?? 0;
    const raw = clamp(
      grid.rawTexture[index] ?? 0,
      0,
      TEXTURE_HISTOGRAM_MAX - 1e-4,
    );
    const bin = Math.floor(
      (raw / TEXTURE_HISTOGRAM_MAX) * TEXTURE_HISTOGRAM_BINS,
    );
    histogram[bin] = (histogram[bin] ?? 0) + weight;
  }
  return normalizedTexture(medianRawTexture(histogram, TEXTURE_HISTOGRAM_MAX));
}

type ComponentStats = {
  cells: number[];
  box: BoundingBox;
  weight: number;
  meanL: number;
  meanA: number;
  meanB: number;
  meanChroma: number;
  texture: number;
  score: number;
};

function componentStats(
  grid: AnalysisGrid,
  cells: number[],
  colored: boolean,
): ComponentStats {
  let weight = 0;
  let sumL = 0;
  let sumA = 0;
  let sumB = 0;
  const histogram = new Float32Array(TEXTURE_HISTOGRAM_BINS);
  let minX = grid.width;
  let minY = grid.height;
  let maxX = -1;
  let maxY = -1;
  for (const index of cells) {
    const base = grid.baseWeight[index] ?? 0;
    if (base <= 0) continue;
    weight += base;
    sumL += (grid.L[index] ?? 0) * base;
    sumA += (grid.a[index] ?? 0) * base;
    sumB += (grid.b[index] ?? 0) * base;
    const raw = clamp(
      grid.rawTexture[index] ?? 0,
      0,
      TEXTURE_HISTOGRAM_MAX - 1e-4,
    );
    const bin = Math.floor(
      (raw / TEXTURE_HISTOGRAM_MAX) * TEXTURE_HISTOGRAM_BINS,
    );
    histogram[bin] = (histogram[bin] ?? 0) + base;
    const gx = index % grid.width;
    const gy = Math.floor(index / grid.width);
    minX = Math.min(minX, gx);
    maxX = Math.max(maxX, gx);
    minY = Math.min(minY, gy);
    maxY = Math.max(maxY, gy);
  }
  const meanL = weight > 0 ? sumL / weight : 0;
  const meanA = weight > 0 ? sumA / weight : 0;
  const meanB = weight > 0 ? sumB / weight : 0;
  const meanChroma = Math.hypot(meanA, meanB);
  const texture = normalizedTexture(
    medianRawTexture(histogram, TEXTURE_HISTOGRAM_MAX),
  );
  const textureFactor = 0.02 + 0.98 * Math.pow(texture, 1.1);
  const chromaWeight = colored ? clamp((meanChroma - 0.02) / 0.07, 0, 1.25) : 1;
  return {
    cells,
    box: {
      minX,
      minY,
      maxX,
      maxY,
      weight,
      count: cells.length,
    },
    weight,
    meanL,
    meanA,
    meanB,
    meanChroma,
    texture,
    score: weight * textureFactor * chromaWeight,
  };
}

function findConnectedComponents(
  grid: AnalysisGrid,
  members: Uint8Array,
): number[][] {
  const { width, height } = grid;
  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const components: number[][] = [];
  for (let start = 0; start < total; start += 1) {
    if (!members[start] || visited[start]) continue;
    const cells: number[] = [];
    let head = 0;
    let tail = 0;
    queue[tail] = start;
    tail += 1;
    visited[start] = 1;
    while (head < tail) {
      const index = queue[head] ?? 0;
      head += 1;
      cells.push(index);
      const gx = index % width;
      const gy = Math.floor(index / width);
      const neighbours = [
        [gx - 1, gy],
        [gx + 1, gy],
        [gx, gy - 1],
        [gx, gy + 1],
      ] as const;
      for (const [nx, ny] of neighbours) {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const next = ny * width + nx;
        if (!members[next] || visited[next]) continue;
        visited[next] = 1;
        queue[tail] = next;
        tail += 1;
      }
    }
    components.push(cells);
  }
  return components;
}

function evaluateFamily(
  grid: AnalysisGrid,
  candidate: FamilyCandidate,
): FamilyResult {
  const total = grid.width * grid.height;
  const rawMembers = new Uint8Array(total);
  const coreTexture = candidateCoreTexture(grid, candidate);
  const neutralTextureGate =
    !candidate.colored && coreTexture > 0.22
      ? Math.max(0.05, coreTexture * 0.22)
      : 0;
  const radius = candidate.colored ? 0.068 : 0.075;

  for (let index = 0; index < total; index += 1) {
    if (!grid.usable[index]) continue;
    const chroma = grid.chroma[index] ?? 0;
    if (candidate.colored !== chroma >= AUTO_CHROMA_SPLIT) continue;
    const cellL = grid.L[index] ?? 0;
    const cellA = grid.a[index] ?? 0;
    const cellB = grid.b[index] ?? 0;
    const dL = cellL - candidate.L;
    const da = cellA - candidate.a;
    const db = cellB - candidate.b;
    let distance: number;
    if (candidate.colored) {
      distance = Math.hypot(da, db, Math.min(Math.abs(dL), 0.35) * 0.22);
    } else {
      if ((grid.texture[index] ?? 0) < neutralTextureGate) continue;
      distance = Math.hypot(da, db, dL * 0.85);
    }
    if (distance > radius) continue;
    if ((grid.baseWeight[index] ?? 0) <= 0) continue;
    rawMembers[index] = 1;
  }

  const rawComponents = findConnectedComponents(grid, rawMembers);
  const allComponents = rawComponents
    .map((cells) => componentStats(grid, cells, candidate.colored))
    .filter((component) => component.weight > 0);
  const texturedComponents = allComponents.filter(
    (component) => component.texture >= 0.2,
  );
  const components =
    texturedComponents.length > 0 ? texturedComponents : allComponents;
  if (components.length === 0) {
    return {
      candidate,
      members: new Uint8Array(total),
      score: 0,
      mass: 0,
      meanL: candidate.L,
      meanA: candidate.a,
      meanB: candidate.b,
      meanChroma: candidate.chroma,
      meanTexture: 0,
      connectedness: 0,
      mainBounds: { x: 0, y: 0, width: 0, height: 0 },
      mainWeight: 0,
      memberCount: 0,
      strongColoredWeight: 0,
    };
  }
  components.sort((first, second) => second.score - first.score);
  const touchesBorder = (box: BoundingBox): boolean =>
    box.minX === 0 ||
    box.minY === 0 ||
    box.maxX === grid.width - 1 ||
    box.maxY === grid.height - 1;
  let pool = components;
  if (components[0] && !touchesBorder(components[0].box)) {
    const inner = components.filter(
      (component) => !touchesBorder(component.box),
    );
    if (inner.length > 0) pool = inner;
  }
  const best = pool[0];
  if (!best) {
    return {
      candidate,
      members: new Uint8Array(total),
      score: 0,
      mass: 0,
      meanL: candidate.L,
      meanA: candidate.a,
      meanB: candidate.b,
      meanChroma: candidate.chroma,
      meanTexture: 0,
      connectedness: 0,
      mainBounds: { x: 0, y: 0, width: 0, height: 0 },
      mainWeight: 0,
      memberCount: 0,
      strongColoredWeight: 0,
    };
  }
  const familyScore = pool.reduce((sum, component) => sum + component.score, 0);
  const selected = pool.filter(
    (component) => component.score >= best.score * 0.3,
  );
  const members = new Uint8Array(total);
  let selectedWeight = 0;
  let sumL = 0;
  let sumA = 0;
  let sumB = 0;
  let memberCount = 0;
  const selectedHistogram = new Float32Array(TEXTURE_HISTOGRAM_BINS);
  for (const component of selected) {
    for (const index of component.cells) {
      if (!members[index]) {
        members[index] = 1;
        memberCount += 1;
      }
      const base = grid.baseWeight[index] ?? 0;
      selectedWeight += base;
      sumL += (grid.L[index] ?? 0) * base;
      sumA += (grid.a[index] ?? 0) * base;
      sumB += (grid.b[index] ?? 0) * base;
      const raw = clamp(
        grid.rawTexture[index] ?? 0,
        0,
        TEXTURE_HISTOGRAM_MAX - 1e-4,
      );
      const bin = Math.floor(
        (raw / TEXTURE_HISTOGRAM_MAX) * TEXTURE_HISTOGRAM_BINS,
      );
      selectedHistogram[bin] = (selectedHistogram[bin] ?? 0) + base;
    }
  }
  if (selectedWeight <= 0) {
    return {
      candidate,
      members: new Uint8Array(total),
      score: 0,
      mass: 0,
      meanL: candidate.L,
      meanA: candidate.a,
      meanB: candidate.b,
      meanChroma: candidate.chroma,
      meanTexture: 0,
      connectedness: 0,
      mainBounds: { x: 0, y: 0, width: 0, height: 0 },
      mainWeight: 0,
      memberCount: 0,
      strongColoredWeight: 0,
    };
  }
  const meanL = sumL / selectedWeight;
  const meanA = sumA / selectedWeight;
  const meanB = sumB / selectedWeight;
  const meanChroma = Math.hypot(meanA, meanB);
  const meanTexture = normalizedTexture(
    medianRawTexture(selectedHistogram, TEXTURE_HISTOGRAM_MAX),
  );
  let strongColoredWeight = 0;
  for (const component of pool) {
    if (
      candidate.colored &&
      component.meanChroma >= 0.06 &&
      (component.texture >= 0.25 || !grid.hasTexture)
    ) {
      strongColoredWeight = Math.max(strongColoredWeight, component.weight);
    }
  }
  return {
    candidate,
    members,
    score: familyScore,
    mass: selectedWeight,
    meanL,
    meanA,
    meanB,
    meanChroma,
    meanTexture,
    connectedness: selectedWeight > 0 ? best.weight / selectedWeight : 0,
    mainBounds: boundsFromBox(grid, best.box),
    mainWeight: best.weight,
    memberCount,
    strongColoredWeight,
  };
}

type BlendResult = {
  L: number;
  a: number;
  b: number;
  sampleCount: number;
  glareFraction: number;
  spread: number;
  coverage: number;
  mask: Uint8Array;
  bounds: ColorRegion;
  connectedness: number;
};

function blendSelectedCells(
  grid: AnalysisGrid,
  members: Uint8Array,
  preferredBounds?: ColorRegion,
): BlendResult {
  const total = grid.width * grid.height;
  let count = 0;
  for (let index = 0; index < total; index += 1) {
    if (members[index]) count += 1;
  }
  if (count === 0) {
    return {
      L: 0,
      a: 0,
      b: 0,
      sampleCount: 0,
      glareFraction: 0,
      spread: 0,
      coverage: 0,
      mask: new Uint8Array(total),
      bounds: { x: 0, y: 0, width: 0, height: 0 },
      connectedness: 0,
    };
  }

  let goodWeightTotal = 0;
  let clippedTotal = 0;
  let allTotal = 0;
  for (let index = 0; index < total; index += 1) {
    if (!members[index]) continue;
    goodWeightTotal += grid.goodCount[index] ?? 0;
    clippedTotal += (grid.glare[index] ?? 0) * (grid.allCount[index] ?? 0);
    allTotal += grid.allCount[index] ?? 0;
  }
  const useFallback = goodWeightTotal <= 0;

  const cellWeight = (index: number): number =>
    useFallback ? (grid.allCount[index] ?? 0) : (grid.goodCount[index] ?? 0);
  const cellLab = (index: number): Oklab =>
    useFallback
      ? {
          L: grid.fallbackL[index] ?? 0,
          a: grid.fallbackA[index] ?? 0,
          b: grid.fallbackB[index] ?? 0,
        }
      : {
          L: grid.L[index] ?? 0,
          a: grid.a[index] ?? 0,
          b: grid.b[index] ?? 0,
        };

  let uniformA = 0;
  let uniformB = 0;
  let uniformWeight = 0;
  for (let index = 0; index < total; index += 1) {
    if (!members[index]) continue;
    const weight = cellWeight(index);
    if (weight <= 0) continue;
    const lab = cellLab(index);
    uniformA += lab.a * weight;
    uniformB += lab.b * weight;
    uniformWeight += weight;
  }
  if (uniformWeight <= 0) {
    return {
      L: 0,
      a: 0,
      b: 0,
      sampleCount: 0,
      glareFraction: 0,
      spread: 0,
      coverage: 0,
      mask: new Uint8Array(total),
      bounds: { x: 0, y: 0, width: 0, height: 0 },
      connectedness: 0,
    };
  }
  const uniformChroma = Math.hypot(
    uniformA / uniformWeight,
    uniformB / uniformWeight,
  );
  // Colored yarn is blended with eye salience: saturated midtones carry more
  // visual weight than washed-out sheen or deep crease shadows. Neutral yarn
  // stays an even blend so white, cream, grey and black stay honest.
  const coloredBlend = uniformChroma >= AUTO_CHROMA_SPLIT;

  let sumL = 0;
  let sumA = 0;
  let sumB = 0;
  let weightSum = 0;
  for (let index = 0; index < total; index += 1) {
    if (!members[index]) continue;
    const baseWeight = cellWeight(index);
    if (baseWeight <= 0) continue;
    const lab = cellLab(index);
    const weight = coloredBlend
      ? baseWeight *
        Math.pow(0.02 + Math.hypot(lab.a, lab.b), 2) *
        (0.2 + lab.L)
      : baseWeight;
    sumL += lab.L * weight;
    sumA += lab.a * weight;
    sumB += lab.b * weight;
    weightSum += weight;
  }
  if (weightSum <= 0) {
    return {
      L: 0,
      a: 0,
      b: 0,
      sampleCount: 0,
      glareFraction: 0,
      spread: 0,
      coverage: 0,
      mask: new Uint8Array(total),
      bounds: { x: 0, y: 0, width: 0, height: 0 },
      connectedness: 0,
    };
  }
  const meanL = sumL / weightSum;
  const meanA = sumA / weightSum;
  const meanB = sumB / weightSum;
  let spreadSum = 0;
  for (let index = 0; index < total; index += 1) {
    if (!members[index]) continue;
    const baseWeight = cellWeight(index);
    if (baseWeight <= 0) continue;
    const lab = cellLab(index);
    const weight = coloredBlend
      ? baseWeight *
        Math.pow(0.02 + Math.hypot(lab.a, lab.b), 2) *
        (0.2 + lab.L)
      : baseWeight;
    const dL = lab.L - meanL;
    const dA = lab.a - meanA;
    const dB = lab.b - meanB;
    spreadSum += weight * (dL * dL + dA * dA + dB * dB);
  }
  const spread = weightSum > 0 ? Math.sqrt(spreadSum / weightSum) : 0;
  const weights = new Float32Array(total);
  for (let index = 0; index < total; index += 1) {
    if (!members[index]) continue;
    weights[index] = useFallback
      ? (grid.allCount[index] ?? 0)
      : (grid.goodCount[index] ?? 0);
  }
  const { box, weight: mainWeight } = largestConnectedComponent(
    grid,
    members,
    weights,
  );
  const bounds =
    preferredBounds && preferredBounds.width > 0
      ? preferredBounds
      : boundsFromBox(grid, box);
  const mainCount = box.count;
  const connectedness = count > 0 ? mainCount / count : 0;
  return {
    L: meanL,
    a: meanA,
    b: meanB,
    sampleCount: Math.round(uniformWeight),
    glareFraction: !useFallback && allTotal > 0 ? clippedTotal / allTotal : 0,
    spread,
    coverage: count / total,
    mask: members,
    bounds,
    connectedness,
  };
}

function seedRegion(
  grid: AnalysisGrid,
  seedPoint: ColorPoint,
): {
  members: Uint8Array;
  seed: FamilyCandidate;
  bounds: ColorRegion;
  sampleCount: number;
  glareFraction: number;
  spread: number;
  coverage: number;
  connectedness: number;
  blendL: number;
  blendA: number;
  blendB: number;
} | null {
  const { width, height } = grid;
  const total = width * height;
  const sx = clamp(Math.floor(clampUnit(seedPoint.x) * width), 0, width - 1);
  const sy = clamp(Math.floor(clampUnit(seedPoint.y) * height), 0, height - 1);
  let seedIndex = -1;
  const seedCellUsable = (index: number) =>
    Boolean(grid.usable[index]) &&
    ((grid.goodCount[index] ?? 0) > 0 || (grid.glare[index] ?? 0) > 0.75);
  if (seedCellUsable(sy * width + sx)) {
    seedIndex = sy * width + sx;
  } else {
    // Search outward for the nearest usable cell, preferring textured pixels.
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let gy = 0; gy < height; gy += 1) {
      for (let gx = 0; gx < width; gx += 1) {
        const index = gy * width + gx;
        if (!grid.usable[index]) continue;
        const d = Math.hypot(gx - sx, gy - sy);
        if (d < bestDistance) {
          bestDistance = d;
          seedIndex = index;
        }
      }
    }
  }
  if (seedIndex < 0) return null;
  const seedGX = seedIndex % width;
  const seedGY = Math.floor(seedIndex / width);
  const seedL = grid.L[seedIndex] ?? 0;
  const seedA = grid.a[seedIndex] ?? 0;
  const seedB = grid.b[seedIndex] ?? 0;
  const seedChroma = grid.chroma[seedIndex] ?? 0;
  const seedColored = seedChroma >= AUTO_CHROMA_SPLIT;
  const seedGlare = grid.glare[seedIndex] ?? 0;
  const seedGood = grid.goodCount[seedIndex] ?? 0;
  const allowClipped = seedGood === 0 || seedGlare > 0.75;
  const seedTexture = grid.texture[seedIndex] ?? 0;
  const seedTextureGate =
    !seedColored && seedTexture > 0.18 ? Math.max(0.08, seedTexture * 0.45) : 0;

  // Measure local shade variation around the seed. Flat matte strips vary
  // little and keep a tight tolerance that stops at paper gaps, while glossy
  // wound hanks vary across sheen and creases and earn a wider tolerance.
  let localSpread = 0;
  let localStep = 0;
  {
    const localDistances: number[] = [];
    const localSteps: number[] = [];
    const metric = (from: number, to: number): number => {
      const dL = (grid.L[from] ?? 0) - (grid.L[to] ?? 0);
      const da = (grid.a[from] ?? 0) - (grid.a[to] ?? 0);
      const db = (grid.b[from] ?? 0) - (grid.b[to] ?? 0);
      return seedColored
        ? Math.hypot(da, db, Math.min(Math.abs(dL), 0.35) * 0.65)
        : Math.hypot(da, db, dL * 0.75);
    };
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const nx = seedGX + dx;
        const ny = seedGY + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const index = ny * width + nx;
        if (!grid.usable[index]) continue;
        const cellChroma = grid.chroma[index] ?? 0;
        if (seedColored !== cellChroma >= AUTO_CHROMA_SPLIT) continue;
        localDistances.push(metric(seedIndex, index));
        for (const [ex, ey] of [
          [1, 0],
          [0, 1],
        ] as const) {
          const tx = nx + ex;
          const ty = ny + ey;
          if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
          const target = ty * width + tx;
          if (!grid.usable[target]) continue;
          if (seedColored !== (grid.chroma[target] ?? 0) >= AUTO_CHROMA_SPLIT) {
            continue;
          }
          localSteps.push(metric(index, target));
        }
      }
    }
    localDistances.sort((first, second) => first - second);
    localSteps.sort((first, second) => first - second);
    if (localDistances.length > 0) {
      localSpread =
        localDistances[
          Math.min(
            localDistances.length - 1,
            Math.floor(localDistances.length * 0.75),
          )
        ] ?? 0;
    }
    if (localSteps.length > 0) {
      localStep =
        localSteps[
          Math.min(localSteps.length - 1, Math.floor(localSteps.length * 0.75))
        ] ?? 0;
    }
  }
  const glossySeed = localStep >= 0.03;
  const seedChromaFloor = seedColored
    ? Math.max(AUTO_CHROMA_SPLIT, seedChroma * (glossySeed ? 0.3 : 0.65))
    : 0;
  // Refine the seed color with immediate neighbours that already match, so a
  // single noisy cell never anchors the strip.
  let refL = seedL;
  let refA = seedA;
  let refB = seedB;
  let refWeight = 1;
  for (const [dx, dy] of [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ] as const) {
    const nx = seedGX + dx;
    const ny = seedGY + dy;
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
    const index = ny * width + nx;
    if (!grid.usable[index]) continue;
    if (!allowClipped && (grid.goodCount[index] ?? 0) <= 0) continue;
    const cellChroma = grid.chroma[index] ?? 0;
    if (seedColored !== cellChroma >= AUTO_CHROMA_SPLIT) continue;
    if (seedColored && cellChroma < seedChromaFloor) continue;
    if ((grid.texture[index] ?? 0) < seedTextureGate) continue;
    const dL = (grid.L[index] ?? 0) - seedL;
    const da = (grid.a[index] ?? 0) - seedA;
    const db = (grid.b[index] ?? 0) - seedB;
    const distance = seedColored
      ? Math.hypot(da, db, Math.min(Math.abs(dL), 0.35) * 0.65)
      : Math.hypot(da, db, dL * 0.75);
    if (distance > 0.06) continue;
    refL += grid.L[index] ?? 0;
    refA += grid.a[index] ?? 0;
    refB += grid.b[index] ?? 0;
    refWeight += 1;
  }
  const seed: FamilyCandidate = {
    L: refL / refWeight,
    a: refA / refWeight,
    b: refB / refWeight,
    chroma: Math.hypot(refA / refWeight, refB / refWeight),
    colored: seedColored,
  };
  const radius = seedColored
    ? glossySeed
      ? clamp(0.09 + localSpread * 1.5, 0.09, 0.18)
      : clamp(0.05 + localSpread * 1.5, 0.05, 0.09)
    : glossySeed
      ? clamp(0.07 + localSpread * 1.2, 0.07, 0.14)
      : 0.06;
  const stepLimit = seedColored ? (glossySeed ? 0.055 : 0.05) : 0.07;
  const stepDistance = (from: number, to: number): number => {
    const dL = (grid.L[from] ?? 0) - (grid.L[to] ?? 0);
    const da = (grid.a[from] ?? 0) - (grid.a[to] ?? 0);
    const db = (grid.b[from] ?? 0) - (grid.b[to] ?? 0);
    return seedColored
      ? Math.hypot(da, db, Math.min(Math.abs(dL), 0.35) * 0.65)
      : Math.hypot(da, db, dL * 0.75);
  };

  const members = new Uint8Array(total);
  const matches = (index: number): boolean => {
    if (!grid.usable[index]) return false;
    if (!allowClipped && (grid.goodCount[index] ?? 0) <= 0) return false;
    if (
      !allowClipped &&
      ((grid.glare[index] ?? 0) > 0.9 || (grid.dead[index] ?? 0) > 0.9)
    ) {
      return false;
    }
    const cellChroma = grid.chroma[index] ?? 0;
    if (seedColored !== cellChroma >= AUTO_CHROMA_SPLIT) return false;
    if (seedColored && cellChroma < seedChromaFloor) return false;
    if ((grid.texture[index] ?? 0) < seedTextureGate) return false;
    const cellL = grid.L[index] ?? 0;
    const da = (grid.a[index] ?? 0) - seed.a;
    const db = (grid.b[index] ?? 0) - seed.b;
    const dL = cellL - seed.L;
    const distance = seedColored
      ? Math.hypot(da, db, Math.min(Math.abs(dL), 0.35) * 0.65)
      : Math.hypot(da, db, dL * 0.75);
    return distance <= radius;
  };
  if (!matches(seedIndex)) return null;

  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  queue[tail] = seedIndex;
  tail += 1;
  members[seedIndex] = 1;
  while (head < tail) {
    const index = queue[head] ?? 0;
    head += 1;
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
      if (members[next]) continue;
      if (stepDistance(index, next) > stepLimit) continue;
      if (!matches(next)) continue;
      members[next] = 1;
      queue[tail] = next;
      tail += 1;
    }
  }
  const blend = blendSelectedCells(grid, members);
  return {
    members,
    seed,
    bounds: blend.bounds,
    sampleCount: blend.sampleCount,
    glareFraction: blend.glareFraction,
    spread: blend.spread,
    coverage: blend.coverage,
    connectedness: blend.connectedness,
    blendL: blend.L,
    blendA: blend.a,
    blendB: blend.b,
  };
}

/**
 * Smart automatic repeating-color yarn detector.
 *
 * Whole-photo mode (no `seedPoint`) downsamples to a fast analysis grid,
 * scores repeating OKLab color families by mass, texture, compactness and
 * border position, trims only clipped glare, dead black holes and pixels
 * outside the winning yarn family, then blends every surviving yarn cell.
 * A `seedPoint` switches to tap-to-switch strip mode, growing across the
 * connected yarn strip around that tap and stopping at paper gaps or
 * differently colored strips. Returns a compact preview mask and normalized
 * bounds of the main detected region.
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
    return emptyAutoReading(options.seedPoint ? "seed" : "auto");
  }
  const mode = options.seedPoint ? "seed" : "auto";
  const requestedGrid = Number.isFinite(options.maxGridSize)
    ? Math.round(options.maxGridSize ?? AUTO_MAX_GRID)
    : AUTO_MAX_GRID;
  const maxGridSize = clamp(requestedGrid, 24, 160);
  const gain = sanitizeGain(options.whiteBalanceGain);
  const grid = buildAnalysisGrid(
    { width, height, data: imageData.data },
    maxGridSize,
    gain,
  );

  if (mode === "seed" && options.seedPoint) {
    const seeded = seedRegion(grid, options.seedPoint);
    if (!seeded || seeded.sampleCount <= 0) return emptyAutoReading("seed");
    const finalLab: Oklab = {
      L: seeded.blendL,
      a: seeded.blendA,
      b: seeded.blendB,
    };
    const hex = oklabToHex(finalLab);
    const chroma = Math.hypot(finalLab.a, finalLab.b);
    let quality: YarnColorQuality = "good";
    if (finalLab.L < AUTO_DARK_LIGHTNESS) quality = "dark";
    else if (
      seeded.glareFraction >=
      (chroma >= AUTO_CHROMA_SPLIT
        ? AUTO_GLARE_FRACTION_COLORED
        : AUTO_GLARE_FRACTION_NEUTRAL)
    ) {
      quality = "glare";
    }
    const tightness = 1 / (1 + seeded.spread * 10);
    let confidence = clamp(
      seeded.coverage * 2.2 * 0.35 +
        tightness * 0.35 +
        seeded.connectedness * 0.2 -
        seeded.glareFraction * 0.5,
      0,
      1,
    );
    if (quality === "dark") confidence *= 0.75;
    return {
      hex,
      quality,
      hint: HINTS[quality],
      confidence,
      sampleCount: seeded.sampleCount,
      glareFraction: seeded.glareFraction,
      spread: seeded.spread,
      mask: {
        width: grid.width,
        height: grid.height,
        cells: seeded.members,
      },
      bounds: seeded.bounds,
      coverage: seeded.coverage,
      mode: "seed",
    };
  }

  const candidates = findFamilyCandidates(grid);
  const results: FamilyResult[] = [];
  for (const candidate of candidates) {
    const result = evaluateFamily(grid, candidate);
    if (result.memberCount <= 0) continue;
    results.push(result);
  }
  // When the photo holds a vivid, textured yarn region, neutral regions are
  // almost always paper margins or room background.
  let totalGridWeight = 0;
  for (let index = 0; index < grid.width * grid.height; index += 1) {
    if (grid.usable[index]) totalGridWeight += grid.baseWeight[index] ?? 0;
  }
  let strongColoredWeight = 0;
  for (const result of results) {
    strongColoredWeight = Math.max(
      strongColoredWeight,
      result.strongColoredWeight,
    );
  }
  const hasColoredYarn =
    totalGridWeight > 0 && strongColoredWeight >= totalGridWeight * 0.004;
  const neutralDiscount = hasColoredYarn ? 0.15 : 1;
  let winner: FamilyResult | null = null;
  for (const result of results) {
    if (!result.candidate.colored) result.score *= neutralDiscount;
    if (!winner || result.score > winner.score) winner = result;
  }
  if (!winner) return emptyAutoReading("auto");
  const blend = blendSelectedCells(grid, winner.members, winner.mainBounds);
  if (blend.sampleCount <= 0) return emptyAutoReading("auto");
  const finalLab: Oklab = { L: blend.L, a: blend.a, b: blend.b };
  const hex = oklabToHex(finalLab);
  const chroma = Math.hypot(finalLab.a, finalLab.b);

  const totalBaseWeight = (() => {
    let sum = 0;
    const total = grid.width * grid.height;
    for (let index = 0; index < total; index += 1) {
      if (grid.usable[index]) sum += grid.baseWeight[index] ?? 0;
    }
    return sum;
  })();
  const dominance = totalBaseWeight > 0 ? winner.mass / totalBaseWeight : 0;

  let second: FamilyResult | null = null;
  for (const result of results) {
    if (result === winner) continue;
    const separation = Math.hypot(
      result.meanL - winner.meanL,
      result.meanA - winner.meanA,
      result.meanB - winner.meanB,
    );
    if (separation < 0.06) continue;
    if (!second || result.score > second.score) second = result;
  }
  const mixed = second !== null && second.score >= winner.score * 0.42;

  let quality: YarnColorQuality = "good";
  if (finalLab.L < AUTO_DARK_LIGHTNESS) quality = "dark";
  else if (mixed) quality = "mixed";
  else if (
    blend.glareFraction >=
    (chroma >= AUTO_CHROMA_SPLIT
      ? AUTO_GLARE_FRACTION_COLORED
      : AUTO_GLARE_FRACTION_NEUTRAL)
  ) {
    quality = "glare";
  }
  const tightness = 1 / (1 + blend.spread * 8);
  let confidence = clamp(
    dominance * 0.45 +
      tightness * 0.25 +
      winner.meanTexture * 0.18 +
      winner.connectedness * 0.12 -
      blend.glareFraction * 0.4,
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
    sampleCount: blend.sampleCount,
    glareFraction: blend.glareFraction,
    spread: blend.spread,
    mask: {
      width: grid.width,
      height: grid.height,
      cells: winner.members,
    },
    bounds: blend.bounds,
    coverage: blend.coverage,
    mode: "auto",
  };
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
    richness: value(adjust?.richness, YARN_COLOR_ADJUST_LIMITS.richness),
    warmth: value(adjust?.warmth, YARN_COLOR_ADJUST_LIMITS.warmth),
  };
}

/**
 * Non-destructive OKLab shade adjustment for a scanned yarn color.
 * All-zero adjustment returns `baseHex` unchanged. Lightness, richness and
 * warmth are clamped, neutrals never gain neon chroma, and the result is
 * always a lowercase `#rrggbb` sRGB color.
 */
export function adjustYarnColor(
  baseHex: string,
  adjust?: Partial<YarnColorAdjust> | null,
): string {
  const safe = sanitizeAdjust(adjust);
  if (safe.lightness === 0 && safe.richness === 0 && safe.warmth === 0) {
    return baseHex;
  }
  const lab = hexToOklab(baseHex);
  const chroma = Math.hypot(lab.a, lab.b);
  const chromaScale = 1 + safe.richness * 2.2;
  const nextChroma = Math.min(0.4, Math.max(0, chroma * chromaScale));
  const ratio = chroma > 1e-5 ? nextChroma / chroma : 0;
  const next: Oklab = {
    L: clamp(lab.L + safe.lightness, 0, 1),
    a: lab.a * ratio + safe.warmth * 0.05,
    b: lab.b * ratio + safe.warmth * 0.3,
  };
  return oklabToHex(next);
}
