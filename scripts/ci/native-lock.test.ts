import { expect, test } from "bun:test";
import {
  isNativeFile,
  lockProblem,
  nativePackages,
  versionCode,
} from "./native-lock";

test("native code and plugins count, screens and tooling do not", () => {
  const app = "apps/android/android/app";
  expect(isNativeFile(`${app}/build.gradle`)).toBe(true);
  expect(isNativeFile(`${app}/src/main/AndroidManifest.xml`)).toBe(true);
  expect(isNativeFile("apps/android/capacitor.config.ts")).toBe(true);
  expect(isNativeFile("apps/android/scripts/build-web.ts")).toBe(false);
  expect(isNativeFile("apps/android/native-lock.json")).toBe(false);
  expect(isNativeFile("apps/app/src/main/main.tsx")).toBe(false);
  expect(
    nativePackages(`
    "@capacitor/core": ["@capacitor/core@8.5.2", "", {}],
    "@capacitor/cli": ["@capacitor/cli@8.5.2", "", {}],
    "@capgo/capacitor-updater": ["@capgo/capacitor-updater@8.54.7", "", {}],
    "react": ["react@19.2.8", "", {}],
`),
  ).toEqual(["@capacitor/core@8.5.2", "@capgo/capacitor-updater@8.54.7"]);
});

test("a native change must name the APK the screens then need", () => {
  const lock = { version: "2.10", fingerprint: "a" };
  expect(versionCode("2.10")).toBe(2_010_000);
  expect(lockProblem(lock, "a", 2_010_000)).toBeNull();
  expect(lockProblem(lock, "b", 2_010_000)).toContain("Native Android code");
  expect(lockProblem(lock, "a", 2_000_000)).toContain("2010000");
});
