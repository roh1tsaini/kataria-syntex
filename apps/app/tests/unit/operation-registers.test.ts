import { describe, expect, test } from "bun:test";
import {
  challanDraftFieldsSchema,
  challanFieldsSchema,
  challanRecordSchema,
  challanSaveSchema,
} from "@kataria-syntex/shared";
import { buildChallanRecord } from "../../src/server/modules/operation-register-rules";

const UUID_2 = "22222222-2222-4222-8222-222222222222";
const COMPANY = "comp-1";

function baseChallanSave() {
  return challanSaveSchema.parse({
    revision: null,
    reason: "",
    fields: {
      companyId: COMPANY,
      challanType: "delivery" as const,
      typeId: "delivery",
      typeName: "Delivery Challan",
      date: "2026-11-26",
      partyId: "party-1",
      partyName: "Shree Textiles",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      tareItems: [],
      remarks: "",
      rows: [
        {
          key: "row-1",
          boxNo: "BOX-1",
          lotNo: "KS-101",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "10",
          grossKg: "10.6",
          packingTareKg: "0.6",
        },
      ],
    },
  });
}

describe("operation register domain helpers", () => {
  test("validates challan input schemas strictly", () => {
    const validCustom = {
      ...baseChallanSave().fields,
      challanType: "custom" as const,
      typeName: "Sample Gate Pass",
      typeId: "smp-26",
      rows: [{ ...baseChallanSave().fields.rows[0]! }],
    };
    expect(challanFieldsSchema.safeParse(validCustom).success).toBe(true);
  });

  test("draft input accepts incomplete empty fields and preserves entered details", () => {
    const empty = challanDraftFieldsSchema.parse({});
    expect(empty.challanType).toBe("delivery");
    expect(empty.partyId).toBeNull();
    expect(empty.date).toBe("");
    expect(empty.rows).toEqual([]);
    const partial = challanDraftFieldsSchema.parse({
      companyId: COMPANY,
      challanType: "custom",
      typeId: "ch1",
      partyName: "Shree Textiles",
      rows: [
        {
          key: "r1",
          boxNo: "BOX-1",
          lotNo: "L1",
          denier: "150D",
          cones: "10",
          grossKg: "12.345",
          packingTareKg: "0.2",
          skipTareIds: ["tube"],
        },
      ],
    });
    expect(partial.rows[0]).toMatchObject({
      boxNo: "BOX-1",
      cones: "10",
      grossKg: "12.345",
      packingTareKg: "0.2",
      skipTareIds: ["tube"],
    });
  });

  test("buildChallanRecord sums totals, and an edit needs no reason but keeps its type", () => {
    const created = buildChallanRecord(
      baseChallanSave(),
      null,
      UUID_2,
      "2026-11-26T10:00:00.000Z",
      { challanNo: "DC1-1", typeName: "Delivery Challan" },
    );
    expect(created.challanNo).toBe("DC1-1");
    expect(created.totalRows).toBe(1);
    expect(created.totalBags).toBe(1);
    expect(created.totalCones).toBe(10);
    expect(created.totalNetKg).toBe(10);

    const edit = (fields: object) =>
      buildChallanRecord(
        { ...baseChallanSave(), revision: 1, ...fields },
        created,
        UUID_2,
        "2026-11-27T10:00:00.000Z",
        { challanNo: "DC1-1", typeName: "Delivery Challan" },
      );
    expect(edit({ reason: "  " })).toMatchObject({ reason: "", revision: 2 });
    expect(() =>
      edit({ fields: { ...baseChallanSave().fields, typeId: "other" } }),
    ).toThrow("challan_type_fixed");
  });

  test("decodes stored challan records", () => {
    const storedChallan = challanRecordSchema.parse({
      id: UUID_2,
      companyId: COMPANY,
      challanType: "delivery",
      typeId: "delivery",
      typeName: "Delivery Challan",
      date: "2026-11-26",
      partyId: "party-1",
      partyName: "Shree Textiles",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      tareItems: [],
      remarks: "",
      rows: [
        {
          key: "r1",
          boxNo: "BOX-1",
          lotNo: "KS-10",
          denier: "150D",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "10",
          grossKg: "10",
          packingTareKg: "",
          skipTareIds: [],
          packType: "box",
          orderId: null,
          lotId: null,
        },
      ],
      revision: 1,
      updatedAt: "2026-11-26T10:00:00.000Z",
      reason: "",
      challanNo: "DC1-1",
      financialYear: "FY 2026-27",
      finishOrderIds: [],
      totalRows: 1,
      totalBags: 1,
      totalCones: 10,
      totalGrossKg: 10,
      totalLessKg: 0,
      totalNetKg: 10,
    });
    expect(storedChallan.financialYear).toBe("FY 2026-27");
  });
});
