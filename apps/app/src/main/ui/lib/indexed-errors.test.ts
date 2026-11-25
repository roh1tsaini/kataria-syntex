import { expect, test } from "bun:test";
import { removeIndexedErrors } from "./indexed-errors";

test("drops the removed row and moves later rows up", () => {
  expect(
    removeIndexedErrors(
      {
        partyId: "Choose a party.",
        "lines.0.denier": "Choose a denier.",
        "lines.1.targetKg": "Enter kg.",
        "lines.2.targetKg": "Enter kg.",
        "lines.12.notes": "Too long.",
      },
      "lines",
      1,
    ),
  ).toEqual({
    partyId: "Choose a party.",
    "lines.0.denier": "Choose a denier.",
    "lines.1.targetKg": "Enter kg.",
    "lines.11.notes": "Too long.",
  });
});

test("handles nested rows and errors on the row itself", () => {
  expect(
    removeIndexedErrors(
      {
        "recipes.0.items.0.name": "Enter a name.",
        "recipes.0.items.2": "Check this chemical.",
        "recipes.0.items": "Add a chemical.",
        "recipes.1.items.1.name": "Enter a name.",
      },
      "recipes.0.items",
      0,
    ),
  ).toEqual({
    "recipes.0.items.1": "Check this chemical.",
    "recipes.0.items": "Add a chemical.",
    "recipes.1.items.1.name": "Enter a name.",
  });
});
