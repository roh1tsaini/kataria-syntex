import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The preload bridge is the renderer's whole privileged surface, so it is
 * asserted from the source: a key in the `desktop` object literal is a
 * capability renderer script can call. Booting Electron to inspect
 * `contextBridge` is not an option in a unit test.
 */
const SOURCE = readFileSync(join(import.meta.dirname, "preload.ts"), "utf8");

/** Top-level keys of the `const desktop = { ... }` bridge object. */
function bridgeKeys(source: string): string[] {
  const start = source.indexOf("const desktop = {");
  if (start === -1) throw new Error("the desktop bridge object is missing");
  const keys: string[] = [];
  let depth = 0;
  for (const line of source.slice(source.indexOf("{", start) + 1).split("\n")) {
    // Only entries outside a nested literal are part of the surface: a key of
    // a value object reaches the renderer through its owner, not on its own.
    if (depth === 0) {
      const match = /^ {2}([A-Za-z_$][\w$]*):/.exec(line);
      if (match) keys.push(match[1]);
    }
    for (const char of line) {
      if (char === "{" || char === "(" || char === "[") depth += 1;
      else if (char === "}" || char === ")" || char === "]") depth -= 1;
    }
    if (depth < 0) break;
  }
  return keys;
}

describe("preload bridge", () => {
  test("exposes exactly the documented methods", () => {
    expect(bridgeKeys(SOURCE)).toEqual([
      "printPdf",
      "savePdf",
      "shareOnWhatsApp",
      "setWhatsAppTab",
      "captureWhatsApp",
      "focusWhatsAppTab",
      "resetWhatsAppWorkspace",
      "onWhatsAppFocusReturn",
      "showWhatsAppMenu",
      "hideWhatsAppMenu",
      "onWhatsAppMenuAction",
      "onWhatsAppMenuClosed",
      "getWhatsAppState",
      "onWhatsAppState",
      "onWhatsAppCommand",
      "reloadWhatsApp",
      "selectWhatsAppAccount",
      "addWhatsAppAccount",
      "renameWhatsAppAccount",
      "removeWhatsAppAccount",
      "forgetWhatsAppAccount",
      "setToken",
      "api",
      "platform",
      "minimizeWindow",
      "toggleMaximizeWindow",
      "closeWindow",
      "isMaximizedWindow",
      "getStartupSettings",
      "setStartupOpenAtLogin",
      "onMaximizedChange",
      "checkForUpdate",
      "onUpdateStatus",
      "restartToUpdate",
      "appIdle",
      "openReleaseUrl",
      "setThemeBackground",
    ]);
  });

  // Main attaches the bearer inside kc:api. A token read would hand the
  // plaintext session credential to any script running in the renderer.
  test("has no way to read the session token", () => {
    expect(bridgeKeys(SOURCE)).not.toContain("getToken");
    expect(SOURCE).not.toContain("kc:get-token");
  });

  test("registers no channel outside the shared kc: namespaces", () => {
    const channels = [
      ...SOURCE.matchAll(/ipcRenderer\.(?:invoke|on)\("([^"]+)"/g),
    ]
      .map((match) => match[1])
      .filter((channel) => !channel.startsWith("kc:"));
    expect(channels).toEqual([]);
  });

  // Main adds the bearer to every proxied request, so the proxy must refuse any
  // address outside the API origin's own /api/ paths.
  test("kc:api reaches only the API origin's /api/ paths", () => {
    const main = readFileSync(join(import.meta.dirname, "main.ts"), "utf8");
    const start = main.indexOf("async function handleApi(");
    const handler = main.slice(start, main.indexOf("\n}\n", start));
    expect(handler).toContain("target.origin !== origin.origin");
    expect(handler).toContain('target.pathname.startsWith("/api/")');
  });
});
