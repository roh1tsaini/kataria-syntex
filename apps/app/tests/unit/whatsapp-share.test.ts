import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SHARE_LIMITS,
  createShareFolder,
  isShareFileKind,
  isShareFolder,
  parseShareRequest,
  removeShareFolder,
  removeShareFolderSync,
  sanitizeFileStem,
  shareFileNames,
  shareRoot,
  sweepShareRoot,
} from "../../electron/whatsapp/files";
import {
  MEDIA_GESTURE_WINDOW_MS,
  allowWhatsAppPermission,
  checkWhatsAppPermission,
  isSafeExternalHttps,
  isWhatsAppAppUrl,
  isWhatsAppFrameUrl,
  parseOverlayHeight,
  whatsAppUserAgent,
} from "../../electron/whatsapp/policy";
import { isPaneState, isPoint } from "../../electron/whatsapp/whatsapp-dom";
import {
  attachLabel,
  overlayMessage,
} from "../../src/main/whatsapp/overlay-copy";

const doc = (overrides: Record<string, unknown> = {}) => ({
  kind: "pdf",
  title: "Challan JW1-12",
  html: "<p>Challan</p>",
  ...overrides,
});

describe("share request validation", () => {
  test("accepts app-generated documents", () => {
    expect(parseShareRequest({ documents: [doc()] })).toEqual([
      { kind: "pdf", title: "Challan JW1-12", html: "<p>Challan</p>" },
    ]);
  });

  test("rejects anything off-contract", () => {
    const rejected: unknown[] = [
      null,
      "documents",
      {},
      { documents: [] },
      { documents: "x" },
      { documents: [null] },
      { documents: [doc({ kind: "exe" })] },
      { documents: [doc({ kind: "toString" })] },
      { documents: [doc({ kind: "__proto__" })] },
      { documents: [doc({ title: "   " })] },
      { documents: [doc({ title: 12 })] },
      {
        documents: [doc({ title: "x".repeat(SHARE_LIMITS.maxTitleChars + 1) })],
      },
      { documents: [doc({ html: "" })] },
      { documents: [doc({ html: "x".repeat(SHARE_LIMITS.maxHtmlChars + 1) })] },
      { documents: Array.from({ length: SHARE_LIMITS.maxFiles + 1 }, doc) },
    ];
    for (const raw of rejected) expect(parseShareRequest(raw)).toBeNull();
  });

  test("never accepts a file path from the renderer", () => {
    expect(
      parseShareRequest({ documents: [doc({ path: "C:\\Windows\\win.ini" })] }),
    ).toEqual([
      { kind: "pdf", title: "Challan JW1-12", html: "<p>Challan</p>" },
    ]);
  });

  test("file type allowlist holds PDF only", () => {
    expect(isShareFileKind("pdf")).toBe(true);
    for (const kind of ["xlsx", "PDF", "html", "constructor", "", 1])
      expect(isShareFileKind(kind)).toBe(false);
  });
});

describe("file names", () => {
  test("strips characters Windows forbids and path separators", () => {
    expect(sanitizeFileStem('a<b>c:d"e/f\\g|h?i*j')).toBe(
      "a-b-c-d-e-f-g-h-i-j",
    );
    expect(sanitizeFileStem("..\\..\\secret")).toBe("-..-secret");
    expect(sanitizeFileStem("tab\there\u0000  end")).toBe("tab-here- end");
  });

  test("trims dots and spaces and falls back to Document", () => {
    expect(sanitizeFileStem("  report.  ")).toBe("report");
    expect(sanitizeFileStem("...")).toBe("Document");
    expect(sanitizeFileStem("///")).toBe("Document");
  });

  test("guards reserved Windows device names", () => {
    expect(sanitizeFileStem("CON")).toBe("_CON");
    expect(sanitizeFileStem("lpt1.txt")).toBe("_lpt1.txt");
    expect(sanitizeFileStem("Console")).toBe("Console");
  });

  test("limits length", () => {
    expect(sanitizeFileStem("x".repeat(200))).toHaveLength(
      SHARE_LIMITS.maxNameChars,
    );
  });

  test("adds the extension and keeps names unique ignoring case", () => {
    const names = shareFileNames([
      { kind: "pdf", title: "Challan A", html: "x" },
      { kind: "pdf", title: "challan a", html: "x" },
      { kind: "pdf", title: "Challan A", html: "x" },
    ]);
    expect(names).toEqual([
      "Challan A.pdf",
      "challan a (2).pdf",
      "Challan A (3).pdf",
    ]);
  });
});

describe("temporary file cleanup", () => {
  let temp: string;
  let root: string;

  beforeEach(async () => {
    temp = await mkdtemp(join(tmpdir(), "kc-wa-test-"));
    root = shareRoot(temp);
  });
  afterEach(async () => {
    await rm(temp, { recursive: true, force: true });
  });

  test("only removes share folders directly inside the root", async () => {
    const folder = await createShareFolder(root);
    expect(isShareFolder(root, folder)).toBe(true);
    expect(isShareFolder(root, root)).toBe(false);
    expect(isShareFolder(root, temp)).toBe(false);
    expect(isShareFolder(root, join(folder, "nested"))).toBe(false);
    expect(isShareFolder(root, join(root, "..", "share-1-ab"))).toBe(false);

    const outside = join(temp, "keep");
    await mkdir(outside);
    await removeShareFolder(root, outside);
    removeShareFolderSync(root, outside);
    expect(existsSync(outside)).toBe(true);

    await writeFile(join(folder, "Challan.pdf"), "pdf");
    await removeShareFolder(root, folder);
    expect(existsSync(folder)).toBe(false);
  });

  test("sync removal works for app quit", async () => {
    const folder = await createShareFolder(root);
    removeShareFolderSync(root, folder);
    expect(existsSync(folder)).toBe(false);
  });

  test("startup sweep removes only leftover share folders", async () => {
    const a = await createShareFolder(root);
    const b = await createShareFolder(root);
    await writeFile(join(a, "one.pdf"), "pdf");
    const stranger = join(root, "not-a-share");
    await mkdir(stranger);
    expect(await sweepShareRoot(root)).toBe(2);
    expect(existsSync(a) || existsSync(b)).toBe(false);
    expect(existsSync(stranger)).toBe(true);
  });

  test("sweep of a missing root does nothing", async () => {
    expect(await sweepShareRoot(join(temp, "missing"))).toBe(0);
  });
});

describe("WhatsApp window policy", () => {
  test("top frame stays on WhatsApp Web over https", () => {
    expect(isWhatsAppAppUrl("https://web.whatsapp.com/")).toBe(true);
    for (const url of [
      "http://web.whatsapp.com/",
      "https://web.whatsapp.com.evil.test/",
      "https://user:pass@web.whatsapp.com/",
      "https://www.whatsapp.com/",
      "file:///C:/",
      "not a url",
    ])
      expect(isWhatsAppAppUrl(url)).toBe(false);
  });

  test("frames allow WhatsApp and Meta hosts only", () => {
    expect(isWhatsAppFrameUrl("https://static.whatsapp.net/x")).toBe(true);
    expect(isWhatsAppFrameUrl("https://scontent.fbcdn.net/x")).toBe(true);
    expect(isWhatsAppFrameUrl("about:blank")).toBe(true);
    expect(isWhatsAppFrameUrl("https://evilwhatsapp.com/")).toBe(false);
    expect(isWhatsAppFrameUrl("javascript:alert(1)")).toBe(false);
  });

  test("external links open only over https", () => {
    expect(isSafeExternalHttps("https://example.com/")).toBe(true);
    expect(isSafeExternalHttps("http://example.com/")).toBe(false);
    expect(isSafeExternalHttps("file:///C:/Windows")).toBe(false);
    expect(isSafeExternalHttps("ms-settings:")).toBe(false);
  });

  test("permissions: notifications, and media only after a user action", () => {
    const wa = "https://web.whatsapp.com/";
    expect(allowWhatsAppPermission("notifications", wa, 1e9)).toBe(true);
    expect(allowWhatsAppPermission("media", wa, 100)).toBe(true);
    expect(
      allowWhatsAppPermission("media", wa, MEDIA_GESTURE_WINDOW_MS + 1),
    ).toBe(false);
    for (const permission of [
      "geolocation",
      "openExternal",
      "fileSystem",
      "clipboard-read",
    ])
      expect(allowWhatsAppPermission(permission, wa, 0)).toBe(false);
    expect(
      allowWhatsAppPermission("notifications", "https://example.com/", 0),
    ).toBe(false);
    expect(checkWhatsAppPermission("geolocation", wa)).toBe(false);
    expect(checkWhatsAppPermission("notifications", "https://x.test/")).toBe(
      false,
    );
  });

  test("user agent reports only the Chrome major version", () => {
    expect(whatsAppUserAgent("142.0.7444.59", "win32")).toContain(
      "Chrome/142.0.0.0",
    );
    expect(whatsAppUserAgent("142.0.1", "win32")).not.toContain("Electron");
  });

  test("overlay height is clamped whole pixels", () => {
    expect(parseOverlayHeight(150.2)).toBe(151);
    expect(parseOverlayHeight(5)).toBe(96);
    expect(parseOverlayHeight(5000)).toBe(360);
    for (const raw of [Number.NaN, Infinity, "120", null])
      expect(parseOverlayHeight(raw)).toBeNull();
  });

  test("page probes return only expected shapes", () => {
    expect(isPaneState("chat")).toBe(true);
    expect(isPaneState("other")).toBe(false);
    expect(isPoint({ x: 1, y: 2 })).toBe(true);
    expect(isPoint({ x: "1", y: 2 })).toBe(false);
    expect(isPoint({ x: Number.NaN, y: 2 })).toBe(false);
  });
});

describe("attach card copy", () => {
  test("labels and messages", () => {
    expect(attachLabel(1)).toBe("Attach PDF");
    expect(attachLabel(3)).toBe("Attach 3 PDFs");
    expect(
      overlayMessage({ files: ["a.pdf"], status: "no-chat", chatOpen: false }),
    ).toContain("Open a chat first");
    expect(
      overlayMessage({ files: ["a.pdf"], status: "ready", chatOpen: true }),
    ).toContain("You press Send");
    expect(
      overlayMessage({ files: ["a.pdf"], status: "failed", chatOpen: true }),
    ).toContain("Show file");
  });
});
