import { agree, matchSegments, parseReading } from "./digits";
import {
  locateDisplays,
  signal,
  strokeContrast,
  type Proposal,
} from "./display";
import type { ScalePixels } from "./frame";
import type { ScaleReadResult } from "./types";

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
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset =
        4 *
        ((box.y + Math.floor(y / scale)) * frame.width +
          box.x +
          Math.floor(x / scale));
      const i = y * width + x;
      values[i] = signal(
        box.tone,
        source[offset],
        source[offset + 1],
        source[offset + 2],
        true,
      );
      if (chroma)
        chroma[i] = Math.max(
          0,
          signal(
            box.tone,
            source[offset],
            source[offset + 1],
            source[offset + 2],
            false,
          ),
        );
    }
  }
  if (chroma) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (chroma[i] >= 20) continue;
        // A nearly white LED core can lose its color while its halo remains visible.
        if (
          values[i] >= 170 &&
          Math.max(
            chroma[y * width + Math.max(0, x - 3)],
            chroma[y * width + Math.min(width - 1, x + 3)],
            chroma[Math.max(0, y - 3) * width + x],
            chroma[Math.min(height - 1, y + 3) * width + x],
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
  for (const value of patch.values) histogram[value]++;
  const quantile = (fraction: number) => {
    let count = 0;
    for (let i = 255; i >= 0; i--) {
      count += histogram[i];
      if (count >= patch.values.length * fraction) return i;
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
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      if (values[y * width + x] >= threshold) points.push(x - width / 2, y);
    }
  }
  let tilt = 0;
  let best = 0;
  const steps = Math.floor(0.25 / increment);
  for (let step = -steps; step <= steps; step++) {
    const angle = step * increment;
    histogram.fill(0);
    for (let i = 0; i < points.length; i += 2) {
      histogram[Math.round((points[i + 1] - angle * points[i]) / 2) + margin]++;
    }
    let score = 0;
    for (const count of histogram) score += count * count;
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
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      if (values[y * width + x] >= threshold)
        points.push(x + padding, y - height / 2 - tilt * (x - width / 2));
    }
  }
  let best = 0;
  let slant = 0;
  for (let step = -12; step <= 12; step++) {
    const slope = step * 0.025;
    histogram.fill(0);
    for (let i = 0; i < points.length; i += 2) {
      histogram[Math.round(points[i] + slope * points[i + 1])]++;
    }
    let score = 0;
    for (const count of histogram) score += count * count;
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
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const x0 = x - paddingX;
      const y0 = y - paddingY;
      const sourceX = Math.round(x0 - slant * (y0 - patch.height / 2));
      const sourceY = Math.round(y0 + tilt * (sourceX - patch.width / 2));
      if (
        sourceX >= 0 &&
        sourceX < patch.width &&
        sourceY >= 0 &&
        sourceY < patch.height
      ) {
        values[y * width + x] = patch.values[sourceY * patch.width + sourceX];
      }
    }
  }
  return { width, height, values, bounds: { paddingX, paddingY, tilt, slant } };
}

function spans(counts: Uint16Array, cutoff: number, gap = 0) {
  const result: Span[] = [];
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] < cutoff) continue;
    const last = result.at(-1);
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
  for (let y = 0; y < raster.height; y++) {
    for (let x = from; x <= to; x++) {
      if (raster.values[y * raster.width + x] >= threshold) counts[y]++;
    }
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
  for (let y = from; y <= to; y++) {
    for (let x = 0; x < raster.width; x++) {
      if (raster.values[y * raster.width + x] >= threshold) counts[x]++;
    }
  }
  return counts;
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
    Math.max(4, Math.max(...histogram) * 0.22),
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

export function recognizeScale(
  frame: ScalePixels,
  rescue?: DigitRescue,
): ScaleReadResult {
  const colors: Parameters<typeof locateDisplays>[1] = ["green", "red", "blue"];
  const neutral: Parameters<typeof locateDisplays>[1] = ["light", "dark"];
  let proposals = locateDisplays(frame, colors);
  if (!proposals.length) proposals = locateDisplays(frame, neutral);
  const standard = readProposals(frame, proposals, "standard");
  if (standard.status === "read" || standard.candidates.length > 1)
    return standard;
  const colorProposals = locateDisplays(frame, colors, true);
  const localColors = readProposals(frame, colorProposals, "contrast", rescue);
  const fallback =
    localColors.status === "no_display"
      ? readProposals(
          frame,
          locateDisplays(frame, neutral, true),
          "contrast",
          rescue,
        )
      : localColors;
  let candidates = agree([
    ...standard.candidates,
    ...fallback.candidates,
  ]).candidates;
  if (
    candidates.length === 1 &&
    (fallback.status === "read" ||
      (standard.candidates.length === 1 && fallback.candidates.length === 1))
  )
    return { status: "read", reading: candidates[0], candidates };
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
      return { status: "read", reading: candidates[0], candidates };
  }
  return {
    status:
      standard.status === "no_display" && fallback.status === "no_display"
        ? "no_display"
        : "unreadable",
    candidates,
  };
}
