import { expect, test } from "bun:test";
import { masterInputSchema } from "@kataria-syntex/shared/masters";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import {
  BLANK_FIELD_VALUE,
  compareFields,
  diffField,
  masterFields,
  orderFields,
} from "./history-diff";

test("compares identities and empty values", () => {
  const before = [
    diffField("sender", "Sender", "Same", "a"),
    diffField("lot", "Lot", null),
    diffField("notes", "Notes", null),
  ];
  const after = [
    diffField("sender", "Sender", "Same", "b"),
    diffField("lot", "Lot", "<b>Lot</b>"),
    diffField("notes", "Notes", "Box reference"),
  ];
  const rows = compareFields(before, after);
  expect(rows.map((row) => row.label)).toEqual(["Sender", "Lot", "Notes"]);
  expect(rows[1]?.before).toBe(BLANK_FIELD_VALUE);
  expect(rows[1]?.after).toBe("<b>Lot</b>");
  expect(rows[1]?.beforeBlank).toBe(true);
  expect(rows[1]?.afterBlank).toBe(false);

  const createdRows = compareFields([], before);
  const blankLot = createdRows.find((row) => row.key === "lot");
  expect(blankLot).toMatchObject({
    after: BLANK_FIELD_VALUE,
    afterBlank: true,
  });
});

test("matches delivery addresses by location ID across reordering", () => {
  const party = masterInputSchema.parse({
    kind: "party",
    name: "Party",
    locations: [
      { id: "a", address: "Old address" },
      { id: "b", address: "Same address" },
    ],
  });
  if (party.kind !== "party") throw new Error("wrong kind");
  const locations = [...party.locations]
    .reverse()
    .map((row) => (row.id === "a" ? { ...row, address: "New address" } : row));
  expect(
    compareFields(masterFields(party), masterFields({ ...party, locations })),
  ).toEqual([
    {
      key: "location:a",
      label: "Delivery address 2",
      before: "Old address",
      after: "New address",
      beforeBlank: false,
      afterBlank: false,
    },
  ]);
});

test("party diffs list delivery addresses with none of the removed fields", () => {
  const party = masterInputSchema.parse({
    kind: "party",
    name: "Sagar Roadlines",
    address: "Ring Road, Surat",
    gstin: "24ABCDE1234F1Z5",
    mobile: "98140 00000",
    city: "Surat",
    state: "Gujarat",
    shortCode: "sgr",
    tags: ["customer"],
    printNameOnDocument: false,
    locations: [
      {
        id: "loc1",
        name: "Godown 2",
        isDefault: true,
        address: "Focal Point, Ludhiana",
      },
      {
        id: "loc2",
        name: "Mill gate",
        isDefault: false,
        address: "Adajan, Surat",
      },
    ],
  });
  if (party.kind !== "party") throw new Error("wrong kind");
  const fields = masterFields(party);
  expect(fields.map((field) => field.key)).toEqual([
    "name",
    "address",
    "gstin",
    "mobile",
    "city",
    "state",
    "location:loc1",
    "location:loc2",
  ]);
  expect(fields.map((field) => field.label)).toEqual([
    "Name",
    "Address",
    "GSTIN",
    "Mobile",
    "City",
    "State",
    "Delivery address 1",
    "Delivery address 2",
  ]);
  expect(fields.find((field) => field.key === "location:loc1")?.value).toBe(
    "Focal Point, Ludhiana",
  );
  expect(fields.find((field) => field.key === "location:loc2")?.value).toBe(
    "Adajan, Surat",
  );
});

test("master diffs cover the simplified color, quality and tare fields", () => {
  const color = masterInputSchema.parse({ kind: "color", name: "Blue" });
  if (color.kind !== "color") throw new Error("wrong kind");
  expect(masterFields(color).map((field) => field.key)).toEqual(["name"]);
  expect(
    compareFields(
      masterFields(color),
      masterFields({ ...color, name: "Red" }),
    ).map((row) => row.key),
  ).toEqual(["name"]);

  const quality = masterInputSchema.parse({
    kind: "quality",
    name: "300 LICHI",
  });
  expect(masterFields(quality).map((field) => field.key)).toEqual(["name"]);

  const tare = masterInputSchema.parse({
    kind: "tare_item",
    name: "42g PVC tube",
    grams: 42,
  });
  if (tare.kind !== "tare_item") throw new Error("wrong kind");
  expect(masterFields(tare).map((field) => field.key)).toEqual([
    "name",
    "grams",
  ]);
  expect(
    compareFields(masterFields(tare), masterFields({ ...tare, grams: 50 })).map(
      (row) => row.key,
    ),
  ).toEqual(["grams"]);

  const blankTare = masterInputSchema.parse({
    kind: "tare_item",
    name: "Paper tube",
  });
  if (blankTare.kind !== "tare_item") throw new Error("wrong kind");
  const blankFields = masterFields(blankTare);
  expect(blankFields.find((field) => field.key === "grams")).toMatchObject({
    label: "Weight (g)",
    value: "0",
    blank: false,
  });
  expect(
    compareFields(blankFields, masterFields({ ...blankTare, grams: 0 })),
  ).toEqual([]);
});

test("company diffs cover phones and party diffs keep alert days only", () => {
  const company = masterInputSchema.parse({
    kind: "company",
    name: "Kataria Syntex",
    phones: ["+91 98765 43210"],
  });
  if (company.kind !== "company") throw new Error("wrong kind");
  expect(masterFields(company).map((field) => field.key)).toEqual([
    "name",
    "address",
    "phones",
    "email",
    "website",
    "gstin",
    "pan",
  ]);
  expect(
    masterFields(company).find((field) => field.key === "phones")?.value,
  ).toBe("+91 98765 43210");
  expect(masterFields(company).map((field) => field.key)).not.toContain(
    "mobile",
  );

  const party = masterInputSchema.parse({
    kind: "party",
    name: "Shree Dyers",
    jobWorker: { alertDays: 7, capacityCones: 500 },
  });
  if (party.kind !== "party") throw new Error("wrong kind");
  const keys = masterFields(party).map((field) => field.key);
  expect(keys).toContain("alert");
  expect(keys).not.toContain("capacity");
});

test("formats order dates, due date, weights and per-field item diffs", () => {
  const line1: OrderRecord["lines"][number] = {
    id: "line-1",
    position: 0,
    denier: "150/48",
    colorId: null,
    colorName: null,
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
    deliveryLocationId: null,
    deliveryLocationName: null,
    deliveryLocationAddress: null,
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
