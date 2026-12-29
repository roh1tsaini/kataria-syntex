import { beforeEach, expect, test } from "bun:test";
import {
  clearViews,
  dropKeptView,
  keepViews,
  keptView,
  noteView,
  viewsOf,
} from "./restart-views";

beforeEach(clearViews);

test("a tab saves only the page it shows now", () => {
  noteView("tab-1", "/orders:search", "shah");
  noteView("tab-1", "/masters:search", "old");
  noteView("tab-2", "/orders:search", "other");
  expect(viewsOf("tab-1", "/orders")).toEqual({ "/orders:search": "shah" });
});

test("a value comes back once, to its own tab", () => {
  keepViews("tab-9", { "/orders:search": "shah" });
  expect(keptView("tab-8", "/orders:search", "")).toBe("");
  expect(keptView("tab-9", "/orders:search", "")).toBe("shah");
  dropKeptView("tab-9", "/orders:search");
  expect(keptView("tab-9", "/orders:search", "")).toBe("");
});

test("a value of another shape is ignored", () => {
  keepViews(null, { a: 4, b: { key: "x" }, c: null, d: "id-1", e: 7 });
  expect(keptView(null, "a", "")).toBe("");
  expect(keptView(null, "b", { key: "y", direction: "asc" })).toEqual({
    key: "y",
    direction: "asc",
  });
  expect(keptView(null, "c", "")).toBe("");
  expect(keptView<string | null>(null, "d", null)).toBe("id-1");
  expect(keptView<string | null>(null, "e", null)).toBeNull();
});
