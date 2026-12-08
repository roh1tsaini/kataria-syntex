import { registerDataCache } from "@kataria-syntex/app-core/data-caches";
import { readSession } from "@kataria-syntex/app-core/offline/core";

/**
 * Whether a previous session profile is cached, which is the one signal that
 * tells a boot still resolving auth that the workspace shell will mount.
 *
 * `prefetchRoute` runs before `bootstrap()` hydrates the store on a cold boot,
 * so the cached profile — not the store — is what promises a signed-in screen.
 * Only a hit is remembered: a miss is a single storage read, and a guest that
 * signs in during this page load has no cached profile to save the read.
 */
let cachedProfile = false;

export function hasCachedSession(): boolean {
  if (cachedProfile) return true;
  try {
    cachedProfile = readSession() !== null;
  } catch {
    // An unconfigured or unreadable adapter has no cached session.
    cachedProfile = false;
  }
  return cachedProfile;
}

// A remembered hit must not outlive the profile it describes: logout, a 401
// teardown and a fresh sign-in all wipe the account caches, and a guest that
// kept this hint would still promise the authed shell on the next boot.
registerDataCache(() => {
  cachedProfile = false;
});
