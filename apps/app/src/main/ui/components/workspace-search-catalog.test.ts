import { describe, expect, test } from "bun:test";
import type { AuthUser } from "@kataria-syntex/shared/auth-core";
import type { WorkPermission } from "@kataria-syntex/shared/work-role-core";
import { workspaceSearchCatalog } from "./workspace-search-catalog";

const titlesFor = (query: string) =>
  workspaceSearchCatalog(null, "company-1", query).map((hit) => hit.title);

let nextUser = 0;
/** A staff account with exactly the given permissions. Each call is a new
    account, so the catalog's per-account page cache never crosses tests. */
const staffWith = (...permissions: WorkPermission[]): AuthUser => {
  nextUser += 1;
  return {
    id: `user-${nextUser}`,
    phone: null,
    email: null,
    username: `staff${nextUser}`,
    name: "Staff",
    role: "staff",
    workRole: {
      id: `role-${nextUser}`,
      name: "Role",
      permissions,
      allWorkPermissions: false,
      version: 1,
    },
    permissionVersion: 1,
  };
};

const titlesForUser = (user: AuthUser, query: string) =>
  workspaceSearchCatalog(user, "company-1", query).map((hit) => hit.title);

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
    const hit = workspaceSearchCatalog(
      null,
      "company-1",
      "connected devices",
    ).find((entry) => entry.title === "Connected devices");
    expect(hit?.category).toBe("settings");
    expect(hit?.href).toBe("/settings?section=devices");
  });

  test("job work entries follow job work access", () => {
    const manager = staffWith("job_work.manage");
    expect(titlesForUser(manager, "job work")).toContain("New job work send");
    expect(titlesForUser(manager, "job work")).toContain(
      "Receive from job worker",
    );
    expect(titlesForUser(manager, "job work")).toContain("Open Job work");
    // Viewing stock reads the job work registers without writing them.
    const viewer = staffWith("stock.view");
    expect(titlesForUser(viewer, "job work")).toContain("Open Job work");
    expect(titlesForUser(viewer, "job work")).not.toContain(
      "New job work send",
    );
    const outsider = staffWith("orders.view");
    expect(titlesForUser(outsider, "job work")).not.toContain("Open Job work");
    expect(titlesForUser(outsider, "job work")).not.toContain(
      "New job work send",
    );
  });

  test("job work hits point at the job work page", () => {
    const hits = workspaceSearchCatalog(
      staffWith("job_work.manage"),
      "company-1",
      "job work",
    );
    const send = hits.find((hit) => hit.title === "New job work send");
    expect(send?.category).toBe("actions");
    expect(send?.href).toBe("/job-work?tab=sent&task=new");
    expect(
      hits.find((hit) => hit.title === "Receive from job worker")?.href,
    ).toBe("/job-work?tab=received&task=new");
  });

  test("contrast hits point at the contrast settings section", () => {
    const hits = workspaceSearchCatalog(null, "company-1", "");
    const hrefFor = (title: string) =>
      hits.find((hit) => hit.title === title)?.href;
    for (const title of [
      "Contrast",
      "Border contrast",
      "Contrast color",
      "Solid surfaces",
    ]) {
      expect(hrefFor(title), title).toBe("/settings?section=contrast");
    }
    // Color mode, themes, text size and the appearance entry itself stay.
    for (const title of ["Appearance", "Color mode", "Themes", "Text size"]) {
      expect(hrefFor(title), title).toBe("/settings?section=appearance");
    }
  });

  test("Match & Analysis opens for any business work permission", () => {
    for (const permission of [
      "orders.view",
      "stock.view",
      "packing.manage",
      "challans.manage",
      "job_work.manage",
      "masters.manage",
    ] as const) {
      expect(titlesForUser(staffWith(permission), "analysis")).toContain(
        "Open Match & Analysis",
      );
    }
    expect(titlesForUser(staffWith(), "analysis")).not.toContain(
      "Open Match & Analysis",
    );
  });

  test("the Match & Analysis hit is a quick action on its page", () => {
    const hit = workspaceSearchCatalog(
      staffWith("orders.view"),
      "company-1",
      "match analysis",
    ).find((entry) => entry.title === "Open Match & Analysis");
    expect(hit?.category).toBe("actions");
    expect(hit?.href).toBe("/analysis");
  });
});
