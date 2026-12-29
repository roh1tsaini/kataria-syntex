import { afterAll, expect, test } from "bun:test";
import type { AccessHolder } from "@kataria-syntex/shared/access";
import { canOpenPath } from "@/ui/lib/route-access";
import { sectionsFor } from "./nav-config";

const savedWindow = Reflect.get(globalThis, "window");

function setHost(host: "web" | "electron" | "android") {
  if (host === "web") {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      writable: true,
      value: {},
    });
    return;
  }
  if (host === "electron") {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      writable: true,
      value: { desktop: {} },
    });
    return;
  }
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: {
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => "android",
      },
    },
  });
}

afterAll(() => {
  if (savedWindow === undefined) {
    Reflect.deleteProperty(globalThis, "window");
  } else {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      writable: true,
      value: savedWindow,
    });
  }
});

const restrictedStaff: AccessHolder = {
  role: "staff",
  access: {
    orders: "hidden",
    job_work: "hidden",
    challans: "hidden",
    tracker: "hidden",
    color_recipes: "hidden",
    masters: "hidden",
    delete: false,
  },
};

const developer: AccessHolder = {
  role: "developer",
  access: {
    orders: "edit",
    job_work: "edit",
    challans: "edit",
    tracker: "view",
    color_recipes: "edit",
    masters: "edit",
    delete: true,
  },
};

test("Download app is allowed for every role", () => {
  expect(canOpenPath(restrictedStaff, "/downloads")).toBe(true);
  expect(canOpenPath(developer, "/downloads")).toBe(true);
});

test("Download app appears last in Manage on wide plain browser only, even as the sole Manage entry", () => {
  setHost("web");
  const devWide = sectionsFor(developer, { downloads: true }).find(
    (s) => s.title === "Manage",
  );
  expect(devWide?.items.at(-1)?.to).toBe("/downloads");
  expect(devWide?.items.at(-1)?.label).toBe("Download app");

  const staffWide = sectionsFor(restrictedStaff, { downloads: true }).find(
    (s) => s.title === "Manage",
  );
  expect(staffWide?.items.map((item) => item.to)).toEqual(["/downloads"]);

  // Phone drawer and callers that omit `downloads` never list it.
  const devPhone = sectionsFor(developer, { downloads: false }).find(
    (s) => s.title === "Manage",
  );
  expect(devPhone?.items.some((item) => item.to === "/downloads")).toBe(false);
  expect(
    sectionsFor(restrictedStaff).find((s) => s.title === "Manage"),
  ).toBeUndefined();

  for (const host of ["electron", "android"] as const) {
    setHost(host);
    const devNative = sectionsFor(developer, { downloads: true }).find(
      (s) => s.title === "Manage",
    );
    expect(devNative?.items.some((item) => item.to === "/downloads")).toBe(
      false,
    );
    expect(
      sectionsFor(restrictedStaff, { downloads: true }).find(
        (s) => s.title === "Manage",
      ),
    ).toBeUndefined();
  }
});
