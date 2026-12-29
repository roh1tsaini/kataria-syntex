import { expect, test } from "bun:test";
import { parseRestartMemory } from "./restart-memory";

const now = 1_800_000_000_000;
const saved = {
  at: now - 60_000,
  userId: "user-1",
  href: "/orders?view=board",
  tabs: [{ path: "/orders", href: "/orders?view=board" }],
  active: 0,
  calculatorOpen: false,
  calculator: null,
};
const parse = (patch: object) =>
  parseRestartMemory(JSON.stringify({ ...saved, ...patch }), now);

test("a restart a minute ago comes back", () => {
  expect(parse({})).toMatchObject({ href: "/orders?view=board" });
});

test("an old, future, foreign or broken memory is ignored", () => {
  expect(parse({ at: now - 31 * 60_000 })).toBeNull();
  expect(parse({ at: now + 1 })).toBeNull();
  expect(parse({ href: "//elsewhere.example" })).toBeNull();
  expect(parse({ href: "https://elsewhere.example" })).toBeNull();
  expect(parse({ tabs: [{ path: "/orders", href: "//x" }] })).toBeNull();
  expect(parse({ tabs: "none" })).toBeNull();
  expect(parse({ page: "none" })).toBeNull();
  expect(
    parse({ tabs: [{ path: "/orders", href: "/orders", views: [] }] }),
  ).toBeNull();
  expect(parseRestartMemory("{", now)).toBeNull();
  expect(parseRestartMemory(null, now)).toBeNull();
});
