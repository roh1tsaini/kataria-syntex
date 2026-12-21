import { registerDataCache } from "@kataria-syntex/app-core/data-caches";

/** The unit staff read and type weights in on a form. */
export type WeightUnit = "kg" | "g";

/** Forms whose weights share one remembered kg/g choice per company. */
export type WeightUnitForm = "receipt" | "packing" | "challan";

const unitsByCompany = new Map<
  string,
  Partial<Record<WeightUnitForm, WeightUnit>>
>();
registerDataCache(() => unitsByCompany.clear());

/** The kg/g choice staff last used on a form, for the signed-in company. */
export function readFormWeightUnit(
  companyId: string | null,
  form: WeightUnitForm,
): WeightUnit {
  if (!companyId) return "kg";
  return unitsByCompany.get(companyId)?.[form] ?? "kg";
}

export function rememberFormWeightUnit(
  companyId: string,
  form: WeightUnitForm,
  unit: WeightUnit,
): void {
  unitsByCompany.set(companyId, {
    ...unitsByCompany.get(companyId),
    [form]: unit,
  });
}

/**
 * Converts typed weight text between kg and g, or returns it unchanged when
 * it is blank or unreadable. Typed values keep their exact magnitude, so
 * switching back to the unit they were typed in restores them.
 */
export function convertWeightText(
  text: string,
  from: WeightUnit,
  to: WeightUnit,
): string {
  if (from === to) return text;
  const raw = text.trim();
  if (!raw) return text;
  const value = Number(raw);
  if (!Number.isFinite(value)) return text;
  const kg = from === "g" ? value / 1000 : value;
  const out = to === "g" ? kg * 1000 : kg;
  return String(Number(out.toPrecision(15)));
}

/** Stored kg shown in a unit as typed text. */
export function weightTextFromKg(kg: number, unit: WeightUnit): string {
  const value = unit === "g" ? kg * 1000 : kg;
  return String(Number(value.toPrecision(15)));
}
