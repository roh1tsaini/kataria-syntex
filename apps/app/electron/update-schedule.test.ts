import { expect, test } from "bun:test";
import {
  CHECK_EVERY_MS,
  createUpdateSchedule,
  OFFLINE_RETRY_MS,
  RETRY_MS,
} from "./update-schedule";

function setup() {
  const state = { online: true, downloading: false, answer: true, checks: 0 };
  let pending: { run: () => void; delay: number } | null = null;
  const schedule = createUpdateSchedule({
    online: () => state.online,
    downloading: () => state.downloading,
    check: () => {
      state.checks += 1;
      return state.answer
        ? Promise.resolve(true)
        : Promise.reject(new Error("no answer"));
    },
    setTimer: (run, delay) => (pending = { run, delay }),
    clearTimer: () => (pending = null),
  });
  return {
    state,
    schedule,
    delay: () => pending?.delay,
    async fire() {
      pending?.run();
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

test("it keeps asking for as long as the app runs", async () => {
  const { state, schedule, delay, fire } = setup();
  schedule.start();
  for (let round = 1; round <= 3; round++) {
    expect(delay()).toBe(CHECK_EVERY_MS);
    await fire();
    expect(state.checks).toBe(round);
  }
});

test("a failed check, a running download and no network are tried again soon", async () => {
  const { state, schedule, delay, fire } = setup();
  schedule.start();
  state.answer = false;
  await fire();
  expect(delay()).toBe(RETRY_MS);
  state.downloading = true;
  await fire();
  expect([delay(), state.checks]).toEqual([RETRY_MS, 1]);
  state.online = false;
  await fire();
  expect([delay(), state.checks]).toEqual([OFFLINE_RETRY_MS, 1]);
  Object.assign(state, { online: true, downloading: false, answer: true });
  await fire();
  expect([delay(), state.checks]).toEqual([CHECK_EVERY_MS, 2]);
});

test("waking the computer brings the next check forward", () => {
  const { schedule, delay } = setup();
  schedule.start();
  schedule.soon();
  expect(delay()).toBeLessThan(RETRY_MS);
});
