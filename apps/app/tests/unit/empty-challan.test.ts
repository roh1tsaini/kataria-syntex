import { expect, test } from "bun:test";
import { isEmptyChallan, rowsByLot } from "@kataria-syntex/shared/challan-core";

const box = {
  boxNo: "",
  cones: "",
  grossKg: "",
  packingTareKg: "",
  packType: "bag",
};
const row = { ...box, lotNo: " ", denier: "", colorId: null, orderId: null };
const empty = {
  challanType: "delivery",
  typeId: "delivery",
  date: "2026-12-26",
  partyId: null,
  jobWorkerId: null,
  remarks: "  ",
  tareItems: [],
  rows: [row, row],
  lots: [{ ...row, allocations: [], redyeOf: [], boxes: [box, box] }],
};

test("what the app fills in by itself leaves a challan empty", () => {
  expect(isEmptyChallan(empty)).toBe(true);
  expect(isEmptyChallan({})).toBe(true);
});

test("one thing entered is enough", () => {
  const lot = empty.lots[0];
  for (const change of [
    { partyId: "p" },
    { jobWorkerId: "w" },
    { remarks: "x" },
    { tareItems: [{}] },
    ...["boxNo", "cones", "grossKg", "packingTareKg", "bags"].flatMap(
      (field) => [
        { rows: [row, { ...row, [field]: "1" }] },
        { lots: [{ ...row, boxes: [box, { ...box, [field]: "1" }] }] },
      ],
    ),
    ...["lotNo", "denier", "colorId", "orderId"].flatMap((field) => [
      { rows: [{ ...row, [field]: "1" }] },
      { lots: [{ ...lot, [field]: "1", boxes: [box] }] },
    ]),
  ])
    expect(isEmptyChallan({ ...empty, ...change })).toBe(false);
});

test("rows of one lot stand together, lots as they were first entered", () => {
  const rows = ["B", "A", "b ", "A"].map((lotNo, at) => ({ lotNo, at }));
  expect(rowsByLot(rows).map(({ at }) => at)).toEqual([0, 2, 1, 3]);
});
