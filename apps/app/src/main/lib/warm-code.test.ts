import { afterEach, expect, test } from "bun:test";
import { quietMoment, startWarming, warmLater, watchInput } from "./warm-code";

const realWindow = globalThis.window;
afterEach(() => {
  globalThis.window = realWindow;
});

/** A window with only what this module asks of it. */
function fakeWindow() {
  const target = new EventTarget();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: Object.assign(target, { setTimeout }),
  });
  return target;
}

test("waiting code loads one at a time and steps aside for a press", async () => {
  const target = fakeWindow();
  const stop = watchInput();
  const loaded: string[] = [];
  let pressedAt = 0;
  let secondAt = 0;
  warmLater(async () => {
    loaded.push("first");
    pressedAt = performance.now();
    target.dispatchEvent(new Event("pointerdown"));
  });
  warmLater(async () => {
    secondAt = performance.now();
    loaded.push("second");
  });
  await startWarming();
  stop();
  expect(loaded).toEqual(["first", "second"]);
  expect(secondAt - pressedAt).toBeGreaterThanOrEqual(299);
});

test("one watcher leaving does not end another", async () => {
  const target = fakeWindow();
  const first = watchInput();
  const second = watchInput();
  first();
  const from = performance.now();
  target.dispatchEvent(new Event("keydown"));
  await quietMoment();
  second();
  expect(performance.now() - from).toBeGreaterThanOrEqual(299);
});
