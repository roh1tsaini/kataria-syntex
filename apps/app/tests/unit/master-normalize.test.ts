import { describe, expect, test } from "bun:test";
import {
  MASTER_NAME_MAX_LENGTH,
  masterInputSchema,
  masterNameKey,
  partyPrintsName,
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

describe("party print rules and the tare formula", () => {
  test("computes tare less weight and checks party document print toggle", () => {
    expect(tareLessGrams(12, 42, 320)).toBe(824);
    expect(tareLessGrams(0, 42, 320)).toBe(320);
    expect(partyPrintsName(null)).toBe(true);
    const hiddenParty = {
      ...masterInputSchema.parse({
        kind: "party",
        name: "Private Mill",
        printNameOnDocument: false,
      }),
      id: "party-hidden",
    };
    const shownParty = {
      ...masterInputSchema.parse({
        kind: "party",
        name: "Public Mill",
        printNameOnDocument: true,
      }),
      id: "party-shown",
    };
    expect(partyPrintsName(hiddenParty)).toBe(false);
    expect(partyPrintsName(shownParty)).toBe(true);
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
      masterInputSchema.safeParse({
        kind: "tare_item",
        name: "Bad tube",
        grams: 0,
      }).success,
    ).toBe(false);
    expect(
      masterInputSchema.safeParse({
        kind: "tare_item",
        name: "Bad tube",
        grams: -5,
      }).success,
    ).toBe(false);
  });

  test("party detail fields still parse and normalize", () => {
    const party = masterInputSchema.parse({
      kind: "party",
      name: "Sagar Roadlines",
      shortCode: "sgr",
      city: "Surat",
      state: "Gujarat",
      printNameOnDocument: false,
    });
    expect(party.kind).toBe("party");
    if (party.kind === "party") {
      expect(party.shortCode).toBe("SGR");
      expect(party.printNameOnDocument).toBe(false);
    }
  });
});
