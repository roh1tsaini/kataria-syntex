/**
 * Offline core: the local session profile cache.
 *
 * Restores the last session profile from adapter storage on an offline restart.
 */

import { core } from "../adapter";
import { parseAuthUser, type AuthUser } from "@kataria-syntex/shared/auth-core";

const K_SESSION = "offline.session.v1";

/** Parse a stored value only when it matches the expected shape, so corrupt
 * JSON drops to null instead of poisoning callers. */
function readJson<T>(key: string, guard: (v: unknown) => v is T): T | null {
  try {
    const raw = core().storage.get(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return guard(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

type SessionCache = {
  user: AuthUser;
};

export function cacheSession(session: SessionCache): void {
  try {
    core().storage.set(K_SESSION, JSON.stringify(session));
  } catch {
    // ignore
  }
}

const isSessionCache = (v: unknown): v is SessionCache =>
  isObject(v) && parseAuthUser(v.user) !== null;

export function readSession(): SessionCache | null {
  return readJson(K_SESSION, isSessionCache);
}

export function clearSessionCache(): void {
  try {
    core().storage.delete(K_SESSION);
  } catch {
    // ignore
  }
}
