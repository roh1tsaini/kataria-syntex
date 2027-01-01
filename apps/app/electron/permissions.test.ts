import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = (file: string) =>
  readFileSync(join(import.meta.dirname, file), "utf8");

// Electron grants every permission when no handler is registered, and booting
// it is not an option in a unit test, so the handlers are read from source.
test("the app window is refused every permission except writing to the clipboard", () => {
  const main = source("main.ts");
  const start = main.indexOf("function limitPermissions()");
  const limits = main.slice(start, main.indexOf("\n}\n", start));
  expect(limits).toContain('permission === "clipboard-sanitized-write" &&');
  expect(limits).toContain("setPermissionRequestHandler");
  expect(limits).toContain("setPermissionCheckHandler");
  expect(limits).toContain("setDevicePermissionHandler(() => false)");
  expect(main).toContain("  limitPermissions();\n");
});

test("scanning is phone-only, so the desktop document has no camera", () => {
  expect(source("app-protocol.ts")).toContain(
    '"Permissions-Policy": DESKTOP_PERMISSIONS_POLICY',
  );
  expect(source("app-protocol.ts")).toContain('"camera=()"');
});
