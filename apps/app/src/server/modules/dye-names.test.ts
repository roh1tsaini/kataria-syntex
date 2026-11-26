import { describe, expect, test } from "bun:test";
import {
  dyeForm,
  dyeMatchKey,
  dyeStrength,
  mergeDyeSuggestions,
} from "./dye-names";

const names = (query: string) =>
  mergeDyeSuggestions([], query, 40).map((row) => row.name);

describe("dye short names and spellings", () => {
  test("shop forms and supplier names share one match key", () => {
    expect(dyeMatchKey("YELLOW 7 GD")).toBe(dyeMatchKey("CORALENE YELLOW 7GD"));
    expect(dyeMatchKey("Y.7GE")).toBe(dyeMatchKey("CORALENE YELLOW 7GE"));
    expect(dyeMatchKey("N.BLUE 3G")).toBe(
      dyeMatchKey("CORALENE NAVY BLUE 3G H/C"),
    );
    expect(dyeMatchKey("VOILET 3R")).toBe(
      dyeMatchKey("CORALENE VIOLET 3R CONC"),
    );
    expect(dyeMatchKey("RED F3BS")).toBe(
      dyeMatchKey("CORALENE BRILL. RED F3BS"),
    );
    expect(dyeMatchKey("GRAY BRS")).toBe(dyeMatchKey("CORALENE GREY BRS"));
    expect(dyeMatchKey("BLACK R+")).toBe(
      dyeMatchKey("CORALENE BLACK - R PLUS"),
    );
    expect(dyeMatchKey("RED 02 B")).toBe("RED2B");
    expect(dyeMatchKey("ORANGE RL")).toBe(
      dyeMatchKey("CORALENE ORANGE RL 200%"),
    );
  });

  test("typing the shop form finds the supplier dye first", () => {
    expect(names("YELLOW 7 GD")[0]).toBe("CORALENE YELLOW 7GD");
    expect(names("y.7ge")[0]).toBe("CORALENE YELLOW 7GE");
    expect(names("N BLUE 3G")[0]).toBe("CORALENE NAVY BLUE 3G H/C");
    expect(names("VOILET 3R")[0]).toBe("CORALENE VIOLET 3R CONC");
    expect(names("SCARLET RR")[0]).toBe("CORALENE SCARLET RR");
    expect(names("RED 6B")[0]).toBe("CORALENE BRILL. RED 6B");
    expect(names("YELLOW 2RFL")[0]).toBe("CORALENE YELLOW BROWN 2RFL");
    expect(names("BLUE MGB")[0]).toBe("CORALENE BLUE M-GB");
    expect(names("3RSF")).toContain("CORALENE BROWN 3RSF H/C");
  });

  test("one shop spelling that fits two dyes offers both", () => {
    const red = names("RED 2B");
    expect(red).toContain("CORALENE RED 2BN 150%");
    expect(red).toContain("CORALENE DARK RED 2B");
  });

  test("product codes find their dye", () => {
    expect(names("T032940117")).toEqual(["CORALENE YELLOW 7GD"]);
    expect(names("t0329401")[0]).toBe("CORALENE YELLOW 7GD");
  });

  test("suggestions carry code, strength and form", () => {
    const [orange] = mergeDyeSuggestions([], "ORANGE RL", 1);
    expect(orange).toEqual({
      name: "CORALENE ORANGE RL 200%",
      shade: "",
      code: "T033210117",
      strength: "200%",
      form: "powder",
    });
    expect(dyeStrength("CORALENE NAVY BLUE 3G H/C")).toBe("H/C");
    expect(dyeStrength("CORALENE NAVY BLUE SE3G H/CONC")).toBe("H/CONC");
    expect(dyeStrength("CORALENE VIOLET 3R CONC")).toBe("CONC");
    expect(dyeStrength("CORALENE SCARLET RR")).toBeUndefined();
    expect(dyeForm("CORALENE BLACK RLS LIQUID")).toBe("liquid");
    expect(dyeForm("CORALENE BRILL. RED HP-BFS GRAINS")).toBe("grains");
  });

  test("a catalog row with the same supplier name gains its code once", () => {
    const rows = mergeDyeSuggestions(
      [{ name: "Coralene Yellow 7GD", shade: "#f2b705" }],
      "yellow 7gd",
      40,
    );
    expect(rows[0]).toEqual({
      name: "Coralene Yellow 7GD",
      shade: "#f2b705",
      code: "T032940117",
      form: "powder",
    });
    expect(rows.filter((row) => row.code === "T032940117")).toHaveLength(1);
  });

  test("unknown names return nothing and a blank query lists the reference", () => {
    expect(names("SALT")).toEqual([]);
    expect(mergeDyeSuggestions([], "", 40)).toHaveLength(40);
  });
});
