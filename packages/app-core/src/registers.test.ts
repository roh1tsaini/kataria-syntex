import { expect, test } from "bun:test";
import {
  makeCustomRegisterPeriod,
  registerPeriodBounds,
  registerPeriodActive,
  registerPeriodParts,
} from "./registers";

test("custom register ranges are inclusive and support open ends", () => {
  expect(registerPeriodActive(makeCustomRegisterPeriod("", ""))).toBe(false);
  expect(registerPeriodActive(makeCustomRegisterPeriod("2026-10-12", ""))).toBe(
    true,
  );
  const custom = makeCustomRegisterPeriod("2026-10-12", "2026-10-20");
  expect(registerPeriodParts(custom)).toEqual({
    first: "2026-10-12",
    last: "2026-10-20",
  });
  expect(registerPeriodBounds(custom)).toEqual({
    first: "2026-10-12",
    last: "2026-10-20",
  });
  expect(
    registerPeriodBounds(makeCustomRegisterPeriod("2026-10-20", "")),
  ).toEqual({
    first: "2026-10-20",
    last: "",
  });
  expect(
    registerPeriodBounds(makeCustomRegisterPeriod("", "2026-10-12")),
  ).toEqual({
    first: "",
    last: "2026-10-12",
  });
});
