import { beforeEach, expect, test } from "bun:test";
import { invalidateDataCaches } from "@kataria-syntex/app-core/data-caches";
import { isWhatsAppTab, useWorkTabs, WHATSAPP_TAB_PATH } from "./work-tabs";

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

test("the receives address belongs to the same Job work tab", () => {
  const id = open("/job-work");
  const href = "/job-work/received?task=new#entry";
  visit("/job-work", href);
  expect(state().tabs).toEqual([{ id, path: "/job-work", href }]);
  visit("/job-work", "/orders");
  expect(state().tabs).toEqual([{ id, path: "/job-work", href }]);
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

test("reconciliation names the page to show when it drops the active tab", () => {
  const kept = open("/masters", "/masters?tab=colors#list");
  open("/raw-material", "/raw-material?lot=first");
  // The active page is gone, so the shell has to move to the tab that is
  // left: its stored URL, not the dropped one.
  expect(state().reconcile(["/masters"])).toBe("/masters?tab=colors#list");
  expect(state().tabs).toEqual([
    { id: kept, path: "/masters", href: "/masters?tab=colors#list" },
  ]);
  expect(state().activeId).toBe(kept);
  // No tab survives, so there is no page to move to.
  expect(state().reconcile([])).toBeNull();
  expect(state().tabs).toEqual([]);
  expect(state().activeId).toBeNull();
});

test("reconciliation leaves a surviving active tab alone and reports nothing", () => {
  open("/masters");
  const active = open("/raw-material", "/raw-material?lot=first");
  const tabs = state().tabs;
  expect(state().reconcile(["/masters", "/raw-material"])).toBeNull();
  expect(state().tabs).toBe(tabs);
  expect(state().activeId).toBe(active);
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

test("an account cache wipe clears retained tabs and selection", () => {
  open("/masters");
  state().openWhatsApp();
  invalidateDataCaches();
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

test("openWhatsApp adds the dedicated tab and keeps the originating tab", () => {
  const origin = open("/masters", "/masters?tab=colors");
  const whatsapp = state().openWhatsApp();
  expect(whatsapp).not.toBe(origin);
  expect(state().tabs).toEqual([
    { id: origin, path: "/masters", href: "/masters?tab=colors" },
    { id: whatsapp, path: "/whatsapp-tab", href: "/whatsapp-tab" },
  ]);
  expect(state().activeId).toBe(whatsapp);
  expect(isWhatsAppTab({ path: WHATSAPP_TAB_PATH })).toBe(true);
  expect(isWhatsAppTab({ path: "/whatsapp" })).toBe(false);
  expect(state().tabs.filter(isWhatsAppTab)).toHaveLength(1);
});

test("openWhatsApp selects the existing tab instead of duplicating it", () => {
  const origin = open("/masters");
  const whatsapp = state().openWhatsApp();
  state().select(origin);
  expect(state().openWhatsApp()).toBe(whatsapp);
  expect(state().activeId).toBe(whatsapp);
  expect(state().openWhatsApp()).toBe(whatsapp);
  expect(state().tabs.map((tab) => tab.id)).toEqual([origin, whatsapp]);
});

test("opening the WhatsApp path through open reuses the singleton", () => {
  const origin = open("/masters");
  const whatsapp = state().openWhatsApp();
  state().select(origin);
  expect(open(WHATSAPP_TAB_PATH)).toBe(whatsapp);
  expect(state().activeId).toBe(whatsapp);
  expect(state().tabs.map((tab) => tab.id)).toEqual([origin, whatsapp]);

  state().reset();
  const fresh = open(WHATSAPP_TAB_PATH);
  expect(open(WHATSAPP_TAB_PATH)).toBe(fresh);
  expect(state().tabs).toEqual([
    { id: fresh, path: WHATSAPP_TAB_PATH, href: WHATSAPP_TAB_PATH },
  ]);
});

test("selecting between a work tab and the WhatsApp tab preserves both hrefs", () => {
  const origin = open("/raw-material", "/raw-material?lot=first");
  const whatsapp = state().openWhatsApp();
  const tabs = state().tabs;
  state().select(origin);
  expect(state().activeId).toBe(origin);
  state().select(whatsapp);
  expect(state().activeId).toBe(whatsapp);
  expect(state().tabs).toBe(tabs);
  expect(state().tabs).toEqual([
    { id: origin, path: "/raw-material", href: "/raw-material?lot=first" },
    { id: whatsapp, path: WHATSAPP_TAB_PATH, href: WHATSAPP_TAB_PATH },
  ]);
});

test("reordering moves the WhatsApp tab like any other tab", () => {
  const first = open("/masters");
  const whatsapp = state().openWhatsApp();
  state().reorder(whatsapp, first);
  expect(state().tabs.map((tab) => tab.id)).toEqual([whatsapp, first]);
  expect(state().tabs[0]?.href).toBe(WHATSAPP_TAB_PATH);
  expect(state().activeId).toBe(whatsapp);
});

test("closing the active WhatsApp tab selects its right neighbour, then its left", () => {
  const first = open("/masters");
  const whatsapp = state().openWhatsApp();
  const third = open("/raw-material");
  state().select(whatsapp);
  state().close(whatsapp);
  expect(state().tabs.map((tab) => tab.id)).toEqual([first, third]);
  expect(state().activeId).toBe(third);
  const reopened = state().openWhatsApp();
  state().close(reopened);
  expect(state().tabs.map((tab) => tab.id)).toEqual([first, third]);
  expect(state().activeId).toBe(third);
});

test("navigating away from the active WhatsApp tab replaces it in place", () => {
  const origin = open("/masters");
  const whatsapp = state().openWhatsApp();
  state().navigate({ path: "/orders", href: "/orders" });
  expect(state().tabs).toEqual([
    { id: origin, path: "/masters", href: "/masters" },
    { id: whatsapp, path: "/orders", href: "/orders" },
  ]);
  expect(state().activeId).toBe(whatsapp);
});

test("reconciliation drops the WhatsApp tab unless its path is allowed", () => {
  const origin = open("/");
  const whatsapp = state().openWhatsApp();
  state().reconcile(["/", WHATSAPP_TAB_PATH]);
  expect(state().tabs.map((tab) => tab.id)).toEqual([origin, whatsapp]);
  expect(state().activeId).toBe(whatsapp);
  state().reconcile(["/"]);
  expect(state().tabs).toEqual([{ id: origin, path: "/", href: "/" }]);
  expect(state().activeId).toBe(origin);
});

test("reset clears the WhatsApp tab with the rest of the workspace", () => {
  open("/masters");
  state().openWhatsApp();
  state().reset();
  expect(state().tabs).toEqual([]);
  expect(state().activeId).toBeNull();
  state().openWhatsApp();
  expect(state().tabs).toHaveLength(1);
  expect(state().tabs[0]?.path).toBe(WHATSAPP_TAB_PATH);
});
