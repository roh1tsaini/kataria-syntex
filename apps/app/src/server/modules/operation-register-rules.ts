import type { ApiCode } from "@kataria-syntex/shared/errors";
import { colorMasterInputSchema } from "@kataria-syntex/shared/masters";
import type { MasterInput, MasterRecord } from "@kataria-syntex/shared/masters";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import {
  challanRecordSchema,
  packingRecordSchema,
} from "@kataria-syntex/shared/packing-challan";
import {
  challanRowWeights,
  packingBoxWeights,
  roundKg3,
} from "@kataria-syntex/shared/packing-challan-core";
import type {
  ChallanRecord,
  ChallanSave,
  PackingRecord,
  PackingSave,
} from "@kataria-syntex/shared/packing-challan";
import type { ColorRecipeSave } from "@kataria-syntex/shared/color-recipe-save";
import type { OperationKind } from "@kataria-syntex/shared/packing-challan-core";
import { REGISTER_BATCH } from "../lib/register-read.ts";

type Color = Extract<MasterRecord, { kind: "color" }>;
type ColorFields = Extract<MasterInput, { kind: "color" }>;

export const REGISTER_PAGE_SIZE = REGISTER_BATCH;

export class RegisterError extends Error {
  constructor(
    public code: ApiCode,
    public status: 400 | 404 | 409 = 409,
  ) {
    super(code);
  }
}

type OperationRecord = PackingRecord | ChallanRecord;

export function stockNeeds(record: OperationRecord | null) {
  const needs = new Map<string, number>();
  if (record && "boxes" in record) {
    needs.set(record.sourceBatchId, record.totalNetKg);
  } else if (record?.challanType === "delivery") {
    for (const row of record.rows) {
      if (!row.sourceBatchId) throw new RegisterError("invalid_request", 400);
      needs.set(
        row.sourceBatchId,
        roundKg3(
          (needs.get(row.sourceBatchId) ?? 0) + challanRowWeights(row).netKg,
        ),
      );
    }
  }
  return needs;
}

export function stockAllocation(
  batch: {
    kg: number | null;
    allocatedKg: number;
    quantityReviewRequired: number;
    allMaterialMoved: number;
  },
  previous: number,
  next: number,
) {
  const allocation = roundKg3(batch.allocatedKg - previous + next);
  if (
    allocation < 0 ||
    (next > previous &&
      (batch.kg === null ||
        batch.quantityReviewRequired ||
        batch.allMaterialMoved ||
        allocation > batch.kg))
  ) {
    throw new RegisterError("operation_stock_unavailable");
  }
  return allocation;
}

export async function buildPackingRecord(
  input: PackingSave,
  existing: PackingRecord | null,
  id: string,
  now: string,
  next: (count: number) => Promise<number>,
): Promise<PackingRecord> {
  const fields = input.fields;
  const previous = new Map(existing?.boxes.map((box) => [box.key, box]));
  const needed = fields.boxes.filter((box) => !previous.has(box.key)).length;
  let sequence = needed ? await next(needed) : 0;
  const boxes = fields.boxes.map((box) => {
    const old = previous.get(box.key);
    return {
      ...box,
      boxNo: old?.boxNo ?? `BOX-${sequence++}`,
      batchId: old?.batchId ?? crypto.randomUUID(),
    };
  });
  const weights = boxes.map((box) =>
    packingBoxWeights(box, fields.tubeGrams, fields.boxGrams),
  );
  return {
    ...fields,
    financialYear: financialYearLabel(fields.date),
    boxes,
    id,
    updatedAt: now,
    revision: (existing?.revision ?? 0) + 1,
    totalBoxes: boxes.length,
    rejectBoxes: boxes.filter((box) => box.isReject).length,
    totalCones: weights.reduce((total, row) => total + row.cones, 0),
    totalGrossKg: roundKg3(
      weights.reduce((total, row) => total + row.grossKg, 0),
    ),
    totalLessKg: roundKg3(
      weights.reduce((total, row) => total + row.lessKg, 0),
    ),
    totalNetKg: roundKg3(weights.reduce((total, row) => total + row.netKg, 0)),
  };
}

export function buildChallanRecord(
  input: ChallanSave,
  previous: ChallanRecord | null,
  id: string,
  now: string,
  number: string,
): ChallanRecord {
  const fields = input.fields;
  if (
    previous &&
    (!input.reason.trim() ||
      previous.seriesCode !== fields.seriesCode ||
      previous.challanType !== fields.challanType)
  ) {
    throw new RegisterError("operation_challan_reason_required", 400);
  }
  const weights = fields.rows.map(challanRowWeights);
  return {
    ...fields,
    financialYear:
      previous?.financialYear ||
      financialYearLabel(previous?.date ?? fields.date),
    id,
    updatedAt: now,
    revision: (previous?.revision ?? 0) + 1,
    reason: input.reason.trim(),
    challanNo: number,
    totalRows: fields.rows.length,
    totalBags: fields.rows.reduce((total, row) => total + Number(row.bags), 0),
    totalCones: fields.rows.reduce(
      (total, row) => total + Number(row.cones),
      0,
    ),
    totalGrossKg: roundKg3(
      weights.reduce((total, row) => total + row.grossKg, 0),
    ),
    totalLessKg: roundKg3(
      weights.reduce((total, row) => total + row.lessKg, 0),
    ),
    totalNetKg: roundKg3(weights.reduce((total, row) => total + row.netKg, 0)),
  };
}

export function restoreOperationSnapshot(
  kind: OperationKind,
  live: OperationRecord,
  rawSnapshot: string,
  version: number,
  now: string,
): OperationRecord {
  let parsedSnapshot: unknown;
  try {
    parsedSnapshot = JSON.parse(rawSnapshot);
  } catch {
    throw new RegisterError("invalid_request", 400);
  }
  if (kind === "packing" && "boxes" in live) {
    const parsed = packingRecordSchema.safeParse(parsedSnapshot);
    if (!parsed.success) throw new RegisterError("invalid_request", 400);
    return {
      ...parsed.data,
      id: live.id,
      companyId: live.companyId,
      financialYear:
        parsed.data.financialYear || financialYearLabel(parsed.data.date),
      revision: live.revision + 1,
      updatedAt: now,
    };
  }
  if (kind === "challan" && "challanNo" in live) {
    const parsed = challanRecordSchema.safeParse(parsedSnapshot);
    if (!parsed.success) throw new RegisterError("invalid_request", 400);
    return {
      ...parsed.data,
      id: live.id,
      companyId: live.companyId,
      challanNo: live.challanNo,
      seriesCode: live.seriesCode,
      challanType: live.challanType,
      financialYear: live.financialYear || financialYearLabel(live.date),
      revision: live.revision + 1,
      updatedAt: now,
      reason: `Restored version ${version}`,
    };
  }
  throw new RegisterError("invalid_request", 400);
}

export function mergeRecipe(
  input: ColorRecipeSave,
  color: Color | null,
): ColorFields {
  const old = color?.recipes.find((recipe) => recipe.id === input.recipe.id);
  if ((old?.version ?? null) !== input.expectedVersion) {
    throw new RegisterError("operation_revision_changed");
  }
  const recipes = old
    ? (color?.recipes ?? []).map((recipe) =>
        recipe.id === old.id ? input.recipe : recipe,
      )
    : [...(color?.recipes ?? []), input.recipe];
  if (recipes.length > 50)
    throw new RegisterError("operation_recipe_limit", 400);
  const shade = color ? mergeRecipeShade(input, color) : input;
  return colorMasterInputSchema.parse({
    ...color,
    kind: "color",
    name: shade.shadeName,
    code: shade.shadeCode,
    isDark: shade.isDark,
    recipes,
  });
}

type RecipeShade = NonNullable<ColorRecipeSave["expectedShade"]>;

function sameShade(a: RecipeShade, b: RecipeShade) {
  return (
    a.shadeName === b.shadeName &&
    a.shadeCode === b.shadeCode &&
    a.isDark === b.isDark
  );
}

function mergeRecipeShade(input: ColorRecipeSave, color: Color): RecipeShade {
  const current = {
    shadeName: color.name,
    shadeCode: color.code,
    isDark: color.isDark,
  };
  if (sameShade(input, current)) return current;
  const expected = input.expectedShade;
  if (expected && sameShade(input, expected)) return current;
  if (expected && sameShade(current, expected)) return input;
  throw new RegisterError("operation_revision_changed");
}
