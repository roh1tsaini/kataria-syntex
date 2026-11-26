import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  LOGO_FILE,
  LOGO_LIMITS,
  createLogoCache,
  fetchBestLogo,
  fetchLogo,
  imageWidth,
  parseLogoDataUrl,
  pickBestLogo,
  rankIconUrls,
  sniffLogoType,
  toLogo,
  type LogoFetcher,
} from "../../electron/whatsapp/logo";
import { isWhatsAppIconUrl } from "../../electron/whatsapp/policy";

/** A minimal PNG header: signature plus an IHDR chunk of the given width. */
function png(width: number, extra = 0): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(33 + extra);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  bytes.set([0, 0, 0, 13], 8);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  bytes.set(
    [
      (width >>> 24) & 255,
      (width >>> 16) & 255,
      (width >>> 8) & 255,
      width & 255,
    ],
    16,
  );
  bytes.set([0, 0, 0, width & 255], 20);
  return bytes;
}

function ico(widths: number[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(6 + 16 * widths.length);
  bytes.set([0, 0, 1, 0, widths.length, 0]);
  widths.forEach((width, i) => (bytes[6 + 16 * i] = width >= 256 ? 0 : width));
  return bytes;
}

const encode = (text: string) => new TextEncoder().encode(text);
const LOGO_SVG =
  '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="16" fill="#25D366"/></svg>';

describe("icon addresses", () => {
  test("only https WhatsApp and Meta static hosts are fetched", () => {
    expect(isWhatsAppIconUrl("https://web.whatsapp.com/favicon.ico")).toBe(
      true,
    );
    expect(
      isWhatsAppIconUrl("https://static.whatsapp.net/rsrc.php/a.png"),
    ).toBe(true);
    expect(
      isWhatsAppIconUrl("https://static.xx.fbcdn.net/rsrc.php/a.png"),
    ).toBe(true);
    expect(isWhatsAppIconUrl("http://web.whatsapp.com/favicon.ico")).toBe(
      false,
    );
    expect(isWhatsAppIconUrl("https://web.whatsapp.com:8443/a.png")).toBe(
      false,
    );
    expect(isWhatsAppIconUrl("https://whatsapp.com.evil.example/a.png")).toBe(
      false,
    );
    expect(isWhatsAppIconUrl("https://user:pw@web.whatsapp.com/a.png")).toBe(
      false,
    );
    expect(isWhatsAppIconUrl("data:image/png;base64,AAAA")).toBe(false);
    expect(isWhatsAppIconUrl("about:blank")).toBe(false);
  });

  test("ranks SVG first, then larger sizes, and drops badges and others", () => {
    expect(
      rankIconUrls([
        "https://web.whatsapp.com/img/favicon/1x/favicon.png",
        "https://example.com/logo.svg",
        "https://web.whatsapp.com/favicon.ico",
        "https://web.whatsapp.com/img/favicon/2x/favicon.png",
        "https://web.whatsapp.com/img/badge/f3.png",
        "https://web.whatsapp.com/img/favicon/2x/favicon.png",
        "https://static.whatsapp.net/logo.svg",
      ]),
    ).toEqual([
      "https://static.whatsapp.net/logo.svg",
      "https://web.whatsapp.com/img/favicon/2x/favicon.png",
      "https://web.whatsapp.com/img/favicon/1x/favicon.png",
      "https://web.whatsapp.com/favicon.ico",
    ]);
  });

  test("keeps at most a few candidates", () => {
    const urls = Array.from(
      { length: 10 },
      (_, i) => `https://web.whatsapp.com/icon-${i}.png`,
    );
    expect(rankIconUrls(urls)).toHaveLength(LOGO_LIMITS.maxCandidates);
  });
});

describe("icon checks", () => {
  test("reads the type from the bytes, not the address", () => {
    expect(sniffLogoType(png(32))).toBe("image/png");
    expect(sniffLogoType(ico([16, 32]))).toBe("image/x-icon");
    expect(sniffLogoType(encode(LOGO_SVG))).toBe("image/svg+xml");
    expect(sniffLogoType(encode("<html><body>hi</body></html>"))).toBeNull();
  });

  test("reads image widths", () => {
    expect(imageWidth(png(192), "image/png")).toBe(192);
    expect(imageWidth(ico([16, 48, 256]), "image/x-icon")).toBe(256);
    expect(imageWidth(encode(LOGO_SVG), "image/svg+xml")).toBe(
      Number.MAX_SAFE_INTEGER,
    );
  });

  test("accepts allowed types within the size limit", () => {
    const logo = toLogo(png(64), "image/png");
    expect(logo?.type).toBe("image/png");
    expect(logo?.dataUrl.startsWith("data:image/png;base64,")).toBe(true);
    expect(toLogo(encode(LOGO_SVG), "image/svg+xml; charset=utf-8")?.type).toBe(
      "image/svg+xml",
    );
    // A declared ICO that is really a PNG is labelled by its real type.
    expect(toLogo(png(32), "image/x-icon")?.type).toBe("image/png");
  });

  test("refuses other types, oversized and empty files", () => {
    expect(toLogo(png(64), "text/html")).toBeNull();
    expect(toLogo(png(64), null)).toBeNull();
    expect(toLogo(new Uint8Array(), "image/png")).toBeNull();
    expect(toLogo(png(64, LOGO_LIMITS.maxBytes), "image/png")).toBeNull();
    expect(toLogo(encode("not an image"), "image/png")).toBeNull();
  });

  test("refuses SVG that could run or load content", () => {
    for (const unsafe of [
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:x()"/></svg>',
      '<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg"/>',
    ])
      expect(toLogo(encode(unsafe), "image/svg+xml")).toBeNull();
  });

  test("picks SVG, then the widest image", () => {
    const small = toLogo(png(16), "image/png");
    const large = toLogo(png(192), "image/png");
    const svg = toLogo(encode(LOGO_SVG), "image/svg+xml");
    expect(pickBestLogo([small, large].filter((l) => l !== null))).toBe(large);
    expect(pickBestLogo([small, svg, large].filter((l) => l !== null))).toBe(
      svg,
    );
    expect(pickBestLogo([])).toBeNull();
  });

  test("stored data URLs are checked like downloads", () => {
    const logo = toLogo(png(32), "image/png");
    expect(parseLogoDataUrl(logo?.dataUrl)?.dataUrl).toBe(logo?.dataUrl);
    expect(parseLogoDataUrl("data:text/html;base64,PGI+")).toBeNull();
    expect(
      parseLogoDataUrl(
        `data:image/png;base64,${Buffer.from("nope").toString("base64")}`,
      ),
    ).toBeNull();
    expect(parseLogoDataUrl(42)).toBeNull();
  });
});

describe("fetching", () => {
  const signal = new AbortController().signal;
  const respond =
    (
      routes: Record<
        string,
        {
          status?: number;
          type?: string;
          body?: Uint8Array<ArrayBuffer>;
          location?: string;
        }
      >,
      calls: string[] = [],
    ): LogoFetcher =>
    (url) => {
      calls.push(url);
      const route = routes[url];
      if (!route) return Promise.resolve(new Response(null, { status: 404 }));
      const headers = new Headers();
      if (route.type) headers.set("content-type", route.type);
      if (route.location) headers.set("location", route.location);
      return Promise.resolve(
        new Response(route.body ?? null, {
          status: route.status ?? 200,
          headers,
        }),
      );
    };

  test("follows redirects only between allowed hosts", async () => {
    const ok = await fetchLogo(
      "https://web.whatsapp.com/favicon.ico",
      respond({
        "https://web.whatsapp.com/favicon.ico": {
          status: 302,
          location: "https://static.whatsapp.net/f.png",
        },
        "https://static.whatsapp.net/f.png": {
          type: "image/png",
          body: png(32),
        },
      }),
      signal,
    );
    expect(ok?.type).toBe("image/png");
    const calls: string[] = [];
    const blocked = await fetchLogo(
      "https://web.whatsapp.com/favicon.ico",
      respond(
        {
          "https://web.whatsapp.com/favicon.ico": {
            status: 302,
            location: "https://example.com/f.png",
          },
        },
        calls,
      ),
      signal,
    );
    expect(blocked).toBeNull();
    expect(calls).toEqual(["https://web.whatsapp.com/favicon.ico"]);
  });

  test("stops reading past the size limit", async () => {
    const logo = await fetchLogo(
      "https://web.whatsapp.com/big.png",
      respond({
        "https://web.whatsapp.com/big.png": {
          type: "image/png",
          body: png(32, LOGO_LIMITS.maxBytes),
        },
      }),
      signal,
    );
    expect(logo).toBeNull();
  });

  test("tries candidates and keeps the sharpest good one", async () => {
    const logo = await fetchBestLogo(
      [
        "https://web.whatsapp.com/img/favicon/1x/favicon.png",
        "https://web.whatsapp.com/img/favicon/2x/favicon.png",
        "https://web.whatsapp.com/favicon.ico",
      ],
      respond({
        "https://web.whatsapp.com/img/favicon/1x/favicon.png": {
          type: "image/png",
          body: png(16),
        },
        "https://web.whatsapp.com/img/favicon/2x/favicon.png": {
          type: "text/html",
          body: encode("<html></html>"),
        },
        "https://web.whatsapp.com/favicon.ico": {
          type: "image/x-icon",
          body: ico([16, 64]),
        },
      }),
      signal,
    );
    expect(logo?.type).toBe("image/x-icon");
    expect(logo?.width).toBe(64);
  });
});

describe("cache", () => {
  let folder = "";
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "wa-logo-"));
  });
  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  test("writes and reads back the last good logo", async () => {
    const cache = createLogoCache(folder);
    expect(await cache.read()).toBeNull();
    const logo = toLogo(png(48), "image/png");
    if (!logo) throw new Error("expected a logo");
    await cache.write(logo.dataUrl);
    expect(await cache.read()).toBe(logo.dataUrl);
    // Replaced whole, with no temp files left behind.
    expect(await readdir(folder)).toEqual([LOGO_FILE]);
  });

  test("ignores corrupt or tampered files and refuses invalid writes", async () => {
    const cache = createLogoCache(folder);
    await writeFile(join(folder, LOGO_FILE), "{not json");
    expect(await cache.read()).toBeNull();
    await writeFile(
      join(folder, LOGO_FILE),
      JSON.stringify({
        dataUrl: "data:image/svg+xml;base64," + btoa("<svg onload=x()>"),
      }),
    );
    expect(await cache.read()).toBeNull();
    await expect(cache.write("javascript:alert(1)")).rejects.toThrow();
    expect(await readFile(join(folder, LOGO_FILE), "utf8")).toContain("svg");
  });
});
