import { describe, expect, test } from "bun:test";
import {
  deriveOrderStatus,
  emptyOrderProgress,
  findDuplicateOrderMatches,
  formatOrderNumber,
  orderInputSchema,
  orderCreateInputSchema,
  orderUpdateInputSchema,
  orderLineInputSchema,
  orderLinkedRecordSchema,
  orderProgressSchema,
  type OrderStatus,
} from "./orders";
const line = {
  denier: "30",
  colorId: null,
  jobWorkerId: null,
  targetKg: null,
  targetCones: null,
};
const order = {
  date: "2026-01-02",
  dueDate: null,
  partyId: "party",
  deliveryLocationId: null,
  notes: null,
  lines: [line],
};
describe("orders", () => {
  test("formats order numbers", () => {
    expect(formatOrderNumber(1)).toBe("ORD-1");
    expect(formatOrderNumber(42)).toBe("ORD-42");
  });
  test("derives every pair of statuses and empty", () => {
    const statuses: OrderStatus[] = [
      "open",
      "in_progress",
      "completed",
      "cancelled",
    ];
    const expected: OrderStatus[][] = [
      ["open", "in_progress", "in_progress", "in_progress"],
      ["in_progress", "in_progress", "in_progress", "in_progress"],
      ["in_progress", "in_progress", "completed", "completed"],
      ["in_progress", "in_progress", "completed", "cancelled"],
    ];
    expect(deriveOrderStatus([])).toBe("open");
    statuses.forEach((a, i) =>
      statuses.forEach((b, j) =>
        expect(deriveOrderStatus([{ status: a }, { status: b }])).toBe(
          expected[i]?.[j],
        ),
      ),
    );
  });
  test("validates weight and cones", () => {
    for (const targetKg of [0.001, 1.234, 100_000_000])
      expect(
        orderLineInputSchema.safeParse({ ...line, targetKg }).success,
      ).toBe(true);
    for (const targetKg of [0, 1.2345, 100_000_001])
      expect(
        orderLineInputSchema.safeParse({ ...line, targetKg }).success,
      ).toBe(false);
    for (const targetCones of [1, Number.MAX_SAFE_INTEGER])
      expect(
        orderLineInputSchema.safeParse({ ...line, targetCones }).success,
      ).toBe(true);
    for (const targetCones of [0, 1.1, Number.MAX_SAFE_INTEGER + 1])
      expect(
        orderLineInputSchema.safeParse({ ...line, targetCones }).success,
      ).toBe(false);
  });
  test("normalizes an optional row job worker", () => {
    expect(orderLineInputSchema.parse(line).jobWorkerId).toBeNull();
    expect(
      orderLineInputSchema.parse({ ...line, jobWorkerId: " worker " })
        .jobWorkerId,
    ).toBe("worker");
    expect(
      orderLineInputSchema.safeParse({ ...line, jobWorkerId: "   " }).success,
    ).toBe(false);
  });
  test("validates dates and unique line ids", () => {
    expect(
      orderInputSchema.safeParse({ ...order, dueDate: "2026-01-01" }).success,
    ).toBe(false);
    expect(
      orderInputSchema.safeParse({ ...order, date: "2026-02-30" }).success,
    ).toBe(false);
    expect(
      orderInputSchema.safeParse({
        ...order,
        lines: [
          { ...line, id: "a" },
          { ...line, id: "a" },
        ],
      }).success,
    ).toBe(false);
  });
  test("create rejects line ids while updates accept them", () => {
    const withId = { ...order, lines: [{ ...line, id: "line" }] };
    expect(
      orderCreateInputSchema.safeParse({ ...withId, companyId: "company" })
        .success,
    ).toBe(false);
    expect(
      orderCreateInputSchema.safeParse({ ...order, companyId: "company" })
        .success,
    ).toBe(true);
    expect(
      orderUpdateInputSchema.safeParse({ ...withId, revision: 1 }).success,
    ).toBe(true);
    expect(
      orderCreateInputSchema.safeParse({
        ...order,
        companyId: "company",
        dueDate: "2026-01-01",
      }).success,
    ).toBe(false);
  });
  test("starts an empty progress trace at zero and validates every quantity", () => {
    const empty = emptyOrderProgress();
    expect(orderProgressSchema.parse(empty)).toEqual(empty);
    expect(Object.values(empty).every((value) => value === 0)).toBe(true);
    expect("packedKg" in empty).toBe(false);
    expect("packedCones" in empty).toBe(false);
    expect(
      orderProgressSchema.safeParse({ ...empty, sentKg: -1 }).success,
    ).toBe(false);
    expect(
      orderProgressSchema.safeParse({ ...empty, dispatchedCones: 1.5 }).success,
    ).toBe(false);
  });
  test("validates one linked downstream record", () => {
    const linked = {
      kind: "job_work_send" as const,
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
  test("matches normalized denier and undyed color among active orders", () => {
    const matches = [
      { denier: " 30D ", colorId: null, status: "open" as const },
      { denier: "30d", colorId: null, status: "completed" as const },
      { denier: "30d", colorId: "red", status: "open" as const },
    ];
    expect(
      findDuplicateOrderMatches([{ denier: "30d", colorId: null }], matches),
    ).toEqual([matches[0]]);
  });
  test("rejects per-row notes on order line input", () => {
    expect(
      orderLineInputSchema.safeParse({ ...line, notes: "no row notes" })
        .success,
    ).toBe(false);
  });
});
