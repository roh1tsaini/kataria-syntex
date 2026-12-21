import { describe, expect, test } from "bun:test";
import { workspaceSearchCatalog } from "./workspace-search-catalog";

const titlesFor = (query: string) =>
  workspaceSearchCatalog("company-1", query).map((hit) => hit.title);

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

  test("the Connected devices hit opens its Settings section", () => {
    const hit = workspaceSearchCatalog("company-1", "connected devices").find(
      (entry) => entry.title === "Connected devices",
    );
    expect(hit?.category).toBe("settings");
    expect(hit?.href).toBe("/settings?section=devices");
  });

  test("the Account hit opens its Settings section", () => {
    const hit = workspaceSearchCatalog("company-1", "account").find(
      (entry) => entry.title === "Account",
    );
    expect(hit?.category).toBe("settings");
    expect(hit?.href).toBe("/settings?section=account");
  });

  test("every signed-in user sees every page and action", () => {
    expect(titlesFor("job work")).toContain("New Job Work Challan");
    expect(titlesFor("job work")).toContain("Receive from job worker");
    expect(titlesFor("job work")).toContain("Open Job work");
    expect(titlesFor("analysis")).toContain("Open Match & Analysis");
    expect(titlesFor("recycle")).toContain("Recycle bin");
  });

  test("no retired staff or role entries remain", () => {
    for (const query of [
      "staff",
      "work role",
      "telegram",
      "management history",
      "sign-in codes",
    ]) {
      const hits = workspaceSearchCatalog("company-1", query);
      expect(
        hits.some((hit) =>
          /staff|role|telegram|management|codes/i.test(hit.title),
        ),
        query,
      ).toBe(false);
    }
  });

  test("job work hits point at the job work page", () => {
    const hits = workspaceSearchCatalog("company-1", "job work");
    const send = hits.find((hit) => hit.title === "New Job Work Challan");
    expect(send?.category).toBe("actions");
    expect(send?.href).toBe("/job-work?tab=sent&task=new");
    expect(
      hits.find((hit) => hit.title === "Receive from job worker")?.href,
    ).toBe("/job-work?tab=received&task=new");
  });

  test("retired Return challan entries are gone", () => {
    for (const query of ["return", "RT1"]) {
      expect(
        workspaceSearchCatalog("company-1", query).some((hit) =>
          /return challan|RT1/i.test(`${hit.title} ${hit.subtitle ?? ""}`),
        ),
        query,
      ).toBe(false);
    }
    const challan = workspaceSearchCatalog("company-1", "new challan").find(
      (hit) => hit.title === "New challan",
    );
    expect(challan?.href).toBe("/challans?task=new");
  });

  test("contrast hits point at the contrast settings section", () => {
    const hits = workspaceSearchCatalog("company-1", "");
    const hrefFor = (title: string) =>
      hits.find((hit) => hit.title === title)?.href;
    for (const title of ["Contrast", "Border contrast", "Contrast color"]) {
      expect(hrefFor(title), title).toBe("/settings?section=contrast");
    }
    // Color mode, themes, text size and the appearance entry itself stay.
    for (const title of ["Appearance", "Color mode", "Themes", "Text size"]) {
      expect(hrefFor(title), title).toBe("/settings?section=appearance");
    }
  });

  test("the Match & Analysis hit is a quick action on its page", () => {
    const hit = workspaceSearchCatalog("company-1", "match analysis").find(
      (entry) => entry.title === "Open Match & Analysis",
    );
    expect(hit?.category).toBe("actions");
    expect(hit?.href).toBe("/analysis");
  });

  test("typing Settings returns the Settings destination", () => {
    const hits = workspaceSearchCatalog("company-1", "Settings");
    const destination = hits.find((hit) => hit.title === "Settings");
    expect(destination?.category).toBe("settings");
    expect(destination?.href).toBe("/settings");
    // Case and surrounding spaces never hide it.
    expect(titlesFor("  settings ")).toContain("Settings");
  });

  test("typing Orders ranks the Orders destination first", () => {
    const titles = titlesFor("Orders");
    // The "orders" inside "borders" is a mid-word read, not a match, so
    // Border contrast stays out and the Orders destination leads.
    expect(titles).not.toContain("Border contrast");
    expect(titles[0]).toBe("Open Orders");
  });

  test("a typed word matches from a word start, never mid-word", () => {
    // Border contrast still answers to its own name, whole or plural.
    expect(titlesFor("border")).toContain("Border contrast");
    expect(titlesFor("borders")).toContain("Border contrast");
    // But "order" no longer reads the "order" inside "border"…
    expect(titlesFor("order")).not.toContain("Border contrast");
    // …while a word start still reaches the longer word it begins.
    expect(titlesFor("order")).toContain("Open Orders");
  });

  test("company actions require an active company", () => {
    expect(
      workspaceSearchCatalog(null, "new order").map((h) => h.title),
    ).not.toContain("New order");
    expect(
      workspaceSearchCatalog("company-1", "new order").map((h) => h.title),
    ).toContain("New order");
  });
});
