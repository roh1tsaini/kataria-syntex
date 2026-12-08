import { describe, expect, test } from "bun:test";
import {
  MEDIA_GESTURE_WINDOW_MS,
  allowWhatsAppPermission,
  checkWhatsAppPermission,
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
    expect(checkWhatsAppPermission("geolocation", WHATSAPP)).toBe(false);
    expect(checkWhatsAppPermission("midi", WHATSAPP)).toBe(false);
    expect(checkWhatsAppPermission("", WHATSAPP)).toBe(false);
  });

  test("denies everything off the WhatsApp origin", () => {
    expect(
      checkWhatsAppPermission("notifications", "https://example.com/"),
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
