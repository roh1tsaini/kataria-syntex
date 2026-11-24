/**
 * Restores the file names Next uses for static-export prefetch payloads.
 *
 * The export writes one payload per segment as
 * `<page>/__next.<group>.<segment>.__PAGE__.txt`. Windows builds build that
 * name from a backslash path, so the payloads land in directories instead
 * (`<page>/__next.<group>/<segment>/__PAGE__.txt`) and the router's prefetch
 * requests miss with a 404. This moves them into the flat names the client
 * asks for, which makes a Windows export match a Linux one. A flat export is
 * left untouched.
 *
 * Run after `next build`; see the build script in package.json.
 */
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

const outDir = join(import.meta.dir, "..", "out");
const SEGMENT_PREFIX = "__next.";

/** Every file under `dir` with its path relative to it. */
async function collectFiles(
  dir: string,
  relative = "",
): Promise<[string, string][]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: [string, string][] = [];
  for (const entry of entries) {
    const next = join(relative, entry.name);
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await collectFiles(path, next)));
    else files.push([path, next]);
  }
  return files;
}

/** Flattens every `__next.*` directory in this tree. */
async function flatten(dir: string): Promise<number> {
  const entries = await readdir(dir, { withFileTypes: true });
  let moved = 0;
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (!entry.isDirectory()) continue;
    if (!entry.name.startsWith(SEGMENT_PREFIX)) {
      moved += await flatten(path);
      continue;
    }
    for (const [source, relative] of await collectFiles(path)) {
      const target = join(
        dir,
        `${entry.name}.${relative.split(/[\\/]/).join(".")}`,
      );
      await mkdir(dirname(target), { recursive: true });
      await rename(source, target);
      moved += 1;
    }
    await rm(path, { recursive: true, force: true });
  }
  return moved;
}

if (existsSync(outDir)) {
  const moved = await flatten(outDir);
  if (moved > 0) console.log(`Flattened ${moved} prefetch payloads in out/.`);
}
