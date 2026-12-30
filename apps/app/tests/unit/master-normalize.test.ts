import { describe, expect, test } from "bun:test";
import {
  MASTER_NAME_MAX_LENGTH,
  masterInputSchema,
} from "@kataria-syntex/shared";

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

  test("a party takes several addresses, each with id, title and address", () => {
    const party = masterInputSchema.parse({
      kind: "party",
      name: "Sagar Roadlines",
      locations: [
        { id: "loc1", title: "Godown", address: "Focal Point, Ludhiana" },
        { id: "loc2", address: "Ring Road, Surat" },
      ],
    });
    expect(party).toEqual({
      kind: "party",
      name: "Sagar Roadlines",
      gstin: "",
      mobile: "",
      locations: [
        { id: "loc1", address: "Focal Point, Ludhiana" },
        { id: "loc2", address: "Ring Road, Surat" },
      ],
    });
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
      expect(party.mobile).toBe("+919814000000");
      expect("address" in party).toBe(false);
      expect("city" in party).toBe(false);
      expect("state" in party).toBe(false);
      expect("jobWorker" in party).toBe(false);
    }
  });

  test("party locations reject duplicate ids, duplicate addresses and blank fields", () => {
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
        locations: [
          { id: "loc1", address: "Focal Point, Ludhiana" },
          { id: "loc2", address: " focal point, ludhiana " },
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
