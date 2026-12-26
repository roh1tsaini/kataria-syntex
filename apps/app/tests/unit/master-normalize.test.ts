import { describe, expect, test } from "bun:test";
import {
  MASTER_NAME_MAX_LENGTH,
  masterInputSchema,
  normalizeMasterNameKey,
  TARE_APPLIES_TO_LABELS,
  tareItemFormulaKg,
} from "@kataria-syntex/shared";

describe("master name keys", () => {
  test("trims, folds case and collapses spaces for duplicate checks", () => {
    expect(normalizeMasterNameKey("  2/40   Spun ")).toBe("2/40 spun");
    expect(normalizeMasterNameKey("2/40 SPUN")).toBe("2/40 spun");
    expect(normalizeMasterNameKey("300D Lichi")).toBe("300d lichi");
    expect(normalizeMasterNameKey("COFFEE")).toBe(
      normalizeMasterNameKey(" coffee "),
    );
    expect(normalizeMasterNameKey("42g PVC tube")).toBe("42g pvc tube");
  });
});

describe("the tare formula", () => {
  test("applies per-cone items by cones and per-row items once", () => {
    expect(tareItemFormulaKg({ weightKg: 0.025, appliesTo: "cone" }, 12)).toBe(
      0.3,
    );
    expect(tareItemFormulaKg({ weightKg: 0.025, appliesTo: "cone" }, 0)).toBe(
      0,
    );
    expect(tareItemFormulaKg({ weightKg: 1.86, appliesTo: "row" }, 12)).toBe(
      1.86,
    );
    expect(tareItemFormulaKg({ weightKg: 1.86, appliesTo: "row" }, "")).toBe(
      1.86,
    );
    expect(TARE_APPLIES_TO_LABELS).toEqual({
      cone: "Per cone",
      row: "Per row",
    });
  });
});

describe("simplified master schemas", () => {
  test("a color master is a name only", () => {
    const color = masterInputSchema.parse({ kind: "color", name: "COFFEE" });
    expect(color).toEqual({ kind: "color", name: "COFFEE" });
    expect(
      masterInputSchema.safeParse({ kind: "color", name: "" }).success,
    ).toBe(false);
  });

  test("a quality master is a name only, capped at the shared limit", () => {
    const quality = masterInputSchema.parse({
      kind: "quality",
      name: "300 LICHI",
    });
    expect(quality).toEqual({ kind: "quality", name: "300 LICHI" });
    expect(
      masterInputSchema.safeParse({
        kind: "quality",
        name: "x".repeat(MASTER_NAME_MAX_LENGTH),
      }).success,
    ).toBe(true);
    expect(
      masterInputSchema.safeParse({
        kind: "quality",
        name: "x".repeat(MASTER_NAME_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
  });

  test("a tare item has an optional kg weight and applies-to choice", () => {
    expect(
      masterInputSchema.parse({
        kind: "tare_item",
        name: "Paper tube",
        weightKg: 0.025,
        appliesTo: "row",
      }),
    ).toEqual({
      kind: "tare_item",
      name: "Paper tube",
      weightKg: 0.025,
      appliesTo: "row",
    });
    expect(
      masterInputSchema.parse({ kind: "tare_item", name: "Paper tube" }),
    ).toEqual({
      kind: "tare_item",
      name: "Paper tube",
      weightKg: null,
      appliesTo: "cone",
    });
    expect(
      masterInputSchema.parse({
        kind: "tare_item",
        name: "Zero tube",
        weightKg: 0,
      }),
    ).toEqual({
      kind: "tare_item",
      name: "Zero tube",
      weightKg: 0,
      appliesTo: "cone",
    });
    for (const weightKg of [-5, 0.0001, 100_000.001]) {
      expect(
        masterInputSchema.safeParse({
          kind: "tare_item",
          name: "Bad tube",
          weightKg,
        }).success,
      ).toBe(false);
    }
    expect(
      masterInputSchema.safeParse({
        kind: "tare_item",
        name: "Bad applies",
        appliesTo: "bag",
      }).success,
    ).toBe(false);
  });

  test("a party takes several addresses, each with id, title and address", () => {
    const party = masterInputSchema.parse({
      kind: "party",
      name: "Sagar Roadlines",
      locations: [
        { id: "loc1", title: "Godown", address: "Focal Point, Ludhiana" },
        { id: "loc2", title: "Office", address: "Ring Road, Surat" },
      ],
    });
    expect(party).toEqual({
      kind: "party",
      name: "Sagar Roadlines",
      gstin: "",
      mobile: "",
      locations: [
        { id: "loc1", title: "Godown", address: "Focal Point, Ludhiana" },
        { id: "loc2", title: "Office", address: "Ring Road, Surat" },
      ],
    });
  });

  test("a party parse strips removed party fields and extra location fields", () => {
    const party = masterInputSchema.parse({
      kind: "party",
      name: "Sagar Roadlines",
      address: "Old party address",
      city: "Surat",
      state: "Gujarat",
      shortCode: "sgr",
      tags: ["customer"],
      printNameOnDocument: false,
      defaultBrokerId: "broker-1",
      locations: [
        {
          id: "loc1",
          title: "Godown 2",
          name: "Legacy",
          isDefault: true,
          address: "Focal Point, Ludhiana",
        },
      ],
    });
    const keys = Object.keys(party);
    for (const removed of [
      "address",
      "city",
      "state",
      "shortCode",
      "tags",
      "printNameOnDocument",
      "defaultBrokerId",
    ])
      expect(keys).not.toContain(removed);
    if (party.kind === "party") {
      expect(party.locations).toEqual([
        { id: "loc1", title: "Godown 2", address: "Focal Point, Ludhiana" },
      ]);
      expect(Object.keys(party.locations[0] ?? {}).sort()).toEqual([
        "address",
        "id",
        "title",
      ]);
    }
  });

  test("party detail fields still parse and normalize", () => {
    const party = masterInputSchema.parse({
      kind: "party",
      name: "Sagar Roadlines",
      gstin: "24abcde1234f1z5",
      mobile: "98140 00000",
      jobWorker: { alertDays: 7 },
    });
    expect(party.kind).toBe("party");
    if (party.kind === "party") {
      expect(party.gstin).toBe("24ABCDE1234F1Z5");
      expect(party.mobile).toBe("98140 00000");
      expect("address" in party).toBe(false);
      expect("city" in party).toBe(false);
      expect("state" in party).toBe(false);
      expect("jobWorker" in party).toBe(false);
    }
  });

  test("party locations reject duplicate ids, duplicate titles and blank fields", () => {
    expect(
      masterInputSchema.safeParse({
        kind: "party",
        name: "Sagar Roadlines",
        locations: [
          { id: "loc1", title: "Office", address: "Focal Point, Ludhiana" },
          { id: "loc1", title: "Factory", address: "Ring Road, Surat" },
        ],
      }).success,
    ).toBe(false);
    expect(
      masterInputSchema.safeParse({
        kind: "party",
        name: "Sagar Roadlines",
        locations: [
          { id: "loc1", title: "Office", address: "Focal Point, Ludhiana" },
          { id: "loc2", title: " office ", address: "Ring Road, Surat" },
        ],
      }).success,
    ).toBe(false);
    expect(
      masterInputSchema.safeParse({
        kind: "party",
        name: "Sagar Roadlines",
        locations: [{ id: "loc1", title: "Office", address: " " }],
      }).success,
    ).toBe(false);
    expect(
      masterInputSchema.safeParse({
        kind: "party",
        name: "Sagar Roadlines",
        locations: [{ id: "loc1", title: " ", address: "Ring Road, Surat" }],
      }).success,
    ).toBe(false);
  });
});
