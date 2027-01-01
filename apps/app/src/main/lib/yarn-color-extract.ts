/**
 * Reads the color of one yarn from a camera frame or a photo, on the device.
 * The image becomes a small grid of cells in OKLab. Cells of one color that
 * touch form regions, the region that looks most like wound yarn wins, and its
 * lit strands give the color. Paper or other neutral surfaces beside the yarn
 * take a warm or cool light out first.
 */

/** The fields of ImageData the reader uses. */
export type RgbaImage = Pick<ImageData, "data" | "width" | "height">;

type Rgb = { r: number; g: number; b: number };
type Oklab = { L: number; a: number; b: number };
type Quality = "good" | "glare" | "mixed" | "dark";

export type YarnMask = {
  width: number;
  height: number;
  /** Row-major grid cells, 1 where the yarn sits. */
  cells: Uint8Array;
};

export type YarnColorReading = {
  /** Lowercase `#rrggbb`. */
  hex: string;
  quality: Quality;
  hint: string;
  mask: YarnMask;
};

/** Furthest the shade slider moves OKLab lightness either way. */
export const SHADE_LIMIT = 0.2;

const GRID_SIZE = 128;
const KMEANS_SEED = 0x9e3779b9;
const GLARE_RAW_MIN = 242;
const DEAD_RAW_MAX = 12;
const COLORED_CHROMA = 0.035;
const TEXTURE_FLOOR = 0.005;
const TEXTURE_FULL = 0.035;
const TEXTURE_MIN = 0.15;
const WHITE_MAX_CHROMA = 0.05;

const HINTS: Record<Quality, string> = {
  good: "Good reading",
  glare: "Lots of shine. Move away from the light or tilt the phone.",
  mixed: "Mixed colors. Aim at one yarn strip, away from edges.",
  dark: "Low light. Move to a brighter spot or turn on the torch.",
};

function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** sRGB transfer function, input and output in 0..1. */
export function srgbToLinear(value: number): number {
  return value <= 0.04045
    ? value / 12.92
    : Math.pow((value + 0.055) / 1.055, 2.4);
}

/** Inverse sRGB transfer function, clamped to 0..1. */
export function linearToSrgb(channel: number): number {
  const value = clampUnit(channel);
  return value <= 0.0031308
    ? value * 12.92
    : 1.055 * Math.pow(value, 1 / 2.4) - 0.055;
}

/** Linear sRGB to OKLab (Björn Ottosson's matrix constants). */
function linearRgbToOklab({ r, g, b }: Rgb): Oklab {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

/** OKLab to lowercase `#rrggbb`, clamped into sRGB. */
export function oklabToHex({ L, a, b }: Oklab): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const channels = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const hex = (channel: number) =>
    Math.round(linearToSrgb(channel) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${channels.map(hex).join("")}`;
}

/** Reads `#rrggbb`. */
export function hexToOklab(hex: string): Oklab {
  const value = Number.parseInt(hex.slice(1), 16);
  return linearRgbToOklab({
    r: srgbToLinear(((value >> 16) & 255) / 255),
    g: srgbToLinear(((value >> 8) & 255) / 255),
    b: srgbToLinear((value & 255) / 255),
  });
}

function distance(first: Oklab, second: Oklab): number {
  const L = first.L - second.L;
  const a = first.a - second.a;
  const b = first.b - second.b;
  return Math.sqrt(L * L + a * a + b * b);
}

const LINEAR_BYTE = Float32Array.from({ length: 256 }, (_, byte) =>
  srgbToLinear(byte / 255),
);

/**
 * The cells of an image, row by row. A live frame has 14,400 of them and is
 * read five times a second, so each figure is a flat list of numbers and a cell
 * is its place in them.
 */
function emptyGrid(width: number, height: number) {
  const size = width * height;
  const figures = () => new Float64Array(size);
  return {
    width,
    height,
    size,
    /** The color of the strands in linear sRGB. */
    red: figures(),
    green: figures(),
    blue: figures(),
    /** The same color in OKLab, under the current light fix. */
    L: figures(),
    a: figures(),
    b: figures(),
    chroma: figures(),
    /** Pixels averaged into the color. */
    pixels: figures(),
    /** Share of sampled pixels blown out to white, and lost in black. */
    glare: figures(),
    dead: figures(),
    /** Mean lightness and its spread inside the cell. */
    light: figures(),
    lightSpread: figures(),
    /** 0 for a flat surface, 1 for clear strands. */
    texture: figures(),
    /** Less at the frame, in glare and in black. */
    weight: figures(),
    /** Strands show somewhere, so flat cells are background. */
    textured: false,
  };
}
type Grid = ReturnType<typeof emptyGrid>;

/** Up to three evenly spaced pixels of one grid step. */
function samplePoints(step: number, steps: number, size: number): number[] {
  const start = Math.floor((step * size) / steps);
  const length = Math.floor(((step + 1) * size) / steps) - start;
  const count = Math.min(length, 3);
  return Array.from(
    { length: count },
    (_, point) => start + Math.floor(((point + 0.5) * length) / count),
  );
}

/** The sampled pixels of one cell, darkest first. Reused for every cell. */
const sampleLight = new Float64Array(9);
const sampleOffset = new Int32Array(9);

function readCell(
  grid: Grid,
  cell: number,
  { data, width }: RgbaImage,
  columns: readonly number[],
  rows: readonly number[],
): void {
  let count = 0;
  let glare = 0;
  let dead = 0;
  let sum = 0;
  let squares = 0;
  for (const y of rows) {
    for (const x of columns) {
      const offset = (y * width + x) * 4;
      const red = data[offset] ?? 0;
      const green = data[offset + 1] ?? 0;
      const blue = data[offset + 2] ?? 0;
      const light = Math.cbrt(
        0.2126 * (LINEAR_BYTE[red] ?? 0) +
          0.7152 * (LINEAR_BYTE[green] ?? 0) +
          0.0722 * (LINEAR_BYTE[blue] ?? 0),
      );
      sum += light;
      squares += light * light;
      if (Math.min(red, green, blue) >= GLARE_RAW_MIN) glare += 1;
      else if (Math.max(red, green, blue) <= DEAD_RAW_MAX) dead += 1;
      let place = count;
      while (place > 0 && (sampleLight[place - 1] ?? 0) > light) {
        sampleLight[place] = sampleLight[place - 1] ?? 0;
        sampleOffset[place] = sampleOffset[place - 1] ?? 0;
        place -= 1;
      }
      sampleLight[place] = light;
      sampleOffset[place] = offset;
      count += 1;
    }
  }
  // Keep the samples around the middle lightness: the lit side of a strand,
  // without its sheen and without the dark gap between strands.
  const from = count <= 2 ? 0 : Math.floor(count * 0.45);
  const to = count <= 2 ? count : Math.ceil(count * 0.65);
  const kept = to - from;
  let red = 0;
  let green = 0;
  let blue = 0;
  for (let index = from; index < to; index += 1) {
    const offset = sampleOffset[index] ?? 0;
    red += (LINEAR_BYTE[data[offset] ?? 0] ?? 0) / kept;
    green += (LINEAR_BYTE[data[offset + 1] ?? 0] ?? 0) / kept;
    blue += (LINEAR_BYTE[data[offset + 2] ?? 0] ?? 0) / kept;
  }
  const light = sum / count;
  grid.red[cell] = red;
  grid.green[cell] = green;
  grid.blue[cell] = blue;
  grid.pixels[cell] = kept;
  grid.glare[cell] = glare / count;
  grid.dead[cell] = dead / count;
  grid.light[cell] = light;
  grid.lightSpread[cell] = Math.sqrt(
    Math.max(0, squares / count - light * light),
  );
}

/** Sets every cell's OKLab color, with the light taken out where known. */
function setColors(grid: Grid, gain: Rgb): void {
  for (let cell = 0; cell < grid.size; cell += 1) {
    const { L, a, b } = linearRgbToOklab({
      r: clampUnit((grid.red[cell] ?? 0) * gain.r),
      g: clampUnit((grid.green[cell] ?? 0) * gain.g),
      b: clampUnit((grid.blue[cell] ?? 0) * gain.b),
    });
    grid.L[cell] = L;
    grid.a[cell] = a;
    grid.b[cell] = b;
    grid.chroma[cell] = Math.hypot(a, b);
  }
}

/** The cells left, right, above and below; -1 where the image ends. */
const near = new Int32Array(4);
function findNear({ width, size }: Grid, cell: number): void {
  const x = cell % width;
  near[0] = x > 0 ? cell - 1 : -1;
  near[1] = x < width - 1 ? cell + 1 : -1;
  near[2] = cell - width;
  near[3] = cell + width < size ? cell + width : -1;
}

function textureOf(grid: Grid, cell: number): number {
  findNear(grid, cell);
  const light = grid.light[cell] ?? 0;
  let sum = 0;
  let largest = 0;
  let count = 0;
  for (const next of near) {
    if (next < 0) continue;
    const step = Math.abs(light - (grid.light[next] ?? 0));
    sum += step;
    largest = Math.max(largest, step);
    count += 1;
  }
  // Without its largest step, the flat edge between two colors is not texture.
  const ripple = (sum - largest) / Math.max(1, count - 1);
  return clampUnit(
    (Math.max(grid.lightSpread[cell] ?? 0, ripple * 0.9) - TEXTURE_FLOOR) /
      (TEXTURE_FULL - TEXTURE_FLOOR),
  );
}

function buildGrid(image: RgbaImage): Grid {
  const scale = Math.min(1, GRID_SIZE / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const grid = emptyGrid(width, height);
  const columns = Array.from({ length: width }, (_, x) =>
    samplePoints(x, width, image.width),
  );
  for (let y = 0; y < height; y += 1) {
    const rows = samplePoints(y, height, image.height);
    columns.forEach((points, x) => {
      const cell = y * width + x;
      readCell(grid, cell, image, points, rows);
      const nx = (x + 0.5) / width;
      const ny = (y + 0.5) / height;
      const edge = Math.min(nx, 1 - nx, ny, 1 - ny);
      grid.weight[cell] =
        (0.6 + 0.4 * clampUnit(edge / 0.12)) *
        (1 - 0.5 * (grid.glare[cell] ?? 0)) *
        (1 - 0.5 * (grid.dead[cell] ?? 0));
    });
  }
  setColors(grid, { r: 1, g: 1, b: 1 });
  let strands = 0;
  for (let cell = 0; cell < grid.size; cell += 1) {
    const texture = textureOf(grid, cell);
    grid.texture[cell] = texture;
    if (texture >= TEXTURE_MIN) strands += 1;
  }
  grid.textured = strands >= Math.max(4, Math.round(grid.size * 0.04));
  return grid;
}

/** The cells that pass a test, in order. */
function cellsWhere(grid: Grid, test: (cell: number) => boolean): number[] {
  const cells: number[] = [];
  for (let cell = 0; cell < grid.size; cell += 1)
    if (test(cell)) cells.push(cell);
  return cells;
}

/** Cells and how much each one counts. */
type Group = { cells: number[]; weights: number[] };

const totalOf = (weights: readonly number[]): number =>
  weights.reduce((sum, weight) => sum + weight, 0);

function meanColor(grid: Grid, { cells, weights }: Group): Oklab {
  const total = totalOf(weights);
  let L = 0;
  let a = 0;
  let b = 0;
  cells.forEach((cell, index) => {
    const weight = weights[index] ?? 0;
    L += ((grid.L[cell] ?? 0) * weight) / total;
    a += ((grid.a[cell] ?? 0) * weight) / total;
    b += ((grid.b[cell] ?? 0) * weight) / total;
  });
  return { L, a, b };
}

/** A seeded generator, so one photo always gives one color. */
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

/** How far a cell is from a color. */
function cellDistance(grid: Grid, cell: number, color: Oklab): number {
  const L = (grid.L[cell] ?? 0) - color.L;
  const a = (grid.a[cell] ?? 0) - color.a;
  const b = (grid.b[cell] ?? 0) - color.b;
  return Math.sqrt(L * L + a * a + b * b);
}

function nearestIndex(
  grid: Grid,
  cell: number,
  centers: readonly Oklab[],
): number {
  const ownL = grid.L[cell] ?? 0;
  const ownA = grid.a[cell] ?? 0;
  const ownB = grid.b[cell] ?? 0;
  let nearest = 0;
  let shortest = Infinity;
  let index = 0;
  for (const center of centers) {
    const L = ownL - center.L;
    const a = ownA - center.a;
    const b = ownB - center.b;
    // The square orders them the same way.
    const length = L * L + a * a + b * b;
    if (length < shortest) {
      shortest = length;
      nearest = index;
    }
    index += 1;
  }
  return nearest;
}

/** Weighted k-means over the cells' colors, seeded far apart. */
function groupColors(
  grid: Grid,
  { cells, weights }: Group,
  count: number,
  seed: number,
): (Group & { center: Oklab })[] {
  const random = mulberry32(seed);
  let centers: Oklab[] = [];
  const scores = [...weights];
  const gaps = new Float64Array(cells.length).fill(Infinity);
  while (centers.length < Math.min(count, cells.length)) {
    let target = random() * totalOf(scores);
    const picked = cells.at(
      scores.findIndex((score) => (target -= score) <= 0),
    );
    if (picked === undefined) break;
    const center = {
      L: grid.L[picked] ?? 0,
      a: grid.a[picked] ?? 0,
      b: grid.b[picked] ?? 0,
    };
    centers.push(center);
    cells.forEach((cell, index) => {
      const gap = Math.min(gaps[index] ?? 0, cellDistance(grid, cell, center));
      gaps[index] = gap;
      scores[index] = (weights[index] ?? 0) * gap * gap;
    });
  }
  for (let round = 0; round < 12; round += 1) {
    const sums = centers.map(() => ({ L: 0, a: 0, b: 0, weight: 0 }));
    cells.forEach((cell, index) => {
      const sum = sums[nearestIndex(grid, cell, centers)];
      if (!sum) return;
      const weight = weights[index] ?? 0;
      sum.L += (grid.L[cell] ?? 0) * weight;
      sum.a += (grid.a[cell] ?? 0) * weight;
      sum.b += (grid.b[cell] ?? 0) * weight;
      sum.weight += weight;
    });
    const before = centers;
    centers = sums.map(({ L, a, b, weight }, index) =>
      weight > 0
        ? { L: L / weight, a: a / weight, b: b / weight }
        : (before[index] ?? { L, a, b }),
    );
    if (
      centers.every(
        (center, index) => distance(center, before[index] ?? center) < 1e-4,
      )
    )
      break;
  }
  const groups = centers.map((center) => ({
    center,
    cells: [] as number[],
    weights: [] as number[],
  }));
  cells.forEach((cell, index) => {
    const group = groups[nearestIndex(grid, cell, centers)];
    group?.cells.push(cell);
    group?.weights.push(weights[index] ?? 0);
  });
  return groups;
}

/** Splits cells into the parts that touch each other. */
function connectedParts(grid: Grid, cells: readonly number[]): number[][] {
  const waiting = new Uint8Array(grid.size);
  for (const cell of cells) waiting[cell] = 1;
  const parts: number[][] = [];
  for (const start of cells) {
    if (!waiting[start]) continue;
    waiting[start] = 0;
    const part = [start];
    for (const cell of part) {
      findNear(grid, cell);
      for (const next of near) {
        if (next < 0 || !waiting[next]) continue;
        waiting[next] = 0;
        part.push(next);
      }
    }
    parts.push(part);
  }
  return parts;
}

/** The cells that could be the same yarn as a color, in light or in shade. */
function colorFamily(grid: Grid, color: Oklab): number[] {
  const chroma = Math.hypot(color.a, color.b);
  return cellsWhere(grid, (cell) => {
    const own = grid.chroma[cell] ?? 0;
    const lightness = Math.abs((grid.L[cell] ?? 0) - color.L);
    if (chroma < 0.02) return own <= 0.025 && lightness <= 0.25;
    const along = (grid.a[cell] ?? 0) * color.a + (grid.b[cell] ?? 0) * color.b;
    return (
      own >= Math.max(0.012, chroma * 0.2) &&
      lightness <= 0.3 &&
      along >= 0.97 * own * chroma
    );
  });
}

type Region = {
  cells: number[];
  color: Oklab;
  texture: number;
  centerX: number;
  score: number;
};

function isOnFrame({ width, height }: Grid, cell: number): boolean {
  const x = cell % width;
  return (
    x === 0 || x === width - 1 || cell < width || cell >= width * (height - 1)
  );
}

/** Scores a region: large, full of strands, compact and clear of the frame. */
function measureRegion(grid: Grid, cells: number[]): Region {
  let minX = Infinity;
  let maxX = 0;
  let minY = Infinity;
  let maxY = 0;
  let weight = 0;
  let texture = 0;
  let onFrame = 0;
  const weights = cells.map((cell) => grid.weight[cell] ?? 0);
  cells.forEach((cell, index) => {
    const x = cell % grid.width;
    const y = (cell - x) / grid.width;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
    const own = weights[index] ?? 0;
    weight += own;
    texture += own * (grid.texture[cell] ?? 0);
    if (isOnFrame(grid, cell)) onFrame += 1;
  });
  texture /= weight;
  const fill = cells.length / ((maxX - minX + 1) * (maxY - minY + 1));
  return {
    cells,
    color: meanColor(grid, { cells, weights }),
    texture,
    centerX: (minX + maxX) / 2,
    score:
      (weight *
        (grid.textured ? 0.05 + 0.95 * Math.pow(texture, 1.1) : 1) *
        (0.65 + 0.35 * fill)) /
      (1 + (onFrame / cells.length) * 10),
  };
}

function findRegions(grid: Grid): Region[] {
  const { textured, texture, weight } = grid;
  const cells = cellsWhere(
    grid,
    (cell) => !textured || (texture[cell] ?? 0) >= TEXTURE_MIN,
  );
  const weights = cells.map(
    (cell) =>
      (weight[cell] ?? 0) * (textured ? 0.3 + 0.7 * (texture[cell] ?? 0) : 1),
  );
  const colors: Oklab[] = [];
  for (const { center } of groupColors(
    grid,
    { cells, weights },
    5,
    KMEANS_SEED,
  )) {
    if (!colors.some((color) => distance(center, color) < 0.02))
      colors.push(center);
  }
  return colors
    .flatMap((color) => connectedParts(grid, colorFamily(grid, color)))
    .map((part) => measureRegion(grid, part))
    .sort(
      (first, second) =>
        second.score - first.score || first.centerX - second.centerX,
    );
}

/** Another color that covers nearly as much as the winning one. */
function hasRival(
  grid: Grid,
  winner: Region,
  others: readonly Region[],
): boolean {
  const won = new Uint8Array(grid.size);
  for (const cell of winner.cells) won[cell] = 1;
  const rival = others.find(
    ({ cells, color }) =>
      distance(color, winner.color) >= 0.08 &&
      cells.reduce((sum, cell) => sum + (won[cell] ?? 0), 0) <=
        cells.length * 0.2,
  );
  return rival !== undefined && rival.score >= winner.score * 0.45;
}

const isReadable = (grid: Grid, cell: number): boolean =>
  (grid.glare[cell] ?? 0) < 1 && (grid.dead[cell] ?? 0) < 1;

/** The main color of a region, with odd strands and reflections left out. */
function bodyColor(grid: Grid, cells: number[]): Oklab {
  const readable = cells.some((cell) => isReadable(grid, cell));
  const weights = cells.map(
    (cell) =>
      (grid.pixels[cell] ?? 0) *
      (grid.textured ? 0.05 + (grid.texture[cell] ?? 0) : 1) *
      (readable
        ? (1 - 0.35 * (grid.glare[cell] ?? 0)) *
          (1 - 0.35 * (grid.dead[cell] ?? 0))
        : 1),
  );
  if (cells.length <= 3) return meanColor(grid, { cells, weights });
  const groups = groupColors(
    grid,
    { cells, weights },
    3,
    KMEANS_SEED ^ 0x51ed270b,
  );
  const main = groups.reduce((best, group) =>
    totalOf(group.weights) > totalOf(best.weights) ? group : best,
  );
  const variance =
    main.cells.reduce(
      (sum, cell, index) =>
        sum +
        (main.weights[index] ?? 0) * cellDistance(grid, cell, main.center) ** 2,
      0,
    ) / totalOf(main.weights);
  const reach = Math.max(0.06, Math.sqrt(variance) * 3);
  const body = groups.filter(
    (group) => distance(group.center, main.center) <= reach,
  );
  return meanColor(grid, {
    cells: body.flatMap((group) => group.cells),
    weights: body.flatMap((group) => group.weights),
  });
}

/** The cells to show as yarn: the region in its color, with holes filled. */
function yarnMask(grid: Grid, region: Region, color: Oklab): Uint8Array {
  const gate = grid.textured ? Math.max(0.05, region.texture * 0.25) : 0;
  const parts = connectedParts(
    grid,
    region.cells.filter(
      (cell) =>
        (grid.texture[cell] ?? 0) >= gate &&
        cellDistance(grid, cell, color) <= 0.12,
    ),
  );
  const largest = Math.max(0, ...parts.map((part) => part.length));
  const yarn = new Uint8Array(grid.size);
  const mark = (cells: readonly number[]) => {
    for (const cell of cells) yarn[cell] = 1;
  };
  if (parts.length === 0) mark(region.cells);
  for (const part of parts) if (part.length >= largest * 0.25) mark(part);
  for (const gap of connectedParts(
    grid,
    cellsWhere(grid, (cell) => !yarn[cell]),
  ))
    if (!gap.some((cell) => isOnFrame(grid, cell))) mark(gap);
  return yarn;
}

/** The value below which the given share of values lies. */
function quantile(values: readonly number[], share: number): number {
  const sorted = Float64Array.from(values).sort();
  return sorted[Math.ceil(sorted.length * share) - 1] ?? 0;
}

/** Share of the yarn lost to blown-out pixels, and half of its pale sheen. */
function glareShare(grid: Grid, yarn: Uint8Array, colored: boolean): number {
  const cells = cellsWhere(grid, (cell) => yarn[cell] === 1);
  if (!cells.some((cell) => isReadable(grid, cell))) return 0;
  const bright = quantile(
    cells.map((cell) => grid.L[cell] ?? 0),
    0.85,
  );
  const pale =
    0.85 *
    quantile(
      cells.map((cell) => grid.chroma[cell] ?? 0),
      0.5,
    );
  let total = 0;
  let lost = 0;
  for (const cell of cells) {
    const pixels = grid.pixels[cell] ?? 0;
    total += pixels;
    lost += pixels * (grid.glare[cell] ?? 0);
    if (
      colored &&
      (grid.L[cell] ?? 0) > bright &&
      (grid.chroma[cell] ?? 0) < pale
    )
      lost += pixels * 0.5;
  }
  return lost / total;
}

/**
 * Per-channel gains that turn the neutral surfaces around the yarn neutral, or
 * nothing when there are too few of them or the light is already neutral.
 */
function lightGain(grid: Grid, yarn: Uint8Array): Rgb | null {
  const { width, height } = grid;
  // Cells within four of the yarn take its color and are left out.
  const beside = new Uint8Array(grid.size);
  for (let cell = 0; cell < grid.size; cell += 1) {
    if (!yarn[cell]) continue;
    const x = cell % width;
    const y = (cell - x) / width;
    const from = Math.max(0, x - 4);
    const to = Math.min(width, x + 5);
    const bottom = Math.min(height, y + 5);
    for (let row = Math.max(0, y - 4); row < bottom; row += 1)
      beside.fill(1, row * width + from, row * width + to);
  }
  let total = 0;
  let neutral = 0;
  const sum = { r: 0, g: 0, b: 0 };
  for (let cell = 0; cell < grid.size; cell += 1) {
    const pixels = grid.pixels[cell] ?? 0;
    const L = grid.L[cell] ?? 0;
    const chroma = grid.chroma[cell] ?? 0;
    total += pixels;
    if (
      beside[cell] ||
      L < 0.6 ||
      L > 0.985 ||
      chroma >= WHITE_MAX_CHROMA ||
      (grid.glare[cell] ?? 0) > 0.35 ||
      (grid.dead[cell] ?? 0) > 0.5
    )
      continue;
    neutral += pixels;
    const weight =
      (pixels * L ** 8 * (1 - chroma / WHITE_MAX_CHROMA)) /
      (1 + (grid.texture[cell] ?? 0) * 4);
    sum.r += (grid.red[cell] ?? 0) * weight;
    sum.g += (grid.green[cell] ?? 0) * weight;
    sum.b += (grid.blue[cell] ?? 0) * weight;
  }
  if (neutral === 0 || neutral < total * 0.008) return null;
  const target = (sum.r + sum.g + sum.b) / 3;
  const gain = {
    r: target / sum.r,
    g: target / sum.g,
    b: target / sum.b,
  };
  const even = Object.values(gain).every(
    (channel) => Math.abs(channel - 1) < 0.015,
  );
  return even ? null : gain;
}

function findYarn(grid: Grid) {
  const [region, ...others] = findRegions(grid);
  if (!region) return null;
  const color = bodyColor(grid, region.cells);
  return {
    color,
    mixed: hasRival(grid, region, others),
    cells: yarnMask(grid, region, color),
  };
}

/** Finds the yarn in an image and reads its color, or nothing without a yarn. */
export function readYarnColor(image: RgbaImage): YarnColorReading | null {
  const grid = buildGrid(image);
  let yarn = findYarn(grid);
  const gain = yarn && lightGain(grid, yarn.cells);
  if (gain) {
    setColors(grid, gain);
    yarn = findYarn(grid);
  }
  if (!yarn) return null;

  const colored = Math.hypot(yarn.color.a, yarn.color.b) >= COLORED_CHROMA;
  let quality: Quality = "good";
  if (yarn.color.L < 0.15) quality = "dark";
  else if (yarn.mixed) quality = "mixed";
  else if (glareShare(grid, yarn.cells, colored) >= (colored ? 0.16 : 0.35))
    quality = "glare";

  return {
    hex: oklabToHex(yarn.color),
    quality,
    hint: HINTS[quality],
    mask: { width: grid.width, height: grid.height, cells: yarn.cells },
  };
}

/**
 * Steadies live camera frames: small noise is held, a small change blends in,
 * and another yarn takes over at once.
 */
export function smoothYarnColor(
  previous: YarnColorReading | null,
  next: YarnColorReading,
): YarnColorReading {
  if (!previous) return next;
  const from = hexToOklab(previous.hex);
  const to = hexToOklab(next.hex);
  const change = distance(from, to);
  if (change < 0.01 && previous.quality === next.quality) return previous;
  const share = change > 0.1 ? 0.7 : change > 0.04 ? 0.38 : 0.14;
  return {
    ...next,
    hex: oklabToHex({
      L: from.L + (to.L - from.L) * share,
      a: from.a + (to.a - from.a) * share,
      b: from.b + (to.b - from.b) * share,
    }),
  };
}

/** Moves only the lightness of a color, by up to the shade limit. */
export function shadeYarnColor(hex: string, lightness: number): string {
  if (lightness === 0) return hex;
  const { L, a, b } = hexToOklab(hex);
  return oklabToHex({ L: clampUnit(L + lightness), a, b });
}
