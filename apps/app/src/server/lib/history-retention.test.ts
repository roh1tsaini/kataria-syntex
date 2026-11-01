import { expect, test } from "bun:test";
import { historyCutoff } from "./history";

test("history cutoff is exactly 30 elapsed UTC days", () => {
  expect(historyCutoff(new Date("2026-03-31T12:34:56.789Z"))).toBe(
    "2026-03-01T12:34:56.789Z",
  );
  expect(historyCutoff(new Date("2024-03-15T00:00:00.000Z"))).toBe(
    "2024-02-14T00:00:00.000Z",
  );
});
