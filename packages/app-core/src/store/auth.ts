import { create } from "zustand";
import { api, ApiError, setAuthHandlers } from "../api";
import { ACCESS_AREAS, type StaffAccess } from "@kataria-syntex/shared/access";
import { parseAuthUser, type AuthUser } from "@kataria-syntex/shared/auth-core";
import type {
  AuthConfig,
  AuthSessionPayload,
  LoginChallenge,
  LoginClaimRequest,
  LoginStartRequest,
  LoginStartResult,
  QrApproveOutcome,
  QrApproveRequest,
  QrClaimResult,
  QrLoginStartRequest,
  QrLoginStartResult,
  QrLoginStatusRequest,
} from "@kataria-syntex/shared/auth";
import type {
  QrLoginInfo,
  QrLoginInfoQuery,
} from "@kataria-syntex/shared/devices";
import { core } from "../adapter";
import { cacheSession, clearSessionCache, readSession } from "../offline/core";
import { invalidateDataCaches } from "../data-caches";

export type Device = {
  id: string;
  label: string;
  platform: string;
  userAgent: string | null;
  lastSeenAt: string;
  isCurrent: boolean;
};

type MePayload = {
  user: AuthUser;
};

type SessionPayload = AuthSessionPayload;

type AuthState = {
  status: "loading" | "guest" | "authed";
  user: AuthUser | null;
  devices: Device[];
  /**
   * Why a signed-in session ended without a sign-out: `"expired"` after the
   * server answered a definite 401, otherwise null. A cold visit, a sign-out
   * and a fresh sign-in all leave it null, so the sign-in page can tell "your
   * session ended" apart from "you were never signed in". It lives in the
   * store, not a URL parameter, because a bookmarked or shared `?reason=` link
   * would claim an expiry that never happened.
   */
  endedReason: "expired" | null;
  bootstrap: () => Promise<void>;
  /** Foreground re-check of the session, skipped when one just succeeded. */
  reconcileForeground: () => Promise<void>;
  loadAuthConfig: () => Promise<AuthConfig>;
  /**
   * Unified code login. `startLogin` sends the identifier and returns a
   * challenge whose `claimSecret` never leaves the device; `claimLogin`
   * exchanges the 8-character code for a session. The start response is identical
   * for known and unknown identifiers, so these methods reveal neither
   * existence nor account details.
   */
  startLogin: (input: LoginStartRequest) => Promise<LoginChallenge>;
  claimLogin: (challenge: LoginChallenge, code: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshDevices: () => Promise<void>;
  deleteDevice: (id: string) => Promise<void>;
  /**
   * Self-only QR login. `startQrLogin` returns the 16-character code, claim
   * secret and QR payload; `pollQrLogin` waits for approval and applies the
   * session on success. The approving session confirms the last 4 characters
   * of the code shown on the waiting device.
   */
  startQrLogin: (input?: QrLoginStartRequest) => Promise<QrLoginStartResult>;
  /** Approve-screen lookup by request id (the QR URL carries it) or full code. */
  getQrLoginInfo: (query: QrLoginInfoQuery) => Promise<QrLoginInfo>;
  /**
   * Approve your own QR request by id plus code suffix, or by the full code.
   * The approver is always the signed-in session.
   */
  approveQrLogin: (request: QrApproveRequest) => Promise<QrApproveOutcome>;
  pollQrLogin: (request: QrLoginStatusRequest) => Promise<QrClaimResult>;
};

type SetAuthState = (
  partial: Partial<AuthState> | ((state: AuthState) => Partial<AuthState>),
) => void;

/**
 * The server accepted the session but this build cannot read the profile: the
 * app is out of date. It is never a 401, which would sign the person out.
 */
function unreadableProfile(): ApiError {
  return new ApiError(426, "update_required");
}

async function applySession(
  set: SetAuthState,
  payload: SessionPayload,
): Promise<void> {
  // Validate the payload before touching a generation: a rejected session must
  // leave an in-flight bootstrap() free to finish, or the store stays
  // "loading" with nothing left to reconcile it.
  const user = parseAuthUser(payload.user);
  const { token } = payload;
  if (!user) throw unreadableProfile();
  if (!/^[A-Za-z0-9_-]{43}$/.test(token))
    throw new ApiError(401, "unauthorized");
  // A fresh login supersedes any in-flight bootstrap reconciliation.
  const generation = ++bootstrapGeneration;
  ++sessionGeneration;
  await persistToken(token);
  if (generation !== bootstrapGeneration) return;
  invalidateDataCaches();
  set({
    status: "authed",
    user,
    devices: [],
    endedReason: null,
  });
  cacheSession({ user });
}

let bootstrapGeneration = 0;
let bootstrapFlight: { generation: number; promise: Promise<void> } | null =
  null;
// Own-device reads survive a profile refresh, but never a session change.
let sessionGeneration = 0;
let tokenWrite: Promise<void> = Promise.resolve();
function persistToken(token: string | null): Promise<void> {
  const adapter = core();
  const next = tokenWrite
    .catch(() => undefined)
    .then(() => adapter.writeToken(token));
  tokenWrite = next;
  return next;
}

/**
 * The sign-out that is running, if any. A second tap joins it instead of racing
 * it, and `reconcileForeground()` reads it to stop re-checking a session that is
 * already being dropped.
 */
let logoutFlight: Promise<void> | null = null;

async function signOut(set: SetAuthState): Promise<void> {
  // Drop the session before the request leaves, so nothing that starts while
  // the server call is in flight can reconcile a session that is already gone.
  ++bootstrapGeneration;
  ++sessionGeneration;
  try {
    await api("/auth/logout", { method: "POST" });
  } catch {
    // Server unreachable, so local teardown below must always win, otherwise
    // the user is stuck "logged in" on a dead session.
  } finally {
    try {
      await persistToken(null);
    } finally {
      // Nothing that started before or during this sign-out may commit now:
      // both generations move past every in-flight request before guest lands,
      // so a late /auth/me can neither restore the session nor rewrite its
      // cache.
      ++bootstrapGeneration;
      ++sessionGeneration;
      bootstrapFlight = null;
      clearSessionCache();
      invalidateDataCaches();
      set({ status: "guest", user: null, devices: [], endedReason: null });
    }
  }
}

function sameProfile(previous: AuthUser, next: AuthUser): boolean {
  return (
    previous.id === next.id &&
    previous.name === next.name &&
    previous.phone === next.phone &&
    previous.email === next.email &&
    previous.role === next.role &&
    sameAccess(previous.access, next.access) &&
    previous.status === next.status &&
    previous.authVersion === next.authVersion
  );
}

function sameAccess(previous: StaffAccess, next: StaffAccess): boolean {
  return (
    previous.delete === next.delete &&
    ACCESS_AREAS.every((area) => previous[area] === next[area])
  );
}

async function reconcileSession(generation: number): Promise<void> {
  try {
    const me = await api<MePayload>("/auth/me", {});
    if (generation !== bootstrapGeneration) return;
    const user = parseAuthUser(me.user);
    if (!user) throw unreadableProfile();
    const previous = useAuth.getState().user;
    if (previous && sameProfile(previous, user)) return;
    // A role or access change wipes the rows too: what was read under the old
    // access must not stay on screen. The version alone is not enough, since
    // `authChanged` has already moved it before this answer lands.
    if (
      previous &&
      (previous.id !== user.id ||
        previous.status !== user.status ||
        previous.authVersion !== user.authVersion ||
        previous.role !== user.role ||
        !sameAccess(previous.access, user.access))
    ) {
      invalidateDataCaches();
    }
    useAuth.setState({ status: "authed", user, endedReason: null });
    cacheSession({ user });
  } catch (err) {
    if (generation !== bootstrapGeneration) return;
    if (err instanceof ApiError && err.status === 401) {
      ++sessionGeneration;
      clearSessionCache();
      invalidateDataCaches();
      // A cached profile that the server has now rejected is a session that
      // ended under the user; a cold visit has no profile and stays a plain
      // signed-out visit.
      const ended = useAuth.getState().user !== null;
      useAuth.setState({
        status: "guest",
        user: null,
        devices: [],
        endedReason: ended ? "expired" : null,
      });
      await persistToken(null).catch(() => {});
    } else if (!useAuth.getState().user) {
      // Only a definite 401 rejects an existing session.
      useAuth.setState({ status: "guest" });
    }
  }
}

export const useAuth = create<AuthState>()((set, get) => ({
  // No storage reads at module scope: stores evaluate before the shell's
  // configureCore() runs (ES import hoisting). bootstrap() hydrates the
  // cached session before touching the network.
  status: "loading",
  user: null,
  devices: [],
  endedReason: null,

  startLogin: async (input) => {
    const result = await api<LoginStartResult>("/auth/login/start", {
      method: "POST",
      body: input,
    });
    // The claim secret never leaves the device; the challenge carries it back
    // so claimLogin can present it without the caller persisting it separately.
    return { ...result, claimSecret: input.claimSecret };
  },

  claimLogin: async (challenge, code) => {
    const body: LoginClaimRequest = {
      requestId: challenge.requestId,
      claimSecret: challenge.claimSecret,
      code,
      ticket: challenge.ticket,
    };
    const result = await api<AuthSessionPayload>("/auth/login/claim", {
      method: "POST",
      body,
    });
    await applySession(set, result);
  },

  bootstrap: () => {
    if (bootstrapFlight?.generation === bootstrapGeneration)
      return bootstrapFlight.promise;
    const generation = ++bootstrapGeneration;
    const promise = reconcileSession(generation).finally(() => {
      if (bootstrapFlight?.generation === generation) bootstrapFlight = null;
    });
    bootstrapFlight = { generation, promise };
    // Hydrate before the first render. Foreground refreshes already have an
    // in-memory profile and can keep it until the server confirms a change.
    if (!get().user) {
      const cached = readSession();
      if (cached) set({ status: "authed", user: cached.user });
    }
    return promise;
  },

  reconcileForeground: async () => {
    // Coming back to the tab is the moment a revoked session or a changed
    // account should surface, so every return re-checks: bootstrap()
    // performs that check, shares its in-flight call, and keeps the
    // in-memory profile when the server cannot answer. Reusing a check from
    // a moment ago would leave a change made since the last answer
    // undiscovered until some later return.
    //
    // A sign-out owns the session from its first line, while `status` is still
    // "authed" until it finishes: re-checking here would ask the server to
    // confirm a session the user is already leaving.
    if (logoutFlight) return;
    if (get().status !== "authed") return;
    await get().bootstrap();
  },

  loadAuthConfig: () => api<AuthConfig>("/auth/config"),

  logout: () => {
    // A repeated tap joins the flight in progress: the generation bumps and the
    // keychain clear must happen once, and a second run would finish teardown
    // for a session it never owned.
    if (logoutFlight) return logoutFlight;
    const run = signOut(set);
    const settle = () => {
      if (logoutFlight === run) logoutFlight = null;
    };
    logoutFlight = run;
    void run.then(settle, settle);
    return run;
  },

  refreshDevices: async () => {
    const generation = sessionGeneration;
    const userId = get().user?.id;
    if (get().status !== "authed" || !userId) return;
    const res = await api<{ devices: Device[] }>("/auth/devices", {});
    const state = get();
    if (
      generation !== sessionGeneration ||
      state.status !== "authed" ||
      state.user?.id !== userId
    )
      return;
    set({ devices: res.devices });
  },

  deleteDevice: async (id) => {
    const result = await api<{ revokedCurrent: boolean }>(
      `/auth/devices/${id}`,
      {
        method: "DELETE",
      },
    );
    if (result.revokedCurrent) {
      await get().logout();
      return;
    }
    await get().refreshDevices();
  },

  startQrLogin: async (input = {}) => {
    return api<QrLoginStartResult>("/auth/qr/start", {
      method: "POST",
      body: input,
    });
  },

  getQrLoginInfo: (query) => {
    const params = new URLSearchParams();
    if ("id" in query) params.set("id", query.id);
    else params.set("code", query.code);
    return api<QrLoginInfo>(`/auth/qr/info?${params.toString()}`, {});
  },

  approveQrLogin: (request) => {
    return api<QrApproveOutcome>("/auth/qr/approve", {
      method: "POST",
      body: request,
    });
  },

  pollQrLogin: async (request) => {
    // POST: claiming a session is a state change; GET only reads status
    // (login-CSRF hardening). The claim secret rides in the body, never the
    // query string, so it stays out of platform logs and proxy traces.
    const res = await api<QrClaimResult>("/auth/qr/status", {
      method: "POST",
      body: {
        code: request.code,
        claimSecret: request.claimSecret,
        ticket: request.ticket,
      },
    });
    if (
      res.status === "ok" &&
      typeof res.token === "string" &&
      res.token &&
      res.user
    ) {
      await applySession(set, {
        token: res.token,
        user: res.user,
      });
    }
    return res;
  },
}));

setAuthHandlers({
  authChanged: (version, session) => {
    if (session !== sessionGeneration) return;
    const state = useAuth.getState();
    const user = state.user;
    if (!user || state.status !== "authed" || logoutFlight) return;
    if (user.authVersion === version) return;
    ++bootstrapGeneration;
    bootstrapFlight = null;
    const updated = { ...user, authVersion: version };
    invalidateDataCaches();
    cacheSession({ user: updated });
    useAuth.setState({ user: updated });
    void useAuth.getState().bootstrap();
  },
  forbidden: () => {
    if (useAuth.getState().status === "authed")
      void useAuth.getState().bootstrap();
  },
  authVersion: () => useAuth.getState().user?.authVersion ?? null,
  unauthorized: (session) => {
    // A 401 from a request that belongs to a superseded session must never sign
    // the current one out: applySession() and signOut() move this generation, so
    // an older value proves the answer is about a session already replaced.
    // Deliberately not bootstrapGeneration, which a foreground reconcile moves
    // without touching the session, so keying on it would make a genuinely dead
    // session look stale.
    if (session !== sessionGeneration) return;
    if (useAuth.getState().status !== "authed" || logoutFlight) return;
    ++bootstrapGeneration;
    ++sessionGeneration;
    bootstrapFlight = null;
    clearSessionCache();
    invalidateDataCaches();
    // Only a live session reaches here, so the sign-in page may say the
    // session ended: this is the server ending it, never the user.
    useAuth.setState({
      status: "guest",
      user: null,
      devices: [],
      endedReason: "expired",
    });
    // The server has already rejected the token; a keychain that cannot erase it
    // is a local failure, not a reason to keep showing the session.
    void persistToken(null).catch(() => undefined);
  },
  session: () => sessionGeneration,
});
