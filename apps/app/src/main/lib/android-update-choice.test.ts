import { describe, expect, test } from "bun:test";
import { chooseAndroidUpdate } from "./android-update-choice";

const base = {
  currentVersion: "1.1",
  manifestVersion: "1.2",
  webVersion: "1.2",
  minNativeVersionCode: 1_001_000,
  nativeVersion: "1.1",
  nativeVersionCode: 1_001_000,
  apkVersion: "1.1",
};

describe("Android web-first update choice", () => {
  test("uses a compatible web bundle even when a newer APK also exists", () => {
    expect(chooseAndroidUpdate({ ...base, apkVersion: "1.2" })).toBe("web");
  });

  test("uses the APK when the web bundle needs a newer native build", () => {
    expect(
      chooseAndroidUpdate({
        ...base,
        minNativeVersionCode: 1_002_000,
        apkVersion: "1.2",
      }),
    ).toBe("apk");
  });

  test("reports publishing pending when the required APK is not newer", () => {
    expect(
      chooseAndroidUpdate({
        ...base,
        minNativeVersionCode: 1_002_000,
      }),
    ).toBe("publish_pending");
  });

  test("keeps the APK fallback for a release without a web pointer", () => {
    expect(
      chooseAndroidUpdate({
        ...base,
        webVersion: null,
        minNativeVersionCode: null,
        nativeVersionCode: null,
        apkVersion: "1.2",
      }),
    ).toBe("apk");
  });

  test("offers a newer native APK when the manifest web version is unchanged", () => {
    expect(
      chooseAndroidUpdate({
        ...base,
        manifestVersion: "1.1",
        webVersion: null,
        minNativeVersionCode: null,
        nativeVersionCode: null,
        apkVersion: "1.2",
      }),
    ).toBe("apk");
  });

  test("asks for no APK while the screens are current and none is needed", () => {
    expect(
      chooseAndroidUpdate({
        ...base,
        currentVersion: "1.2",
        apkVersion: "1.2",
      }),
    ).toBe("none");
  });

  test("does nothing when the running web bundle and native APK are current", () => {
    expect(
      chooseAndroidUpdate({
        ...base,
        manifestVersion: "1.1",
        webVersion: "1.1",
      }),
    ).toBe("none");
  });

  test("rejects a stale signed envelope instead of calling the client current", () => {
    expect(
      chooseAndroidUpdate({
        ...base,
        webVersion: "1.1",
      }),
    ).toBe("publish_pending");
  });
});
