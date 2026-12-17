import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The desktop shell must never expose camera access: scanning is phone-only.
 * Asserted from the source, since booting Electron to inspect permission
 * handlers is not an option in a unit test (same approach as
 * preload-surface.test.ts).
 */
const SOURCE = readFileSync(join(import.meta.dirname, "main.ts"), "utf8");

describe("desktop camera gate", () => {
  test("registers no permission handler that could grant media", () => {
    // With no setPermissionRequestHandler or setPermissionCheckHandler,
    // Chromium denies every permission request (including media) by default.
    expect(SOURCE).not.toContain("setPermissionRequestHandler");
    expect(SOURCE).not.toContain("setPermissionCheckHandler");
    expect(SOURCE).not.toContain("allowsMedia");
  });

  test("sends camera=() in Permissions-Policy, not camera=(self)", () => {
    // The shared policy keeps camera=(self) for Android WebView and phone
    // web. The desktop shell replaces it with camera=() so the renderer
    // never exposes camera access at any window width.
    expect(SOURCE).toContain("DESKTOP_PERMISSIONS_POLICY");
    expect(SOURCE).toContain('"camera=()"');
    // The replace call references the shared value it overrides.
    expect(SOURCE).toContain("APP_PERMISSIONS_POLICY.replace");
  });

  test("secureHeaders uses the desktop policy", () => {
    const match =
      /headers\.set\(\s*"Permissions-Policy",\s*([A-Z_]+)\s*\)/.exec(SOURCE);
    expect(match?.[1]).toBe("DESKTOP_PERMISSIONS_POLICY");
  });
});
