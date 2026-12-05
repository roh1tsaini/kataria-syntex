import { expect, test } from "bun:test";
import { jobSendRecordSchema } from "@kataria-syntex/shared/job-work";
import { masterInputSchema } from "@kataria-syntex/shared/masters";
import type { ColourProgramHistorySnapshot } from "@kataria-syntex/shared/colour-program";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import {
  BLANK_FIELD_VALUE,
  colourProgramFields,
  compareFields,
  jobSendFields,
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

test("names a send's saved facts and its planned color groups", () => {
  const row = {
    id: "row-1",
    colorId: "color-1",
    colorName: "Maroon-8016",
    cones: 60,
    plannedKg: 60,
    deliveryPartyName: "Shah Textiles",
    brokerName: "Mehta",
  };
  const send = jobSendRecordSchema.parse({
    id: "send-1",
    companyId: "company-1",
    number: "JW1-4",
    date: "2026-11-27",
    workerId: "worker-1",
    workerName: "Surat Dye Works",
    workerAddress: null,
    workerGstin: null,
    companyName: "Kataria Syntex",
    companyAddress: null,
    companyGstin: null,
    companyPan: null,
    companyMobile: null,
    companyTerms: null,
    ownerId: "company-1",
    ownerType: "company",
    ownerName: "Kataria Syntex",
    sourceBatchId: "batch-1",
    lotNo: "KS-1048",
    denier: "300",
    material: "raw",
    grossKg: 100.5,
    lessKg: 0.5,
    netKg: 100,
    allowanceKg: 2,
    allMaterialMoved: true,
    bags: 4,
    cones: 100,
    capacityCones: null,
    alertDays: null,
    tubeTare: null,
    bagTare: null,
    manualLess: true,
    remarks: null,
    byName: "Rohit",
    createdAt: "2026-11-27T09:00:00.000Z",
    rows: [row],
  });
  const fields = jobSendFields(send);
  expect(fields.find((field) => field.key === "date")?.value).toBe(
    "27 Nov 2026",
  );
  expect(fields.find((field) => field.key === "source")?.value).toBe(
    "Kataria Syntex · Lot KS-1048",
  );
  expect(fields.find((field) => field.key === "net")).toMatchObject({
    label: "Net",
    value: "100 kg",
    blank: false,
  });
  expect(fields.find((field) => field.key === "allowance")?.value).toBe("2 kg");
  expect(fields.find((field) => field.key === "group:row-1")).toMatchObject({
    label: "Color group 1",
    value:
      "Maroon-8016 · 60 cones · 60 kg plan · Shah Textiles · Broker: Mehta",
  });

  const edited = jobSendRecordSchema.parse({
    ...send,
    allowanceKg: null,
    remarks: "Dye dark",
    rows: [{ ...row, plannedKg: 70 }],
  });
  expect(compareFields(fields, jobSendFields(edited))).toEqual([
    {
      key: "allowance",
      label: "Send allowance",
      before: "2 kg",
      after: BLANK_FIELD_VALUE,
      beforeBlank: false,
      afterBlank: true,
    },
    {
      key: "group:row-1",
      label: "Color group 1",
      before:
        "Maroon-8016 · 60 cones · 60 kg plan · Shah Textiles · Broker: Mehta",
      after:
        "Maroon-8016 · 60 cones · 70 kg plan · Shah Textiles · Broker: Mehta",
      beforeBlank: false,
      afterBlank: false,
    },
    {
      key: "remarks",
      label: "Remarks",
      before: BLANK_FIELD_VALUE,
      after: "Dye dark",
      beforeBlank: true,
      afterBlank: false,
    },
  ]);
});

test("names a color program entry's planned facts and their changes", () => {
  const base: ColourProgramHistorySnapshot = {
    date: "2026-11-26",
    workerId: "worker-1",
    workerName: "Surat Dye Works",
    denier: "300 LICHI",
    colorId: "color-1",
    colorName: "Maroon",
    deliveryPartyId: "party-1",
    deliveryPartyName: "Shah Textiles",
    brokerId: null,
    brokerName: null,
    plannedKg: 120.5,
    notes: null,
  };
  const fields = colourProgramFields(base);
  expect(fields.find((field) => field.key === "date")?.value).toBe(
    "26 Nov 2026",
  );
  expect(fields.find((field) => field.key === "plannedKg")).toMatchObject({
    label: "Planned weight",
    value: "120.5 kg",
    blank: false,
  });
  expect(fields.find((field) => field.key === "shade")?.value).toBe("Maroon");
  expect(fields.find((field) => field.key === "broker")).toMatchObject({
    label: "Broker",
    value: BLANK_FIELD_VALUE,
    blank: true,
  });
  expect(
    compareFields(
      fields,
      colourProgramFields({
        ...base,
        plannedKg: 95,
        colorId: "color-2",
        colorName: "Navy",
        deliveryPartyId: null,
        deliveryPartyName: null,
      }),
    ),
  ).toEqual([
    {
      key: "plannedKg",
      label: "Planned weight",
      before: "120.5 kg",
      after: "95 kg",
      beforeBlank: false,
      afterBlank: false,
    },
    {
      key: "shade",
      label: "Shade",
      before: "Maroon",
      after: "Navy",
      beforeBlank: false,
      afterBlank: false,
    },
    {
      key: "deliveryParty",
      label: "Delivery party",
      before: "Shah Textiles",
      after: BLANK_FIELD_VALUE,
      beforeBlank: false,
      afterBlank: true,
    },
  ]);
});
