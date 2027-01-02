import { expect, test } from "bun:test";
import { once } from "./once";

test("a value is built on its first use and kept, even an empty one", () => {
  let built = 0;
  const read = once(() => {
    built += 1;
    return undefined;
  });
  expect(built).toBe(0);
  expect(read()).toBeUndefined();
  expect(read()).toBeUndefined();
  expect(built).toBe(1);
});
