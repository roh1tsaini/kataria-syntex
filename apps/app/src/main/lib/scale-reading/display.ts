import type { ScalePixels } from "./frame";
import type { ScaleRegion } from "./types";

export type Tone = "green" | "red" | "blue" | "light" | "dark";
export type Proposal = ScaleRegion & { tone: Tone; strength: number };

function luminance(r: number, g: number, b: number) {
  return (54 * r + 183 * g + 19 * b) >> 8;
}

export function signal(
  tone: Tone,
  r: number,
  g: number,
  b: number,
  core: boolean,
) {
  if (tone === "light") return luminance(r, g, b);
  if (tone === "dark") return 255 - luminance(r, g, b);
  const main = tone === "green" ? g : tone === "red" ? r : b;
  const other = tone === "green" ? r : g;
  const third = tone === "blue" ? r : b;
  const excess = main - Math.max(other, third);
  if (!core) return main > 80 ? excess : 0;
  return excess < -9 ? 0 : (main + Math.min(other, third)) / 2;
}

/** One sample every three pixels along both axes. */
const STEP = 3;

/**
 * The tile sizes searched in one pass over the thresholded grid. Fixed at five
 * entries: the accumulation in `locateDisplays` unrolls them with shifts.
 */
const TILE_SIZES = [2, 4, 8, 12, 16] as const;

/** Radii a stroke is compared over. Hoisted so a scan allocates no array. */
const STROKE_RADII: readonly number[] = [2, 4, 8];

/** Tone kinds the strength loop switches on, instead of comparing strings. */
const TONE_LIGHT = 0;
const TONE_DARK = 1;
const TONE_COLOUR = 2;

/**
 * Per-slot decode of the tones a scan asked for. `locateDisplays` runs
 * synchronously and never yields, so one set of slots is safe.
 */
const toneKind = new Uint8Array(5);
const toneMain = new Uint8Array(5);
const toneOther = new Uint8Array(5);
const toneThird = new Uint8Array(5);

/**
 * Frame buffers reused between scans.
 *
 * A camera frame arrives several times a second and one scan writes a strength
 * grid per tone, a contrast grid, five tile grids and five queues. Allocating
 * those per pass gave a large part of every frame to the garbage collector.
 * `locateDisplays` runs synchronously and never yields, so one set of buffers
 * is safe: each buffer is fully written before it is read, and only the caller
 * of that call ever sees it. They grow with the frame and are never shrunk.
 */
type ScanScratch = {
  /** Grid the buffers below are sized for. */
  columns: number;
  rows: number;
  /** Thresholded strengths, one grid per tone, stride `columns`. */
  strengths: Uint8Array[];
  /** `strokeContrast` output for the tone being scanned. */
  contrast: Uint8Array;
  /** Pixels per tile, one grid per entry in TILE_SIZES. */
  tiles: Uint8Array[];
  /** Breadth-first queue, one per entry in TILE_SIZES. */
  queues: Int32Array[];
};

let scratch: ScanScratch = {
  columns: 0,
  rows: 0,
  strengths: [],
  contrast: new Uint8Array(0),
  tiles: TILE_SIZES.map(() => new Uint8Array(0)),
  queues: TILE_SIZES.map(() => new Int32Array(0)),
};

function frameScratch(
  columns: number,
  rows: number,
  toneCount: number,
): ScanScratch {
  if (columns > scratch.columns || rows > scratch.rows) {
    const grownColumns = Math.max(columns, scratch.columns);
    const grownRows = Math.max(rows, scratch.rows);
    const cells = grownColumns * grownRows;
    const tiles = TILE_SIZES.map(
      (size) =>
        new Uint8Array(
          Math.ceil(grownColumns / size) * Math.ceil(grownRows / size),
        ),
    );
    scratch = {
      columns: grownColumns,
      rows: grownRows,
      strengths: scratch.strengths.map(() => new Uint8Array(cells)),
      contrast: new Uint8Array(cells),
      tiles,
      queues: tiles.map((grid) => new Int32Array(grid.length)),
    };
  }
  while (scratch.strengths.length < toneCount) {
    scratch.strengths.push(new Uint8Array(scratch.columns * scratch.rows));
  }
  return scratch;
}

/** True when any tile holds at least `minimum` active pixels. */
function anyTileReaches(grid: Uint8Array, length: number, minimum: number) {
  for (let index = 0; index < length; index++) {
    if (grid[index] >= minimum) return true;
  }
  return false;
}

function tileThreshold(tone: Tone, localContrast: boolean): number {
  if (localContrast) return tone === "light" || tone === "dark" ? 36 : 24;
  if (tone === "light") return 165;
  if (tone === "dark") return 182;
  return 43;
}

export function locateDisplays(
  { pixels, width, height }: ScalePixels,
  tones: Tone[],
  localContrast = false,
) {
  const proposals: Proposal[] = [];
  const columns = Math.ceil(width / STEP);
  const rows = Math.ceil(height / STEP);
  const {
    strengths,
    contrast,
    tiles: tileGrids,
    queues,
  } = frameScratch(columns, rows, tones.length);
  const toneCount = Math.min(tones.length, toneKind.length);
  // The tone's channels and the kind of signal it wants are resolved once, so
  // the pixel loop below compares numbers instead of strings.
  for (let i = 0; i < toneCount; i++) {
    const tone = tones[i];
    if (tone === "light") {
      toneKind[i] = TONE_LIGHT;
      continue;
    }
    if (tone === "dark") {
      toneKind[i] = TONE_DARK;
      continue;
    }
    toneKind[i] = TONE_COLOUR;
    toneMain[i] = tone === "green" ? 1 : tone === "red" ? 0 : 2;
    toneOther[i] = tone === "green" ? 0 : 1;
    toneThird[i] = tone === "blue" ? 0 : 2;
  }
  // One pass over the frame decodes the pixel once and writes every requested
  // tone grid, instead of reading the same pixels once per tone.
  for (let y = 0; y < rows; y++) {
    let offset = 4 * y * STEP * width;
    let cell = y * columns;
    for (let x = 0; x < columns; x++, offset += 4 * STEP, cell += 1) {
      const r = pixels[offset];
      const g = pixels[offset + 1];
      const b = pixels[offset + 2];
      for (let i = 0; i < toneCount; i++) {
        const kind = toneKind[i];
        let value: number;
        if (kind === TONE_COLOUR) {
          const main = toneMain[i];
          const mainValue = main === 1 ? g : main === 0 ? r : b;
          const other = toneOther[i] === 0 ? r : g;
          const third = toneThird[i] === 2 ? b : r;
          // A dark halo around a lit core still reads as lit.
          const excess = mainValue - Math.max(other, third);
          value = mainValue > 80 ? excess : 0;
        } else {
          const luma = (54 * r + 183 * g + 19 * b) >> 8;
          value = kind === TONE_LIGHT ? luma : 255 - luma;
        }
        strengths[i][cell] = value < 0 ? 0 : value;
      }
    }
  }
  const tileColumns = TILE_SIZES.map((size) => Math.ceil(columns / size));
  const tileRows = TILE_SIZES.map((size) => Math.ceil(rows / size));
  for (let i = 0; i < tones.length; i++) {
    const tone = tones[i];
    const threshold = tileThreshold(tone, localContrast);
    const source = strengths[i];
    const values = localContrast
      ? strokeContrastInto(source, columns, rows, contrast, STROKE_RADII, 0)
      : source;
    // The cells above the threshold are the same for every tile size, so one
    // pass bumps all five tile grids instead of rescanning the whole grid once
    // per size. Tile counts, and therefore every candidate below, are
    // unchanged.
    for (let slot = 0; slot < TILE_SIZES.length; slot++) {
      tileGrids[slot].fill(0, 0, tileColumns[slot] * tileRows[slot]);
    }
    // Grids named per slot, matching TILE_SIZES order.
    const tile2 = tileGrids[0];
    const tile4 = tileGrids[1];
    const tile8 = tileGrids[2];
    const tile12 = tileGrids[3];
    const tile16 = tileGrids[4];
    for (let y = 0; y < rows; y++) {
      const row = y * columns;
      // The floor of y / size for each fixed size, as exact integer maths.
      const base2 = (y >> 1) * tileColumns[0];
      const base4 = (y >> 2) * tileColumns[1];
      const base8 = (y >> 3) * tileColumns[2];
      const base12 = ((y / 12) | 0) * tileColumns[3];
      const base16 = (y >> 4) * tileColumns[4];
      for (let x = 0; x < columns; x++) {
        if (values[row + x] < threshold) continue;
        tile2[base2 + (x >> 1)]++;
        tile4[base4 + (x >> 2)]++;
        tile8[base8 + (x >> 3)]++;
        tile12[base12 + ((x / 12) | 0)]++;
        tile16[base16 + (x >> 4)]++;
      }
    }
    for (let slot = 0; slot < TILE_SIZES.length; slot++) {
      const tileValue = TILE_SIZES[slot];
      const tileColumnsHere = tileColumns[slot];
      const tileRowsHere = tileRows[slot];
      const tiles = tileGrids[slot];
      const tileCount = tileColumnsHere * tileRowsHere;
      const tileSize = tileValue * STEP;
      const occupancy = Math.ceil(tileValue / 2);
      // An empty frame has no component to walk, so skip the queue entirely.
      if (!anyTileReaches(tiles, tileCount, occupancy)) continue;
      const queue = queues[slot];
      for (let start = 0; start < tileCount; start++) {
        if (tiles[start] < occupancy) continue;
        let left = tileColumnsHere,
          right = 0,
          top = tileRowsHere,
          bottom = 0;
        let count = 0;
        let end = 1;
        queue[0] = start;
        while (count < end) {
          const cell = queue[count++];
          const x = cell % tileColumnsHere;
          const y = Math.floor(cell / tileColumnsHere);
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
          for (let dy = -1; dy <= 1; dy++) {
            if (y + dy < 0 || y + dy >= tileRowsHere) continue;
            for (let dx = -2; dx <= 2; dx++) {
              if (
                x + dx < 0 ||
                x + dx >= tileColumnsHere ||
                (dy && Math.abs(dx) > 1)
              )
                continue;
              const neighbor = cell + dy * tileColumnsHere + dx;
              if (tiles[neighbor] < occupancy || neighbor === start) continue;
              tiles[neighbor] = 0;
              queue[end++] = neighbor;
            }
          }
        }
        tiles[start] = 0;
        const w = (right + 1 - left) * tileSize;
        const h = (bottom + 1 - top) * tileSize;
        const aspect = w / h;
        if (w < 32 || aspect < 1.55 || aspect > 10 || count < 5) continue;
        const marginX = Math.max(
          tileSize,
          Math.round(Math.min(w * 0.48, h * 0.96)),
        );
        const marginY = Math.max(tileSize, Math.round(h * 0.19));
        const x = Math.max(0, left * tileSize - marginX);
        const y = Math.max(0, top * tileSize - marginY);
        const box = {
          x,
          y,
          width: Math.min(width, (right + 1) * tileSize + marginX) - x,
          height: Math.min(height, (bottom + 1) * tileSize + marginY) - y,
          tone,
          strength: w * Math.min(h, 140),
        };
        if (
          !proposals.some(
            (other) => other.tone === tone && overlap(box, other) > 0.72,
          )
        )
          proposals.push(box);
      }
    }
  }
  // The smaller component can contain a plausible suffix after a wide gap.
  // Keep it only if a larger same-color proposal does not contain it.
  return proposals
    .filter(
      (box) =>
        !proposals.some(
          (other) =>
            other !== box &&
            box.tone === other.tone &&
            other.width > box.width * 1.27 &&
            Math.abs(other.y + other.height / 2 - (box.y + box.height / 2)) <
              box.height * 0.4 &&
            intersection(box, other) / (box.width * box.height) >= 0.9,
        ),
    )
    .sort((a, b) => b.strength - a.strength)
    .slice(0, 8);
}

// A stroke has lower signal on both sides along at least one axis.
// Using two sides keeps a single panel edge from becoming a digit row.
function strokeContrastInto(
  source: Uint8Array,
  width: number,
  height: number,
  out: Uint8Array,
  radii: readonly number[],
  retainedBackground: number,
): Uint8Array {
  const keep = 1 - retainedBackground;
  if (radii.length !== 3) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const value = source[i];
        let background = value;
        for (const radius of radii) {
          if (x >= radius && x + radius < width)
            background = Math.min(
              background,
              Math.max(source[i - radius], source[i + radius]),
            );
          if (y >= radius && y + radius < height) {
            const offset = radius * width;
            background = Math.min(
              background,
              Math.max(source[i - offset], source[i + offset]),
            );
          }
        }
        out[i] = value - background * keep;
      }
    }
    return out;
  }
  const near = radii[0];
  const mid = radii[1];
  const far = radii[2];
  const nearRow = near * width;
  const midRow = mid * width;
  const farRow = far * width;
  // Every pixel at least the widest radius from each edge — over ninety per
  // cent of a patch — has all twelve neighbours in range, so that body drops
  // the bound checks the general path repeats per pixel.
  const edge = Math.max(near, mid, far);
  const interiorEndX = width - edge;
  const interiorEndY = height - edge;
  for (let y = 0; y < height; y++) {
    const interiorRow = y >= edge && y < interiorEndY;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const value = source[i];
      if (interiorRow && x >= edge && x < interiorEndX) {
        let background = Math.min(
          value,
          Math.max(source[i - near], source[i + near]),
        );
        background = Math.min(
          background,
          Math.max(source[i - nearRow], source[i + nearRow]),
        );
        background = Math.min(
          background,
          Math.max(source[i - mid], source[i + mid]),
        );
        background = Math.min(
          background,
          Math.max(source[i - midRow], source[i + midRow]),
        );
        background = Math.min(
          background,
          Math.max(source[i - far], source[i + far]),
        );
        background = Math.min(
          background,
          Math.max(source[i - farRow], source[i + farRow]),
        );
        out[i] = value - background * keep;
        continue;
      }
      let background = value;
      if (x >= near && x + near < width)
        background = Math.min(
          background,
          Math.max(source[i - near], source[i + near]),
        );
      if (y >= near && y + near < height)
        background = Math.min(
          background,
          Math.max(source[i - nearRow], source[i + nearRow]),
        );
      if (x >= mid && x + mid < width)
        background = Math.min(
          background,
          Math.max(source[i - mid], source[i + mid]),
        );
      if (y >= mid && y + mid < height)
        background = Math.min(
          background,
          Math.max(source[i - midRow], source[i + midRow]),
        );
      if (x >= far && x + far < width)
        background = Math.min(
          background,
          Math.max(source[i - far], source[i + far]),
        );
      if (y >= far && y + far < height) {
        background = Math.min(
          background,
          Math.max(source[i - farRow], source[i + farRow]),
        );
      }
      out[i] = value - background * keep;
    }
  }
  return out;
}

export function strokeContrast(
  source: Uint8Array,
  width: number,
  height: number,
  radii: readonly number[] = STROKE_RADII,
  retainedBackground = 0,
): Uint8Array {
  return strokeContrastInto(
    source,
    width,
    height,
    new Uint8Array(source.length),
    radii,
    retainedBackground,
  );
}

function intersection(a: ScaleRegion, b: ScaleRegion) {
  const w = Math.max(
    0,
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
  );
  const h = Math.max(
    0,
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
  );
  return w * h;
}

function overlap(a: ScaleRegion, b: ScaleRegion) {
  const common = intersection(a, b);
  return common / (a.width * a.height + b.width * b.height - common);
}
