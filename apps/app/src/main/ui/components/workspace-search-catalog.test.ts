import { describe, expect, test } from "bun:test";
import { workspaceSearchCatalog } from "./workspace-search-catalog";

const titlesFor = (query: string) =>
  workspaceSearchCatalog(null, "company-1", query).map((hit) => hit.title);

describe("workspaceSearchCatalog", () => {
  test("words match in any order and case", () => {
    expect(titlesFor("mode color")).toContain("Color mode");
    expect(titlesFor("COLOR Mode")).toContain("Color mode");
    expect(titlesFor("color mode")).toContain("Color mode");
  });

  test("every typed word must match", () => {
    expect(titlesFor("color mode absentword")).not.toContain("Color mode");
  });

  test("words split across the title and its keywords still match", () => {
    // "device" is only in the keywords of the Connected devices entry.
    expect(titlesFor("devices connected")).toContain("Connected devices");
  });
});
