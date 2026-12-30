import { expect, test } from "bun:test";
import {
  DETAIL_LIST_MAX_W,
  LIST_MIN_W,
  listWidth,
  NAME_LIST_MAX_W,
} from "./list-width";

/** Half an em a letter. */
const measure = (text: string) => text.length / 2;

test("a list of short names stands at the floor", () => {
  expect(listWidth([{ name: "Red" }], false, measure)).toBe(LIST_MIN_W);
  expect(listWidth([], false, measure)).toBe(LIST_MIN_W);
  expect(listWidth([{ name: "Kataria Syntex" }], true, measure)).toBe(
    LIST_MIN_W,
  );
});

test("details make a list wider, and one long text never past the ceiling", () => {
  const detail = "+919876543220 · 24ABCDE1234F1Z5 · 2 addresses";
  const parties = listWidth([{ name: "Shah Textiles", detail }], true, measure);
  expect(parties).toBeGreaterThan(LIST_MIN_W);
  expect(parties).toBeLessThan(DETAIL_LIST_MAX_W);
  const long = "x".repeat(400);
  expect(listWidth([{ name: long }], false, measure)).toBe(NAME_LIST_MAX_W);
  expect(listWidth([{ name: "a", detail: long }], true, measure)).toBe(
    DETAIL_LIST_MAX_W,
  );
});
