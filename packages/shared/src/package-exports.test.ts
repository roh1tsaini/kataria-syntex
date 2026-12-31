import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { describe, expect, test } from "bun:test";

/**
 * Keeps the subpath export maps of both shared packages honest. A subpath must
 * point at a real module, must mirror that module's path inside src, must not
 * point at a test, and must still be imported by an app: a renamed or deleted
 * module can otherwise leave a dead or broken subpath that only fails when a
 * page happens to load it.
 */

const here = import.meta.dirname;
if (!here) throw new Error("This test needs import.meta.dirname.");

const REPO_ROOT = resolve(here, "..", "..", "..");

/**
 * Modules reached only through another module of the same package, with why
 * they stay off the export map. Adding a module here is a decision, not an
 * oversight: anything else under src must be a subpath.
 */
const INTERNAL_MODULES: Record<string, string> = {
  "packages/app-core/src/save-guards.ts":
    "save request guards, imported by the save controllers",
  "packages/app-core/src/save-outcome-save.ts":
    "save outcome helpers, imported by the save controllers",
  "packages/shared/src/master-normalize.ts":
    "master name rules, re-exported from the package root",
  "packages/shared/src/phone-countries.ts":
    "country calling codes, read by phone.ts",
};

const PACKAGES = [
  { folder: "packages/shared", name: "@kataria-syntex/shared" },
  { folder: "packages/app-core", name: "@kataria-syntex/app-core" },
] as const;

const SKIP_DIRECTORIES = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  "test-results",
  "playwright-report",
]);

const CODE_FILE = /\.(?:ts|tsx|mts|cts|mjs|cjs|js|jsx)$/;

const readExportMap = (folder: string) =>
  Object.entries(
    (
      JSON.parse(
        readFileSync(join(REPO_ROOT, folder, "package.json"), "utf8"),
      ) as { exports: Record<string, string> }
    ).exports,
  );

/** Every code file under one directory, skipping build output and dependencies. */
function codeFiles(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRECTORIES.has(entry.name)) continue;
      found.push(...codeFiles(join(directory, entry.name)));
      continue;
    }
    if (CODE_FILE.test(entry.name)) found.push(join(directory, entry.name));
  }
  return found;
}

/** Every non-test module directly under src or in one of its folders. */
function sourceModules(folder: string): string[] {
  const source = join(REPO_ROOT, folder, "src");
  const isModule = (name: string) =>
    name.endsWith(".ts") && !name.endsWith(".test.ts");
  const found: string[] = [];
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      for (const nested of readdirSync(join(source, entry.name)))
        if (isModule(nested)) found.push(`${entry.name}/${nested}`);
      continue;
    }
    if (isModule(entry.name)) found.push(entry.name);
  }
  return found.sort();
}

describe("package export maps", () => {
  test("every subpath points at a module of the same name inside src", () => {
    const broken: string[] = [];
    for (const { folder } of PACKAGES) {
      for (const [subpath, target] of readExportMap(folder)) {
        const expected =
          subpath === "." ? "./src/index.ts" : `./src${subpath.slice(1)}.ts`;
        if (target !== expected || !existsSync(join(REPO_ROOT, folder, target)))
          broken.push(`${folder} ${subpath} points at ${target}`);
      }
    }
    expect(broken).toEqual([]);
  });

  test("every module in src is exported or listed as internal", () => {
    const gaps: string[] = [];
    for (const { folder } of PACKAGES) {
      const exported = new Set(
        readExportMap(folder).map(([, target]) =>
          target.replace(/^\.\/src\//, ""),
        ),
      );
      for (const module of sourceModules(folder)) {
        const key = `${folder}/src/${module}`;
        if (key in INTERNAL_MODULES) {
          if (exported.has(module))
            gaps.push(`${key} is internal but exported`);
          continue;
        }
        if (!exported.has(module)) gaps.push(`${key} has no subpath`);
      }
    }
    const stale = Object.keys(INTERNAL_MODULES).filter(
      (key) => !existsSync(join(REPO_ROOT, key)),
    );
    expect([...gaps, ...stale]).toEqual([]);
  });

  test("every subpath has an outside importer", () => {
    const sources = [
      ...codeFiles(join(REPO_ROOT, "apps")),
      ...codeFiles(join(REPO_ROOT, "packages")),
    ].map((file) => ({
      path: relative(REPO_ROOT, file).split(sep).join("/"),
      text: readFileSync(file, "utf8"),
    }));

    const unimported: string[] = [];
    for (const { folder, name } of PACKAGES) {
      for (const [subpath] of readExportMap(folder)) {
        const specifier = subpath === "." ? name : `${name}${subpath.slice(1)}`;
        // The closing quote keeps `shared` from matching `shared/auth`.
        const imported = sources.some(
          (source) =>
            !source.path.startsWith(`${folder}/`) &&
            (source.text.includes(`${specifier}"`) ||
              source.text.includes(`${specifier}'`)),
        );
        if (!imported) unimported.push(specifier);
      }
    }
    expect(unimported).toEqual([]);
  });
});
