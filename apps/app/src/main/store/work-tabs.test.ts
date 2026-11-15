import { beforeEach, expect, test } from "bun:test";
import { useWorkTabs } from "./work-tabs";

const state = () => useWorkTabs.getState();
const visit = (path: string, href = path) => state().navigate({ path, href });
function open(path: string, href = path) {
  const id = state().open({ path, href });
  if (!id) throw new Error("Expected an internal work page");
  return id;
}

beforeEach(() => state().reset());

test("ordinary navigation replaces the active tab in its original position", () => {
  const first = open("/raw-material");
  const second = open("/masters");
  state().select(first);
  visit("/devices", "/devices?view=active#current");
  expect(state().tabs).toEqual([
    { id: first, path: "/devices", href: "/devices?view=active#current" },
    { id: second, path: "/masters", href: "/masters" },
  ]);
  expect(state().activeId).toBe(first);
});

test("the first navigation initializes one tab, further navigation replaces it", () => {
  visit("/raw-material");
  const id = state().activeId;
  if (!id) throw new Error("Expected an initialized tab");
  visit("/masters");
  expect(state().tabs).toEqual([{ id, path: "/masters", href: "/masters" }]);
  expect(state().activeId).toBe(id);
  const unchanged = state();
  visit("/masters");
  expect(state()).toBe(unchanged);
});

test("new tabs and current-tab navigation can show the same page independently", () => {
  const first = open("/raw-material", "/raw-material?lot=first");
  const second = open("/raw-material", "/raw-material?lot=second");
  expect(second).not.toBe(first);
  state().select(first);
  visit("/masters");
  state().select(second);
  visit("/masters");
  expect(state().tabs.map((tab) => tab.id)).toEqual([first, second]);
  expect(state().tabs.map((tab) => tab.path)).toEqual(["/masters", "/masters"]);
  expect(state().activeId).toBe(second);
});

test("selecting a tab preserves both page URLs", () => {
  const first = open("/raw-material", "/raw-material?lot=first");
  const second = open("/masters", "/masters?tab=colors");
  const tabs = state().tabs;
  state().select(first);
  expect(state().activeId).toBe(first);
  state().select(second);
  expect(state().activeId).toBe(second);
  expect(state().tabs).toBe(tabs);
});

test("closing the active tab selects its right neighbour, then its left", () => {
  const first = open("/");
  const second = open("/raw-material");
  const third = open("/masters");
  state().select(second);
  state().close(second);
  expect(state().activeId).toBe(third);
  state().close(third);
  expect(state().activeId).toBe(first);
});

test("closing an inactive duplicate preserves the selected tab", () => {
  const first = open("/raw-material");
  const second = open("/raw-material");
  state().close(first);
  expect(state().activeId).toBe(second);
  expect(state().tabs).toEqual([
    { id: second, path: "/raw-material", href: "/raw-material" },
  ]);
});

test("closing the final tab and reopening creates a fresh identity", () => {
  const first = open("/");
  state().close(first);
  expect(state().tabs).toEqual([]);
  expect(state().activeId).toBeNull();
  const second = open("/");
  expect(second).not.toBe(first);
});

test("reordering preserves tab identity, URL and active selection", () => {
  const first = open("/raw-material", "/raw-material?lot=first");
  const second = open("/masters");
  state().reorder(first, second);
  expect(state().tabs.map((tab) => tab.id)).toEqual([second, first]);
  expect(state().tabs[1]?.href).toBe("/raw-material?lot=first");
  expect(state().activeId).toBe(second);
});

test("permission reconciliation removes every unauthorized copy", () => {
  const first = open("/masters");
  open("/raw-material");
  open("/raw-material");
  state().reconcile(["/masters"]);
  expect(state().tabs).toEqual([
    { id: first, path: "/masters", href: "/masters" },
  ]);
  expect(state().activeId).toBe(first);
  state().reconcile([]);
  expect(state().tabs).toEqual([]);
  expect(state().activeId).toBeNull();
});

test("unknown tab actions do not alter the workspace", () => {
  open("/masters");
  const before = state();
  state().select("missing");
  state().close("missing");
  state().reorder("missing", "missing");
  expect(state()).toBe(before);
});

test("reset clears retained tabs and selection", () => {
  open("/masters");
  state().reset();
  expect(state().tabs).toEqual([]);
  expect(state().activeId).toBeNull();
});

test("external and mismatched URLs cannot open or replace a work tab", () => {
  const first = open("/");
  for (const page of [
    { path: "/", href: "https://outside.invalid/" },
    { path: "/", href: "//outside.invalid/" },
    { path: "/", href: "/\\outside.invalid/" },
    { path: "/raw-material", href: "/masters" },
  ]) {
    expect(state().open(page)).toBeNull();
    state().navigate(page);
  }
  expect(state().tabs).toEqual([{ id: first, path: "/", href: "/" }]);
  expect(state().activeId).toBe(first);
});
