import { describe, expect, test } from "bun:test";
import {
  STARTUP_ARG,
  startedWithSystem,
  supportsStartupItems,
} from "./startup-support";

describe("desktop startup support", () => {
  test("login items are exposed only on Windows and macOS", () => {
    expect(supportsStartupItems("win32")).toBe(true);
    expect(supportsStartupItems("darwin")).toBe(true);
    expect(supportsStartupItems("linux")).toBe(false);
    expect(supportsStartupItems("freebsd")).toBe(false);
  });

  test("only a start by the computer counts as one", () => {
    const never = () => false;
    expect(startedWithSystem("win32", ["app.exe", STARTUP_ARG], never)).toBe(
      true,
    );
    expect(startedWithSystem("win32", ["app.exe"], never)).toBe(false);
    expect(startedWithSystem("darwin", ["app"], () => true)).toBe(true);
    expect(startedWithSystem("darwin", ["app"], never)).toBe(false);
    expect(startedWithSystem("linux", ["app", STARTUP_ARG], never)).toBe(false);
  });
});
