import type { ScaleReading } from "./types";

// Top, upper right, lower right, bottom, lower left, upper left, middle.
const segments = [
  [1, 1, 1, 1, 1, 1, 0],
  [0, 1, 1, 0, 0, 0, 0],
  [1, 1, 0, 1, 1, 0, 1],
  [1, 1, 1, 1, 0, 0, 1],
  [0, 1, 1, 0, 0, 1, 1],
  [1, 0, 1, 1, 0, 1, 1],
  [1, 0, 1, 1, 1, 1, 1],
  [1, 1, 1, 0, 0, 0, 0],
  [1, 1, 1, 1, 1, 1, 1],
  [1, 1, 1, 1, 0, 1, 1],
];

const hookedSeven = [1, 1, 1, 0, 0, 1, 0];

export function rankSegments(evidence: number[], allowHookedSeven = false) {
  const scorePattern = (pattern: number[], digit: number) => ({
    digit,
    // Weak evidence in a single zone can change the number, even when six zones agree.
    weakest: Math.min(
      ...pattern.map((on, i) => (on ? evidence[i] : 1 - evidence[i])),
    ),
    score:
      pattern.reduce(
        (sum, on, i) => sum + (on ? evidence[i] : 1 - evidence[i]),
        0,
      ) / 7,
  });
  const digits = segments.map(scorePattern);
  if (allowHookedSeven) {
    const hooked = scorePattern(hookedSeven, 7);
    if (hooked.score > digits[7].score) digits[7] = hooked;
  }
  return digits.sort((a, b) => b.score - a.score);
}

export function matchSegments(evidence: number[], allowHookedSeven = false) {
  const [best, runnerUp] = rankSegments(evidence, allowHookedSeven);
  if (best.weakest < 0.55 || best.score - runnerUp.score < 0.026) return;
  return best;
}

export function parseReading(
  text: string,
  confidence: number,
): ScaleReading | undefined {
  if (!/^-?\d{3,6}$|^-?\d{1,5}\.\d{1,3}$/.test(text)) return;
  if (text.replace(/[-.]/g, "").length > 6) return;
  return { text, kg: Number(text), confidence };
}

export function agree(candidates: (ScaleReading | undefined)[]) {
  const reads = candidates.filter((candidate) => candidate !== undefined);
  const strongest = new Map<string, ScaleReading>();
  for (const reading of reads) {
    const previous = strongest.get(reading.text);
    if (!previous || reading.confidence > previous.confidence)
      strongest.set(reading.text, reading);
  }
  return {
    candidates: [...strongest.values()].sort(
      (a, b) => b.confidence - a.confidence,
    ),
    reading:
      strongest.size === 1 && reads.length >= 2
        ? strongest.values().next().value
        : undefined,
  };
}
