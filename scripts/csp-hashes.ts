/**
 * Post-build step: lists every inline `<script>` a static export wrote and pins
 * each one by its SHA-256 hash in the `script-src` directive of `out/_headers`.
 * Next.js writes its hydration bootstrap inline, so this is how the policy stays
 * free of `'unsafe-inline'` for scripts.
 *
 * Both Next apps run this after `next build` and pass their own export
 * directory. The build fails when the export holds something a hash cannot
 * allow (inline event handlers, `javascript:` URLs) or the policy no longer
 * fits one `_headers` line.
 *
 * Usage: bun scripts/csp-hashes.ts --out <export-directory> [--require-hashes]
 *
 * `--require-hashes` fails a build whose export holds no inline script. The
 * website asks for it because a policy with no hash there would block its
 * hydration; the document viewer accepts the export as it is.
 */
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fail } from "./ci/script-utils";

/** Cloudflare's per-line limit for `_headers`, header name included. */
export const HEADERS_LINE_LIMIT = 2000;

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const SRC_ATTRIBUTE = /(?:^|\s)src\s*=/i;
const TYPE_ATTRIBUTE = /(?:^|\s)type\s*=\s*["']?([^"'\s>]+)/i;
/** Script types a browser runs; anything else is a data block CSP ignores. */
const RUNNABLE_TYPES = new Set([
  "",
  "module",
  "text/javascript",
  "application/javascript",
]);
const EVENT_HANDLER = /<[a-z][^>]*\son[a-z]+\s*=/i;
const JAVASCRIPT_URL =
  /\s(?:href|src|action|formaction)\s*=\s*["']?\s*javascript:/i;
/** A source a previous run of this script added, kept out of the rebuilt list. */
const HASH_SOURCE = /^'sha256-/;
const UNHASHABLE_SOURCE = "'unsafe-inline'";

export function scriptHash(source: string): string {
  return `'sha256-${createHash("sha256").update(source, "utf8").digest("base64")}'`;
}

/** Hashes of the inline scripts the browser would run, in document order. */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const [, attributes = "", body = ""] of html.matchAll(SCRIPT)) {
    if (SRC_ATTRIBUTE.test(attributes)) continue;
    const type = TYPE_ATTRIBUTE.exec(attributes)?.[1]?.toLowerCase() ?? "";
    if (!RUNNABLE_TYPES.has(type)) continue;
    hashes.push(scriptHash(body));
  }
  return hashes;
}

/** Script that a hash cannot allow without `'unsafe-hashes'` or `'unsafe-inline'`. */
export function unhashableScript(html: string): string | null {
  if (EVENT_HANDLER.test(html)) return "an inline event handler";
  if (JAVASCRIPT_URL.test(html)) return "a javascript: URL";
  return null;
}

/**
 * Replaces the `script-src` directive on every policy line with `'self'`, the
 * other sources the policy already trusts (the website's Turnstile API) and the
 * hashes, so rerunning never stacks a second copy of either.
 */
export function withScriptHashes(headers: string, hashes: string[]): string {
  let found = false;
  const next = headers
    .split("\n")
    .map((line) => {
      if (!/^\s*Content-Security-Policy:/i.test(line)) return line;
      const directive = /script-src([^;]*)/i.exec(line);
      if (!directive)
        throw new Error("The Content-Security-Policy has no script-src");
      found = true;
      const sources = (directive[1] ?? "")
        .trim()
        .split(/\s+/)
        .filter(
          (source) =>
            source &&
            source !== UNHASHABLE_SOURCE &&
            !HASH_SOURCE.test(source) &&
            source !== "'self'",
        );
      return line.replace(
        /script-src[^;]*/i,
        ["script-src 'self'", ...sources, ...hashes].join(" "),
      );
    })
    .join("\n");
  if (!found) throw new Error("_headers has no Content-Security-Policy line");
  return next;
}

export async function htmlFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".html"))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

/** Every distinct inline script hash across the export, sorted so builds diff cleanly. */
export async function exportScriptHashes(outDirectory: string) {
  const hashes = new Set<string>();
  for (const file of await htmlFiles(outDirectory)) {
    const html = await readFile(file, "utf8");
    const problem = unhashableScript(html);
    if (problem) throw new Error(`${file} contains ${problem}`);
    for (const hash of inlineScriptHashes(html)) hashes.add(hash);
  }
  return [...hashes].sort();
}

export type PinOptions = {
  /** Export directory holding `_headers` and the generated pages. */
  out: string;
  /** Fail when the export holds no inline script instead of pinning none. */
  requireHashes?: boolean;
};

/** Pins the export's inline scripts in its `_headers` and returns the hashes. */
export async function pinScriptHashes(options: PinOptions): Promise<string[]> {
  const headersPath = join(options.out, "_headers");
  const hashes = await exportScriptHashes(options.out);
  if (options.requireHashes === true && hashes.length === 0)
    throw new Error(
      `No inline script found in ${options.out}; the CSP would break`,
    );
  const headers = withScriptHashes(await readFile(headersPath, "utf8"), hashes);
  for (const line of headers.split("\n"))
    if (line.length > HEADERS_LINE_LIMIT)
      throw new Error(
        `A _headers line is ${line.length} characters; Cloudflare allows ${HEADERS_LINE_LIMIT}`,
      );
  await writeFile(headersPath, headers);
  console.log(`CSP: pinned ${hashes.length} inline script hashes`);
  return hashes;
}

/** Value after `name` on the command line. */
function option(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--"))
    fail(`${name} needs a directory`);
  return value;
}

async function main(argv: string[]): Promise<void> {
  const out = option(argv, "--out");
  if (out === undefined) {
    fail(
      "Usage: bun scripts/csp-hashes.ts --out <export-directory> [--require-hashes]",
    );
  }
  await pinScriptHashes({
    out: resolve(out),
    requireHashes: argv.includes("--require-hashes"),
  });
}

if (import.meta.main) await main(process.argv.slice(2));
