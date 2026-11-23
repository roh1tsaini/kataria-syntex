import {
  hiddenBias,
  hiddenBiasScale,
  inputWeights,
  inputWeightsScale,
  outputBias,
  outputBiasScale,
  outputWeights,
  outputWeightsScale,
} from "./digit-weights";

const columns = 12;
const rows = 18;

function unpack(data: string, scale: number) {
  return Float32Array.from(atob(data), (byte) => {
    const value = byte.charCodeAt(0);
    return (value < 128 ? value : value - 256) * scale;
  });
}

const first = unpack(inputWeights, inputWeightsScale);
const firstBias = unpack(hiddenBias, hiddenBiasScale);
const second = unpack(outputWeights, outputWeightsScale);
const secondBias = unpack(outputBias, outputBiasScale);

type DigitRescue = NonNullable<Parameters<typeof recognizeScale>[1]>;

export const rescueDigit: DigitRescue = (cell) => {
  const [best, second] = rankSegments(cell.evidence, true);
  // A learned guess can support a weak match when the visible strokes agree.
  if (best.weakest < 0.48 || best.score - second.score < 0.018) return;
  const { values, stride, left, top, width, height, low, high } = cell;
  const guess = classifyDigit(
    values,
    stride,
    left,
    top,
    width,
    height,
    low,
    high,
  );
  if (guess.digit === best.digit && guess.margin >= 6)
    return { digit: guess.digit, weakest: 0.73 };
};

function classifyDigit(
  values: Uint8Array,
  stride: number,
  left: number,
  top: number,
  width: number,
  height: number,
  low: number,
  high: number,
) {
  const cell = new Float32Array(rows * columns);
  const range = high - low;
  for (let y = 0; y < rows; y++) {
    const sourceY = top + ((y + 0.5) * (height - 1)) / rows;
    const iy = Math.floor(sourceY);
    const dy = sourceY - iy;
    for (let x = 0; x < columns; x++) {
      const sourceX = left + ((x + 0.5) * (width - 1)) / columns;
      const ix = Math.floor(sourceX);
      const dx = sourceX - ix;
      const i = iy * stride + ix;
      const above = values[i] * (1 - dx) + values[i + 1] * dx;
      const below = values[i + stride] * (1 - dx) + values[i + stride + 1] * dx;
      const value = (above * (1 - dy) + below * dy - low) / range;
      cell[y * columns + x] = Math.max(0, Math.min(1, value));
    }
  }
  const hidden = firstBias.map((bias, h) =>
    Math.max(0, dot(bias, cell, first, h)),
  );
  const scores = secondBias.map((bias, d) => dot(bias, hidden, second, d));
  let digit = 0;
  let runnerUp = -Infinity;
  for (let i = 1; i < scores.length; i++) {
    if (scores[i] > scores[digit]) {
      runnerUp = scores[digit];
      digit = i;
    } else runnerUp = Math.max(runnerUp, scores[i]);
  }
  return { digit, margin: scores[digit] - runnerUp };
}

function dot(
  bias: number,
  values: Float32Array,
  weights: Float32Array,
  neuron: number,
) {
  let score = bias;
  const start = neuron * values.length;
  for (let i = 0; i < values.length; i++)
    score += values[i] * weights[start + i];
  return score;
}
import { rankSegments } from "../../src/main/lib/scale-reading/digits";
import type { recognizeScale } from "../../src/main/lib/scale-reading/recognize";
