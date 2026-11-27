import { expect, test } from "bun:test";
import { masterInputSchema, type OrderRecord } from "@kataria-syntex/shared";
import {
  BLANK_FIELD_VALUE,
  compareFields,
  masterFields,
  orderFields,
  rawFields,
} from "./history-diff";
test("compares identities and empty values", () => {
  const payload = {
    versions: [],
    companyNames: {},
    partyNames: { a: "Same", b: "Same" },
  };
  const raw = {
    entryKind: "receipt" as const,
    date: "2026-01-01",
    supplierId: "a",
    ownerId: "a",
    lotNo: null,
    netKg: 1,
    grossKg: null,
    tareKg: null,
    bags: null,
    eachBagKg: null,
    cones: null,
    boxes: null,
    notes: null,
    denier: null,
    doNo: null,
    challanNo: null,
    invoiceNo: null,
    creditNoteWithStock: false,
  };
  const rows = compareFields(
    rawFields(raw, payload),
    rawFields({ ...raw, supplierId: "b", lotNo: "<b>Lot</b>" }, payload),
  );
  expect(rows.map((row) => row.label)).toEqual(["Sender", "Lot"]);
  expect(rows[1]?.before).toBe(BLANK_FIELD_VALUE);
  expect(rows[1]?.after).toBe("<b>Lot</b>");
  expect(
    compareFields(
      rawFields(raw, payload),
      rawFields({ ...raw, tareKg: 0 }, payload),
    ),
  ).toMatchObject([
    { label: "Tare", before: BLANK_FIELD_VALUE, after: "0 kg" },
  ]);
  expect(
    compareFields(
      rawFields({ ...raw, supplierId: null }, payload),
      rawFields({ ...raw, supplierId: null, notes: "Box reference" }, payload),
    ),
  ).toMatchObject([
    {
      label: "Notes",
      before: BLANK_FIELD_VALUE,
      after: "Box reference",
    },
  ]);
  expect(
    compareFields(
      rawFields(raw, payload),
      rawFields(
        {
          ...raw,
          entryKind: "opening_stock",
          eachBagKg: 42.5,
          boxes: 6,
          doNo: "DO-12",
          challanNo: "GC-34",
          invoiceNo: "INV-56",
          creditNoteWithStock: true,
        },
        payload,
      ),
    ),
  ).toMatchObject([
    { label: "Entry type", before: "Receipt", after: "Opening stock" },
    { label: "Each bag weight", before: BLANK_FIELD_VALUE, after: "42.5 kg" },
    { label: "Boxes", before: BLANK_FIELD_VALUE, after: "6" },
    { label: "DO no", before: BLANK_FIELD_VALUE, after: "DO-12" },
    {
      label: "Godown challan no",
      before: BLANK_FIELD_VALUE,
      after: "GC-34",
    },
    {
      label: "Supplier invoice no",
      before: BLANK_FIELD_VALUE,
      after: "INV-56",
    },
    {
      label: "Credit note with stock",
      before: "No",
      after: "Yes",
    },
  ]);

  const createdRows = compareFields([], rawFields(raw, payload));
  const creditNote = createdRows.find(
    (row) => row.key === "creditNoteWithStock",
  );
  expect(creditNote).toMatchObject({ after: "No", afterBlank: false });
  const blankLot = createdRows.find((row) => row.key === "lot");
  expect(blankLot).toMatchObject({
    after: BLANK_FIELD_VALUE,
    afterBlank: true,
  });
});

test("history distinguishes unknown kg and absent counts from recorded zero counts", () => {
  const data = {
    entryKind: "receipt" as const,
    date: "2026-11-07",
    supplierId: null,
    ownerId: "company",
    lotNo: null,
    netKg: null,
    grossKg: null,
    tareKg: null,
    bags: 0,
    eachBagKg: null,
    cones: 10,
    boxes: null,
    notes: null,
    denier: null,
    doNo: null,
    challanNo: null,
    invoiceNo: null,
    creditNoteWithStock: false,
  };
  const fields = rawFields(data, {
    versions: [],
    companyNames: {},
    partyNames: {},
  });
  expect(fields.find((field) => field.key === "net")?.value).toBe(
    "Weight unknown",
  );
  expect(fields.find((field) => field.key === "bags")?.value).toBe("0");
  expect(fields.find((field) => field.key === "cones")?.value).toBe("10");
});
test("matches locations and recipes by ID across reordering", () => {
  const party = masterInputSchema.parse({
    kind: "party",
    name: "Party",
    locations: [
      { id: "a", name: "First", address: "Old", isDefault: true },
      { id: "b", name: "Second", address: "Address", isDefault: false },
    ],
  });
  if (party.kind !== "party") throw new Error("wrong kind");
  const locations = [...party.locations]
    .reverse()
    .map((row) => (row.id === "a" ? { ...row, address: "New" } : row));
  expect(
    compareFields(
      masterFields(party, []),
      masterFields({ ...party, locations }, []),
    ).map((row) => row.label),
  ).toEqual(["Location: First · Address"]);
  const color = masterInputSchema.parse({
    kind: "color",
    name: "Blue",
    recipes: [
      { id: "a", yarnName: "Cotton", items: [{ name: "Dye", gramsPerKg: 2 }] },
      { id: "b", yarnName: "Silk", items: [{ name: "Ink", gramsPerKg: 3 }] },
    ],
  });
  if (color.kind !== "color") throw new Error("wrong kind");
  expect(
    compareFields(
      masterFields(color, []),
      masterFields({ ...color, recipes: [...color.recipes].reverse() }, []),
    ),
  ).toEqual([]);
  expect(
    compareFields([], masterFields(color, [])).some((row) =>
      row.label.includes("Cotton"),
    ),
  ).toBe(true);
});

test("formats order dates, due date, weights and per-field item diffs", () => {
  const line1: OrderRecord["lines"][number] = {
    id: "line-1",
    position: 0,
    denier: "150/48",
    colorId: null,
    colorName: null,
    colorCode: null,
    colorPartyId: null,
    colorPartyName: null,
    targetKg: 1250.5,
    targetCones: 60,
    notes: null,
    status: "open",
    statusReason: null,
    statusChangedAt: null,
  };
  const base: OrderRecord = {
    id: "ord-1",
    companyId: "comp-1",
    number: 1,
    date: "2026-11-24",
    dueDate: null,
    partyId: "party-1",
    partyName: "Shah Textiles",
    orderType: "own_yarn",
    deliveryLocationId: null,
    deliveryLocationName: null,
    deliveryLocationAddress: null,
    partyReference: null,
    notes: null,
    status: "open",
    statusReason: null,
    statusChangedAt: null,
    revision: 1,
    lines: [line1],
    createdAt: "2026-11-24T00:00:00.000Z",
    updatedAt: "2026-11-24T00:00:00.000Z",
  };
  const fields = orderFields(base);
  expect(fields.find((field) => field.key === "date")?.value).toBe(
    "24 Nov 2026",
  );
  expect(fields.find((field) => field.key === "due")).toMatchObject({
    label: "Due / Delivery date",
    value: "Not set",
    blank: false,
  });
  expect(fields.find((field) => field.key === "line:1:targetKg")).toMatchObject(
    {
      label: "Item 1 target weight",
      value: "1,250.5 kg",
      blank: false,
    },
  );
  const edited: OrderRecord = {
    ...base,
    dueDate: "2026-12-01",
    lines: [{ ...line1, notes: "Urgent dispatch" }],
  };
  const diff = compareFields(fields, orderFields(edited));
  expect(diff).toEqual([
    {
      key: "due",
      label: "Due / Delivery date",
      before: "Not set",
      after: "01 Dec 2026",
      beforeBlank: false,
      afterBlank: false,
    },
    {
      key: "line:1:notes",
      label: "Item 1 note",
      before: BLANK_FIELD_VALUE,
      after: "Urgent dispatch",
      beforeBlank: true,
      afterBlank: false,
    },
  ]);
});
