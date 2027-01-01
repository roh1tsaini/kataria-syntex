import { expect, test } from "bun:test";
import { uuid } from "zod";
import { newRecordId } from "./record-id";

test("record ids are valid, unique and rise in the order they are made", () => {
  const before = Date.now();
  const ids = Array.from({ length: 10_000 }, newRecordId);
  const first = ids[0] ?? "";
  expect(new Set(ids).size).toBe(ids.length);
  expect([...ids].sort()).toEqual(ids);
  expect(first).toBe(first.toLowerCase());
  for (const id of [first, ids.at(-1)]) {
    expect(uuid().safeParse(id).success).toBe(true);
    expect(uuid({ version: "v7" }).safeParse(id).success).toBe(true);
  }
  expect(
    Number.parseInt(first.replaceAll("-", "").slice(0, 12), 16),
  ).toBeGreaterThanOrEqual(before);
});
