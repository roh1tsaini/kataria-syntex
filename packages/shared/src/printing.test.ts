import { describe, expect, test } from "bun:test";
import {
  defaultSheet,
  parsePages,
  placeOnSheet,
  printerTakes,
  type StationPrinter,
} from "./printing-core";
import { printJobRequestSchema } from "./printing";

test("pages are read as people write them", () => {
  expect(parsePages("")).toEqual([]);
  expect(parsePages("1-3, 5")).toEqual([
    { from: 1, to: 3 },
    { from: 5, to: 5 },
  ]);
  for (const text of ["0", "3-1", "1-", "a", "1,,2", "1;2"])
    expect([text, parsePages(text)]).toEqual([text, null]);
  expect(parsePages("1-4", 3)).toBeNull();
});

describe("another paper size", () => {
  test("never enlarges, and shrinks only what does not fit", () => {
    expect(placeOnSheet("challan", "a5")).toEqual({
      scale: 1,
      landscape: true,
    });
    // The challan is as wide as an upright A4, so it takes the top half.
    expect(placeOnSheet("challan", "a4")).toEqual({
      scale: 1,
      landscape: false,
    });
    expect(placeOnSheet("branded", "a3").scale).toBe(1);
    expect(placeOnSheet("branded", "a5").scale).toBeCloseTo(0.705, 2);
    expect(placeOnSheet("branded", "letter").scale).toBeCloseTo(0.94, 2);
  });

  test("the document's own paper is chosen where the printer has it", () => {
    expect(defaultSheet({ sheets: ["a5", "a4"] }, "challan")).toBe("a5");
    expect(defaultSheet({ sheets: ["a3", "a4"] }, "challan")).toBe("a4");
    expect(defaultSheet({ sheets: ["a5"] }, "plain")).toBe("a5");
    expect(defaultSheet({ sheets: null }, "plain")).toBe("a4");
  });
});

test("only what the printer can do is taken", () => {
  const printer: StationPrinter = {
    name: "P",
    label: "P",
    isDefault: true,
    sheets: null,
    maxCopies: 2,
    twoSided: null,
    color: false,
  };
  const options = {
    copies: 2,
    sheet: "a5",
    pages: "",
    twoSided: null,
    color: true,
  } as const;
  expect(printerTakes(printer, "challan", options)).toBe(true);
  for (const change of [
    { copies: 3 },
    { sheet: "a4" as const },
    { twoSided: false },
    { pages: "x" },
  ])
    expect(printerTakes(printer, "challan", { ...options, ...change })).toBe(
      false,
    );
});

test("a request with anything extra or missing is refused", () => {
  const request = {
    id: "11111111-1111-4111-8111-111111111111",
    station: "22222222-2222-4222-8222-222222222222",
    printer: "Laser",
    company: "c1",
    kind: "challan",
    record: "r1",
    document: "challan",
    options: {
      copies: 1,
      sheet: "a5",
      pages: "1",
      twoSided: null,
      color: null,
    },
  };
  expect(printJobRequestSchema.safeParse(request).success).toBe(true);
  for (const change of [
    { path: "C:\\x" },
    { id: "1" },
    { kind: "order" },
    { document: "label" },
    { options: { ...request.options, copies: 100 } },
    { options: { ...request.options, pages: "9-1" } },
  ])
    expect(
      printJobRequestSchema.safeParse({ ...request, ...change }).success,
    ).toBe(false);
});
