import { expect, test } from "bun:test";
import { headingLabel, headingWords } from "./heading-text";
import { headingPlace } from "@/ui/lib/layer-heading";

test("a heading has one place at most, and a repeated name adds none", () => {
  expect(headingPlace("/orders", "ORD-2")).toBe("Orders");
  expect(headingPlace("/masters", "Companies")).toBe("Masters");
  expect(headingPlace("/challans", "Settings")).toBe("Challans");
  expect(headingPlace("/job-work", "Job work")).toBe("");
  expect(headingPlace("/unknown", "Entry")).toBe("");
});

test("the title in words has its number after a space", () => {
  expect(headingWords("New challan", { text: "DC1-3" })).toBe(
    "New challan DC1-3",
  );
  expect(headingWords("Add user")).toBe("Add user");
});

test("a screen reader hears the record where the title does not name it", () => {
  expect(headingLabel("Companies", "Kataria Syntex")).toBe(
    "Kataria Syntex, Companies",
  );
  expect(headingLabel("Recipe", "Color recipe")).toBe("Color recipe");
  expect(headingLabel("Edit ORD-2", "ORD-2")).toBeUndefined();
  expect(headingLabel("Add user")).toBeUndefined();
});
