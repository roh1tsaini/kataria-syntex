import { agree, matchSegments, parseReading } from "./digits";
import {
  locateDisplays,
  strokeContrast,
  type Proposal,
  type Tone,
} from "./display";
import type { ScalePixels } from "./frame";
import type { ScaleReadResult, ScaleRegion } from "./types";

type Raster = { width: number; height: number; values: Uint8Array };
type AlignedRaster = Raster & {
  /** Genuine patch boundaries in aligned coordinates, excluding transform padding. */
  bounds: { paddingX: number; paddingY: number; tilt: number; slant: number };
};
type Span = { start: number; end: number };
type Hit = { text: string; strength: number };
type Profile = "standard" | "contrast" | "bloom";
type DigitRescue = (cell: {
  values: Uint8Array;
  stride: number;
  left: number;
  top: number;
  width: number;
  height: number;
  low: number;
  high: number;
  evidence: number[];
}) => { digit: number; weakest: number } | undefined;

/**
 * Column half of the source offset for the patch being built. A patch is at
 * most 400 pixels wide and `makePatch` fills then reads it in one synchronous
 * pass, so one buffer serves every patch.
 */
let columnOffsets = new Int32Array(400);

function makePatch(
  frame: ScalePixels,
  box: Proposal,
  profile: Profile,
): Raster {
  const scale = Math.min(1, 400 / box.width);
  const width = Math.round(box.width * scale);
  const height = Math.round(box.height * scale);
  const values = new Uint8Array(width * height);
  const chroma =
    profile !== "standard" && box.tone !== "dark" && box.tone !== "light"
      ? new Uint8Array(values.length)
      : undefined;
  const source = frame.pixels;
  // The tone's dominant channel and the two it must exceed, resolved once per
  // patch. One decode then feeds both the core and the halo signal, which is
  // what halves the per-pixel work of this loop.
  const toned =
    box.tone === "green" || box.tone === "red" || box.tone === "blue";
  const mainIndex = box.tone === "green" ? 1 : box.tone === "red" ? 0 : 2;
  const otherIndex = box.tone === "green" ? 0 : 1;
  const thirdIndex = box.tone === "blue" ? 0 : 2;
  // The column half of the source offset is the same on every row, so it is
  // resolved once per patch instead of twice per pixel.
  if (columnOffsets.length < width) {
    columnOffsets = new Int32Array(Math.max(width, 640));
  }
  for (let x = 0; x < width; x++) {
    columnOffsets[x] = 4 * (box.x + Math.floor(x / scale));
  }
  const darkest = box.tone === "dark";
  for (let y = 0; y < height; y++) {
    const rowOffset = 4 * (box.y + Math.floor(y / scale)) * frame.width;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const offset = rowOffset + columnOffsets[x];
      const i = row + x;
      if (toned) {
        const main = source[offset + mainIndex];
        const other = source[offset + otherIndex];
        const third = source[offset + thirdIndex];
        const high = other > third ? other : third;
        const low = other < third ? other : third;
        const excess = main - high;
        // Core signal: a dark halo around a lit core still reads as lit.
        // Halving the byte sum is a shift: both are whole and non-negative.
        values[i] = excess < -9 ? 0 : (main + low) >> 1;
        // Halo signal: only a bright dominant channel carries colour.
        if (chroma) chroma[i] = main > 80 ? (excess > 0 ? excess : 0) : 0;
      } else {
        const luma =
          (54 * source[offset] +
            183 * source[offset + 1] +
            19 * source[offset + 2]) >>
          8;
        values[i] = darkest ? 255 - luma : luma;
      }
    }
  }
  if (chroma) {
    for (let y = 0; y < height; y++) {
      const row = y * width;
      // The two rows the halo test reads, clamped once per row.
      const above = Math.max(0, y - 3) * width;
      const below = Math.min(height - 1, y + 3) * width;
      for (let x = 0; x < width; x++) {
        const i = row + x;
        if (chroma[i] >= 20) continue;
        // A nearly white LED core can lose its color while its halo remains visible.
        if (
          values[i] >= 170 &&
          Math.max(
            chroma[row + Math.max(0, x - 3)],
            chroma[row + Math.min(width - 1, x + 3)],
            chroma[above + x],
            chroma[below + x],
          ) >= 35
        )
          continue;
        values[i] = 0;
      }
    }
  }
  if (profile !== "bloom") return { width, height, values };
  const radius = Math.max(2, Math.round(height * 0.045));
  return {
    width,
    height,
    values: strokeContrast(
      values,
      width,
      height,
      [radius, radius * 2, radius * 3],
      0.33,
    ),
  };
}

function thresholdLevels(patch: Raster, toned: boolean, profile: Profile) {
  const histogram = new Uint32Array(256);
  // An indexed walk keeps the loop free of the typed-array iterator.
  const values = patch.values;
  for (let i = 0; i < values.length; i++) histogram[values[i]]++;
  const total = values.length;
  const quantile = (fraction: number) => {
    let count = 0;
    for (let i = 255; i >= 0; i--) {
      count += histogram[i];
      if (count >= total * fraction) return i;
    }
    return 0;
  };
  const high = quantile(0.028);
  const low = quantile(0.65);
  if (high < 87) return;
  if (profile === "standard" && toned)
    return { levels: [high - 38, high - 32, high - 25], low, high };
  if (high - low < (profile === "standard" ? 63 : 50)) return;
  const weights =
    profile === "standard"
      ? [0.46, 0.57, 0.68]
      : profile === "bloom" || !toned
        ? [0.52, 0.63, 0.73]
        : [0.64, 0.75, 0.85];
  return {
    levels: weights.map((weight) => Math.round(low + weight * (high - low))),
    low,
    high,
  };
}

function estimateTilt(
  { width, height, values }: Raster,
  threshold: number,
  increment = 0.025,
) {
  const margin = Math.ceil(width * 0.13);
  const histogram = new Uint16Array(Math.ceil(height / 2) + margin * 2);
  const points: number[] = [];
  const halfWidth = width / 2;
  for (let y = 0; y < height; y += 2) {
    const row = y * width;
    for (let x = 0; x < width; x += 2) {
      if (values[row + x] >= threshold) points.push(x - halfWidth, y);
    }
  }
  let tilt = 0;
  let best = 0;
  const steps = Math.floor(0.25 / increment);
  const buckets = histogram.length;
  for (let step = -steps; step <= steps; step++) {
    const angle = step * increment;
    histogram.fill(0);
    for (let i = 0; i < points.length; i += 2) {
      histogram[Math.round((points[i + 1] - angle * points[i]) / 2) + margin]++;
    }
    let score = 0;
    for (let i = 0; i < buckets; i++) {
      const count = histogram[i];
      score += count * count;
    }
    if (score > best) {
      best = score;
      tilt = angle;
    }
  }
  return tilt;
}

function estimateSlant(
  { width, height, values }: Raster,
  threshold: number,
  tilt: number,
) {
  const padding = Math.ceil(height * 0.16) + 1;
  const histogram = new Uint16Array(width + 2 * padding);
  const points: number[] = [];
  const halfHeight = height / 2;
  const halfWidth = width / 2;
  for (let y = 0; y < height; y += 2) {
    const row = y * width;
    for (let x = 0; x < width; x += 2) {
      if (values[row + x] >= threshold)
        points.push(x + padding, y - halfHeight - tilt * (x - halfWidth));
    }
  }
  let best = 0;
  let slant = 0;
  const buckets = histogram.length;
  for (let step = -12; step <= 12; step++) {
    const slope = step * 0.025;
    histogram.fill(0);
    for (let i = 0; i < points.length; i += 2) {
      histogram[Math.round(points[i] + slope * points[i + 1])]++;
    }
    let score = 0;
    for (let i = 0; i < buckets; i++) {
      const count = histogram[i];
      score += count * count;
    }
    if (score > best) {
      best = score;
      slant = slope;
    }
  }
  return slant;
}

function align(patch: Raster, tilt: number, slant: number): AlignedRaster {
  const paddingX = Math.ceil((Math.abs(slant) * patch.height) / 2);
  const paddingY = Math.ceil((Math.abs(tilt) * patch.width) / 2);
  const width = patch.width + 2 * paddingX;
  const height = patch.height + 2 * paddingY;
  const values = new Uint8Array(width * height);
  const source = patch.values;
  const patchWidth = patch.width;
  const halfWidth = patchWidth / 2;
  const halfHeight = patch.height / 2;
  const bounds = { paddingX, paddingY, tilt, slant };
  // A square-on reading needs no resampling at all: both paddings are zero and
  // every source index already equals its destination index.
  if (slant === 0 && tilt === 0) {
    values.set(source);
    return { width, height, values, bounds };
  }
  // A level reading still carries the column skew, but its source row is the
  // destination row, so the vertical multiply and round drop out.
  if (tilt === 0) {
    for (let y = 0; y < height; y++) {
      const skew = slant * (y - halfHeight);
      const row = y * width;
      const sourceRow = y * patchWidth;
      for (let x = 0; x < width; x++) {
        const sourceX = Math.round(x - paddingX - skew);
        if (sourceX >= 0 && sourceX < patchWidth) {
          values[row + x] = source[sourceRow + sourceX];
        }
      }
    }
    return { width, height, values, bounds };
  }
  for (let y = 0; y < height; y++) {
    const y0 = y - paddingY;
    // The row's skew is the same for every column, so the multiply and the
    // half-height subtraction move out of the inner loop. Each pixel still
    // subtracts in the same order, so every rounded index is unchanged.
    const skew = slant * (y0 - halfHeight);
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const x0 = x - paddingX;
      const sourceX = Math.round(x0 - skew);
      const sourceY = Math.round(y0 + tilt * (sourceX - halfWidth));
      if (
        sourceX >= 0 &&
        sourceX < patchWidth &&
        sourceY >= 0 &&
        sourceY < patch.height
      ) {
        values[row + x] = source[sourceY * patchWidth + sourceX];
      }
    }
  }
  return { width, height, values, bounds };
}

function spans(counts: Uint16Array, cutoff: number, gap = 0) {
  const result: Span[] = [];
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] < cutoff) continue;
    const last = result[result.length - 1];
    if (last && i - last.end <= gap + 1) last.end = i;
    else result.push({ start: i, end: i });
  }
  return result;
}

function projectRows(
  raster: Raster,
  from: number,
  to: number,
  threshold: number,
) {
  const counts = new Uint16Array(raster.height);
  const values = raster.values;
  const width = raster.width;
  for (let y = 0; y < raster.height; y++) {
    const row = y * width;
    let count = 0;
    for (let i = row + from, end = row + to; i <= end; i++) {
      if (values[i] >= threshold) count += 1;
    }
    counts[y] = count;
  }
  return counts;
}

function projectColumns(
  raster: Raster,
  from: number,
  to: number,
  threshold: number,
) {
  const counts = new Uint16Array(raster.width);
  const values = raster.values;
  const width = raster.width;
  for (let y = from; y <= to; y++) {
    let i = y * width;
    for (let x = 0; x < width; x++, i++) {
      if (values[i] >= threshold) counts[x] += 1;
    }
  }
  return counts;
}

/** Largest count in a projection, without spreading the whole array. */
function largest(counts: Uint16Array): number {
  let max = 0;
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] > max) max = counts[i];
  }
  return max;
}

function segmentEvidence(raster: Raster, threshold: number, x: Span, y: Span) {
  const scan = (
    horizontal: boolean,
    alongStart: number,
    alongEnd: number,
    across: number,
    radius: number,
  ) => {
    const along = horizontal ? x : y;
    const orthogonal = horizontal ? y : x;
    const position = (span: Span, ratio: number) =>
      Math.round(span.start + (span.end - span.start) * ratio);
    const start = position(along, alongStart);
    const end = position(along, alongEnd);
    let lit = 0;
    for (let u = start; u <= end; u++) {
      let peak = 0;
      for (
        let v = position(orthogonal, across - radius);
        v <= position(orthogonal, across + radius);
        v++
      ) {
        const pixel = horizontal ? v * raster.width + u : u * raster.width + v;
        peak = Math.max(peak, raster.values[pixel]);
      }
      if (peak >= threshold) lit++;
    }
    return lit / (end - start + 1);
  };
  return [
    scan(true, 0.26, 0.74, 0.07, 0.07),
    scan(false, 0.18, 0.38, 0.86, 0.14),
    scan(false, 0.63, 0.82, 0.86, 0.14),
    scan(true, 0.25, 0.75, 0.93, 0.07),
    scan(false, 0.63, 0.82, 0.14, 0.14),
    scan(false, 0.18, 0.38, 0.14, 0.14),
    scan(true, 0.3, 0.7, 0.5, 0.08),
  ];
}

type Cell = { x: Span; y: Span; digit: number; strength: number };

function dotEvidence(
  raster: Raster,
  cell: Cell,
  next: Cell | undefined,
  height: number,
  threshold: number,
) {
  // A blooming point can touch the lower stroke. Use that stroke's edge above the point.
  const baseline = projectColumns(
    raster,
    Math.round(cell.y.start + (cell.y.end - cell.y.start) * 0.62),
    Math.round(cell.y.start + (cell.y.end - cell.y.start) * 0.77),
    threshold,
  );
  let strokeEdge = cell.x.end;
  while (strokeEdge >= cell.x.start && !baseline[strokeEdge]) strokeEdge--;
  const canTouchStroke =
    cell.digit === 7 || cell.digit === 1 || cell.digit === 4;
  const left = canTouchStroke
    ? Math.min(
        cell.x.end + 1,
        Math.max(
          cell.x.end - Math.floor(height * 0.21),
          strokeEdge + Math.ceil(height * 0.05),
        ),
      )
    : cell.x.end + 1;
  const right = Math.min(
    raster.width - 1,
    (next?.x.start ?? raster.width) - 1,
    cell.x.end + Math.ceil(height * 0.5),
  );
  const bottom = Math.min(
    raster.height - 1,
    cell.y.end + Math.ceil(height * 0.15),
  );
  const top = Math.max(0, cell.y.end - Math.ceil(height * 0.21));
  let count = 0;
  let weaker = 0;
  let touchingRows = 0;
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const value = raster.values[y * raster.width + x];
      if (value >= threshold) {
        count++;
        if (
          x === left &&
          !canTouchStroke &&
          raster.values[y * raster.width + left - 1] >= threshold
        )
          touchingRows++;
      }
      if (value >= threshold - 15) weaker++;
    }
  }
  const area = Math.max(2, height * height * 0.0036);
  return {
    present:
      (height < 36 || touchingRows < height * 0.038) &&
      count >= area &&
      count <= height * height * 0.1,
    uncertain: weaker >= Math.max(2, area * 0.76),
  };
}

function decode(
  raster: AlignedRaster,
  threshold: number,
  geometryThreshold: number,
  profile: Profile,
  model?: { rescue: DigitRescue; low: number; high: number },
): Hit | undefined {
  const local = profile !== "standard";
  const histogram = projectRows(raster, 0, raster.width - 1, geometryThreshold);
  const band = spans(
    histogram,
    Math.max(4, largest(histogram) * 0.22),
    local ? Math.max(1, Math.round(raster.height * 0.035)) : 1,
  ).sort((a, b) => b.end - b.start - (a.end - a.start))[0];
  if (!band) return;
  const height = band.end - band.start + 1;
  if (height < 12) return;
  const inset = Math.round(height * 0.15);
  const columns = projectColumns(
    raster,
    Math.max(0, band.start - Math.round(height * 0.092)),
    band.end - inset,
    geometryThreshold,
  );
  const groups = spans(
    columns,
    Math.max(1, Math.round(height * 0.075)),
    Math.max(1, Math.round(height * 0.055)),
  );
  if (groups.length < 3 || groups.length > 8) return;
  const cells: Cell[] = [];
  const { paddingX, paddingY, slant, tilt } = raster.bounds;
  const patchWidth = raster.width - 2 * paddingX;
  const patchHeight = raster.height - 2 * paddingY;
  const middleY = (band.start + band.end) / 2 - paddingY;
  const before =
    groups[0].start - paddingX - slant * (middleY - patchHeight / 2);
  const after =
    groups[groups.length - 1].end -
    paddingX -
    slant * (middleY - patchHeight / 2);
  const leftLimit = groups[0].start - raster.width / 2;
  const rightLimit = groups[groups.length - 1].end - raster.width / 2;
  const top =
    band.start - paddingY + Math.min(leftLimit * tilt, rightLimit * tilt);
  const bottom =
    band.end - paddingY + Math.max(leftLimit * tilt, rightLimit * tilt);
  if (
    before < height * 0.2 ||
    patchWidth - after < height * 0.23 ||
    top < height * 0.13 ||
    patchHeight - bottom < height * 0.13
  )
    return;
  let negative = false;
  for (const x of groups) {
    const rows = projectRows(raster, x.start, x.end, geometryThreshold);
    const extents = spans(
      rows,
      Math.max(1, Math.round((x.end - x.start + 1) * 0.12)),
      Math.round(height * 0.24),
    ).filter((row) => row.start < band.end && row.end > band.start);
    const extent = extents.sort(
      (a, b) => b.end - b.start - (a.end - a.start),
    )[0];
    if (!extent) continue;
    const y = {
      start: Math.max(extent.start, band.start - Math.round(height * 0.12)),
      end: Math.min(extent.end, band.end + Math.round(height * 0.12)),
    };
    const cellHeight = y.end - y.start + 1;
    const cellWidth = x.end - x.start + 1;
    if (
      cellHeight < height * 0.28 &&
      !cells.length &&
      !negative &&
      cellWidth > height * 0.2 &&
      cellWidth < height * 0.75 &&
      Math.abs((y.start + y.end - band.start - band.end) / 2) < height * 0.13
    ) {
      negative = true;
      continue;
    }
    if (cellHeight < height * 0.17 && y.start > band.start + height * 0.65)
      continue;
    if (
      cellHeight < height * 0.65 ||
      cellHeight > height * 1.4 ||
      cellWidth > cellHeight * 0.94
    ) {
      return;
    }
    const evidence = segmentEvidence(raster, threshold, x, y);
    let digit =
      cellWidth < cellHeight * 0.3 &&
      (local || evidence[6] > 0.65) &&
      evidence[1] > 0.68 &&
      evidence[2] > 0.68
        ? { digit: 1, weakest: 0.88 }
        : matchSegments(evidence, local);
    if (model && (!digit || digit.weakest < (digit.digit === 0 ? 0.73 : 0.6))) {
      digit =
        model.rescue({
          values: raster.values,
          stride: raster.width,
          left: x.start,
          top: y.start,
          width: cellWidth,
          height: cellHeight,
          low: model.low,
          high: model.high,
          evidence,
        }) ?? digit;
    }
    if (
      !digit ||
      digit.weakest < (digit.digit === 0 ? 0.73 : 0.6) ||
      (digit.digit !== 1 && cellWidth < cellHeight * 0.32)
    )
      return;
    cells.push({ x, y, digit: digit.digit, strength: digit.weakest });
  }
  if (cells.length < 3 || cells.length > 6) return;
  const normalWidths = cells
    .filter((cell) => cell.digit !== 1)
    .map((cell) => cell.x.end - cell.x.start + 1)
    .sort((a, b) => a - b);
  const width = normalWidths[Math.floor(normalWidths.length / 2)];
  if (
    !width ||
    width < height * 0.3 ||
    normalWidths.some((value) => value / width < 0.66 || value / width > 1.48)
  )
    return;
  const first = cells[0];
  const last = cells[cells.length - 1];
  const middle = (cell: Cell) =>
    (cell.x.start + cell.x.end) / 2 - (cell.digit === 1 ? width * 0.34 : 0);
  const pitch = (middle(last) - middle(first)) / (cells.length - 1);
  if (pitch < width * 0.94 || pitch > width * 2.05) return;
  for (let i = 1; i < cells.length; i++) {
    const gap = (middle(cells[i]) - middle(cells[i - 1])) / pitch;
    if (gap < 0.64 || gap > 1.43) return;
  }
  // A narrow sign may fall below the digit geometry's column cutoff.
  if (!negative) {
    const center = Math.round((first.y.start + first.y.end) / 2);
    const half = Math.max(1, Math.round(height * 0.1));
    const preceding = projectColumns(
      raster,
      center - half,
      center + half,
      threshold,
    );
    const firstColumn = Math.max(0, Math.round(first.x.start - pitch * 1.45));
    const lastColumn = Math.round(first.x.start - height * 0.1);
    const run = spans(
      preceding.slice(firstColumn, lastColumn),
      Math.max(2, half),
      1,
    );
    if (run.some((span) => span.end - span.start + 1 >= height * 0.14)) return;
  }
  const dots = cells.map((cell, i) =>
    dotEvidence(raster, cell, cells[i + 1], height, threshold),
  );
  const decimal = dots.findIndex((dot) => dot.present);
  if (decimal < 0 && (height < 21 || dots.some((dot) => dot.uncertain))) return;
  if (
    decimal >= 0 &&
    (decimal === cells.length - 1 ||
      dots.some((dot, i) => i !== decimal && dot.present))
  )
    return;
  const text =
    (negative ? "-" : "") +
    cells.map((cell, i) => `${cell.digit}${i === decimal ? "." : ""}`).join("");
  return { text, strength: Math.min(...cells.map((cell) => cell.strength)) };
}

function readProposals(
  frame: ScalePixels,
  proposals: Proposal[],
  profile: Profile,
  rescue?: DigitRescue,
): ScaleReadResult {
  const local = profile !== "standard";
  const consistent = [];
  const all = [];
  for (const box of proposals) {
    const patch = makePatch(frame, box, profile);
    const signalRange = thresholdLevels(
      patch,
      box.tone !== "light" && box.tone !== "dark",
      profile,
    );
    if (!signalRange) continue;
    const { levels, low, high } = signalRange;
    const model = rescue ? { rescue, low, high } : undefined;
    const tilt = estimateTilt(patch, levels[1], local ? 0.0125 : undefined);
    const slant = local ? estimateSlant(patch, levels[1], tilt) : 0;
    const slants = local
      ? [...new Set([0, 0.12, -0.12, 0.24, -0.24, slant])]
      : [0.12, 0, 0.23, -0.12];
    const rasters = slants.map((slant) => align(patch, tilt, slant));
    const votes = levels.map((threshold) => {
      const fits = rasters
        .map((raster) =>
          decode(
            raster,
            threshold,
            local ? threshold : levels[0],
            profile,
            model,
          ),
        )
        .filter((hit) => hit !== undefined);
      if (!fits.length || fits.some((fit) => fit.text !== fits[0].text)) return;
      return parseReading(
        fits[0].text,
        0.76 + 0.18 * Math.max(...fits.map((fit) => fit.strength)),
      );
    });
    const voted = agree(votes);
    all.push(...voted.candidates);
    if (voted.reading) consistent.push(voted.reading);
  }
  const candidates = [
    ...new Map(
      all
        .sort((a, b) => a.confidence - b.confidence)
        .map((reading) => [reading.text, reading]),
    ).values(),
  ].sort((a, b) => b.confidence - a.confidence);
  if (consistent.length && candidates.length === 1)
    return { status: "read", reading: candidates[0], candidates };
  return { status: proposals.length ? "unreadable" : "no_display", candidates };
}

export type ScaleHint = {
  tone: Tone;
  /** Where the display was found, in the frame's own pixels. */
  box: ScaleRegion;
  /** The pass that read it, tried first on the next frame. */
  profile: Profile;
  /** The digits read when the display was accepted; empty when it was not read. */
  text: string;
  frameWidth: number;
  frameHeight: number;
  /** When the reading was accepted. */
  at: number;
};

/** How long a reading is remembered for the next frame. */
const hintTtlMs = 1500;

/**
 * The last accepted reading. Frames arrive many times a second, so a steady
 * display is checked first on this reading's tone, box and pass. Every accepted
 * read passes the same strict checks as a full scan, and only the remembered
 * digits take the short path: a changed number is always scanned in full.
 *
 * This module owns it, which means one scanner per JavaScript context: the
 * reader worker keeps its own across frames, and a main-thread scan keeps the
 * page's. `resetScaleHint` is the only way to drop it from outside.
 */
let rememberedHint: ScaleHint | undefined;

/** Forgets the remembered reading, so the next frame is scanned from scratch. */
export function resetScaleHint(): void {
  rememberedHint = undefined;
}

function found(box: Proposal | undefined, profile: Profile) {
  if (!box) return;
  return {
    tone: box.tone,
    box: { x: box.x, y: box.y, width: box.width, height: box.height },
    profile,
  };
}

/** Copies a window of a frame, so a scan of it sees the same pixels. */
function windowPixels(frame: ScalePixels, area: ScaleRegion): ScalePixels {
  const pixels = new Uint8ClampedArray(4 * area.width * area.height);
  for (let y = 0; y < area.height; y++) {
    const from = 4 * ((area.y + y) * frame.width + area.x);
    pixels.set(
      frame.pixels.subarray(from, from + 4 * area.width),
      y * 4 * area.width,
    );
  }
  return { width: area.width, height: area.height, pixels };
}

/** Share of the smaller box that two boxes have in common. */
function sharedArea(a: ScaleRegion, b: ScaleRegion): number {
  const width = Math.max(
    0,
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
  );
  const height = Math.max(
    0,
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
  );
  return (width * height) / Math.min(a.width * a.height, b.width * b.height);
}

/**
 * Re-reads a display that was read moments ago. The last reading's tone and
 * pass are tried on a window around its box, which is much cheaper than every
 * tone and pass. Only the remembered digits are accepted here; a changed number
 * returns nothing so the full scan confirms it. A window edge inside the frame
 * means a digit could be cut off, and a box that does not sit where the last one
 * did means the phone moved, so both give up and let the full scan decide.
 */
function warmRead(
  frame: ScalePixels,
  remembered: ScaleHint | undefined,
  now: number,
  rescue: DigitRescue | undefined,
): { result: ScaleReadResult; hint: ScaleHint } | undefined {
  if (!remembered) return;
  if (
    remembered.frameWidth !== frame.width ||
    remembered.frameHeight !== frame.height ||
    now - remembered.at > hintTtlMs
  )
    return;
  const padX = Math.round(remembered.box.width * 0.35);
  const padY = Math.round(remembered.box.height * 0.45);
  const left = Math.max(0, remembered.box.x - padX);
  const top = Math.max(0, remembered.box.y - padY);
  const right = Math.min(
    frame.width,
    remembered.box.x + remembered.box.width + padX,
  );
  const bottom = Math.min(
    frame.height,
    remembered.box.y + remembered.box.height + padY,
  );
  if (right - left < 24 || bottom - top < 24) return;
  const area = { x: left, y: top, width: right - left, height: bottom - top };
  const windowed =
    area.x === 0 &&
    area.y === 0 &&
    area.width === frame.width &&
    area.height === frame.height
      ? frame
      : windowPixels(frame, area);
  const proposals = locateDisplays(
    windowed,
    [remembered.tone],
    remembered.profile !== "standard",
  );
  if (!proposals.length || proposals.length > 2) return;
  // A box touching a window edge that is not a frame edge may have been cut.
  const cut = proposals.some(
    (box) =>
      (left > 0 && box.x <= 0) ||
      (top > 0 && box.y <= 0) ||
      (right < frame.width && box.x + box.width >= area.width) ||
      (bottom < frame.height && box.y + box.height >= area.height),
  );
  if (cut) return;
  const used = proposals[0];
  const moved = {
    x: used.x + area.x,
    y: used.y + area.y,
    width: used.width,
    height: used.height,
  };
  if (sharedArea(moved, remembered.box) < 0.4) return;
  const result = readProposals(windowed, proposals, remembered.profile, rescue);
  if (result.status !== "read" || result.candidates.length !== 1) return;
  // Only the remembered digits keep the short path. A changed number goes back
  // to the full scan, so every new value is confirmed across the whole frame,
  // all tones and all passes before it can lock a weight in.
  if (result.reading.text !== remembered.text) return;
  return {
    result,
    hint: {
      tone: used.tone,
      box: moved,
      profile: remembered.profile,
      text: result.reading.text,
      frameWidth: frame.width,
      frameHeight: frame.height,
      at: now,
    },
  };
}

/** Colour displays first, then the neutral tones an LCD panel reads through. */
const COLOR_TONES: Tone[] = ["green", "red", "blue"];
const NEUTRAL_TONES: Tone[] = ["light", "dark"];

/** Reads a frame from scratch: every display tone, then contrast and glow passes. */
function coldRead(
  frame: ScalePixels,
  rescue?: DigitRescue,
): { result: ScaleReadResult; found?: ReturnType<typeof found> } {
  let proposals = locateDisplays(frame, COLOR_TONES);
  if (!proposals.length) proposals = locateDisplays(frame, NEUTRAL_TONES);
  const standard = readProposals(frame, proposals, "standard");
  if (standard.status === "read")
    return { result: standard, found: found(proposals[0], "standard") };
  if (standard.candidates.length > 1) return { result: standard };
  const colorProposals = locateDisplays(frame, COLOR_TONES, true);
  let localProposals = colorProposals;
  let fallback = readProposals(frame, localProposals, "contrast", rescue);
  if (fallback.status === "no_display") {
    localProposals = locateDisplays(frame, NEUTRAL_TONES, true);
    fallback = readProposals(frame, localProposals, "contrast", rescue);
  }
  let candidates = agree([
    ...standard.candidates,
    ...fallback.candidates,
  ]).candidates;
  if (
    candidates.length === 1 &&
    (fallback.status === "read" ||
      (standard.candidates.length === 1 && fallback.candidates.length === 1))
  )
    return {
      result: { status: "read", reading: candidates[0], candidates },
      found: found(localProposals[0], "contrast"),
    };
  if (colorProposals.length && candidates.length < 2) {
    const bloom = readProposals(
      frame,
      colorProposals.slice(0, 3),
      "bloom",
      rescue,
    );
    const prior = candidates;
    candidates = agree([...prior, ...bloom.candidates]).candidates;
    if (candidates.length === 1 && bloom.status === "read")
      return {
        result: { status: "read", reading: candidates[0], candidates },
        found: found(colorProposals[0], "bloom"),
      };
  }
  return {
    result: {
      status:
        standard.status === "no_display" && fallback.status === "no_display"
          ? "no_display"
          : "unreadable",
      candidates,
    },
  };
}

export type ScaleScan = {
  result: ScaleReadResult;
  /** The display to remember for the next frame, when this frame was read. */
  hint?: ScaleHint;
  /** "remembered" when the last reading's tone and pass were enough to read. */
  path: "remembered" | "full";
};

/**
 * Reads one frame. A display read within the last 1.5 seconds and still showing
 * the same digits is checked first on its own tone, box and pass; anything else
 * gets the full scan. The returned hint is what the next frame is compared with.
 */
export function scaleScan(
  frame: ScalePixels,
  remembered: ScaleHint | undefined,
  now: number,
  rescue?: DigitRescue,
): ScaleScan {
  const warm = warmRead(frame, remembered, now, rescue);
  if (warm) return { ...warm, path: "remembered" };
  const { result, found: foundHere } = coldRead(frame, rescue);
  const hint = foundHere
    ? {
        ...foundHere,
        text: result.status === "read" ? result.reading.text : "",
        frameWidth: frame.width,
        frameHeight: frame.height,
        at: now,
      }
    : undefined;
  return { result, hint, path: "full" };
}

/** Reads one frame, remembering a fresh reading for the frames that follow. */
export function scanRemembered(
  frame: ScalePixels,
  now = Date.now(),
  rescue?: DigitRescue,
): ScaleScan {
  const scan = scaleScan(frame, rememberedHint, now, rescue);
  rememberedHint = scan.hint;
  return scan;
}

/** Reads one frame and returns just the reading. */
export function recognizeScale(
  frame: ScalePixels,
  rescue?: DigitRescue,
  now = Date.now(),
): ScaleReadResult {
  return scanRemembered(frame, now, rescue).result;
}
