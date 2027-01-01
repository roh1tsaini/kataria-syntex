import { describe, expect, test } from "bun:test";
import type { WhatsAppMenuRequest } from "./types";
import {
  MEDIA_GESTURE_WINDOW_MS,
  allowWhatsAppPermission,
  checkWhatsAppPermission,
  fitMenuBounds,
} from "./policy";

const WHATSAPP = "https://web.whatsapp.com/";

describe("checkWhatsAppPermission", () => {
  test("allows notifications and clipboard writes on the WhatsApp origin", () => {
    expect(checkWhatsAppPermission("notifications", WHATSAPP)).toBe(true);
    expect(checkWhatsAppPermission("clipboard-sanitized-write", WHATSAPP)).toBe(
      true,
    );
  });

  // A passive permission query must never pre-grant camera or microphone:
  // only a fresh user gesture through the request handler may grant media.
  test("denies media so the request handler's gesture gate always runs", () => {
    expect(checkWhatsAppPermission("media", WHATSAPP)).toBe(false);
  });

  test("denies every other permission", () => {
    for (const permission of [
      "geolocation",
      "openExternal",
      "fileSystem",
      "clipboard-read",
      "",
    ]) {
      expect(checkWhatsAppPermission(permission, WHATSAPP)).toBe(false);
      expect(allowWhatsAppPermission(permission, WHATSAPP, 0)).toBe(false);
    }
  });

  test("denies everything off the WhatsApp origin", () => {
    expect(
      checkWhatsAppPermission("notifications", "https://example.com/"),
    ).toBe(false);
    expect(
      allowWhatsAppPermission("notifications", "https://example.com/", 0),
    ).toBe(false);
    expect(
      checkWhatsAppPermission("media", "https://web.whatsapp.com.evil.test/"),
    ).toBe(false);
  });
});

describe("allowWhatsAppPermission", () => {
  test("grants media only inside the gesture window", () => {
    expect(allowWhatsAppPermission("media", WHATSAPP, 0)).toBe(true);
    expect(
      allowWhatsAppPermission("media", WHATSAPP, MEDIA_GESTURE_WINDOW_MS),
    ).toBe(true);
    expect(
      allowWhatsAppPermission("media", WHATSAPP, MEDIA_GESTURE_WINDOW_MS + 1),
    ).toBe(false);
    expect(allowWhatsAppPermission("media", WHATSAPP, -1)).toBe(false);
  });

  test("grants notifications and clipboard writes with no gesture", () => {
    expect(allowWhatsAppPermission("notifications", WHATSAPP, 999_999)).toBe(
      true,
    );
    expect(
      allowWhatsAppPermission("clipboard-sanitized-write", WHATSAPP, 999_999),
    ).toBe(true);
  });
});

describe("the + menu above WhatsApp", () => {
  const request = (y: number): WhatsAppMenuRequest => ({
    menuId: "m",
    label: "New work tab pages",
    entries: [],
    anchor: { x: 700, y, width: 40, height: 36 },
    viewport: { width: 800, height: 600 },
  });
  const window = { width: 800, height: 600 };

  test("opens below its button, inside the window edge", () => {
    expect(
      fitMenuBounds(request(12), { width: 256, height: 255 }, window, 1),
    ).toEqual({
      bounds: { x: 532, y: 54, width: 256, height: 255 },
      transformOrigin: "top left",
    });
  });

  test("opens above where below has less room, and scrolls when neither fits", () => {
    const above = { bounds: { y: 239 }, transformOrigin: "bottom left" };
    expect(
      fitMenuBounds(request(500), { width: 256, height: 255 }, window, 1),
    ).toMatchObject(above);
    expect(
      fitMenuBounds(request(12), { width: 256, height: 900 }, window, 1)?.bounds
        .height,
    ).toBe(534);
  });

  test("follows the app's zoom", () => {
    expect(
      fitMenuBounds(
        { ...request(12), anchor: { x: 12, y: 12, width: 40, height: 36 } },
        { width: 250, height: 250 },
        { width: 1000, height: 750 },
        1.25,
      )?.bounds,
    ).toEqual({ x: 15, y: 68, width: 250, height: 249 });
  });
});
