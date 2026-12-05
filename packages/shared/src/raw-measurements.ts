import { number } from "zod";
import type { RefinementCtx } from "zod";

export type RawMeasurements = {
  netKg: number | null;
  grossKg: number | null;
  tareKg: number | null;
};

function hasAtMostThreeDecimals(value: number): boolean {
  return value === Math.round(value * 1000) / 1000;
}

export const rawStockKg = number().finite().min(0).max(100_000_000);
export const rawMeasurementKg = rawStockKg.refine(
  hasAtMostThreeDecimals,
  "Use no more than three decimal places.",
);
export const positiveRawMeasurementKg = rawMeasurementKg.min(0.001);

function grossLessTareGrams({ grossKg, tareKg }: RawMeasurements) {
  return grossKg === null || tareKg === null
    ? null
    : Math.round(grossKg * 1000) - Math.round(tareKg * 1000);
}

export function checkRawMeasurements(
  value: RawMeasurements,
  ctx: RefinementCtx,
) {
  const measuredNet = grossLessTareGrams(value);
  const net = value.netKg === null ? null : Math.round(value.netKg * 1000);
  if (measuredNet !== null && measuredNet < 1) {
    ctx.addIssue({
      code: "custom",
      path: ["tareKg"],
      message: "Tare must be below gross.",
    });
  } else if (measuredNet !== null && net !== null && measuredNet !== net) {
    ctx.addIssue({
      code: "custom",
      path: ["netKg"],
      message: "Net must equal gross minus tare.",
    });
  } else if (
    measuredNet === null &&
    value.grossKg !== null &&
    net !== null &&
    Math.round(value.grossKg * 1000) < net
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["grossKg"],
      message: "Gross can't be below net.",
    });
  }
}

export function deriveRawNet<T extends RawMeasurements>(value: T) {
  const net = grossLessTareGrams(value);
  return { ...value, netKg: value.netKg ?? (net === null ? null : net / 1000) };
}
