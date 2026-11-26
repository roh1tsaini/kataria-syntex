/**
 * WhatsApp's own logo for the WhatsApp work tab (apps/app/spec.md
 * "Desktop: WhatsApp sharing"). Main reads the icon WhatsApp Web declares,
 * fetches it from WhatsApp's static hosts, checks it and hands the renderer
 * a data URL it shows only as an image source, so nothing in the file can
 * run. The last good logo is cached next to the account list so the tab
 * shows it at once on the next start. No Electron import, so Bun unit tests
 * cover it.
 */
import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isWhatsAppIconUrl } from "./policy";

export const LOGO_FILE = "whatsapp-logo.json";

export const LOGO_LIMITS = {
  /** Largest icon file accepted. WhatsApp's favicons are a few kilobytes. */
  maxBytes: 256 * 1024,
  /** Icon addresses tried from one favicon report. */
  maxCandidates: 4,
  maxRedirects: 3,
  timeoutMs: 10_000,
} as const;

export type LogoType =
  "image/svg+xml" | "image/png" | "image/x-icon" | "image/webp";

export type Logo = {
  dataUrl: string;
  type: LogoType;
  /** Pixel width; SVG scales to any size and counts as the widest. */
  width: number;
};

/** Content types a server may declare for an icon. The file's own bytes
 *  decide the type the data URL carries. */
const DECLARED_TYPES = new Set([
  "image/svg+xml",
  "image/png",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "image/ico",
  "image/webp",
]);

/** WhatsApp redraws its favicon with an unread count; those variants are
 *  skipped when their address says so. */
const BADGE_PATTERN = /badge|unread|notif/i;

function urlScore(url: URL): number {
  const path = url.pathname.toLowerCase();
  if (path.endsWith(".svg")) return Number.MAX_SAFE_INTEGER;
  const square = /(\d{2,4})x\1(?!\d)/.exec(path)?.[1];
  const density = /\/([1-4])x\//.exec(path)?.[1];
  const size = square ? Number(square) : density ? Number(density) * 16 : 0;
  // A PNG or WebP usually carries more detail than an ICO of the same size.
  return size * 2 + (/\.(png|webp)$/.test(path) ? 1 : 0);
}

/** The icon addresses worth fetching, best first: SVG, then the largest size
 *  the address names, then page order. Only WhatsApp and Meta https hosts. */
export function rankIconUrls(urls: readonly string[]): string[] {
  const seen = new Set<string>();
  const ranked: { url: string; score: number; index: number }[] = [];
  for (const [index, raw] of urls.entries()) {
    if (seen.has(raw) || !isWhatsAppIconUrl(raw)) continue;
    seen.add(raw);
    const url = new URL(raw);
    if (BADGE_PATTERN.test(url.pathname + url.search)) continue;
    ranked.push({ url: raw, score: urlScore(url), index });
  }
  ranked.sort((a, b) => b.score - a.score || a.index - b.index);
  return ranked.slice(0, LOGO_LIMITS.maxCandidates).map((entry) => entry.url);
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function startsWith(bytes: Uint8Array, magic: readonly number[], at = 0) {
  return magic.every((value, i) => bytes[at + i] === value);
}

function ascii(bytes: Uint8Array, at: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(at, at + length));
}

function decodeText(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** An XML declaration and comments may come before the `<svg>` root; a
 *  DOCTYPE (and with it entity tricks) is not accepted. */
const SVG_ROOT = /^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i;

/** Anything that could run or load content. An image source never runs it,
 *  but such a file is not a plain logo, so it is refused outright. */
const SVG_UNSAFE =
  /<script|<foreignobject|<iframe|<embed|<object|<!entity|<!doctype|\son[a-z]+\s*=|javascript:/i;

/** The image type the bytes themselves show, if it is one the tab accepts. */
export function sniffLogoType(bytes: Uint8Array): LogoType | null {
  if (startsWith(bytes, PNG_MAGIC)) return "image/png";
  if (startsWith(bytes, [0, 0, 1, 0]) && bytes.length >= 22)
    return "image/x-icon";
  if (
    bytes.length >= 16 &&
    ascii(bytes, 0, 4) === "RIFF" &&
    ascii(bytes, 8, 4) === "WEBP"
  )
    return "image/webp";
  const text = decodeText(bytes);
  if (text !== null && SVG_ROOT.test(text.replace(/^﻿/, "")))
    return "image/svg+xml";
  return null;
}

export function isSafeSvg(text: string): boolean {
  return !SVG_UNSAFE.test(text);
}

/** Pixel width from the image header; 0 when it cannot be read. */
export function imageWidth(bytes: Uint8Array, type: LogoType): number {
  switch (type) {
    case "image/svg+xml":
      return Number.MAX_SAFE_INTEGER;
    case "image/png":
      if (bytes.length < 24 || ascii(bytes, 12, 4) !== "IHDR") return 0;
      return (
        (((bytes[16] ?? 0) << 24) |
          ((bytes[17] ?? 0) << 16) |
          ((bytes[18] ?? 0) << 8) |
          (bytes[19] ?? 0)) >>>
        0
      );
    case "image/x-icon": {
      const count = (bytes[4] ?? 0) | ((bytes[5] ?? 0) << 8);
      let widest = 0;
      for (let i = 0; i < count && 6 + 16 * i < bytes.length; i++) {
        const width = bytes[6 + 16 * i] ?? 0;
        // A stored 0 means 256 pixels.
        widest = Math.max(widest, width === 0 ? 256 : width);
      }
      return widest;
    }
    case "image/webp": {
      const chunk = ascii(bytes, 12, 4);
      if (chunk === "VP8X" && bytes.length >= 30)
        return (
          1 +
          ((bytes[24] ?? 0) |
            ((bytes[25] ?? 0) << 8) |
            ((bytes[26] ?? 0) << 16))
        );
      if (chunk === "VP8L" && bytes.length >= 25)
        return 1 + ((bytes[21] ?? 0) | (((bytes[22] ?? 0) & 0x3f) << 8));
      if (chunk === "VP8 " && bytes.length >= 30)
        return ((bytes[26] ?? 0) | ((bytes[27] ?? 0) << 8)) & 0x3fff;
      return 0;
    }
  }
}

function normalizeContentType(raw: string | null): string | null {
  const type = raw?.split(";")[0]?.trim().toLowerCase();
  return type && DECLARED_TYPES.has(type) ? type : null;
}

/** Checks a fetched icon: size, declared and actual type, a readable width
 *  and, for SVG, no script or external content. */
export function toLogo(
  bytes: Uint8Array,
  contentType: string | null,
): Logo | null {
  if (bytes.length === 0 || bytes.length > LOGO_LIMITS.maxBytes) return null;
  if (!normalizeContentType(contentType)) return null;
  const type = sniffLogoType(bytes);
  if (!type) return null;
  if (type === "image/svg+xml") {
    const text = decodeText(bytes);
    if (text === null || !isSafeSvg(text)) return null;
  }
  const width = imageWidth(bytes, type);
  if (width <= 0) return null;
  return {
    dataUrl: `data:${type};base64,${Buffer.from(bytes).toString("base64")}`,
    type,
    width,
  };
}

/** The sharpest logo: SVG first, then the widest image, then page order. */
export function pickBestLogo(logos: readonly Logo[]): Logo | null {
  let best: Logo | null = null;
  for (const logo of logos) if (!best || logo.width > best.width) best = logo;
  return best;
}

const DATA_URL =
  /^data:(image\/(?:svg\+xml|png|x-icon|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

/** Re-checks a stored data URL exactly like a fresh download. */
export function parseLogoDataUrl(value: unknown): Logo | null {
  if (typeof value !== "string") return null;
  if (value.length > 64 + Math.ceil(LOGO_LIMITS.maxBytes / 3) * 4) return null;
  const match = DATA_URL.exec(value);
  const type = match?.[1];
  const body = match?.[2];
  if (!type || !body) return null;
  const logo = toLogo(new Uint8Array(Buffer.from(body, "base64")), type);
  return logo && logo.dataUrl === value ? logo : null;
}

/** `session.fetch` of the account that reported the icon, or a test fake. */
export type LogoFetcher = (url: string, init: RequestInit) => Promise<Response>;

async function readCapped(
  response: Response,
  max: number,
): Promise<Uint8Array | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** Fetches one icon, following at most a few redirects and only between
 *  allowed hosts. */
export async function fetchLogo(
  url: string,
  fetcher: LogoFetcher,
  signal: AbortSignal,
): Promise<Logo | null> {
  let current = url;
  for (let hop = 0; hop <= LOGO_LIMITS.maxRedirects; hop++) {
    if (!isWhatsAppIconUrl(current)) return null;
    const response = await fetcher(current, {
      redirect: "manual",
      credentials: "omit",
      signal,
      headers: {
        Accept: "image/svg+xml,image/png,image/webp,image/x-icon;q=0.9",
      },
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {});
      if (!location) return null;
      try {
        current = new URL(location, current).href;
      } catch {
        return null;
      }
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > LOGO_LIMITS.maxBytes) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    const bytes = await readCapped(response, LOGO_LIMITS.maxBytes);
    return bytes && toLogo(bytes, response.headers.get("content-type"));
  }
  return null;
}

/** Tries the best-ranked icon addresses and keeps the sharpest good one. */
export async function fetchBestLogo(
  favicons: readonly string[],
  fetcher: LogoFetcher,
  signal: AbortSignal,
): Promise<Logo | null> {
  const logos: Logo[] = [];
  for (const url of rankIconUrls(favicons)) {
    if (signal.aborted) break;
    const logo = await fetchLogo(url, fetcher, signal).catch(() => null);
    if (!logo) continue;
    logos.push(logo);
    if (logo.type === "image/svg+xml") break;
  }
  return pickBestLogo(logos);
}

export type LogoCache = {
  /** The saved logo, or null when missing or not a valid logo. */
  read: () => Promise<string | null>;
  write: (dataUrl: string) => Promise<void>;
};

/** One small JSON file in userData, replaced whole (temp file and rename). */
export function createLogoCache(folder: string): LogoCache {
  const file = join(folder, LOGO_FILE);
  return {
    async read() {
      try {
        const saved: unknown = JSON.parse(await readFile(file, "utf8"));
        const dataUrl =
          saved !== null && typeof saved === "object" && "dataUrl" in saved
            ? saved.dataUrl
            : null;
        return parseLogoDataUrl(dataUrl)?.dataUrl ?? null;
      } catch {
        return null;
      }
    },
    async write(dataUrl) {
      if (!parseLogoDataUrl(dataUrl)) throw new Error("invalid_logo");
      const temp = join(folder, `${LOGO_FILE}.${randomUUID()}.tmp`);
      try {
        await writeFile(temp, JSON.stringify({ dataUrl }), { mode: 0o600 });
        await rename(temp, file);
      } catch (error) {
        await rm(temp, { force: true }).catch(() => {});
        throw error;
      }
    },
  };
}
