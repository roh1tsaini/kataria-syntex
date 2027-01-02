import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { core, type HostPdf } from "@kataria-syntex/app-core/adapter";

const androidCalls: { name: string; options: unknown }[] = [];
/** How often the keystore refuses before it answers. */
let keystoreFailures = 0;
void mock.module("@capacitor/core", () => ({
  registerPlugin: () => ({
    printPdf: async (options: unknown) => {
      androidCalls.push({ name: "print", options });
    },
    sharePdf: async (options: unknown) => {
      androidCalls.push({ name: "share", options });
    },
    readToken: async () => {
      if (keystoreFailures-- > 0) throw new Error("secure_store_unavailable");
      return { token: "kept" };
    },
  }),
}));

const { configureWebCore, pdfShareTargets } = await import("./platform");
const { pdfBase64, printPdfInHost, sharePdfInHost } =
  await import("./platform-pdf");

const NAMES = ["window", "navigator", "document"] as const;
const saved = NAMES.map((name) => [name, Reflect.get(globalThis, name)]);
const savedUrl = {
  create: URL.createObjectURL,
  revoke: URL.revokeObjectURL,
};

const file: HostPdf = {
  title: "Delivery Challan DC1/2",
  fileName: "Delivery Challan DC1-2.pdf",
  paper: "a5-landscape",
  bytes: new TextEncoder().encode("%PDF-1.7 challan"),
};

type Element = {
  tag: string;
  style: Record<string, string>;
  href?: string;
  download?: string;
  onload?: () => void;
  removed?: boolean;
  contentWindow: { focus(): void; print(): void };
};

let log: string[] = [];
let print: () => void = () => undefined;
/** Whether the browser opens new tabs. */
let opensTabs = true;

function environment(
  host: "web" | "electron" | "android",
  navigatorParts: Record<string, unknown> = {},
  desktop: Record<string, unknown> = {},
) {
  const windowStub: Record<string, unknown> = {
    matchMedia: () => ({ matches: true }),
    open: (url: string) => {
      log.push(`open ${url}`);
      return opensTabs ? {} : null;
    },
  };
  if (host === "electron") windowStub.desktop = desktop;
  if (host === "android")
    windowStub.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
    };
  const create = (tag: string): Element & Record<string, unknown> => ({
    tag,
    style: {},
    contentWindow: { focus: () => undefined, print: () => print() },
    setAttribute: () => undefined,
    remove(this: Element) {
      this.removed = true;
      log.push(`remove ${tag}`);
    },
    click(this: Element) {
      log.push(`download ${this.download}`);
    },
  });
  const values = {
    window: windowStub,
    navigator: {
      userAgent: "Chrome",
      platform: "Win32",
      maxTouchPoints: 0,
      pdfViewerEnabled: true,
      ...navigatorParts,
    },
    document: {
      createElement: create,
      body: {
        append: (element: Element) => {
          log.push(`append ${element.tag}`);
          // A frame taken out of the page never loads.
          setTimeout(() => {
            if (!element.removed) element.onload?.();
          });
        },
      },
    },
  };
  for (const name of NAMES)
    Object.defineProperty(globalThis, name, {
      value: values[name],
      configurable: true,
      writable: true,
    });
}

beforeEach(() => {
  log = [];
  androidCalls.length = 0;
  opensTabs = true;
  print = () => log.push("print");
  let count = 0;
  URL.createObjectURL = () => `blob:${++count}`;
  URL.revokeObjectURL = (url) => void log.push(`revoke ${url}`);
});

afterAll(() => {
  for (const [name, value] of saved)
    Object.defineProperty(globalThis, String(name), {
      value,
      configurable: true,
      writable: true,
    });
  URL.createObjectURL = savedUrl.create;
  URL.revokeObjectURL = savedUrl.revoke;
  mock.restore();
});

const abort = (name: string) => async () => {
  throw new DOMException("", name);
};

describe("where a PDF can go", () => {
  test("each shell names only what it can do", () => {
    environment("web");
    expect(pdfShareTargets()).toEqual(["save"]);
    environment("web", { canShare: () => false });
    expect(pdfShareTargets()).toEqual(["save"]);
    environment("web", {
      canShare: ({ files }: { files: File[] }) =>
        files[0]?.type === "application/pdf",
    });
    expect(pdfShareTargets()).toEqual(["system", "save"]);
    environment("android");
    expect(pdfShareTargets()).toEqual(["system"]);
    environment("electron");
    expect(pdfShareTargets()).toEqual(["whatsapp", "save"]);
  });
});

describe("browser print", () => {
  test("prints the framed PDF and keeps its frame until the next print", async () => {
    environment("web");
    await printPdfInHost(file);
    expect(log).toEqual(["append iframe", "print"]);
    await printPdfInHost(file);
    expect(log.slice(2)).toEqual([
      "remove iframe",
      "revoke blob:1",
      "append iframe",
      "print",
    ]);
  });

  test("a second print before the first one opened leaves nothing waiting", async () => {
    environment("web");
    await Promise.all([printPdfInHost(file), printPdfInHost(file)]);
    expect(log.filter((line) => line === "print")).toHaveLength(1);
  });

  test("opens the PDF where a frame cannot print, and saves it without tabs", async () => {
    environment("web", { pdfViewerEnabled: false });
    await printPdfInHost(file);
    expect(log).toEqual(["open blob:1"]);
    log = [];
    environment("web", { userAgent: "iPhone" });
    opensTabs = false;
    await printPdfInHost(file);
    expect(log).toEqual([
      "open blob:2",
      "revoke blob:2",
      "download Delivery Challan DC1-2.pdf",
    ]);
  });

  test("opens the PDF when the browser guards its reader", async () => {
    environment("web");
    print = () => {
      throw new DOMException("", "SecurityError");
    };
    await printPdfInHost(file);
    expect(log.some((line) => line.startsWith("open "))).toBe(true);
  });
});

describe("browser share", () => {
  test("sends the same bytes under the file's own name", async () => {
    let shared: File | undefined;
    environment("web", {
      share: async ({ files }: { files: File[] }) => {
        shared = files[0];
      },
    });
    expect(await sharePdfInHost(file, "system")).toBe("done");
    expect(shared?.name).toBe(file.fileName);
    expect(new Uint8Array((await shared?.arrayBuffer()) ?? [])).toEqual(
      file.bytes,
    );
  });

  test("closing the sheet is silent and a refused sheet saves the file", async () => {
    environment("web", { share: abort("AbortError") });
    expect(await sharePdfInHost(file, "system")).toBe("cancelled");
    expect(log).toEqual([]);
    environment("web", { share: abort("NotAllowedError") });
    expect(await sharePdfInHost(file, "system")).toBe("done");
    expect(log).toEqual(["download Delivery Challan DC1-2.pdf"]);
  });

  test("Save downloads the file", async () => {
    environment("web");
    expect(await sharePdfInHost(file, "save")).toBe("done");
    expect(log).toEqual(["download Delivery Challan DC1-2.pdf"]);
  });
});

describe("installed apps", () => {
  test("the desktop app prints, saves and queues the bytes through its bridge", async () => {
    const calls: unknown[] = [];
    let keep = true;
    environment(
      "electron",
      {},
      {
        printPdf: async (sent: unknown) => void calls.push(sent),
        savePdf: async () => keep,
        shareOnWhatsApp: async (sent: unknown) => {
          calls.push(sent);
          return { queued: 1 };
        },
      },
    );
    await printPdfInHost(file);
    expect(await sharePdfInHost(file, "whatsapp")).toBe("done");
    expect(calls).toEqual([
      file,
      { documents: [{ kind: "pdf", title: file.title, bytes: file.bytes }] },
    ]);
    expect(await sharePdfInHost(file, "save")).toBe("done");
    keep = false;
    expect(await sharePdfInHost(file, "save")).toBe("cancelled");
  });

  test("Android gets the bytes as base64", async () => {
    environment("android");
    await printPdfInHost(file);
    expect(await sharePdfInHost(file, "system")).toBe("done");
    const data = btoa("%PDF-1.7 challan");
    expect(androidCalls).toEqual([
      {
        name: "print",
        options: { data, title: file.title, paper: file.paper },
      },
      {
        name: "share",
        options: { data, title: file.title, fileName: file.fileName },
      },
    ]);
  });

  test("an Android keystore that is busy for a moment does not send a request signed out", async () => {
    environment("android");
    Reflect.set(document, "documentElement", { dataset: {} });
    const savedApi = process.env.VITE_API_URL;
    process.env.VITE_API_URL = "https://app.test";
    try {
      configureWebCore("2.58");
    } finally {
      if (savedApi === undefined) delete process.env.VITE_API_URL;
      else process.env.VITE_API_URL = savedApi;
    }
    keystoreFailures = 2;
    expect(await core().requestHeaders?.()).toMatchObject({
      "X-Platform": "android",
      Authorization: "Bearer kept",
    });
  });

  test("base64 holds for files longer than one piece", () => {
    const bytes = Uint8Array.from({ length: 100_001 }, (_, at) => at % 256);
    expect(pdfBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
  });
});
