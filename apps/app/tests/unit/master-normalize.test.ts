import { describe, expect, test } from "bun:test";
import {
  canonicalQualityWord,
  colorDisplayName,
  colorSpellings,
  masterInputSchema,
  newMaster,
  partyPrintsName,
  qualityFusedName,
  qualityNameKey,
  qualityQueryWords,
  qualitySpellings,
  rajShadeParts,
  suggestShadeSystem,
  tareLessGrams,
} from "@kataria-syntex/shared";
import {
  colorPickerOption,
  qualityPickerOptions,
} from "../../src/main/lib/master-options";

describe("quality name fusion and search spellings", () => {
  test("fuses denier/count, ply and quality word across families", () => {
    expect(
      qualityFusedName({
        family: "filament_dty",
        denierOrCount: 300,
        ply: null,
        qualityName: "lichi",
      }),
    ).toBe("300 LICHI");
    expect(
      qualityFusedName({
        family: "spun",
        denierOrCount: 40,
        ply: 2,
        qualityName: "spun",
      }),
    ).toBe("2/40 SPUN");
    expect(
      qualityFusedName({
        family: "spun",
        denierOrCount: 40,
        ply: 1,
        qualityName: "spun",
      }),
    ).toBe("40/1 SPUN");
    expect(
      qualityFusedName({
        family: "spun",
        denierOrCount: 40,
        ply: 1,
        qualityName: "",
      }),
    ).toBe("40/1");
    expect(
      qualityFusedName({
        family: "jari",
        denierOrCount: null,
        ply: null,
        qualityName: "silver zari",
      }),
    ).toBe("SILVER ZARI");
  });

  test("normalizes alternate denier/count spellings for duplicate keys and search", () => {
    expect(canonicalQualityWord("2-40")).toBe("2/40");
    expect(canonicalQualityWord("2x40")).toBe("2/40");
    expect(canonicalQualityWord("40s")).toBe("40/1");
    expect(canonicalQualityWord("300d")).toBe("300");

    expect(qualityNameKey("  2-40   Spun ")).toBe("2/40 spun");
    expect(qualityNameKey("2/40 SPUN")).toBe("2/40 spun");
    expect(qualityNameKey("300D Lichi")).toBe("300 lichi");
    expect(canonicalQualityWord("300DS")).toBe("300 ds");
    expect(qualityNameKey("300DS")).toBe("300 ds");
    expect(qualityNameKey("300DS")).toBe(qualityNameKey("300 DS"));
    expect(qualityNameKey("40s spun")).toBe("40/1 spun");

    expect(qualityQueryWords("40s")).toEqual(
      expect.arrayContaining(["40s", "40/1", "40-1", "40x1"]),
    );
    expect(qualityQueryWords("40/1")).toEqual(
      expect.arrayContaining(["40/1", "40s"]),
    );
    expect(qualityQueryWords("300")).toEqual(
      expect.arrayContaining(["300", "300d"]),
    );
    expect(qualityQueryWords("300D")).toEqual(
      expect.arrayContaining(["300d", "300"]),
    );

    const spunSpellings = qualitySpellings("2/40 SPUN");
    expect(spunSpellings).toEqual(
      expect.arrayContaining([
        "2-40",
        "2x40",
        "2-40 spun",
        "2x40 spun",
        "spun 2/40",
      ]),
    );
    expect(qualitySpellings("300 LICHI")).toEqual(
      expect.arrayContaining(["300d", "300d lichi", "lichi 300"]),
    );
    expect(qualitySpellings("40/1 SPUN")).toEqual(
      expect.arrayContaining(["40s", "40s spun"]),
    );
  });

  test("builds quality picker options with keywords from aliases and spellings", () => {
    const quality = masterInputSchema.parse({
      ...newMaster("quality"),
      id: "qual-1",
      name: "300 LICHI",
      family: "filament_dty",
      denierOrCount: 300,
      qualityName: "LICHI",
      aliases: ["LITCHI 300"],
    });
    if (quality.kind !== "quality") throw new Error("Expected quality");
    const [option] = qualityPickerOptions([{ ...quality, id: "qual-1" }]);
    expect(option).toEqual({
      id: "300 LICHI",
      name: "300 LICHI",
      keywords: expect.arrayContaining([
        "LITCHI 300",
        "300d",
        "300d lichi",
        "lichi 300",
      ]),
    });
  });
});

describe("shade systems, display formatting and search spellings", () => {
  test("parses RAJ card depth and tone suffixes", () => {
    expect(rajShadeParts("60LL")).toEqual({
      base: "60",
      suffix: "LL",
      depth: "LL",
    });
    expect(rajShadeParts("88LD")).toEqual({
      base: "88",
      suffix: "LD",
      depth: "D",
    });
    expect(rajShadeParts("104R")).toEqual({
      base: "104",
      suffix: "R",
      depth: "medium",
    });
    expect(rajShadeParts("60DDG")).toEqual({
      base: "60",
      suffix: "DDG",
      depth: "DD",
    });
    expect(rajShadeParts("COFFEE-1006")).toBeNull();
  });

  test("suggests shade system from typed code", () => {
    expect(suggestShadeSystem("60L")).toBe("raj_card");
    expect(suggestShadeSystem("1006")).toBe("block_code");
    expect(suggestShadeSystem("1152")).toBe("block_code");
    expect(suggestShadeSystem("LD-42")).toBe("customer_name");
  });

  test("formats and expands code+name display and search spellings", () => {
    expect(
      colorDisplayName({
        name: "COFFEE",
        code: "1006",
        shadeSystem: "block_code",
      }),
    ).toBe("COFFEE-1006");
    expect(
      colorDisplayName({
        name: "OFF WHITE",
        code: "-8012",
        shadeSystem: "block_code",
      }),
    ).toBe("OFF WHITE -8012");
    expect(
      colorDisplayName({
        name: "COFFEE",
        code: "1152",
        shadeSystem: "customer_name",
      }),
    ).toBe("1152 COFFEE");
    expect(
      colorDisplayName({
        name: "SKY",
        code: "60L",
        shadeSystem: "raj_card",
      }),
    ).toBe("60L SKY");

    expect(
      colorSpellings({
        name: "OFF WHITE",
        code: "-8012",
        aliases: ["ऑफ़ व्हाइट"],
      }),
    ).toEqual(
      expect.arrayContaining([
        "ऑफ़ व्हाइट",
        "OFF WHITE-8012",
        "OFF WHITE -8012",
        "OFF WHITE 8012",
        "8012 OFF WHITE",
      ]),
    );

    const parsed = masterInputSchema.parse({
      ...newMaster("color"),
      name: "RED",
      code: "1001",
      shadeSystem: "block_code",
      aliases: ["लाल"],
    });
    if (parsed.kind !== "color") throw new Error("Expected color");
    expect(colorPickerOption({ ...parsed, id: "color-1" })).toEqual({
      id: "color-1",
      name: "RED-1001",
      keywords: expect.arrayContaining(["लाल", "RED 1001", "1001 RED"]),
    });
  });
});

describe("party print rules, tare formula and master schemas", () => {
  test("computes tare less weight and checks party document print toggle", () => {
    expect(tareLessGrams(12, 42, 320)).toBe(824);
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

  test("validates structured master fields and strips non-applicable details cleanly", () => {
    const party = masterInputSchema.parse({
      kind: "party",
      name: "Sagar Roadlines",
      tags: ["transporter"],
      shortCode: "SGR",
      city: "Surat",
      state: "Gujarat",
      printNameOnDocument: false,
      bookingStation: "Udhna",
      godownAddress: "Plot 12, Ring Road",
      distanceKm: 280,
    });
    expect(party.kind).toBe("party");
    if (party.kind === "party") {
      expect(party.shortCode).toBe("SGR");
      expect(party.printNameOnDocument).toBe(false);
      expect(party.distanceKm).toBe(280);
    }

    const tube = masterInputSchema.parse({
      kind: "tare_item",
      name: "42g PVC tube",
      type: "tube",
      material: "pvc",
      grams: 42,
    });
    expect(tube.kind === "tare_item" && tube.material).toBe("pvc");
  });
});
