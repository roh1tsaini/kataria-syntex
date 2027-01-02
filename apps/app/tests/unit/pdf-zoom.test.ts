import { afterEach, beforeEach, expect, test } from "bun:test";
import { readPdfZoom, savePdfZoom } from "@/ui/lib/pdf-zoom";

const KEY = "threads-pdf-zoom.v1";
const before = globalThis.localStorage;
let saved: Map<string, string>;

beforeEach(() => {
  saved = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
      removeItem: (key: string) => saved.delete(key),
    },
  });
});
afterEach(() => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: before,
  });
});

test("each paper has its own zoom, and the full width forgets it", () => {
  savePdfZoom("a5-landscape", { fit: "free", zoom: 1.75 });
  savePdfZoom("a4-portrait", { fit: "page" });
  expect(readPdfZoom("a5-landscape")).toEqual({ fit: "free", zoom: 1.75 });
  expect(readPdfZoom("a4-portrait")).toEqual({ fit: "page" });
  savePdfZoom("a5-landscape", { fit: "width" });
  expect(readPdfZoom("a5-landscape")).toEqual({ fit: "width" });
  savePdfZoom("a4-portrait", { fit: "width" });
  expect(saved.size).toBe(0);
});

test("a broken saved value opens at the full width", () => {
  for (const value of [
    "{",
    "[]",
    "3",
    '{"a5-landscape":"big"}',
    '{"a5-landscape":-1}',
  ]) {
    saved.set(KEY, value);
    expect(readPdfZoom("a5-landscape")).toEqual({ fit: "width" });
  }
});
