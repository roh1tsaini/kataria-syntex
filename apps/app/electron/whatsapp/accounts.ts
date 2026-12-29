/**
 * Saved WhatsApp accounts for the Desktop WhatsApp tab.
 *
 * Each account is one WhatsApp sign-in kept in its own persistent Electron
 * partition. The primary account is always `default`, whose partition is
 * exactly `persist:whatsapp`. Added accounts get a main-generated UUID and the partition
 * `persist:whatsapp-<uuid>`. Labels are plain names staff choose ("Account 1"
 * by default); nothing is read from WhatsApp itself.
 *
 * Pure validation plus a small file store (Node `fs` only, no Electron), so
 * Bun unit tests cover it with a temporary folder.
 */
import { randomUUID } from "node:crypto";
import { copyFile, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { WHATSAPP_PARTITION } from "./policy";

export const PRIMARY_ACCOUNT_ID = "default";
export const ACCOUNTS_FILE = "whatsapp-accounts.json";
export const MAX_ACCOUNTS = 8;
const ACCOUNT_LABEL_MAX = 40;

export type WhatsAppAccount = {
  id: string;
  label: string;
  /** A removal started but its final registry update has yet to commit. */
  pendingRemoval?: true;
};

export type AccountsFile = {
  version: 1;
  activeAccountId: string;
  accounts: WhatsAppAccount[];
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** `default`, or a lowercase UUID that main generated. */
export function isAccountId(raw: unknown): raw is string {
  return (
    typeof raw === "string" &&
    (raw === PRIMARY_ACCOUNT_ID || UUID_PATTERN.test(raw))
  );
}

/** The partition for a validated account id; null for anything else. */
export function partitionForAccount(id: string): string | null {
  if (id === PRIMARY_ACCOUNT_ID) return WHATSAPP_PARTITION;
  return UUID_PATTERN.test(id) ? `${WHATSAPP_PARTITION}-${id}` : null;
}

/** A trimmed label of 1 to 40 characters with no control characters. */
export function parseAccountLabel(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const label = raw.replace(/\s+/g, " ").trim();
  if (label.length === 0 || label.length > ACCOUNT_LABEL_MAX) return null;
  if (/[\u0000-\u001f\u007f]/.test(label)) return null;
  return label;
}

/** "Account N" with the lowest N not already used as a label. */
export function nextAccountLabel(accounts: readonly WhatsAppAccount[]): string {
  const used = new Set(accounts.map((account) => account.label.toLowerCase()));
  for (let n = 1; ; n++) {
    const label = `Account ${n}`;
    if (!used.has(label.toLowerCase())) return label;
  }
}

export function seedAccounts(): AccountsFile {
  return {
    version: 1,
    activeAccountId: PRIMARY_ACCOUNT_ID,
    accounts: [{ id: PRIMARY_ACCOUNT_ID, label: "Account 1" }],
  };
}

/** Reads a saved registry. Bad entries are dropped; the primary account is
 *  always present and first. Null means the whole file is unusable. */
export function parseAccountsFile(raw: unknown): AccountsFile | null {
  if (
    typeof raw !== "object" ||
    raw === null ||
    !("version" in raw) ||
    raw.version !== 1 ||
    !("accounts" in raw) ||
    !Array.isArray(raw.accounts)
  )
    return null;
  const accounts: WhatsAppAccount[] = [];
  const seen = new Set<string>();
  for (const entry of raw.accounts as unknown[]) {
    if (typeof entry !== "object" || entry === null) continue;
    const id = "id" in entry ? entry.id : undefined;
    const label = parseAccountLabel("label" in entry ? entry.label : undefined);
    if (!isAccountId(id) || !label || seen.has(id)) continue;
    seen.add(id);
    accounts.push(
      id !== PRIMARY_ACCOUNT_ID &&
        "pendingRemoval" in entry &&
        entry.pendingRemoval === true
        ? { id, label, pendingRemoval: true }
        : { id, label },
    );
  }
  const primary = accounts.find(
    (account) => account.id === PRIMARY_ACCOUNT_ID,
  ) ?? { id: PRIMARY_ACCOUNT_ID, label: nextAccountLabel(accounts) };
  const others = accounts
    .filter((account) => account.id !== PRIMARY_ACCOUNT_ID)
    .slice(0, MAX_ACCOUNTS - 1);
  const list = [primary, ...others];
  const active =
    "activeAccountId" in raw &&
    typeof raw.activeAccountId === "string" &&
    list.some((account) => account.id === raw.activeAccountId)
      ? raw.activeAccountId
      : PRIMARY_ACCOUNT_ID;
  return { version: 1, activeAccountId: active, accounts: list };
}

export type AccountStore = {
  /** The current registry; loads from disk on first use. */
  read: () => Promise<AccountsFile>;
  /** Applies a change and saves it. The change returns null to make none. */
  update: (
    change: (current: AccountsFile) => AccountsFile | null,
  ) => Promise<AccountsFile>;
  /** Writes queued so far have reached disk. */
  flush: () => Promise<void>;
};

/** One store per folder. Reads and writes run one at a time, and each save
 *  replaces the file atomically (temporary file in the same folder, then
 *  rename), so a crash never leaves half a file. A corrupt file is kept as a
 *  backup and the primary account stays available; WhatsApp storage itself
 *  is never touched here. */
export function createAccountStore(folder: string): AccountStore {
  const file = join(folder, ACCOUNTS_FILE);
  let current: AccountsFile | null = null;
  let chain: Promise<unknown> = Promise.resolve();

  const run = <T>(task: () => Promise<T>): Promise<T> => {
    const next = chain.then(task, task);
    chain = next.catch(() => undefined);
    return next;
  };

  async function load(): Promise<AccountsFile> {
    if (current) return current;
    let text: string | null = null;
    try {
      text = await readFile(file, "utf8");
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !("code" in error) ||
        error.code !== "ENOENT"
      )
        throw new Error("Could not read the WhatsApp account list.", {
          cause: error,
        });
    }
    let parsed: AccountsFile | null = null;
    if (text !== null) {
      try {
        parsed = parseAccountsFile(JSON.parse(text));
      } catch {
        parsed = null;
      }
      if (!parsed) {
        const backup = join(folder, `${ACCOUNTS_FILE}.corrupt-${randomUUID()}`);
        // Leave the original in place if it cannot be backed up.
        await copyFile(file, backup);
      }
    }
    const next = parsed ?? seedAccounts();
    if (!parsed) await save(next);
    current = next;
    return current;
  }

  async function save(next: AccountsFile): Promise<void> {
    const temp = join(folder, `${ACCOUNTS_FILE}.${randomUUID()}.tmp`);
    try {
      await writeFile(temp, JSON.stringify(next, null, 2), {
        encoding: "utf8",
        mode: 0o600,
        flush: true,
      });
      await rename(temp, file);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw new Error("Could not save the WhatsApp account list.", {
        cause: error,
      });
    }
  }

  return {
    read: () => run(load),
    update: (change) =>
      run(async () => {
        const base = await load();
        const next = change(base);
        if (!next) return base;
        await save(next);
        current = next;
        return next;
      }),
    flush: () => run(async () => undefined),
  };
}

/** Adds an account under the name staff typed, with a fresh UUID; null at the
 *  account limit or without a usable name. */
export function addAccount(
  file: AccountsFile,
  rawLabel: unknown,
  id: string = randomUUID(),
): AccountsFile | null {
  const label = parseAccountLabel(rawLabel);
  if (!label || file.accounts.length >= MAX_ACCOUNTS || !UUID_PATTERN.test(id))
    return null;
  return {
    version: 1,
    activeAccountId: id,
    accounts: [...file.accounts, { id, label }],
  };
}

export function renameAccount(
  file: AccountsFile,
  id: string,
  rawLabel: unknown,
): AccountsFile | null {
  const label = parseAccountLabel(rawLabel);
  if (!label || !file.accounts.some((account) => account.id === id))
    return null;
  return {
    ...file,
    accounts: file.accounts.map((account) =>
      account.id === id ? { ...account, label } : account,
    ),
  };
}

/** Persist the removal intent before clearing the partition. On restart the
 *  account stays available for a removal retry, with its guest disabled. */
export function setAccountRemovalPending(
  file: AccountsFile,
  id: string,
  pending: boolean,
): AccountsFile | null {
  const entry = file.accounts.find((account) => account.id === id);
  if (
    id === PRIMARY_ACCOUNT_ID ||
    !entry ||
    Boolean(entry.pendingRemoval) === pending
  )
    return null;
  const next: WhatsAppAccount = { id, label: entry.label };
  if (pending) next.pendingRemoval = true;
  return {
    ...file,
    accounts: file.accounts.map((account) =>
      account === entry ? next : account,
    ),
  };
}

/** Removes an added account; the primary account can only forget its
 *  sign-in. The primary account becomes active when the active one goes. */
export function removeAccount(
  file: AccountsFile,
  id: string,
): AccountsFile | null {
  if (
    id === PRIMARY_ACCOUNT_ID ||
    !file.accounts.some((account) => account.id === id)
  )
    return null;
  return {
    version: 1,
    activeAccountId:
      file.activeAccountId === id ? PRIMARY_ACCOUNT_ID : file.activeAccountId,
    accounts: file.accounts.filter((account) => account.id !== id),
  };
}

export function selectAccount(
  file: AccountsFile,
  id: string,
): AccountsFile | null {
  if (
    file.activeAccountId === id ||
    !file.accounts.some((account) => account.id === id)
  )
    return null;
  return { ...file, activeAccountId: id };
}
