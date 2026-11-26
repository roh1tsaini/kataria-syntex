import { expect, test } from "bun:test";
import { masterInputSchema } from "@kataria-syntex/shared";
import { compareFields, masterFields, rawFields } from "./history-diff";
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
  expect(rows[1]?.before).toBe("Empty");
  expect(rows[1]?.after).toBe("<b>Lot</b>");
  expect(
    compareFields(
      rawFields(raw, payload),
      rawFields({ ...raw, tareKg: 0 }, payload),
    ),
  ).toMatchObject([{ label: "Tare", before: "Empty", after: "0 kg" }]);
  expect(
    compareFields(
      rawFields({ ...raw, supplierId: null }, payload),
      rawFields({ ...raw, supplierId: null, notes: "Box reference" }, payload),
    ),
  ).toMatchObject([
    {
      label: "Notes",
      before: "Empty",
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
    { label: "Each bag weight", before: "Empty", after: "42.5 kg" },
    { label: "Boxes", before: "Empty", after: "6" },
    { label: "DO no", before: "Empty", after: "DO-12" },
    { label: "Godown challan no", before: "Empty", after: "GC-34" },
    { label: "Supplier invoice no", before: "Empty", after: "INV-56" },
    {
      label: "Credit note with stock",
      before: "Empty",
      after: "Yes",
    },
  ]);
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
