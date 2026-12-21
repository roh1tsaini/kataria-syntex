import { describe, expect, test } from "bun:test";
import {
  MASTER_NAME_MAX_LENGTH,
  masterInputSchema,
  masterNameKey,
  tareLessGrams,
} from "@kataria-syntex/shared";

describe("master name keys", () => {
  test("trims, folds case and collapses spaces for duplicate checks", () => {
    expect(masterNameKey("  2/40   Spun ")).toBe("2/40 spun");
    expect(masterNameKey("2/40 SPUN")).toBe("2/40 spun");
    expect(masterNameKey("300D Lichi")).toBe("300d lichi");
    expect(masterNameKey("COFFEE")).toBe(masterNameKey(" coffee "));
    expect(masterNameKey("42g PVC tube")).toBe("42g pvc tube");
  });
});

describe("the tare formula", () => {
  test("computes tare less weight from cones and cover", () => {
    expect(tareLessGrams(12, 42, 320)).toBe(824);
    expect(tareLessGrams(0, 42, 320)).toBe(320);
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

  test("a tare item is a name plus an optional weight in grams", () => {
    expect(
      masterInputSchema.parse({
        kind: "tare_item",
        name: "42g PVC tube",
        grams: 42,
      }),
    ).toEqual({ kind: "tare_item", name: "42g PVC tube", grams: 42 });
    expect(
      masterInputSchema.parse({ kind: "tare_item", name: "Paper tube" }),
    ).toEqual({ kind: "tare_item", name: "Paper tube", grams: null });
    expect(
      masterInputSchema.parse({
        kind: "tare_item",
        name: "Zero tube",
        grams: 0,
      }),
    ).toEqual({ kind: "tare_item", name: "Zero tube", grams: 0 });
    expect(
      masterInputSchema.safeParse({
        kind: "tare_item",
        name: "Bad tube",
        grams: -5,
      }).success,
    ).toBe(false);
  });

  test("a party takes several delivery addresses, each just an id and an address", () => {
    const party = masterInputSchema.parse({
      kind: "party",
      name: "Sagar Roadlines",
      locations: [
        { id: "loc1", address: "Focal Point, Ludhiana" },
        { id: "loc2", address: "Ring Road, Surat" },
      ],
    });
    expect(party).toEqual({
      kind: "party",
      name: "Sagar Roadlines",
      address: "",
      gstin: "",
      mobile: "",
      locations: [
        { id: "loc1", address: "Focal Point, Ludhiana" },
        { id: "loc2", address: "Ring Road, Surat" },
      ],
      jobWorker: null,
      city: "",
      state: "",
    });
  });

  test("a party parse strips the removed tag, print, broker and location fields", () => {
    const party = masterInputSchema.parse({
      kind: "party",
      name: "Sagar Roadlines",
      shortCode: "sgr",
      tags: ["customer"],
      printNameOnDocument: false,
      defaultBrokerId: "broker-1",
      locations: [
        {
          id: "loc1",
          name: "Godown 2",
          isDefault: true,
          address: "Focal Point, Ludhiana",
        },
      ],
    });
    const keys = Object.keys(party);
    for (const removed of [
      "shortCode",
      "tags",
      "printNameOnDocument",
      "defaultBrokerId",
    ])
      expect(keys).not.toContain(removed);
    if (party.kind === "party") {
      expect(party.locations).toEqual([
        { id: "loc1", address: "Focal Point, Ludhiana" },
      ]);
      expect(Object.keys(party.locations[0] ?? {}).sort()).toEqual([
        "address",
        "id",
      ]);
    }
  });

  test("party detail fields still parse and normalize", () => {
    const party = masterInputSchema.parse({
      kind: "party",
      name: "Sagar Roadlines",
      address: "Ring Road, Surat",
      gstin: "24abcde1234f1z5",
      mobile: "98140 00000",
      city: "Surat",
      state: "Gujarat",
      jobWorker: { capacityCones: 500, alertDays: 7 },
    });
    expect(party.kind).toBe("party");
    if (party.kind === "party") {
      expect(party.gstin).toBe("24ABCDE1234F1Z5");
      expect(party.address).toBe("Ring Road, Surat");
      expect(party.mobile).toBe("98140 00000");
      expect(party.city).toBe("Surat");
      expect(party.state).toBe("Gujarat");
      expect(party.jobWorker).toEqual({ alertDays: 7 });
      expect(party.jobWorker && "capacityCones" in party.jobWorker).toBe(false);
    }
  });

  test("party locations reject duplicate ids and blank addresses", () => {
    expect(
      masterInputSchema.safeParse({
        kind: "party",
        name: "Sagar Roadlines",
        locations: [
          { id: "loc1", address: "Focal Point, Ludhiana" },
          { id: "loc1", address: "Ring Road, Surat" },
        ],
      }).success,
    ).toBe(false);
    expect(
      masterInputSchema.safeParse({
        kind: "party",
        name: "Sagar Roadlines",
        locations: [{ id: "loc1", address: " " }],
      }).success,
    ).toBe(false);
  });
});
