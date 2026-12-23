import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { supportsStartupItems } from "./startup-support";

const MAIN = readFileSync(join(import.meta.dirname, "main.ts"), "utf8");
const UPDATER = readFileSync(join(import.meta.dirname, "updater.ts"), "utf8");
const SETTINGS = readFileSync(
  join(
    import.meta.dirname,
    "..",
    "src",
    "main",
    "ui",
    "components",
    "settings-page.tsx",
  ),
  "utf8",
);

describe("desktop startup and background lifecycle", () => {
  test("login items are exposed only on Windows and macOS", () => {
    expect(supportsStartupItems("win32")).toBe(true);
    expect(supportsStartupItems("darwin")).toBe(true);
    expect(supportsStartupItems("linux")).toBe(false);
    expect(supportsStartupItems("freebsd")).toBe(false);
  });

  test("close hides the warm window and the tray owns Open and Quit", () => {
    expect(MAIN).toContain('win.on("close", (event) => {');
    expect(MAIN).toContain("event.preventDefault();\n    win.hide();");
    expect(MAIN).toContain("new Tray");
    expect(MAIN).toContain("createTray();");
    expect(MAIN).toContain("click: showMainWindow");
    expect(MAIN).toContain('app.on("before-quit"');
    expect(UPDATER).toContain("beforeQuit();");
    expect(MAIN).not.toContain(
      'if (process.platform !== "darwin") app.quit();',
    );
  });

  test("Controls exposes the startup toggle through the desktop bridge", () => {
    expect(SETTINGS).toContain("Start with system");
    expect(SETTINGS).toContain("getStartupSettings");
    expect(SETTINGS).toContain("setStartupOpenAtLogin");
    expect(SETTINGS).toContain("desktopBridge()");
    expect(SETTINGS).toContain(
      "Start with system is available on Windows and macOS.",
    );
  });
});
