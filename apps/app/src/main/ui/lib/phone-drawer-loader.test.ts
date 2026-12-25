import { afterAll, expect, mock, test } from "bun:test";

afterAll(() => {
  mock.restore();
});

test("a failed load clears the pending promise and keeps the module unloaded", async () => {
  let attempts = 0;
  mock.module("@/ui/components/phone-drawer", () => {
    attempts += 1;
    throw new Error("chunk failed");
  });
  const failurePath = "./phone-drawer-loader?failure";
  const loader = await import(failurePath);
  expect(loader.loadedDrawerModule()).toBeNull();
  const first = loader.loadDrawerModule();
  await expect(first).rejects.toThrow("chunk failed");
  expect(attempts).toBe(1);
  expect(loader.loadedDrawerModule()).toBeNull();
  // The rejected promise is not kept: the next call starts a fresh import.
  const second = loader.loadDrawerModule();
  expect(second).not.toBe(first);
  await second.catch(() => {});
});

test("loads the drawer once and caches the module", async () => {
  mock.module("@/ui/components/phone-drawer", () => ({
    Drawer: { Root: () => null },
  }));
  const successPath = "./phone-drawer-loader?success";
  const loader = await import(successPath);
  expect(loader.loadedDrawerModule()).toBeNull();
  const module = await loader.loadDrawerModule();
  expect(loader.loadedDrawerModule()).toBe(module);
  expect(await loader.loadDrawerModule()).toBe(module);
});
