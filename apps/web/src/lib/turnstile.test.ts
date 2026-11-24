import { expect, test } from "bun:test";
import {
  createTurnstileLoader,
  type TurnstileScriptSource,
} from "@/lib/turnstile";

/** Stand-in for the page: `results` is one script outcome per request. */
function fakeSource(results: boolean[]) {
  const state = { requests: 0, discards: 0, ready: false };
  const source: TurnstileScriptSource = {
    isReady: () => state.ready,
    request: async () => {
      const loaded = results[state.requests] ?? false;
      state.requests += 1;
      state.ready = loaded;
      return loaded;
    },
    discard: () => {
      state.discards += 1;
      state.ready = false;
    },
  };
  return { source, state };
}

test("a failed script load is discarded so the next attempt starts fresh", async () => {
  const { source, state } = fakeSource([false, true]);
  const loader = createTurnstileLoader(source);

  expect(await loader.load()).toBe(false);
  expect(state.discards).toBe(1);

  expect(await loader.load()).toBe(true);
  expect(state.requests).toBe(2);
  expect(state.discards).toBe(1);
});

test("a loaded script is reused instead of requested again", async () => {
  const { source, state } = fakeSource([true, true]);
  const loader = createTurnstileLoader(source);

  expect(await loader.load()).toBe(true);
  expect(await loader.load()).toBe(true);
  expect(state.requests).toBe(1);
});

test("one request is shared while the script is still loading", async () => {
  const { source, state } = fakeSource([true]);
  const loader = createTurnstileLoader(source);

  const [first, second] = await Promise.all([loader.load(), loader.load()]);
  expect(first).toBe(true);
  expect(second).toBe(true);
  expect(state.requests).toBe(1);
});
