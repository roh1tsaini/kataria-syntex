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

  test("everyday words lead to the firm's own settings", () => {
    const hrefs = (query: string) =>
      workspaceSearchCatalog("company-1", query).map((hit) => hit.href);
    for (const query of ["prefix", "next number", "1 april"]) {
      expect(hrefs(query), query).toContain("/settings?section=orders");
      expect(hrefs(query), query).toContain("/settings?section=challans");
    }
    expect(hrefs("order number")).toEqual(["/settings?section=orders"]);
    for (const query of ["terms", "challan type"])
      expect(hrefs(query), query).toEqual(["/settings?section=challans"]);
  });

  test("settings of a firm follow the person's access", () => {
    const access = {
      masters: "hidden",
      orders: "view",
      job_work: "hidden",
      challans: "view",
      color_recipes: "hidden",
      delete: false,
    } as const;
    const hrefs = workspaceSearchCatalog("company-1", "prefix", {
      role: "staff",
      access,
    }).map((hit) => hit.href);
    expect(hrefs).toEqual(["/settings?section=challans"]);
  });

  test("the Account hit opens its Settings section", () => {
    const hit = workspaceSearchCatalog("company-1", "account").find(
      (entry) => entry.title === "Account",
    );
    expect(hit?.category).toBe("settings");
    expect(hit?.href).toBe("/settings?section=account");
  });

  test("every signed-in user sees every page and action", () => {
    expect(titlesFor("job work")).toContain("New job work challan");
    expect(titlesFor("job work")).toContain("Open Job work");
    expect(titlesFor("recycle")).toContain("Recycle bin");
  });

  test("a new job work challan opens in Challans", () => {
    const hits = workspaceSearchCatalog("company-1", "job work");
    const send = hits.find((hit) => hit.title === "New job work challan");
    expect(send?.category).toBe("actions");
    expect(send?.href).toBe("/challans?task=new&type=job_work");
    expect(
      hits.find((hit) => hit.title === "Receive from job worker"),
    ).toBeUndefined();
  });

  test("the New challan hit opens the challan form", () => {
    const challan = workspaceSearchCatalog("company-1", "new challan").find(
      (hit) => hit.title === "New challan",
    );
    expect(challan?.href).toBe("/challans?task=new");
  });

  test("contrast hits point at the contrast settings section", () => {
    const hits = workspaceSearchCatalog("company-1", "");
    const hrefFor = (title: string) =>
      hits.find((hit) => hit.title === title)?.href;
    for (const title of ["Contrast"]) {
      expect(hrefFor(title), title).toBe("/settings?section=appearance");
    }
    // Color mode, themes, text size and the appearance entry itself stay.
    for (const title of ["Appearance", "Color mode", "Theme", "Text size"]) {
      expect(hrefFor(title), title).toBe("/settings?section=appearance");
    }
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
    expect(titles).not.toContain("Contrast");
    expect(titles[0]).toBe("Open Orders");
  });

  test("a typed word matches from a word start, never mid-word", () => {
    // Contrast answers to the borders it moves, whole or plural.
    expect(titlesFor("border")).toContain("Contrast");
    expect(titlesFor("borders")).toContain("Contrast");
    // But "order" no longer reads the "order" inside "border"…
    expect(titlesFor("order")).not.toContain("Contrast");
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

  test("Download app appears in Search only when wide and in a plain browser", () => {
    const savedWindow = Reflect.get(globalThis, "window");
    try {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        writable: true,
        value: { location: { search: "" } },
      });
      expect(
        workspaceSearchCatalog("company-1", "download", null, {
          downloads: true,
        }).map((h) => h.title),
      ).toContain("Download app");
      expect(
        workspaceSearchCatalog("company-1", "download", null, {
          downloads: false,
        }).map((h) => h.title),
      ).not.toContain("Download app");

      Object.defineProperty(globalThis, "window", {
        configurable: true,
        writable: true,
        value: { location: { search: "" }, desktop: {} },
      });
      expect(
        workspaceSearchCatalog("company-1", "download", null, {
          downloads: true,
        }).map((h) => h.title),
      ).not.toContain("Download app");

      Object.defineProperty(globalThis, "window", {
        configurable: true,
        writable: true,
        value: {
          location: { search: "" },
          Capacitor: {
            isNativePlatform: () => true,
            getPlatform: () => "android",
          },
        },
      });
      expect(
        workspaceSearchCatalog("company-1", "download", null, {
          downloads: true,
        }).map((h) => h.title),
      ).not.toContain("Download app");
    } finally {
      if (savedWindow === undefined) {
        Reflect.deleteProperty(globalThis, "window");
      } else {
        Object.defineProperty(globalThis, "window", {
          configurable: true,
          writable: true,
          value: savedWindow,
        });
      }
    }
  });
});
