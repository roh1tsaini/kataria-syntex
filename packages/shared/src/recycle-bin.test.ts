import { describe, expect, test } from "bun:test";
import {
  OPERATIONAL_RECYCLE_BIN_ENTITIES,
  RECYCLE_BIN_ENTITIES,
  SHARED_RECYCLE_BIN_ENTITIES,
  recycleBinEntitySchema,
  recycleBinItemSchema,
} from "./recycle-bin";

describe("recycle bin entities", () => {
  test("supports all operational records, color recipes and five masters", () => {
    expect([...RECYCLE_BIN_ENTITIES]).toEqual([
      "order",
      "packing",
      "challan",
      "job_work_send",
      "job_work_receive",
      "color_recipe",
      "company",
      "party",
      "quality",
      "color",
      "tare_item",
    ]);
    for (const entity of RECYCLE_BIN_ENTITIES) {
      expect(recycleBinEntitySchema.safeParse(entity).success).toBe(true);
    }
    expect(recycleBinEntitySchema.safeParse("unknown").success).toBe(false);
  });

  test("splits operational records from shared masters and recipes", () => {
    expect([...OPERATIONAL_RECYCLE_BIN_ENTITIES]).toEqual([
      "order",
      "packing",
      "challan",
      "job_work_send",
      "job_work_receive",
    ]);
    expect([...SHARED_RECYCLE_BIN_ENTITIES]).toEqual([
      "company",
      "party",
      "quality",
      "color",
      "tare_item",
      "color_recipe",
    ]);
    expect(
      [
        ...OPERATIONAL_RECYCLE_BIN_ENTITIES,
        ...SHARED_RECYCLE_BIN_ENTITIES,
      ].sort(),
    ).toEqual([...RECYCLE_BIN_ENTITIES].sort());
  });

  test("a shared master item carries a null company name", () => {
    const item = recycleBinItemSchema.parse({
      entity: "quality",
      id: "quality-1",
      title: "30D",
      description: "Denier / quality",
      companyName: null,
      deletedAt: "2026-01-01T00:00:00.000Z",
      purgeAt: "2026-01-31T00:00:00.000Z",
    });
    expect(item.entity).toBe("quality");
    expect(item.companyName).toBeNull();
    expect(item.swatchHex).toBeUndefined();
  });

  test("a binned color recipe may carry a normalized swatch hex", () => {
    const item = recycleBinItemSchema.parse({
      entity: "color_recipe",
      id: "recipe-1",
      title: "150/48 · Maroon",
      description: "No note",
      companyName: null,
      deletedAt: "2026-01-01T00:00:00.000Z",
      purgeAt: "2026-01-31T00:00:00.000Z",
      swatchHex: "#7a1e2e",
    });
    expect(item.swatchHex).toBe("#7a1e2e");
    expect(
      recycleBinItemSchema.safeParse({
        ...item,
        swatchHex: "#7A1E2E",
      }).success,
    ).toBe(false);
  });
});
