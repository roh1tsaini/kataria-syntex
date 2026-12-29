import { expect, test } from "bun:test";
import { mayRestartQuietly, QUIET_RESTART_SECONDS } from "./auto-restart";

const quiet = {
  ready: true,
  version: "2.4",
  idleSeconds: QUIET_RESTART_SECONDS,
  unsaved: false,
  dialogOpen: false,
  online: true,
  triedVersion: null,
};

test("ten quiet minutes with nothing to lose restart the app", () => {
  expect(mayRestartQuietly(quiet)).toBe(true);
  expect(mayRestartQuietly({ ...quiet, triedVersion: "2.3" })).toBe(true);
});

test("anything that could lose work or repeat holds it back", () => {
  for (const reason of [
    { ready: false },
    { version: null },
    { idleSeconds: QUIET_RESTART_SECONDS - 1 },
    { unsaved: true },
    { dialogOpen: true },
    { online: false },
    { triedVersion: "2.4" },
  ])
    expect(mayRestartQuietly({ ...quiet, ...reason })).toBe(false);
});
