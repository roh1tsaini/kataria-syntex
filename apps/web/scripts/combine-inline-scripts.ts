/**
 * Combines the contiguous Next.js RSC payload scripts on each exported page
 * into one inline script.
 *
 * Next.js streams the RSC payload as several `self.__next_f.push(...)` script
 * tags per page. Every tag needs its own hash in the CSP, and the per-page
 * payloads differ, so the hash list outgrows Cloudflare's 2000-character
 * `_headers` line limit. Concatenating the adjacent payload scripts keeps the
 * same execution order and leaves one hash per page.
 *
 * Run after `next build` and before `scripts/csp-hashes.ts`; see the build
 * script in package.json.
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const outDir = join(import.meta.dir, "..", "out");
const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const RSC_BODY = /^(?:\(self\.__next_f=|self\.__next_f\.push\()/;

/** Every HTML file under `dir`, sorted for a stable build. */
async function htmlFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".html"))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

type ScriptRun = {
  start: number;
  end: number;
  bodies: string[];
};

/** Joins each contiguous run of RSC payload scripts into one script tag. */
export function combineRscScripts(html: string): {
  html: string;
  combined: number;
} {
  const runs: ScriptRun[] = [];
  let current: ScriptRun | null = null;
  for (const tag of html.matchAll(SCRIPT)) {
    const [full, attributes = "", body = ""] = tag;
    const index = tag.index ?? 0;
    const isRsc = attributes.trim() === "" && RSC_BODY.test(body.trim());
    if (!isRsc) {
      current = null;
      continue;
    }
    if (current && html.slice(current.end, index).trim() === "") {
      current.end = index + full.length;
      current.bodies.push(body.trim());
    } else {
      current = {
        start: index,
        end: index + full.length,
        bodies: [body.trim()],
      };
      runs.push(current);
    }
  }
  let next = html;
  let combined = 0;
  for (const run of [...runs].reverse()) {
    if (run.bodies.length < 2) continue;
    const body = run.bodies
      .map((part) => (part.endsWith(";") ? part : `${part};`))
      .join("\n");
    next =
      next.slice(0, run.start) +
      `<script>${body}</script>` +
      next.slice(run.end);
    combined += run.bodies.length - 1;
  }
  return { html: next, combined };
}

if (import.meta.main) {
  let files = 0;
  let combined = 0;
  for (const file of await htmlFiles(outDir)) {
    const source = await readFile(file, "utf8");
    const result = combineRscScripts(source);
    if (result.combined === 0) continue;
    await writeFile(file, result.html);
    files += 1;
    combined += result.combined;
  }
  if (combined > 0)
    console.log(
      `Combined ${combined} inline RSC scripts across ${files} pages.`,
    );
}
