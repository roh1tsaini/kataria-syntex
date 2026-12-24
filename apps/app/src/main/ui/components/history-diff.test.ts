import { expect, test } from "bun:test";
import { masterInputSchema } from "@kataria-syntex/shared/masters";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import {
  challanRecordSchema,
  jobWorkReceiveRecordSchema,
  jobWorkSendRecordSchema,
} from "@kataria-syntex/shared/challan";
import {
  BLANK_FIELD_VALUE,
  challanFields,
  compareFields,
  diffField,
  jobWorkReceiveFields,
  jobWorkSendFields,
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
    name: "Paper tube",
    weightKg: 0.042,
    appliesTo: "row",
  });
  if (tare.kind !== "tare_item") throw new Error("wrong kind");
  expect(masterFields(tare).map((field) => field.key)).toEqual([
    "name",
    "weightKg",
    "appliesTo",
  ]);
  expect(
    masterFields(tare).find((field) => field.key === "appliesTo")?.value,
  ).toBe("Per row");
  expect(
    compareFields(
      masterFields(tare),
      masterFields({ ...tare, weightKg: 0.05 }),
    ).map((row) => row.key),
  ).toEqual(["weightKg"]);
  expect(
    compareFields(
      masterFields(tare),
      masterFields({ ...tare, appliesTo: "cone" }),
    ).map((row) => row.key),
  ).toEqual(["appliesTo"]);

  const blankTare = masterInputSchema.parse({
    kind: "tare_item",
    name: "Paper tube",
  });
  if (blankTare.kind !== "tare_item") throw new Error("wrong kind");
  const blankFields = masterFields(blankTare);
  expect(blankFields.find((field) => field.key === "weightKg")).toMatchObject({
    label: "Weight (kg)",
    value: "0",
    blank: false,
  });
  expect(blankFields.find((field) => field.key === "appliesTo")).toMatchObject({
    label: "Applies to",
    value: "Per cone",
    blank: false,
  });
  expect(
    compareFields(blankFields, masterFields({ ...blankTare, weightKg: 0 })),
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
    jobWorkerId: null,
    jobWorkerName: null,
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
    "24/11/2026",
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
    lines: [
      {
        ...line1,
        jobWorkerId: "worker-1",
        jobWorkerName: "Shree Dyers",
        notes: "Urgent dispatch",
      },
    ],
  };
  const diff = compareFields(fields, orderFields(edited));
  expect(diff).toEqual([
    {
      key: "due",
      label: "Due / Delivery date",
      before: "Not set",
      after: "01/12/2026",
      beforeBlank: false,
      afterBlank: false,
    },
    {
      key: "line:1:jobWorker",
      label: "Item 1 job worker",
      before: BLANK_FIELD_VALUE,
      after: "Shree Dyers",
      beforeBlank: true,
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

test("challan diffs cover Delivery and Custom types with no Return type", () => {
  const base = {
    id: "ch1",
    revision: 1,
    updatedAt: "2026-08-08T10:00:00.000Z",
    companyId: "c1",
    challanType: "delivery" as const,
    seriesCode: "DC1",
    customHeading: "",
    date: "2026-08-08",
    partyId: "p1",
    partyName: "SHRI RAM EMBROIDERY",
    deliveryLocationId: null,
    deliveryLocationLabel: "",
    remarks: "",
    challanNo: "DC1-1",
    reason: "",
    totalRows: 1,
    totalBags: 0,
    totalCones: 5,
    totalGrossKg: 10,
    totalLessKg: 1,
    totalNetKg: 9,
    rows: [
      {
        key: "r1",
        boxNo: "",
        lotNo: "L1",
        denier: "150D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "5",
        grossKg: "10",
        lessKg: "1",
      },
    ],
  };
  const delivery = challanFields(challanRecordSchema.parse(base));
  expect(delivery.find((field) => field.key === "type")?.value).toBe(
    "Delivery challan",
  );
  const custom = challanFields(
    challanRecordSchema.parse({
      ...base,
      challanType: "custom",
      seriesCode: "CH1",
      customHeading: "Gate pass",
    }),
  );
  expect(custom.find((field) => field.key === "type")?.value).toBe(
    "Custom challan (Gate pass)",
  );
  const send = jobWorkSendFields(
    jobWorkSendRecordSchema.parse({
      id: "s1",
      revision: 1,
      updatedAt: "2026-08-08T10:00:00.000Z",
      companyId: "c1",
      date: "2026-08-08",
      jobWorkerId: "p1",
      jobWorkerName: "Surat Dye Works",
      deliveryLocationId: "loc-1",
      deliveryLocationLabel: "Unit 1, GIDC",
      sendNo: "JW1-1",
      reason: "",
      totalRows: 1,
      totalBags: 0,
      totalCones: 5,
      totalGrossKg: 10,
      totalLessKg: 1,
      totalNetKg: 9,
      rows: base.rows,
    }),
  );
  expect(send.find((field) => field.key === "sendNo")).toMatchObject({
    label: "Challan no",
    value: "JW1-1",
  });
  expect(send.find((field) => field.key === "location")).toMatchObject({
    label: "Delivery address",
    value: "Unit 1, GIDC",
    identity: "loc-1",
  });
  const receive = jobWorkReceiveFields(
    jobWorkReceiveRecordSchema.parse({
      id: "r1",
      revision: 1,
      updatedAt: "2026-08-08T10:00:00.000Z",
      companyId: "c1",
      date: "2026-08-08",
      jobWorkerId: "p1",
      jobWorkerName: "Surat Dye Works",
      deliveryLocationId: "loc-2",
      deliveryLocationLabel: "Unit 2, GIDC",
      receiveNo: "JWR-1",
      reason: "",
      totalRows: 1,
      totalBags: 0,
      totalCones: 5,
      totalGoodKg: 9,
      totalRejectKg: 0,
      totalGrossKg: 10,
      totalLessKg: 1,
      totalNetKg: 9,
      rows: [
        {
          key: "r1",
          boxNo: "",
          lotNo: "L1",
          denier: "150D",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "5",
          grossKg: "10",
          baseTareKg: "",
          lessKg: "1",
          isReject: false,
          rejectNote: "",
        },
      ],
    }),
  );
  expect(receive.find((field) => field.key === "location")).toMatchObject({
    label: "Delivery address",
    value: "Unit 2, GIDC",
    identity: "loc-2",
  });
});

test("challan diffs include header tare items even when row net stays the same", () => {
  const base = {
    id: "ch1",
    revision: 1,
    updatedAt: "2026-08-08T10:00:00.000Z",
    companyId: "c1",
    challanType: "delivery" as const,
    seriesCode: "DC1",
    customHeading: "",
    date: "2026-08-08",
    partyId: "p1",
    partyName: "SHRI RAM EMBROIDERY",
    deliveryLocationId: null,
    deliveryLocationLabel: "",
    tareItems: [],
    remarks: "",
    challanNo: "DC1-1",
    reason: "",
    totalRows: 1,
    totalBags: 0,
    totalCones: 5,
    totalGrossKg: 10,
    totalLessKg: 1,
    totalNetKg: 9,
    rows: [
      {
        key: "r1",
        boxNo: "",
        lotNo: "L1",
        denier: "150D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "5",
        grossKg: "10",
        baseTareKg: "",
        lessKg: "1",
      },
    ],
  };
  const before = challanRecordSchema.parse(base);
  const after = challanRecordSchema.parse({
    ...base,
    tareItems: [
      {
        id: "t1",
        label: "Paper tube",
        weightKg: 0.025,
        appliesTo: "cone",
      },
    ],
  });
  const diff = compareFields(challanFields(before), challanFields(after));
  expect(diff.map((row) => row.key)).toEqual(["tareItems"]);
  expect(diff[0]).toMatchObject({
    label: "Tare items",
    before: BLANK_FIELD_VALUE,
    after: "Paper tube · 0.025 kg · Per cone",
    beforeBlank: true,
    afterBlank: false,
  });
});
