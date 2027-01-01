/**
 * The session token, encrypted by the operating system's keychain in one file
 * in userData. One in-memory copy is authoritative for this process: the
 * decrypt is too slow to run per API call, and the single-instance lock
 * guarantees no other process changes the file behind it.
 */
import { app, safeStorage } from "electron";
import { readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { replaceFile } from "./state";

const file = () => join(app.getPath("userData"), "session.token");

/** Undefined until the file has been read or written once. */
let token: string | null | undefined;

/** The read in flight while the first caller waits. Startup fires several API
 *  calls at once; they share one disk read and one decrypt. */
let reading: Promise<string | null> | null = null;

/** Counts writes, so a read that began before one can never replace the value
 *  that write set. */
let version = 0;

export function readToken(): Promise<string | null> {
  if (token !== undefined) return Promise.resolve(token);
  reading ??= loadToken().finally(() => {
    reading = null;
  });
  return reading;
}

async function loadToken(): Promise<string | null> {
  const started = version;
  let value: string | null = null;
  try {
    const raw = await readFile(file(), "utf8");
    if (await safeStorage.isAsyncEncryptionAvailable()) {
      const stored = Buffer.from(raw, "base64");
      value = (await safeStorage.decryptStringAsync(stored)).result || null;
    } else if (!app.isPackaged) {
      // No keychain: a development convenience, never in a packaged build.
      value = raw || null;
    }
  } catch {
    // No file, or one this computer cannot decrypt: signed out.
  }
  if (started === version) token = value;
  return token ?? null;
}

/** Writes land one at a time; a failed one must not poison the queue. */
let writes: Promise<void> = Promise.resolve();

export function writeToken(next: string | null): Promise<void> {
  // The version moves at call time, not when the queued write runs: a read in
  // flight must lose to this write from the moment it starts.
  const mine = ++version;
  const queued = writes.then(async () => {
    if (!next) {
      if (mine === version) token = null;
      await unlink(file()).catch(() => {});
      return;
    }
    let payload = next;
    if (await safeStorage.isAsyncEncryptionAvailable())
      payload = (await safeStorage.encryptStringAsync(next)).toString("base64");
    else if (app.isPackaged)
      throw new Error("safeStorage unavailable in packaged build");
    // A credential never exists world-readable, even briefly.
    await replaceFile(file(), payload, 0o600);
    if (mine === version) token = next;
  });
  writes = queued.catch(() => {});
  return queued;
}
