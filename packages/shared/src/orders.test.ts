import { describe, expect, test } from "bun:test";
import {
  DEFAULT_ORDER_PREFIX,
  findDuplicateOrderMatches,
  orderCreateInputSchema,
  orderLinkedRecordSchema,
  orderNumberingSaveSchema,
  orderNumberingSchema,
  orderRecordSchema,
  orderRegisterQuerySchema,
  orderSaveResultSchema,
  orderStatusActionSchema,
  orderUpdateInputSchema,
} from "./orders";

const entry = {
  partyId: "party",
  deliveryLocationId: null,
  denier: "30",
  colorId: null,
  jobWorkerId: null,
  targetKg: null,
  targetCones: null,
  notes: null,
};

const batch = {
  companyId: "company",
  date: "2026-01-02",
  orders: [entry],
};

describe("orders", () => {
  test("validates weight and cones on each order entry", () => {
    for (const targetKg of [0.001, 1.234, 100_000_000])
      expect(
        orderCreateInputSchema.safeParse({
          ...batch,
          orders: [{ ...entry, targetKg }],
        }).success,
      ).toBe(true);
    for (const targetKg of [0, 1.2345, 100_000_001])
      expect(
        orderCreateInputSchema.safeParse({
          ...batch,
          orders: [{ ...entry, targetKg }],
        }).success,
      ).toBe(false);
    for (const targetCones of [1, Number.MAX_SAFE_INTEGER])
      expect(
        orderCreateInputSchema.safeParse({
          ...batch,
          orders: [{ ...entry, targetCones }],
        }).success,
      ).toBe(true);
    for (const targetCones of [0, 1.1, Number.MAX_SAFE_INTEGER + 1])
      expect(
        orderCreateInputSchema.safeParse({
          ...batch,
          orders: [{ ...entry, targetCones }],
        }).success,
      ).toBe(false);
  });

  test("normalizes an optional job worker", () => {
    expect(
      orderCreateInputSchema.parse(batch).orders[0]?.jobWorkerId,
    ).toBeNull();
    expect(
      orderCreateInputSchema.parse({
        ...batch,
        orders: [{ ...entry, jobWorkerId: " worker " }],
      }).orders[0]?.jobWorkerId,
    ).toBe("worker");
    expect(
      orderCreateInputSchema.safeParse({
        ...batch,
        orders: [{ ...entry, jobWorkerId: "   " }],
      }).success,
    ).toBe(false);
  });

  test("validates dates, empty batch and unknown client ids", () => {
    expect(
      orderCreateInputSchema.safeParse({ ...batch, date: "2026-02-30" })
        .success,
    ).toBe(false);
    expect(
      orderCreateInputSchema.safeParse({ ...batch, orders: [] }).success,
    ).toBe(false);
    expect(
      orderCreateInputSchema.safeParse({
        ...batch,
        orders: [{ ...entry, id: "client" }],
      }).success,
    ).toBe(false);
    expect(
      orderUpdateInputSchema.safeParse({
        ...entry,
        date: "2026-01-02",
        revision: 1,
      }).success,
    ).toBe(true);
  });

  test("validates status action and numbering schemas", () => {
    expect(
      orderStatusActionSchema.parse({
        status: "completed",
        reason: "  done  ",
        revision: 2,
      }),
    ).toEqual({ status: "completed", reason: "done", revision: 2 });
    expect(
      orderStatusActionSchema.safeParse({
        target: "order",
        status: "completed",
        reason: null,
        revision: 1,
      }).success,
    ).toBe(false);
    expect(DEFAULT_ORDER_PREFIX).toBe("ORD");
    expect(
      orderNumberingSchema.parse({
        prefix: "ORD",
        suffix: "/26",
        resetOnFinancialYear: true,
        nextNumber: 4,
        nextOrderNo: "ORD-4/26",
      }).nextOrderNo,
    ).toBe("ORD-4/26");
    expect(
      orderNumberingSaveSchema.parse({
        companyId: "c1",
        prefix: " PO ",
        suffix: "",
        resetOnFinancialYear: false,
      }),
    ).toEqual({
      companyId: "c1",
      prefix: "PO",
      suffix: "",
      resetOnFinancialYear: false,
    });
    expect(
      orderNumberingSaveSchema.safeParse({
        companyId: "c1",
        prefix: "PO",
        suffix: "",
        resetOnFinancialYear: false,
        nextNumber: 0,
      }).success,
    ).toBe(false);
  });

  test("validates flat order record and batch save result", () => {
    const record = {
      id: "order-1",
      companyId: "company",
      orderNo: "ORD-1",
      number: 1,
      date: "2026-01-02",
      partyId: "party",
      partyName: "Party",
      deliveryLocationId: null,
      deliveryLocationAddress: null,
      denier: "30",
      colorId: null,
      colorName: null,
      jobWorkerId: null,
      jobWorkerName: null,
      targetKg: 10,
      targetCones: 5,
      notes: null,
      status: "open" as const,
      statusReason: null,
      statusChangedAt: null,
      finishedBy: null,
      revision: 1,
      createdAt: "2026-01-02T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
    };
    expect(orderRecordSchema.parse(record)).toEqual(record);
    expect(orderSaveResultSchema.parse({ orders: [record] })).toEqual({
      orders: [record],
    });
    expect(orderSaveResultSchema.safeParse({ order: record }).success).toBe(
      false,
    );
  });

  test("validates one linked downstream record", () => {
    const linked = {
      kind: "job_work" as const,
      id: "send-1",
      number: "JW1-12",
      date: "2026-01-02",
      partyName: "Shree Dyers",
      netKg: 24.5,
      cones: 10,
      status: "partial",
    };
    expect(orderLinkedRecordSchema.parse(linked)).toEqual(linked);
    expect(
      orderLinkedRecordSchema.safeParse({ ...linked, cones: null }).success,
    ).toBe(true);
    expect(
      orderLinkedRecordSchema.safeParse({ ...linked, kind: "invoice" }).success,
    ).toBe(false);
  });

  test("matches normalized denier and blank color among active orders", () => {
    const matches = [
      { denier: " 30D ", colorId: null, status: "open" as const },
      { denier: "30d", colorId: null, status: "completed" as const },
      { denier: "30d", colorId: "red", status: "open" as const },
    ];
    expect(
      findDuplicateOrderMatches({ denier: "30d", colorId: null }, matches),
    ).toEqual([matches[0]]);
  });
});

describe("orders register date range", () => {
  test("takes two optional days and refuses a day that does not exist", () => {
    const query = { company: "firm", first: "2026-04-01", last: "2026-04-30" };
    expect(orderRegisterQuerySchema.parse(query)).toMatchObject(query);
    expect(
      orderRegisterQuerySchema.parse({ company: "firm" }),
    ).not.toHaveProperty("first");
    for (const bad of [{ first: "2026-02-30" }, { last: "" }])
      expect(
        orderRegisterQuerySchema.safeParse({ company: "firm", ...bad }).success,
      ).toBe(false);
  });
});
