import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "bun:test";

/**
 * Performance and database rules that no behaviour test and no lint rule
 * catches: per-row Intl work, the eager boot graph, TiDB transaction shape,
 * document-wide `:has()` rescans and the Worker's build settings. The built
 * chunk graph is checked in chunk-graph.contract.test.ts.
 */

const here = import.meta.dirname;
if (!here) throw new Error("This test needs import.meta.dirname.");

const APP_DIR = resolve(here, "..", "..");

const readApp = (...segments: string[]) =>
  readFileSync(resolve(APP_DIR, ...segments), "utf8");

/** Strip JS/TS `//` and `/* *\/` comments while keeping strings intact. */
function stripJsComments(source: string): string {
  let out = "";
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    if (char === '"' || char === "'" || char === "`") {
      let end = index + 1;
      while (end < source.length) {
        if (source[end] === "\\") end += 2;
        else if (source[end] === char) {
          end += 1;
          break;
        } else end += 1;
      }
      out += source.slice(index, end);
      index = end;
      continue;
    }
    if (char === "/" && source[index + 1] === "/") {
      const end = source.indexOf("\n", index);
      index = end < 0 ? source.length : end;
      continue;
    }
    if (char === "/" && source[index + 1] === "*") {
      const end = source.indexOf("*/", index + 2);
      index = end < 0 ? source.length : end + 2;
      continue;
    }
    out += char;
    index += 1;
  }
  return out;
}

/** Index just past the brace that balances the one at `open`. */
function endOfBlock(source: string, open: number): number {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    else if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return source.length;
}

/** One top-level function, from its signature to its closing brace. */
function functionSource(source: string, anchor: string): string {
  const start = source.indexOf(anchor);
  if (start < 0) return "";
  return source.slice(start, source.indexOf("\n}\n", start) + 2);
}

/** Every non-test source under `dir` matching `pattern`, comments stripped. */
function appSources(
  dir: string,
  pattern = /\.tsx?$/,
): Array<{ file: string; source: string }> {
  const sources: Array<{ file: string; source: string }> = [];
  const visit = (relative: string) => {
    for (const entry of readdirSync(resolve(APP_DIR, relative), {
      withFileTypes: true,
    })) {
      const next = `${relative}/${entry.name}`;
      if (entry.isDirectory()) visit(next);
      else if (pattern.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
        sources.push({ file: next, source: stripJsComments(readApp(next)) });
    }
  };
  visit(dir);
  return sources;
}

/** Exported `list*`, `read*` and `get*` functions, each with its own text. */
function exportedReaders(source: string): string[] {
  const starts = [...source.matchAll(/export (?:async )?function [\w$]+/g)];
  const readers: string[] = [];
  for (const [index, match] of starts.entries()) {
    if (
      !/^export (?:async )?function (?:list|read|get)[A-Z0-9_]/.test(match[0])
    )
      continue;
    readers.push(source.slice(match.index, starts[index + 1]?.index));
  }
  return readers;
}

test("eager boot modules import @kataria-syntex/shared subpaths only and keep heavy queries lazy", () => {
  const barrelImport = /["']@kataria-syntex\/shared["']/;
  for (const file of [
    "src/main/ui/components/page-skeletons.tsx",
    "src/main/ui/components/brand.tsx",
    "src/main/ui/lib/cn.ts",
    "src/main/ui/App.tsx",
  ]) {
    const clean = stripJsComments(readApp(file));
    expect(
      clean,
      `${file} must use @kataria-syntex/shared/* subpaths instead of the root barrel`,
    ).not.toMatch(barrelImport);
  }

  const appSource = stripJsComments(readApp("src/main/ui/App.tsx"));
  expect(appSource).not.toMatch(
    /^\s*import\s+[^;]*["']@\/lib\/(?:master-register-queries)["']/m,
  );
  expect(appSource).toContain('import("@/lib/orders-queries")');
  expect(appSource).toContain('import("@/lib/master-register-queries")');
});

// An Intl formatter built inside a function is rebuilt for every row painted.
// `once` (packages/shared/src/once.ts) builds it on first use and keeps it.
test("Intl formatters are built once, at module scope", () => {
  const packages = [
    "../../packages/shared/src",
    "../../packages/app-core/src",
  ].flatMap((dir) => appSources(dir));
  let formatters = 0;
  for (const { file, source } of [...packages, ...appSources("src/main")]) {
    for (const match of source.matchAll(/new Intl\./g)) {
      formatters += 1;
      expect(
        source.slice(0, match.index),
        `${file} builds an Intl formatter outside a module constant`,
      ).toMatch(
        /(?:^|\n)(?:export )?const [\w$]+(?:: [^=]+)? =\s*(?:once\(\s*\(\) =>\s*)?$/,
      );
    }
  }
  expect(formatters).toBeGreaterThan(0);

  // Lint bans locale calls in the app; the shared packages render rows too.
  for (const { file, source } of packages) {
    expect(source, `${file} formats per call`).not.toMatch(
      /\.toLocale(?:DateString|TimeString|String|LowerCase)\(/,
    );
  }
});

test("TiDB reads open no transaction and transaction bodies stay sequential", () => {
  for (const { file, source } of appSources("src/server/modules")) {
    for (const reader of exportedReaders(source)) {
      expect(reader, `${file} opens a read-only transaction`).not.toContain(
        ".transaction(",
      );
    }
  }

  // A TiDB HTTP transaction rejects overlapping statements.
  const blockTransaction =
    /\.transaction\(\s*(?:async\s+)?\(?\s*[\w$]+\s*\)?\s*=>\s*\{/g;
  for (const { file, source } of appSources("src/server")) {
    for (const match of source.matchAll(blockTransaction)) {
      const open = match.index + match[0].length - 1;
      const body = source.slice(open, endOfBlock(source, open));
      expect(
        body,
        `${file} must await every query inside its transaction`,
      ).not.toContain("Promise.all(");
    }
  }
});

test("order hydration and user locking stay safe inside a transaction", () => {
  const orders = stripJsComments(readApp("src/server/modules/orders.ts"));
  const sequential = functionSource(
    orders,
    "export async function hydrateOrders(",
  );
  expect(sequential).toContain("db: Db,");
  expect(sequential).not.toContain("Promise.all(");

  // One locking read in ascending order: per-user locks can deadlock.
  const authority = stripJsComments(readApp("src/server/auth/authority.ts"));
  const lockUsers = functionSource(
    authority,
    "export async function lockUsers(",
  );
  expect(lockUsers).toContain("inArray(users.id, ids)");
  expect(lockUsers).toContain('.for("update")');
});

// A root `:has()` re-checks the whole document on every DOM change, which
// stalls long registers.
test("no stylesheet scans the document root with body:has() or :root:has()", () => {
  const sheets = appSources("src/main", /\.css$/);
  expect(sheets.length).toBeGreaterThan(0);
  expect(
    sheets.flatMap(({ file, source }) =>
      (source.match(/(?:^|[\s,>+~}])(?:body|:root):has\(/gm) ?? []).map(
        () => file,
      ),
    ),
  ).toEqual([]);
});

test("the Worker bundle stays minified, without Node compatibility", () => {
  const wrangler = readApp("wrangler.jsonc");
  expect(wrangler).toContain('"minify": true');
  expect(wrangler).toContain('"keep_names": false');
  expect(wrangler).not.toContain("nodejs_compat");
});
