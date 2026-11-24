/**
 * Geometry for the home-page thread (thread-story.tsx). Pure functions, so
 * they are unit tested and safe to import anywhere.
 */

export type Point = { x: number; y: number };

const format = (value: number) => String(Math.round(value * 10) / 10);

/**
 * A smooth SVG path through every point, in order: centripetal Catmull-Rom
 * converted to cubic Bezier segments. Centripetal spacing never loops or
 * overshoots when anchors sit at uneven distances, so the thread bends
 * through each anchor without kinks.
 */
export function smoothPath(points: readonly Point[]): string {
  if (points.length === 0) return "";
  const first = points[0];
  if (points.length === 1) return `M${format(first.x)} ${format(first.y)}`;
  let d = `M${format(first.x)} ${format(first.y)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const [c1, c2] = controlPoints(p0, p1, p2, p3);
    d += `C${format(c1.x)} ${format(c1.y)} ${format(c2.x)} ${format(c2.y)} ${format(p2.x)} ${format(p2.y)}`;
  }
  return d;
}

function controlPoints(
  p0: Point,
  p1: Point,
  p2: Point,
  p3: Point,
): [Point, Point] {
  const d1 = Math.sqrt(Math.hypot(p1.x - p0.x, p1.y - p0.y));
  const d2 = Math.sqrt(Math.hypot(p2.x - p1.x, p2.y - p1.y));
  const d3 = Math.sqrt(Math.hypot(p3.x - p2.x, p3.y - p2.y));
  const d1s = d1 * d1;
  const d2s = d2 * d2;
  const d3s = d3 * d3;

  const c1 =
    d1 === 0 || d2 === 0
      ? p1
      : {
          x:
            (d1s * p2.x - d2s * p0.x + (2 * d1s + 3 * d1 * d2 + d2s) * p1.x) /
            (3 * d1 * (d1 + d2)),
          y:
            (d1s * p2.y - d2s * p0.y + (2 * d1s + 3 * d1 * d2 + d2s) * p1.y) /
            (3 * d1 * (d1 + d2)),
        };
  const c2 =
    d3 === 0 || d2 === 0
      ? p2
      : {
          x:
            (d3s * p1.x - d2s * p3.x + (2 * d3s + 3 * d3 * d2 + d2s) * p2.x) /
            (3 * d3 * (d3 + d2)),
          y:
            (d3s * p1.y - d2s * p3.y + (2 * d3s + 3 * d3 * d2 + d2s) * p2.y) /
            (3 * d3 * (d3 + d2)),
        };
  return [c1, c2];
}

/**
 * Lookup from a page depth to the length of thread drawn by then. `lengths`
 * and `depths` come from sampling the path; `depths` holds the deepest point
 * reached so far, so the lookup never runs backwards on a rising bend.
 */
export type DepthTable = { lengths: Float64Array; depths: Float64Array };

export function buildDepthTable(
  samples: ReadonlyArray<{ length: number; y: number }>,
): DepthTable {
  const lengths = new Float64Array(samples.length);
  const depths = new Float64Array(samples.length);
  let deepest = -Infinity;
  samples.forEach((sample, index) => {
    deepest = Math.max(deepest, sample.y);
    lengths[index] = sample.length;
    depths[index] = deepest;
  });
  return { lengths, depths };
}

/** Thread length drawn when the draw line sits at `depth`. */
export function lengthAtDepth(table: DepthTable, depth: number): number {
  const { lengths, depths } = table;
  const last = depths.length - 1;
  if (last < 0 || depth <= depths[0]) return 0;
  if (depth >= depths[last]) return lengths[last];
  let low = 0;
  let high = last;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (depths[mid] <= depth) low = mid;
    else high = mid;
  }
  const span = depths[high] - depths[low];
  const t = span > 0 ? (depth - depths[low]) / span : 1;
  return lengths[low] + (lengths[high] - lengths[low]) * t;
}
