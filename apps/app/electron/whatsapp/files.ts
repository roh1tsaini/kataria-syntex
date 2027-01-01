/**
 * Share files: what the renderer may ask for, what the main process writes,
 * and how those files are cleaned up. Pure Node only (no Electron import) so
 * Bun unit tests cover every rule here.
 *
 * The renderer never hands over a path. It sends finished PDFs (kind + title +
 * bytes); the main process writes each one into a private per-share folder
 * under the OS temp area.
 */
import { rmSync } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { randomBytes } from "node:crypto";
import { safeFileStem } from "@kataria-syntex/shared/file-name";
import { isPdfBytes, isPdfTitle } from "../pdf-file";

/** Allowlisted file kinds. Adding a kind is one entry here plus its own
 *  check of the bytes in `parseShareRequest`. */
const SHARE_FILE_TYPES = {
  pdf: { extension: ".pdf", mimeType: "application/pdf", label: "PDF" },
} as const;

export type ShareFileKind = keyof typeof SHARE_FILE_TYPES;

export const SHARE_LIMITS = {
  /** Files in one share. */
  maxFiles: 10,
} as const;

/** Minutes a file stays on disk after WhatsApp accepted it: WhatsApp may still
 *  read it while the upload runs after Send. */
export const ATTACHED_FILE_TTL_MS = 10 * 60 * 1000;

const SHARE_ROOT_NAME = "threads-share";

export type ShareDocument = {
  kind: ShareFileKind;
  /** File name stem, for example "Challan JW1-12". */
  title: string;
  bytes: Uint8Array<ArrayBuffer>;
};

export function isShareFileKind(value: unknown): value is ShareFileKind {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(SHARE_FILE_TYPES, value)
  );
}

/** Validates the renderer payload. Returns null for anything off-contract. */
export function parseShareRequest(raw: unknown): ShareDocument[] | null {
  if (raw === null || typeof raw !== "object") return null;
  const documents = (raw as { documents?: unknown }).documents;
  if (!Array.isArray(documents)) return null;
  if (documents.length === 0 || documents.length > SHARE_LIMITS.maxFiles)
    return null;
  const parsed: ShareDocument[] = [];
  for (const entry of documents as unknown[]) {
    if (entry === null || typeof entry !== "object") return null;
    const { kind, title, bytes } = entry as Record<string, unknown>;
    if (!isShareFileKind(kind) || !isPdfTitle(title) || !isPdfBytes(bytes))
      return null;
    parsed.push({ kind, title, bytes });
  }
  return parsed;
}

/** File names for one share: sanitized, with the kind's extension, and made
 *  unique case-insensitively ("Challan JW1-1 (2).pdf"). */
export function shareFileNames(documents: readonly ShareDocument[]): string[] {
  const used = new Set<string>();
  return documents.map(({ kind, title }) => {
    const stem = safeFileStem(title);
    const extension = SHARE_FILE_TYPES[kind].extension;
    let name = stem + extension;
    for (let n = 2; used.has(name.toLowerCase()); n++)
      name = `${stem} (${n})${extension}`;
    used.add(name.toLowerCase());
    return name;
  });
}

/** Root that holds one folder per share. */
export function shareRoot(tempDir: string): string {
  return join(tempDir, SHARE_ROOT_NAME);
}

/** Creates a fresh private folder for one share. */
export async function createShareFolder(root: string): Promise<string> {
  const folder = join(
    root,
    `share-${Date.now()}-${randomBytes(6).toString("hex")}`,
  );
  await mkdir(folder, { recursive: true, mode: 0o700 });
  return folder;
}

/** True only for a share folder directly inside `root`, so cleanup can never
 *  delete anything else. */
export function isShareFolder(root: string, folder: string): boolean {
  const base = resolve(root);
  const target = resolve(folder);
  if (!target.startsWith(base + sep)) return false;
  const rest = target.slice(base.length + 1);
  return /^share-\d+-[0-9a-f]+$/.test(rest);
}

/** Deletes one share folder. Best effort: a locked file must not break the
 *  caller; the next start sweeps it. */
export async function removeShareFolder(
  root: string,
  folder: string,
): Promise<void> {
  if (!isShareFolder(root, folder)) return;
  await rm(folder, { recursive: true, force: true }).catch(() => {});
}

/** Synchronous delete for app quit, when async work may not finish. */
export function removeShareFolderSync(root: string, folder: string): void {
  if (!isShareFolder(root, folder)) return;
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch {
    // The next start sweeps anything left behind.
  }
}

/** Removes every share folder left from an earlier run. Only called at
 *  startup, when the single-instance lock guarantees none is in use. */
export async function sweepShareRoot(root: string): Promise<number> {
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of entries) {
    const folder = join(root, name);
    if (!isShareFolder(root, folder)) continue;
    await rm(folder, { recursive: true, force: true }).then(
      () => removed++,
      () => {},
    );
  }
  return removed;
}
