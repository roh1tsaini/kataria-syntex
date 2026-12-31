import { expect, test } from "bun:test";
import { SLASH, slashTitle, titleHead } from "@/ui/components/heading-text";
import { headingPath } from "./heading-path";

const at = (pathname: string, search = "") => ({ pathname, search });

test("a record's path names its page, and its list under Masters", () => {
  expect(headingPath(at("/orders"), "ORD-2")).toBe("Orders");
  expect(headingPath(at("/masters", "?list=party"), "Shah Textiles")).toBe(
    ["Masters", "Parties"].join(SLASH),
  );
  expect(headingPath(at("/masters"), "Kataria Syntex")).toBe(
    ["Masters", "Companies"].join(SLASH),
  );
});

test("a deeper layer adds its level, and a repeated name adds none", () => {
  expect(
    headingPath(at("/challans"), "Delivery Challan", "Challan settings"),
  ).toBe(["Challans", "Challan settings"].join(SLASH));
  expect(headingPath(at("/job-work"), "Job work")).toBe("");
  expect(headingPath(at("/unknown"), "Entry")).toBe("");
});

test("the work tab takes the name before the first slash", () => {
  expect(titleHead(slashTitle("ORD-2", "Shah Textiles"))).toBe("ORD-2");
  expect(titleHead("Denier / quality")).toBe("Denier / quality");
});
