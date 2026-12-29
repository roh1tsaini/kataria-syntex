import { expect, test } from "bun:test";
import {
  AWAY_RESTART_SECONDS,
  mayRestartQuietly,
  QUIET_RESTART_SECONDS,
} from "./auto-restart";

const quiet = {
  ready: true,
  version: "2.4",
  idleSeconds: QUIET_RESTART_SECONDS,
  away: false,
  busy: false,
  unsaved: false,
  dialogOpen: false,
  online: true,
  triedVersion: null,
};

test("ten quiet minutes with nothing to lose restart the app", () => {
  expect(mayRestartQuietly(quiet)).toBe(true);
  expect(mayRestartQuietly({ ...quiet, triedVersion: "2.3" })).toBe(true);
});

test("out of sight, one quiet minute is enough", () => {
  const away = { ...quiet, away: true, idleSeconds: AWAY_RESTART_SECONDS };
  expect(mayRestartQuietly(away)).toBe(true);
  expect(mayRestartQuietly({ ...away, away: false })).toBe(false);
  expect(mayRestartQuietly({ ...away, unsaved: true })).toBe(false);
});

test("anything that could lose work or repeat holds it back", () => {
  for (const reason of [
    { ready: false },
    { version: null },
    { idleSeconds: QUIET_RESTART_SECONDS - 1 },
    { busy: true },
    { unsaved: true },
    { dialogOpen: true },
    { online: false },
    { triedVersion: "2.4" },
  ])
    expect(mayRestartQuietly({ ...quiet, ...reason })).toBe(false);
});
