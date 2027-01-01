import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import {
  SHARE_LIMITS,
  createShareFolder,
  isShareFileKind,
  isShareFolder,
  parseShareRequest,
  removeShareFolder,
  removeShareFolderSync,
  shareFileNames,
  shareRoot,
  sweepShareRoot,
} from "../../electron/whatsapp/files";
import {
  MAX_PDF_BYTES,
  MAX_PDF_TITLE_CHARS,
  parsePdfRequest,
} from "../../electron/pdf-file";
import {
  MAX_FILE_STEM_CHARS,
  safeFileStem,
} from "@kataria-syntex/shared/file-name";
import {
  MEDIA_GESTURE_WINDOW_MS,
  allowWhatsAppPermission,
  checkWhatsAppPermission,
  WHATSAPP_PARTITION,
  fitOverlayBounds,
  fitTabBounds,
  fitTabRadius,
  isSafeExternalHttps,
  isWhatsAppAppUrl,
  isWhatsAppFrameUrl,
  overlayHeightBudget,
  parseOverlayHeight,
  parseTabPresentation,
  whatsAppUserAgent,
} from "../../electron/whatsapp/policy";
import {
  ACCOUNTS_FILE,
  MAX_ACCOUNTS,
  PRIMARY_ACCOUNT_ID,
  addAccount,
  createAccountStore,
  isAccountId,
  nextAccountLabel,
  parseAccountLabel,
  parseAccountsFile,
  partitionForAccount,
  removeAccount,
  renameAccount,
  seedAccounts,
  selectAccount,
  setAccountRemovalPending,
} from "../../electron/whatsapp/accounts";
import type {
  OverlayState,
  WhatsAppState,
} from "../../electron/whatsapp/types";
import {
  ACTIVE_CHAT_KEY_EXPRESSION,
  ATTACH_BUTTON_POINT_EXPRESSION,
  CHAT_ELEMENT_EXPRESSIONS,
  DOCUMENT_ITEM_POINT_EXPRESSION,
  PANE_STATE_EXPRESSION,
  PREVIEW_OPEN_EXPRESSION,
  acceptsPdf,
  isPaneState,
  isPoint,
} from "../../electron/whatsapp/whatsapp-dom";
import {
  attachLabel,
  overlayMessage,
} from "../../src/main/whatsapp/overlay-copy";

const card = (overrides: Partial<OverlayState> = {}): OverlayState => ({
  seq: 1,
  revision: 1,
  files: ["a.pdf"],
  status: "ready",
  chatOpen: false,
  maxHeight: 400,
  ...overrides,
});

const pdf = new TextEncoder().encode("%PDF-1.7 challan");
/** Right at the start, and one byte over the size the bridge takes. */
const hugePdf = () => {
  const bytes = new Uint8Array(MAX_PDF_BYTES + 1);
  bytes.set(pdf);
  return bytes;
};

const doc = (overrides: Record<string, unknown> = {}) => ({
  kind: "pdf",
  title: "Challan JW1-12",
  bytes: pdf,
  ...overrides,
});

describe("share request validation", () => {
  test("accepts app-generated documents", () => {
    expect(parseShareRequest({ documents: [doc()] })).toEqual([
      { kind: "pdf", title: "Challan JW1-12", bytes: pdf },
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
        documents: [doc({ title: "x".repeat(MAX_PDF_TITLE_CHARS + 1) })],
      },
      { documents: [doc({ bytes: undefined, html: "<p>Challan</p>" })] },
      { documents: [doc({ bytes: new Uint8Array() })] },
      { documents: [doc({ bytes: "%PDF-1.7" })] },
      { documents: [doc({ bytes: new TextEncoder().encode("<html>") })] },
      { documents: [doc({ bytes: hugePdf() })] },
      { documents: Array.from({ length: SHARE_LIMITS.maxFiles + 1 }, doc) },
    ];
    for (const raw of rejected) expect(parseShareRequest(raw)).toBeNull();
  });

  test("never accepts a file path from the renderer", () => {
    expect(
      parseShareRequest({ documents: [doc({ path: "C:\\Windows\\win.ini" })] }),
    ).toEqual([{ kind: "pdf", title: "Challan JW1-12", bytes: pdf }]);
  });

  test("file type allowlist holds PDF only", () => {
    expect(isShareFileKind("pdf")).toBe(true);
    for (const kind of ["xlsx", "PDF", "html", "constructor", "", 1])
      expect(isShareFileKind(kind)).toBe(false);
  });
});

describe("print and save request validation", () => {
  const request = (overrides: Record<string, unknown> = {}) => ({
    title: "Delivery Challan DC1/2",
    fileName: "Delivery Challan DC1-2.pdf",
    paper: "a5-landscape",
    bytes: pdf,
    ...overrides,
  });

  test("accepts a finished PDF and drops everything else it was sent", () => {
    expect(parsePdfRequest(request({ path: "/etc/passwd" }))).toEqual({
      title: "Delivery Challan DC1/2",
      fileName: "Delivery Challan DC1-2.pdf",
      paper: "a5-landscape",
      bytes: pdf,
    });
  });

  test("makes the file name safe and always a PDF", () => {
    const name = (fileName: string) =>
      parsePdfRequest(request({ fileName }))?.fileName;
    expect(name("../../secret.pdf")).toBe("-..-secret.pdf");
    expect(name("C:\\Windows\\run.exe")).toBe("C--Windows-run.exe.pdf");
    expect(name("")).toBe("Document.pdf");
  });

  test("rejects anything off-contract", () => {
    for (const raw of [
      null,
      "pdf",
      {},
      request({ title: " " }),
      request({ title: "x".repeat(MAX_PDF_TITLE_CHARS + 1) }),
      request({ paper: undefined }),
      request({ paper: "letter" }),
      request({ fileName: 4 }),
      request({ bytes: undefined }),
      request({ bytes: [...pdf] }),
      request({ bytes: new TextEncoder().encode("<!doctype html>") }),
      request({ bytes: hugePdf() }),
    ])
      expect(parsePdfRequest(raw)).toBeNull();
  });
});

describe("file names", () => {
  test("strips characters Windows forbids and path separators", () => {
    expect(safeFileStem('a<b>c:d"e/f\\g|h?i*j')).toBe("a-b-c-d-e-f-g-h-i-j");
    expect(safeFileStem("..\\..\\secret")).toBe("-..-secret");
    expect(safeFileStem("tab\there\u0000  end")).toBe("tab-here- end");
  });

  test("trims dots and spaces and falls back to Document", () => {
    expect(safeFileStem("  report.  ")).toBe("report");
    expect(safeFileStem("...")).toBe("Document");
    expect(safeFileStem("///")).toBe("Document");
  });

  test("guards reserved Windows device names", () => {
    expect(safeFileStem("CON")).toBe("_CON");
    expect(safeFileStem("lpt1.txt")).toBe("_lpt1.txt");
    expect(safeFileStem("Console")).toBe("Console");
  });

  test("limits length", () => {
    expect(safeFileStem("x".repeat(200))).toHaveLength(MAX_FILE_STEM_CHARS);
  });

  test("adds the extension and keeps names unique ignoring case", () => {
    const names = shareFileNames([
      { kind: "pdf", title: "Challan A", bytes: pdf },
      { kind: "pdf", title: "challan a", bytes: pdf },
      { kind: "pdf", title: "Challan A", bytes: pdf },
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

describe("WhatsApp tab policy", () => {
  test("top frame stays on WhatsApp Web over https", () => {
    expect(isWhatsAppAppUrl("https://web.whatsapp.com/")).toBe(true);
    for (const url of [
      "http://web.whatsapp.com/",
      "https://web.whatsapp.com:444/",
      "https://web.whatsapp.com.evil.test/",
      "https://user:pass@web.whatsapp.com/",
      "https://www.whatsapp.com/",
      "about:blank",
      "file:///C:/",
      "not a url",
    ])
      expect(isWhatsAppAppUrl(url)).toBe(false);
  });

  test("frames allow WhatsApp and Meta hosts only", () => {
    expect(isWhatsAppFrameUrl("https://static.whatsapp.net/x")).toBe(true);
    expect(isWhatsAppFrameUrl("https://scontent.fbcdn.net/x")).toBe(true);
    expect(isWhatsAppFrameUrl("about:blank")).toBe(true);
    expect(isWhatsAppFrameUrl("about:srcdoc")).toBe(true);
    for (const url of [
      "http://static.whatsapp.net/",
      "https://static.whatsapp.net:444/",
      "https://user@static.whatsapp.net/",
      "https://evilwhatsapp.com/",
      "https://facebook.com.evil.test/",
      "javascript:alert(1)",
    ])
      expect(isWhatsAppFrameUrl(url)).toBe(false);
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
    expect(allowWhatsAppPermission("media", wa, -1)).toBe(false);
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
    expect(parseOverlayHeight(5000)).toBe(4000);
    for (const raw of [Number.NaN, Infinity, "120", null])
      expect(parseOverlayHeight(raw)).toBeNull();
  });

  test("overlay bounds leave room for the card shadow inside the pane", () => {
    const pane = { x: 100, y: 50, width: 700, height: 600 };
    expect(fitOverlayBounds(pane, 384)).toEqual({
      x: 412,
      y: 182,
      width: 384,
      height: 384,
    });
    expect(fitOverlayBounds({ ...pane, width: 320 }, 140)).toEqual({
      x: 104,
      y: 426,
      width: 312,
      height: 140,
    });
    expect(fitOverlayBounds({ ...pane, height: 179 }, 140)).toBeNull();
  });

  test("tab presentation distinguishes update, hide, close and invalid data", () => {
    const bounds = { x: 170.5, y: 52, width: 728.5, height: 490 };
    const base = { id: "tab-7", revision: 3, radius: 19 };
    expect(parseTabPresentation({ ...base, bounds })).toEqual({
      ...base,
      bounds,
    });
    expect(parseTabPresentation({ ...base, bounds: null })).toEqual({
      ...base,
      bounds: null,
    });
    expect(parseTabPresentation(null)).toBeNull();
    expect(parseTabPresentation({ id: "tab-7" })).toBeUndefined();
    expect(parseTabPresentation({ ...base, id: "", bounds })).toBeUndefined();
    expect(
      parseTabPresentation({ ...base, bounds: { ...bounds, width: 0 } }),
    ).toBeUndefined();
    expect(
      parseTabPresentation({ ...base, bounds: { ...bounds, x: Infinity } }),
    ).toBeUndefined();
  });

  test("presentations need a whole, non-negative revision and a sane radius", () => {
    const bounds = { x: 0, y: 0, width: 10, height: 10 };
    for (const revision of [-1, 1.5, Number.NaN, "2", undefined])
      expect(
        parseTabPresentation({ id: "t", revision, radius: 0, bounds }),
      ).toBeUndefined();
    for (const radius of [-1, 65, Number.NaN, "19", undefined])
      expect(
        parseTabPresentation({ id: "t", revision: 1, radius, bounds }),
      ).toBeUndefined();
    expect(
      parseTabPresentation({ id: "t", revision: 0, radius: 64, bounds }),
    ).toEqual({ id: "t", revision: 0, radius: 64, bounds });
  });

  test("canvas radius follows zoom in whole device pixels", () => {
    // A 20-pixel frame with a 1-pixel border: 19 inside.
    expect(fitTabRadius(19, 1)).toBe(19);
    expect(fitTabRadius(19, 1.25)).toBe(24);
    expect(fitTabRadius(19, 0.9)).toBe(17);
    expect(fitTabRadius(200, 1)).toBe(64);
    expect(fitTabRadius(Number.NaN, 1)).toBe(0);
    expect(fitTabRadius(19, 0)).toBe(0);
  });

  test("attach card budget comes from the canvas, never a fixed ceiling", () => {
    expect(overlayHeightBudget(600)).toBe(516);
    expect(overlayHeightBudget(900.7)).toBe(816);
    expect(overlayHeightBudget(50)).toBe(0);
    // A tall card on a tall canvas keeps its full height.
    const pane = { x: 0, y: 0, width: 900, height: 900 };
    expect(fitOverlayBounds(pane, 520)?.height).toBe(520);
    // On a short canvas the view is cut to the budget; the card scrolls its
    // file list inside it so the buttons stay whole.
    expect(fitOverlayBounds({ ...pane, height: 300 }, 520)?.height).toBe(216);
  });

  test("tab bounds stay in the measured pane and host content area", () => {
    const content = { width: 900, height: 600 };
    expect(
      fitTabBounds({ x: 170.5, y: 52, width: 900, height: 600 }, content, 1),
    ).toEqual({ x: 171, y: 52, width: 729, height: 548 });
    expect(
      fitTabBounds({ x: -10, y: 20, width: 300, height: 300 }, content, 1.25),
    ).toEqual({ x: 0, y: 25, width: 362, height: 375 });
    expect(
      fitTabBounds({ x: 0, y: 700, width: 700, height: 300 }, content, 1),
    ).toBeNull();
  });

  test("only inputs that take a PDF receive files", () => {
    for (const accept of [
      null,
      "",
      "*",
      "*/*",
      "application/pdf",
      "image/*, .pdf",
    ])
      expect(acceptsPdf(accept)).toBe(true);
    for (const accept of ["image/*", "image/*,video/*", "audio/*"])
      expect(acceptsPdf(accept)).toBe(false);
  });

  test("page probes return only expected shapes", () => {
    expect(isPaneState("chat")).toBe(true);
    expect(isPaneState("other")).toBe(false);
    expect(isPoint({ x: 1, y: 2 })).toBe(true);
    expect(isPoint({ x: "1", y: 2 })).toBe(false);
    expect(isPoint({ x: Number.NaN, y: 2 })).toBe(false);
  });

  test("the pane stays loading until the sign-in or signed-in landmarks appear", () => {
    const probe = (selectorMatch?: string) =>
      runInNewContext(PANE_STATE_EXPRESSION, {
        document: {
          readyState: "complete",
          querySelector: (selector: string) =>
            selectorMatch && selector.includes(selectorMatch)
              ? { getClientRects: () => [{}] }
              : null,
        },
      });
    expect(probe()).toBe("loading");
    expect(probe('data-testid="qrcode"')).toBe("signed-out");
    expect(probe("#side")).toBe("no-chat");
    expect(probe("#main")).toBe("chat");
  });

  test("a shared chat title cannot stand in for a conversation identity", () => {
    const probe = (messageIds: string[], open = true) => {
      const title = { getAttribute: () => "Pat" };
      const header = {
        querySelector: () => title,
        getAttribute: () => null,
      };
      const messages = messageIds.map((id) => ({ getAttribute: () => id }));
      const main = {
        querySelector: (selector: string) =>
          selector === "header" ? header : null,
        // Generic container IDs are shared by every conversation.
        getAttribute: (attr: string) =>
          attr === "data-id" ? "thread-panel" : null,
        querySelectorAll: () => messages,
      };
      return runInNewContext(ACTIVE_CHAT_KEY_EXPRESSION, {
        document: {
          querySelector: (selector: string) =>
            open && selector === "#main" ? main : null,
        },
      });
    };
    const first = probe(["false_first@lid_message"]);
    expect(typeof first).toBe("string");
    expect(probe(["true_first@lid_other"])).toBe(first);
    expect(probe(["false_second@lid_message"])).not.toBe(first);
    expect(
      probe(["false_first@lid_message", "true_second@lid_other"]),
    ).toBeNull();
    // Without identifiers the title still describes the chat; main adds
    // the conversation's element identities (CHAT_ELEMENT_EXPRESSIONS).
    expect(typeof probe([])).toBe("string");
    expect(probe([], false)).toBeNull();
  });
});

describe("attach card copy", () => {
  test("labels and messages", () => {
    expect(attachLabel(1)).toBe("Attach PDF");
    expect(attachLabel(3)).toBe("Attach 3 PDFs");
    expect(
      overlayMessage(card({ status: "no-chat", chatOpen: false })),
    ).toContain("Open a chat first");
    expect(overlayMessage(card({ status: "ready", chatOpen: true }))).toContain(
      "You press Send",
    );
    expect(
      overlayMessage(card({ status: "failed", chatOpen: true })),
    ).toContain("Show file");
  });
});

describe("WhatsApp accounts", () => {
  const uuid = "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c";

  test("the primary account keeps the original partition", () => {
    expect(PRIMARY_ACCOUNT_ID).toBe("default");
    expect(partitionForAccount("default")).toBe("persist:whatsapp");
    expect(partitionForAccount("default")).toBe(WHATSAPP_PARTITION);
    expect(partitionForAccount(uuid)).toBe(`persist:whatsapp-${uuid}`);
  });

  test("only lowercase UUIDs from main become partitions", () => {
    expect(isAccountId("default")).toBe(true);
    expect(isAccountId(uuid)).toBe(true);
    for (const raw of [
      uuid.toUpperCase(),
      `${uuid}x`,
      "../whatsapp",
      "persist:whatsapp",
      "",
      " default",
      "3f2b8c1e-9a4d-0e7b-8c2a-1d5e6f7a8b9c",
      null,
      42,
    ]) {
      expect(isAccountId(raw)).toBe(false);
      if (typeof raw === "string") expect(partitionForAccount(raw)).toBeNull();
    }
  });

  test("labels are trimmed plain text of 1 to 40 characters", () => {
    expect(parseAccountLabel("  Shop   phone ")).toBe("Shop phone");
    expect(parseAccountLabel("x".repeat(40))).toBe("x".repeat(40));
    for (const raw of ["", "   ", "x".repeat(41), "a\u0000b", 7, null])
      expect(parseAccountLabel(raw)).toBeNull();
  });

  test("default labels take the lowest free number", () => {
    expect(nextAccountLabel([])).toBe("Account 1");
    expect(
      nextAccountLabel([
        { id: "default", label: "Account 1" },
        { id: uuid, label: "account 3" },
      ]),
    ).toBe("Account 2");
  });

  test("a saved list always has the primary account first", () => {
    expect(
      parseAccountsFile({
        version: 1,
        activeAccountId: uuid,
        accounts: [
          { id: uuid, label: "Shop" },
          { id: "default", label: "Office" },
          { id: uuid, label: "Duplicate" },
          { id: "../evil", label: "Bad" },
          { id: "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9d", label: "" },
        ],
      }),
    ).toEqual({
      version: 1,
      activeAccountId: uuid,
      accounts: [
        { id: "default", label: "Office" },
        { id: uuid, label: "Shop" },
      ],
    });
    expect(
      parseAccountsFile({ version: 1, activeAccountId: "gone", accounts: [] }),
    ).toEqual(seedAccounts());
    for (const raw of [null, [], {}, { version: 2, accounts: [] }])
      expect(parseAccountsFile(raw)).toBeNull();
  });

  test("add, rename, select and remove keep the registry valid", () => {
    let file = seedAccounts();
    const added = addAccount(file, " Sales ", uuid);
    expect(added).not.toBeNull();
    if (!added) return;
    file = added;
    expect(file.activeAccountId).toBe(uuid);
    expect(file.accounts.at(-1)).toEqual({ id: uuid, label: "Sales" });
    expect(addAccount(file, "Shop", "not-a-uuid")).toBeNull();
    expect(addAccount(file, "  ")).toBeNull();
    expect(renameAccount(file, uuid, "  Shop  ")?.accounts[1]?.label).toBe(
      "Shop",
    );
    expect(renameAccount(file, uuid, "")).toBeNull();
    expect(renameAccount(file, "missing", "Shop")).toBeNull();
    expect(selectAccount(file, uuid)).toBeNull();
    expect(selectAccount(file, "default")?.activeAccountId).toBe("default");
    expect(removeAccount(file, "default")).toBeNull();
    expect(removeAccount(file, uuid)).toEqual(seedAccounts());
  });

  test("the account list stops at its limit", () => {
    let file = seedAccounts();
    for (let i = 1; i < MAX_ACCOUNTS; i++) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
      const next = addAccount(file, `Branch ${i}`, id);
      expect(next).not.toBeNull();
      if (next) file = next;
    }
    expect(file.accounts).toHaveLength(MAX_ACCOUNTS);
    expect(addAccount(file, "One more")).toBeNull();
  });

  describe("store", () => {
    let folder: string;
    beforeEach(async () => {
      folder = await mkdtemp(join(tmpdir(), "kc-wa-accounts-"));
    });
    afterEach(async () => {
      await rm(folder, { recursive: true, force: true });
    });

    test("a missing file seeds the primary account and saves it", async () => {
      const store = createAccountStore(folder);
      expect(await store.read()).toEqual(seedAccounts());
      await store.flush();
      const saved: unknown = JSON.parse(
        await readFile(join(folder, ACCOUNTS_FILE), "utf8"),
      );
      expect(saved).toEqual(seedAccounts());
    });

    test("a corrupt file is kept as a backup and the primary stays", async () => {
      await writeFile(join(folder, ACCOUNTS_FILE), "{not json", "utf8");
      const store = createAccountStore(folder);
      expect(await store.read()).toEqual(seedAccounts());
      const names = await readdir(folder);
      const backup = names.find((name) => name.includes(".corrupt-"));
      expect(backup).toBeDefined();
      if (backup)
        expect(await readFile(join(folder, backup), "utf8")).toBe("{not json");
    });

    test("an I/O read error does not seed or overwrite the registry", async () => {
      const file = join(folder, ACCOUNTS_FILE);
      // Reading a directory as a file fails even for an administrator.
      await mkdir(file);
      await writeFile(join(file, "keep"), "original");
      const store = createAccountStore(folder);
      await expect(store.read()).rejects.toThrow("Could not read");
      await expect(
        store.update((current) => addAccount(current, "Account 2")),
      ).rejects.toThrow("Could not read");
      expect(await readdir(folder)).toEqual([ACCOUNTS_FILE]);
      expect(await readFile(join(file, "keep"), "utf8")).toBe("original");
    });

    test("write and rename failures retain the last committed registry", async () => {
      const store = createAccountStore(folder);
      const before = await store.read();
      const file = join(folder, ACCOUNTS_FILE);
      const backup = join(folder, "saved.json");
      // A directory at the destination makes the final rename fail.
      await rename(file, backup);
      await mkdir(file);
      await expect(
        store.update((current) => addAccount(current, "Account 2", uuid)),
      ).rejects.toThrow("Could not save");
      expect(await store.read()).toBe(before);
      expect((await readdir(folder)).sort()).toEqual([
        "saved.json",
        ACCOUNTS_FILE,
      ]);
      await rm(file, { recursive: true });
      await rename(backup, file);

      // A missing registry directory also prevents writing the temporary file.
      await rm(folder, { recursive: true });
      await expect(
        store.update((current) => addAccount(current, "Account 2", uuid)),
      ).rejects.toThrow("Could not save");
      expect(await store.read()).toBe(before);
    });

    test("a pending removal is kept across restart, with the original account", async () => {
      const store = createAccountStore(folder);
      await store.update((current) => addAccount(current, "Account 2", uuid));
      await store.update((current) =>
        setAccountRemovalPending(current, uuid, true),
      );
      const restarted = createAccountStore(folder);
      expect((await restarted.read()).accounts.at(-1)).toEqual({
        id: uuid,
        label: "Account 2",
        pendingRemoval: true,
      });
      expect(
        await restarted.update((current) => removeAccount(current, uuid)),
      ).toEqual(seedAccounts());
    });

    test("writes run in order and replace the file whole", async () => {
      const store = createAccountStore(folder);
      const ids = [
        "11111111-1111-4111-8111-111111111111",
        "22222222-2222-4222-8222-222222222222",
      ];
      await Promise.all(
        ids.map((id, index) =>
          store.update((current) =>
            addAccount(current, `Account ${index + 2}`, id),
          ),
        ),
      );
      await store.update((current) =>
        renameAccount(current, ids[0] ?? "", "Shop"),
      );
      await store.flush();
      const saved = parseAccountsFile(
        JSON.parse(await readFile(join(folder, ACCOUNTS_FILE), "utf8")),
      );
      expect(saved?.accounts.map((account) => account.label)).toEqual([
        "Account 1",
        "Shop",
        "Account 3",
      ]);
      expect(saved?.activeAccountId).toBe(ids[1]);
      // No temporary files are left behind.
      expect(
        (await readdir(folder)).filter((name) => name.endsWith(".tmp")),
      ).toEqual([]);
      // A fresh store reads the same list back.
      expect(saved).not.toBeNull();
      if (saved) expect(await createAccountStore(folder).read()).toEqual(saved);
    });

    test("an update that changes nothing writes nothing", async () => {
      const store = createAccountStore(folder);
      const before = await store.read();
      expect(await store.update(() => null)).toBe(before);
    });
  });
});

describe("WhatsApp Electron IPC with disposable storage", () => {
  const secondary = "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c";
  const tabId = "whatsapp-test";
  const bounds = { x: 0, y: 0, width: 800, height: 600 };
  const trusted = { trusted: true };
  const handlers = new Map<
    string,
    (event: unknown, ...args: unknown[]) => unknown
  >();
  const guests = new Map<string, FakeView>();
  const trace: string[] = [];
  const revealed: string[] = [];
  let directory: string;
  let overlay: FakeView;
  let menu: FakeView | undefined;
  let win: FakeWindow;
  let backend: typeof import("../../electron/whatsapp/window") | undefined;
  let clearData: () => Promise<void>;
  let clearCodeCaches: () => Promise<void>;
  let pageState: string;
  let evaluate: (expression: string) => unknown;
  /** Answers a DevTools command before the default evaluate reply. */
  let command: (
    method: string,
    params: { expression?: string; type?: string },
    dbg: EventEmitter,
  ) => unknown;

  class FakeContents extends EventEmitter {
    mainFrame = { url: "" };
    destroyed = false;
    holdClose = false;
    closeStarted = Promise.withResolvers<void>();
    getURL = () => this.mainFrame.url;
    isDestroyed = () => this.destroyed;
    isFocused = () => false;
    isLoadingMainFrame = () => false;
    capturePage = async () => ({
      isEmpty: () => false,
      toJPEG: () => new Uint8Array([1, 2, 3]),
    });
    focusCount = 0;
    sent: { channel: string; args: unknown[] }[] = [];
    focus() {
      this.focusCount++;
    }
    send(channel: string, ...args: unknown[]) {
      this.sent.push({ channel, args });
    }
    setUserAgent() {}
    setWindowOpenHandler() {}
    async setVisualZoomLevelLimits() {}
    getZoomFactor = () => 1;
    async executeJavaScriptInIsolatedWorld() {
      return pageState;
    }
    async loadURL(url: string) {
      await Promise.resolve();
      this.mainFrame.url = url;
      this.emit("did-finish-load");
    }
    debugger = Object.assign(new EventEmitter(), {
      isAttached: () => false,
      attach: () => trace.push("attach debugger"),
      detach() {},
      sendCommand: async (
        method: string,
        params: { expression?: string; type?: string } = {},
      ) => {
        trace.push(method);
        const reply = command(method, params, this.debugger);
        if (reply !== undefined) return reply;
        const expression = params.expression ?? "";
        if (CHAT_ELEMENT_EXPRESSIONS.includes(expression))
          return { result: { objectId: expression } };
        return { result: { value: evaluate(expression) } };
      },
    });

    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      trace.push("destroyed");
      this.emit("destroyed");
    }

    close(options?: { waitForBeforeUnload: boolean }) {
      trace.push(`close ${options?.waitForBeforeUnload}`);
      this.closeStarted.resolve();
      if (!this.holdClose) this.destroy();
    }
  }

  class FakeView {
    webContents = new FakeContents();
    currentBounds = { ...bounds };
    backgroundThrottling: boolean | undefined;
    visible = true;
    getVisible = () => this.visible;
    setVisible = (value: boolean) => {
      this.visible = value;
    };
    getBounds = () => this.currentBounds;
    setBounds = (value: typeof bounds) => {
      this.currentBounds = value;
    };
    setBorderRadius() {}
    setBackgroundColor() {}

    constructor({
      webPreferences,
    }: {
      webPreferences: {
        session?: { partition: string };
        backgroundThrottling?: boolean;
        preload?: string;
      };
    }) {
      this.backgroundThrottling = webPreferences.backgroundThrottling;
      if (webPreferences.session)
        guests.set(webPreferences.session.partition, this);
      else if (webPreferences.preload?.endsWith("menu-preload.cjs"))
        menu = this;
      else overlay = this;
    }
  }

  class FakeWindow extends EventEmitter {
    webContents = new FakeContents();
    isDestroyed = this.webContents.isDestroyed;
    isFocused = this.webContents.isFocused;
    destroy = () => this.webContents.destroy();
    getContentBounds = () => bounds;
    loadURL = (url: string) => this.webContents.loadURL(url);
    contentView = {
      addChildView() {},
      removeChildView: () => trace.push("detach"),
    };
  }

  function invoke(channel: string, event: unknown, ...args: unknown[]) {
    const handler = handlers.get(channel);
    if (!handler) throw new Error(`Missing IPC handler ${channel}`);
    return handler(event, ...args);
  }

  async function state(): Promise<WhatsAppState> {
    return (await invoke("kc:wa:state", trusted)) as WhatsAppState;
  }

  function present(revision = 1, width = bounds.width) {
    invoke("kc:wa:tab", trusted, {
      id: tabId,
      revision,
      radius: 0,
      bounds: { ...bounds, width },
    });
  }

  function guest(partition: string): FakeContents {
    const view = guests.get(partition);
    if (!view) throw new Error(`Missing mocked guest ${partition}`);
    return view.webContents;
  }

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "kc-wa-ipc-"));
    handlers.clear();
    guests.clear();
    trace.length = 0;
    revealed.length = 0;
    pageState = "chat";
    clearData = async () => {};
    clearCodeCaches = async () => {};
    evaluate = () => "no-chat";
    command = (method) =>
      method === "DOM.describeNode"
        ? { node: { backendNodeId: 7, attributes: [] } }
        : undefined;
    mock.module("electron", () => ({
      app: { getPath: () => directory, on() {} },
      BrowserWindow: FakeWindow,
      Menu: {},
      clipboard: {},
      WebContentsView: FakeView,
      ipcMain: {
        handle: (
          channel: string,
          handler: (event: unknown, ...args: unknown[]) => unknown,
        ) => handlers.set(channel, handler),
      },
      shell: { showItemInFolder: (path: string) => revealed.push(path) },
      session: {
        fromPartition: (partition: string) => ({
          partition,
          setUserAgent() {},
          setPermissionRequestHandler() {},
          setPermissionCheckHandler() {},
          setDevicePermissionHandler() {},
          on() {},
          async clearData() {
            trace.push(`clear data ${partition}`);
            await clearData();
          },
          async clearAuthCache() {
            trace.push("clear auth");
          },
          async clearCodeCaches() {
            trace.push("clear code");
            await clearCodeCaches();
          },
        }),
      },
    }));
    backend = await import("../../electron/whatsapp/window");
    menu = undefined;
    win = new FakeWindow();
    const store = createAccountStore(directory);
    await store.update((current) =>
      addAccount(current, "Account 2", secondary),
    );
    backend.initWhatsApp({
      appPageUrl: (page) => `app://bundle/${page}`,
      cardColor: () => "#ffffff",
      dataDir: directory,
      devTools: false,
      getWindow: () => win as unknown as Electron.BrowserWindow,
      isTrustedAppSender: (event) => event === (trusted as unknown),
      preloadDir: directory,
    });
    await state();
    present();
    await state();
  });

  afterEach(async () => {
    backend?.closeWhatsApp();
    for (const view of guests.values()) view.webContents.destroy();
    await rm(directory, { recursive: true, force: true });
  });

  const remove = () =>
    invoke("kc:wa:account:remove", trusted, tabId, secondary);
  const share = () => invoke("kc:wa:share", trusted, { documents: [doc()] });
  const overlayEvent = () => ({
    sender: overlay.webContents,
    senderFrame: overlay.webContents.mainFrame,
  });
  async function showCard() {
    const event = overlayEvent();
    const next = (await invoke("kc:wa-overlay:state", event)) as OverlayState;
    invoke("kc:wa-overlay:height", event, 150, next.seq);
    expect(overlay.visible).toBe(true);
    return next.revision;
  }

  test("queues the very bytes the viewer showed", async () => {
    expect(await share()).toEqual({ queued: 1 });
    const [folder] = await readdir(shareRoot(directory));
    const file = join(shareRoot(directory), folder ?? "", "Challan JW1-12.pdf");
    expect(new Uint8Array(await readFile(file))).toEqual(pdf);
  });

  test("removal cancels a PDF being prepared for that account and discards its files", async () => {
    const preparing = share();
    expect(await remove()).toEqual({ ok: true });
    expect(await preparing).toEqual({ queued: 0 });
    expect((await state()).activeAccountId).toBe(PRIMARY_ACCOUNT_ID);
    expect((await state()).waiting).toBeNull();
    expect(await readdir(shareRoot(directory))).toEqual([]);
  });

  test("holds the partition across destruction, storage clearing, and final commit", async () => {
    const partition = `persist:whatsapp-${secondary}`;
    const contents = guest(partition);
    contents.holdClose = true;
    const clearing = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    clearData = () => {
      clearing.resolve();
      return resume.promise;
    };
    const removing = remove();
    await contents.closeStarted.promise;
    expect(trace).toEqual(["detach", "close false"]);
    expect((await state()).busy).toBe("clearing");
    expect(await share()).toEqual({ queued: 0 });
    present(2);
    expect(guest(partition)).toBe(contents);
    contents.destroy();
    await clearing.promise;
    expect(
      (await state()).accounts.some((account) => account.id === secondary),
    ).toBe(true);
    expect(
      (await createAccountStore(directory).read()).accounts.at(-1)
        ?.pendingRemoval,
    ).toBe(true);

    // Break only the final registry rename, after storage has been cleared.
    const file = join(directory, ACCOUNTS_FILE);
    const saved = join(directory, "kept.json");
    clearCodeCaches = async () => {
      expect((await state()).busy).toBe("clearing");
      await rename(file, saved);
      await mkdir(file);
    };
    resume.resolve();
    expect(await removing).toEqual({ ok: false, error: "failed" });
    expect(trace).toEqual([
      "detach",
      "close false",
      "destroyed",
      `clear data ${partition}`,
      "clear auth",
      "clear code",
    ]);
    expect(
      (await state()).accounts.some((account) => account.id === secondary),
    ).toBe(true);
    present(3);
    expect(guest(partition)).toBe(contents);
    await rm(file, { recursive: true });
    await rename(saved, file);
    clearCodeCaches = async () => {};
    expect(await remove()).toEqual({ ok: true });
    expect(await createAccountStore(directory).read()).toEqual(seedAccounts());
  });

  test("a guest that misses the close deadline keeps its data and its registry entry", async () => {
    const contents = guest(`persist:whatsapp-${secondary}`);
    contents.holdClose = true;
    expect(await remove()).toEqual({ ok: false, error: "failed" });
    expect(trace).toEqual(["detach", "close false"]);
    expect((await state()).activeAccountId).toBe(secondary);
    contents.destroy();
  }, 8_000);

  test("a replacement tab makes a pending primary Forget request stale", async () => {
    expect(
      await invoke("kc:wa:account:select", trusted, tabId, PRIMARY_ACCOUNT_ID),
    ).toEqual({ ok: true });
    const contents = guest(WHATSAPP_PARTITION);
    contents.holdClose = true;
    const forgetting = invoke(
      "kc:wa:account:forget",
      trusted,
      tabId,
      PRIMARY_ACCOUNT_ID,
    );
    await contents.closeStarted.promise;
    invoke("kc:wa:tab", trusted, null);
    present();
    contents.destroy();
    expect(await forgetting).toEqual({ ok: false, error: "invalid" });
    expect(trace.some((entry) => entry.startsWith("clear"))).toBe(false);
  });

  test("a picture is given only of WhatsApp on screen, to its own tab", async () => {
    present();
    await state();
    expect(await invoke("kc:wa:still", trusted, tabId)).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(await invoke("kc:wa:still", trusted, "another-tab")).toBeNull();
    invoke("kc:wa:tab", trusted, {
      id: tabId,
      revision: 2,
      radius: 0,
      bounds: null,
    });
    expect(await invoke("kc:wa:still", trusted, tabId)).toBeNull();
  });

  test("Forget for a different active account cannot clear the primary partition", async () => {
    expect(
      await invoke("kc:wa:account:forget", trusted, tabId, PRIMARY_ACCOUNT_ID),
    ).toEqual({ ok: false, error: "invalid" });
    expect(trace).toEqual([]);
  });

  test("a storage failure retains the account and permits a removal retry", async () => {
    clearData = async () => {
      throw new Error("Mock storage failure");
    };
    expect(await remove()).toEqual({ ok: false, error: "failed" });
    expect(trace).not.toContain("clear auth");
    expect((await state()).activeAccountId).toBe(secondary);
    expect(
      (await createAccountStore(directory).read()).accounts.at(-1)
        ?.pendingRemoval,
    ).toBe(true);
    clearData = async () => {};
    expect(await remove()).toEqual({ ok: true });
  });

  test("stale Attach, Dismiss and Show file do nothing to a replacement queue", async () => {
    expect(await share()).toEqual({ queued: 1 });
    const oldRevision = await showCard();
    expect(await share()).toEqual({ queued: 1 });
    const newRevision = await showCard();
    expect(newRevision).toBeGreaterThan(oldRevision);
    const event = overlayEvent();
    for (const command of ["attach", "dismiss", "reveal"])
      await invoke(`kc:wa-overlay:${command}`, event, oldRevision);
    expect(trace).not.toContain("attach debugger");
    expect(revealed).toEqual([]);
    expect((await state()).waiting).toEqual({ accountId: secondary, count: 1 });
    await invoke("kc:wa-overlay:attach", event, newRevision);
    expect(trace).toContain("attach debugger");
    invoke("kc:wa-overlay:reveal", event, newRevision);
    expect(revealed).toHaveLength(1);
    invoke("kc:wa-overlay:dismiss", event, newRevision);
    expect((await state()).waiting).toBeNull();
  });

  test.each(["geometry", "conversation"])(
    "stops the handoff when %s changes during measurement",
    async (change) => {
      expect(await share()).toEqual({ queued: 1 });
      const revision = await showCard();
      let chat = "first";
      evaluate = (expression) => {
        if (expression === PANE_STATE_EXPRESSION) return "chat";
        if (expression === ACTIVE_CHAT_KEY_EXPRESSION) return chat;
        if (expression === PREVIEW_OPEN_EXPRESSION) return false;
        if (expression === ATTACH_BUTTON_POINT_EXPRESSION) {
          if (change === "geometry") present(2, 600);
          else chat = "second";
          return { x: 350, y: 350 };
        }
        return undefined;
      };
      await invoke("kc:wa-overlay:attach", overlayEvent(), revision);
      expect(trace).not.toContain("Input.dispatchMouseEvent");
      expect(trace).not.toContain("Input.dispatchDragEvent");
      expect(trace).not.toContain("DOM.setFileInputFiles");
      expect((await state()).waiting?.count).toBe(1);
    },
  );

  /** A signed-in chat whose attach menu opens on the first click and whose
   *  Document item opens a picker for an input that accepts `accept`. */
  function attachableChat(accept: string) {
    let menuOpen = false;
    let preview = false;
    evaluate = (expression) => {
      if (expression === PANE_STATE_EXPRESSION) return "chat";
      if (expression === ACTIVE_CHAT_KEY_EXPRESSION) return "chat";
      if (expression === PREVIEW_OPEN_EXPRESSION) return preview;
      if (expression === ATTACH_BUTTON_POINT_EXPRESSION)
        return { x: 300, y: 500 };
      if (expression === DOCUMENT_ITEM_POINT_EXPRESSION)
        return menuOpen ? { x: 300, y: 300 } : null;
      return undefined;
    };
    command = (method, params, dbg) => {
      if (
        method === "Input.dispatchMouseEvent" &&
        params.type === "mouseReleased"
      ) {
        if (!menuOpen) menuOpen = true;
        else {
          menuOpen = false;
          dbg.emit("message", {}, "Page.fileChooserOpened", {
            backendNodeId: 42,
            mode: "selectMultiple",
          });
        }
      }
      if (method === "DOM.describeNode")
        return {
          node: {
            backendNodeId: 42,
            attributes: ["type", "file", "accept", accept],
          },
        };
      if (method === "DOM.setFileInputFiles") preview = true;
      return undefined;
    };
  }

  test("attaches through Attach, Document and the intercepted file picker", async () => {
    attachableChat("*");
    expect(await share()).toEqual({ queued: 1 });
    await invoke("kc:wa-overlay:attach", overlayEvent(), await showCard());
    expect(trace).toContain("Page.setInterceptFileChooserDialog");
    expect(trace).toContain("DOM.setFileInputFiles");
    expect(trace).not.toContain("Input.dispatchDragEvent");
    expect((await state()).waiting).toBeNull();
  });

  test("never hands a PDF to a picker that cannot take one", async () => {
    attachableChat("image/*");
    expect(await share()).toEqual({ queued: 1 });
    await invoke("kc:wa-overlay:attach", overlayEvent(), await showCard());
    expect(trace).not.toContain("DOM.setFileInputFiles");
    expect((await state()).waiting?.count).toBe(1);
  });

  test("reports signed out without a queued share", async () => {
    const contents = guest(`persist:whatsapp-${secondary}`);
    pageState = "signed-out";
    contents.emit("did-start-navigation", {
      isMainFrame: true,
      isSameDocument: false,
    });
    expect((await state()).paneState).toBe("loading");
    contents.emit("did-finish-load");
    expect((await state()).paneState).toBe("signed-out");
    contents.emit("did-fail-load", undefined, -2, "", "", true);
    expect((await state()).paneState).toBe("failed");
  });

  test("closing the tab keeps the active page loaded and hidden for the next tab", async () => {
    const partition = `persist:whatsapp-${secondary}`;
    const contents = guest(partition);
    expect(await share()).toEqual({ queued: 1 });
    invoke("kc:wa:tab", trusted, null);
    expect(contents.isDestroyed()).toBe(false);
    expect(guests.get(partition)?.visible).toBe(false);
    expect((await state()).waiting).toBeNull();
    // Requests from the closed tab go stale.
    expect(
      await invoke("kc:wa:account:select", trusted, tabId, PRIMARY_ACCOUNT_ID),
    ).toEqual({ ok: false, error: "invalid" });
    present();
    await state();
    expect(guest(partition)).toBe(contents);
    expect(guests.get(partition)?.visible).toBe(true);
  });

  /** Share folders still on disk; async removals need a turn or two. */
  async function shareFolders(): Promise<string[]> {
    try {
      return await readdir(shareRoot(directory));
    } catch {
      return [];
    }
  }

  async function foldersAfter(count: number): Promise<string[]> {
    for (let attempt = 0; attempt < 200; attempt++) {
      const folders = await shareFolders();
      if (folders.length === count) return folders;
      await Bun.sleep(5);
    }
    return shareFolders();
  }

  test("closing the tab keeps a handed-over PDF but deletes the waiting share", async () => {
    const root = shareRoot(directory);
    attachableChat("*");
    expect(await share()).toEqual({ queued: 1 });
    await invoke("kc:wa-overlay:attach", overlayEvent(), await showCard());
    // The handoff cleared the queue and left the folder to its TTL timer.
    expect((await state()).waiting).toBeNull();
    const [attached] = await shareFolders();
    if (!attached) throw new Error("Expected the attached share folder");
    const attachedFiles = await readdir(join(root, attached));
    expect(attachedFiles).toHaveLength(1);
    const sharedFile = attachedFiles[0];
    if (!sharedFile) throw new Error("Expected the shared file");

    // A second share is still waiting on the card, so closing the tab must
    // delete it: WhatsApp never received those files.
    expect(await share()).toEqual({ queued: 1 });
    expect(await shareFolders()).toHaveLength(2);

    invoke("kc:wa:tab", trusted, null);
    expect(await foldersAfter(1)).toEqual([attached]);
    // The kept page's unsent preview still points at this file.
    expect(existsSync(join(root, attached, sharedFile))).toBe(true);
    expect((await state()).waiting).toBeNull();

    // Full teardown is what deletes it, because no preview survives it.
    backend?.closeWhatsApp();
    expect(await foldersAfter(0)).toEqual([]);
  });

  test("closing the tab mid-attach aborts the handoff and keeps the earlier one", async () => {
    const root = shareRoot(directory);
    // A first share reaches WhatsApp, so its folder is only kept for the TTL.
    attachableChat("*");
    expect(await share()).toEqual({ queued: 1 });
    await invoke("kc:wa-overlay:attach", overlayEvent(), await showCard());
    expect((await state()).waiting).toBeNull();
    const [attached] = await shareFolders();
    if (!attached) throw new Error("Expected the attached share folder");
    const handedOver = (await readdir(join(root, attached)))[0];
    if (!handedOver) throw new Error("Expected the handed-over file");

    // A second share is waiting when Attach starts, and the handoff is held at
    // the file picker so it cannot reach WhatsApp.
    attachableChat("*");
    trace.length = 0;
    const picker = Promise.withResolvers<unknown>();
    const reachedPicker = Promise.withResolvers<void>();
    const inner = command;
    command = (method, params, dbg) => {
      if (method !== "DOM.describeNode") return inner(method, params, dbg);
      reachedPicker.resolve();
      return picker.promise;
    };
    expect(await share()).toEqual({ queued: 1 });
    const attaching = invoke(
      "kc:wa-overlay:attach",
      overlayEvent(),
      await showCard(),
    );
    await reachedPicker.promise;
    expect(await shareFolders()).toHaveLength(2);

    // Closing the tab cancels the running handoff: the abort is checked before
    // the files are handed over, so WhatsApp never receives them.
    backend?.closeWhatsAppTab();
    picker.resolve({
      node: { backendNodeId: 42, attributes: ["type", "file", "accept", "*"] },
    });
    await attaching;
    expect(trace).not.toContain("DOM.setFileInputFiles");
    expect(trace).not.toContain("Input.dispatchDragEvent");
    expect(await state()).toMatchObject({ waiting: null, busy: null });

    // Only the waiting folder is deleted. The handed-over one stays whole for
    // the preview the kept-alive page may still be uploading.
    expect(await foldersAfter(1)).toEqual([attached]);
    expect(existsSync(join(root, attached, handedOver))).toBe(true);

    // Full teardown is what deletes it, because no preview survives it.
    backend?.closeWhatsApp();
    expect(await foldersAfter(0)).toEqual([]);
  }, 8_000);

  test("preloading loads the active account hidden before any tab opens", async () => {
    const partition = `persist:whatsapp-${secondary}`;
    backend?.closeWhatsApp();
    guests.clear();
    backend?.preloadWhatsApp();
    // The warm guest waits for a five-second API-quiet window, not a fixed
    // three-second delay after launch.
    await Bun.sleep(5_100);
    await state();
    const view = guests.get(partition);
    expect(view?.visible).toBe(false);
    expect(view?.backgroundThrottling).toBe(true);
    const contents = guest(partition);
    present();
    await state();
    expect(guest(partition)).toBe(contents);
    expect(guests.get(partition)?.visible).toBe(true);
  }, 12_000);

  const menuEvent = () => ({
    sender: menu!.webContents,
    senderFrame: menu!.webContents.mainFrame,
  });
  const menuRequest = (menuId = "menu-1") => ({
    menuId,
    model: {
      kind: "new-tab",
      ariaLabel: "New work tab pages",
      entries: [
        { type: "group-label", label: "Workspace" },
        {
          type: "item",
          id: "open-tab",
          value: "/",
          label: "Home",
          icon: "home",
        },
      ],
    },
    anchor: { x: 12, y: 12, width: 180, height: 36 },
    viewport: { width: 800, height: 600 },
    side: "bottom",
    align: "start",
    sideOffset: 6,
    collisionPadding: 12,
  });

  test("the new-tab menu opens on the overlay view above WhatsApp without hiding it", async () => {
    const visible = [...guests.values()].find((view) => view.visible);
    expect(visible).toBeDefined();
    expect(await invoke("kc:wa-menu:show", trusted, menuRequest())).toBe(true);
    await Promise.resolve();
    expect(menu).toBeDefined();
    expect(menu!.webContents.mainFrame.url).toBe(
      "app://bundle/whatsapp-menu.html",
    );
    expect(menu!.visible).toBe(false);
    const render = menu!.webContents.sent.find(
      (message) => message.channel === "kc:wa-menu:render",
    );
    expect(render?.args[0]).toMatchObject({
      seq: 1,
      zoom: 1,
      request: { menuId: "menu-1" },
    });
    invoke("kc:wa-menu:size", menuEvent(), 1, 256, 255);
    expect(menu!.visible).toBe(true);
    expect(menu!.currentBounds).toEqual({
      x: 12,
      y: 54,
      width: 256,
      height: 255,
    });
    expect(visible!.visible).toBe(true);
    const placed = menu!.webContents.sent.find(
      (message) => message.channel === "kc:wa-menu:placed",
    );
    expect(placed?.args[0]).toMatchObject({
      seq: 1,
      width: 256,
      height: 255,
      side: "bottom",
      align: "start",
    });
  });

  test("picking a menu item closes the overlay and sends the action to the business app", async () => {
    expect(
      await invoke("kc:wa-menu:show", trusted, menuRequest("menu-2")),
    ).toBe(true);
    invoke("kc:wa-menu:size", menuEvent(), 1, 256, 255);
    invoke("kc:wa-menu:pick", menuEvent(), 1, "open-tab", "/");
    expect(menu!.visible).toBe(false);
    const action = win.webContents.sent.find(
      (message) => message.channel === "kc:wa-menu:action",
    );
    expect(action?.args[0]).toEqual({
      menuId: "menu-2",
      id: "open-tab",
      value: "/",
    });
  });

  test("Escape closes the menu and returns focus to the business app", async () => {
    expect(
      await invoke("kc:wa-menu:show", trusted, menuRequest("menu-3")),
    ).toBe(true);
    invoke("kc:wa-menu:size", menuEvent(), 1, 256, 255);
    menu!.webContents.isFocused = () => true;
    invoke("kc:wa-menu:close", menuEvent(), 1, "escape");
    expect(menu!.visible).toBe(false);
    expect(win.webContents.focusCount).toBe(1);
    const closed = win.webContents.sent.find(
      (message) => message.channel === "kc:wa-menu:closed",
    );
    expect(closed?.args[0]).toEqual({ menuId: "menu-3", reason: "escape" });
  });

  test("closing the tab hides the menu and stale size or pick calls are ignored", async () => {
    expect(
      await invoke("kc:wa-menu:show", trusted, menuRequest("menu-4")),
    ).toBe(true);
    invoke("kc:wa-menu:size", menuEvent(), 1, 256, 255);
    expect(menu!.visible).toBe(true);
    invoke("kc:wa:tab", trusted, null);
    expect(menu!.visible).toBe(false);
    invoke("kc:wa-menu:size", menuEvent(), 1, 256, 255);
    expect(menu!.visible).toBe(false);
    invoke("kc:wa-menu:pick", menuEvent(), 1, "open-tab", "/");
    expect(
      win.webContents.sent.some(
        (message) => message.channel === "kc:wa-menu:action",
      ),
    ).toBe(false);
  });

  test("the menu refuses to open when WhatsApp is not on screen", async () => {
    invoke("kc:wa:tab", trusted, null);
    expect(
      await invoke("kc:wa-menu:show", trusted, menuRequest("menu-5")),
    ).toBe(false);
  });

  test("a menu request off-contract is rejected", async () => {
    expect(
      await invoke("kc:wa-menu:show", trusted, {
        ...menuRequest(),
        menuId: "",
      }),
    ).toBe(false);
    expect(
      await invoke("kc:wa-menu:show", trusted, {
        ...menuRequest(),
        model: {
          kind: "account",
          ariaLabel: "WhatsApp accounts",
          entries: [{ type: "item", id: "x", label: "x" }],
        },
      }),
    ).toBe(false);
    expect(
      await invoke("kc:wa-menu:show", trusted, {
        ...menuRequest(),
        model: {
          kind: "new-tab",
          ariaLabel: "New work tab pages",
          entries: [{ type: "item", id: "x", label: "x", icon: "not-an-icon" }],
        },
      }),
    ).toBe(false);
    expect(
      await invoke("kc:wa-menu:show", trusted, {
        ...menuRequest(),
        model: {
          kind: "new-tab",
          ariaLabel: "New work tab pages",
          entries: [{ type: "item", id: "x", label: "x", icon: "pencil" }],
        },
      }),
    ).toBe(false);
    expect(
      await invoke("kc:wa-menu:show", trusted, {
        ...menuRequest(),
        model: {
          kind: "company",
          ariaLabel: "Choose company",
          entries: [{ type: "item", id: "x", label: "x" }],
        },
      }),
    ).toBe(false);
    expect(
      await invoke("kc:wa-menu:show", trusted, {
        ...menuRequest(),
        model: {
          kind: "new-tab",
          ariaLabel: "New work tab pages",
          entries: [{ type: "separator" }],
        },
      }),
    ).toBe(false);
  });

  test("a valid new-tab menu model is accepted and placed", async () => {
    const newTab = {
      ...menuRequest("menu-6"),
      model: {
        kind: "new-tab",
        ariaLabel: "New work tab pages",
        entries: [
          { type: "group-label", label: "Workspace" },
          {
            type: "item",
            id: "open-tab",
            value: "/",
            label: "Home",
            icon: "home",
          },
          { type: "group-label", label: "Desktop" },
          {
            type: "item",
            id: "open-whatsapp",
            label: "WhatsApp",
            icon: "whatsapp",
          },
        ],
      },
    };
    expect(await invoke("kc:wa-menu:show", trusted, newTab)).toBe(true);
    invoke("kc:wa-menu:size", menuEvent(), 1, 180, 120);
    expect(menu!.visible).toBe(true);
  });
});
