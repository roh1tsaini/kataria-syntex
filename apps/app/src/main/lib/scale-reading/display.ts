import type { ScalePixels } from "./frame";
import type { ScaleRegion } from "./types";

export type Tone = "green" | "red" | "blue" | "light" | "dark";
export type Proposal = ScaleRegion & { tone: Tone; strength: number };

export function luminance(r: number, g: number, b: number) {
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

export function locateDisplays(
  { pixels, width, height }: ScalePixels,
  tones: Tone[],
  localContrast = false,
) {
  const proposals: Proposal[] = [];
  const step = 3;
  const columns = Math.ceil(width / step);
  const rows = Math.ceil(height / step);
  const strengths = tones.map(() => new Uint8Array(columns * rows));
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const offset = 4 * (y * step * width + x * step);
      const r = pixels[offset];
      const g = pixels[offset + 1];
      const b = pixels[offset + 2];
      for (let i = 0; i < tones.length; i++) {
        strengths[i][y * columns + x] = Math.max(
          0,
          signal(tones[i], r, g, b, false),
        );
      }
    }
  }
  for (let i = 0; i < tones.length; i++) {
    const tone = tones[i];
    const threshold = localContrast
      ? tone === "light" || tone === "dark"
        ? 36
        : 24
      : tone === "light"
        ? 165
        : tone === "dark"
          ? 182
          : 43;
    const source = strengths[i];
    const values = localContrast
      ? strokeContrast(source, columns, rows)
      : source;
    for (const size of [2, 4, 8, 12, 16]) {
      const tileColumns = Math.ceil(columns / size);
      const tileRows = Math.ceil(rows / size);
      const tiles = new Uint8Array(tileColumns * tileRows);
      for (let y = 0; y < rows; y++) {
        const row = Math.floor(y / size) * tileColumns;
        for (let x = 0; x < columns; x++) {
          if (values[y * columns + x] >= threshold)
            tiles[row + Math.floor(x / size)]++;
        }
      }
      const queue = new Int32Array(tiles.length);
      const tileSize = size * step;
      const occupancy = Math.ceil(size / 2);
      for (let start = 0; start < tiles.length; start++) {
        if (tiles[start] < occupancy) continue;
        let left = tileColumns,
          right = 0,
          top = tileRows,
          bottom = 0;
        let count = 0;
        let end = 1;
        queue[0] = start;
        while (count < end) {
          const cell = queue[count++];
          const x = cell % tileColumns;
          const y = Math.floor(cell / tileColumns);
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
          for (let dy = -1; dy <= 1; dy++) {
            if (y + dy < 0 || y + dy >= tileRows) continue;
            for (let dx = -2; dx <= 2; dx++) {
              if (
                x + dx < 0 ||
                x + dx >= tileColumns ||
                (dy && Math.abs(dx) > 1)
              )
                continue;
              const neighbor = cell + dy * tileColumns + dx;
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
export function strokeContrast(
  source: Uint8Array,
  width: number,
  height: number,
  radii = [2, 4, 8],
  retainedBackground = 0,
) {
  const values = new Uint8Array(source.length);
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
      values[i] = value - background * (1 - retainedBackground);
    }
  }
  return values;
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
