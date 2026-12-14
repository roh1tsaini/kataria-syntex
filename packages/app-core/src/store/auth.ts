import { create } from "zustand";
import { api, ApiError, setPermissionHandlers } from "../api";
import { parseAuthUser, type AuthUser } from "@kataria-syntex/shared/auth-core";
import type {
  AuthConfig,
  AuthSessionPayload,
  ConfirmOwnerEnrollment,
  OwnerEnrollment,
  OwnerEnrollmentProof,
  OwnerLoginProofResult,
  QrApproveOutcome,
  QrClaimResult,
  SignInRequest,
  StartSignIn,
} from "@kataria-syntex/shared/auth";
import type { StaffLoginRequest } from "@kataria-syntex/shared/staff-login";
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
  startStaffLogin: (input: {
    identifier: string;
    requestId: string;
    claimSecret: string;
    turnstileToken?: string;
  }) => Promise<StaffLoginRequest>;
  claimStaffLogin: (request: StaffLoginRequest, otp: string) => Promise<void>;
  beginOwnerEnrollment: (
    input: OwnerEnrollmentProof & { turnstileToken?: string },
  ) => Promise<OwnerEnrollment>;
  confirmOwnerEnrollment: (input: ConfirmOwnerEnrollment) => Promise<void>;
  proveOwnerLogin: (
    request: SignInRequest,
    totp: string,
    method: "telegram" | "device",
  ) => Promise<OwnerLoginProofResult>;
  verifyOwnerProof: (code: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshDevices: () => Promise<void>;
  deleteDevice: (id: string) => Promise<void>;
  startQrLogin: (input?: StartSignIn) => Promise<SignInRequest>;
  approveQrLoginByCode: (
    code: string,
    targetUserId: string,
    claimMethod?: "qr" | "otp",
  ) => Promise<QrApproveOutcome>;
  approveQrLoginBySuffix: (
    id: string,
    suffix: string,
    targetUserId: string,
    claimMethod?: "qr" | "otp",
  ) => Promise<QrApproveOutcome>;
  pollQrLogin: (request: SignInRequest, otp?: string) => Promise<QrClaimResult>;
};

type SetAuthState = (
  partial: Partial<AuthState> | ((state: AuthState) => Partial<AuthState>),
) => void;

async function applySession(
  set: SetAuthState,
  payload: SessionPayload,
): Promise<void> {
  // Validate the payload before touching a generation: a rejected session must
  // leave an in-flight bootstrap() free to finish, or the store stays
  // "loading" with nothing left to reconcile it.
  const user = parseAuthUser(payload.user);
  const { token } = payload;
  if (!user || !/^[A-Za-z0-9_-]{43}$/.test(token))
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
// Own-device reads survive permission reconciliation, but never a session change.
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
    previous.username === next.username &&
    previous.role === next.role &&
    previous.permissionVersion === next.permissionVersion &&
    JSON.stringify(previous.workRole) === JSON.stringify(next.workRole)
  );
}

async function reconcileSession(generation: number): Promise<void> {
  try {
    const me = await api<MePayload>("/auth/me", {});
    if (generation !== bootstrapGeneration) return;
    const user = parseAuthUser(me.user);
    if (!user) throw new ApiError(401, "unauthorized");
    const previous = useAuth.getState().user;
    if (previous && sameProfile(previous, user)) return;
    if (
      previous &&
      (previous.id !== user.id ||
        previous.permissionVersion !== user.permissionVersion ||
        previous.role !== user.role ||
        previous.workRole?.id !== user.workRole?.id ||
        previous.workRole?.version !== user.workRole?.version)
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

  startStaffLogin: async (input) => {
    const result = await api<Omit<StaffLoginRequest, "claimSecret">>(
      "/auth/staff-login/start",
      { method: "POST", body: input },
    );
    return { ...result, claimSecret: input.claimSecret };
  },
  claimStaffLogin: async (request, otp) => {
    const result = await api<AuthSessionPayload>("/auth/staff-login/claim", {
      method: "POST",
      body: {
        requestId: request.requestId,
        claimSecret: request.claimSecret,
        ticket: request.ticket,
        otp,
      },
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
    // work role should surface, so every return re-checks: bootstrap()
    // performs that check, shares its in-flight call, and keeps the
    // in-memory profile when the server cannot answer. Reusing a check from
    // a moment ago would leave a permission change made since the last
    // answer undiscovered until some later return.
    //
    // A sign-out owns the session from its first line, while `status` is still
    // "authed" until it finishes: re-checking here would ask the server to
    // confirm a session the user is already leaving.
    if (logoutFlight) return;
    if (get().status !== "authed") return;
    await get().bootstrap();
  },

  loadAuthConfig: () => api<AuthConfig>("/auth/config"),
  beginOwnerEnrollment: (input) =>
    api<OwnerEnrollment>("/auth/owner/enrollment/start", {
      method: "POST",
      body: input,
    }),
  confirmOwnerEnrollment: async (input) => {
    await applySession(
      set,
      await api<SessionPayload>("/auth/owner/enrollment/confirm", {
        method: "POST",
        body: input,
      }),
    );
  },
  proveOwnerLogin: (request, totp, method) =>
    api<OwnerLoginProofResult>("/auth/owner/prove", {
      method: "POST",
      body: {
        code: request.code,
        claimSecret: request.claimSecret,
        ticket: request.ticket,
        totp,
        method,
      },
    }),
  verifyOwnerProof: async (code) => {
    await api("/auth/owner/totp/verify", { method: "POST", body: { code } });
  },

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

  startQrLogin: async (input = { purpose: "owner" }) => {
    const res = await api<SignInRequest>("/auth/qr/start", {
      method: "POST",
      body: input,
    });
    return res;
  },

  approveQrLoginByCode: async (code, targetUserId, claimMethod = "qr") => {
    const res = await api<{ status: "ok" } & QrApproveOutcome>(
      "/auth/qr/approve",
      {
        method: "POST",
        body: { code, targetUserId, claimMethod },
      },
    );
    return res;
  },

  approveQrLoginBySuffix: async (
    id,
    suffix,
    targetUserId,
    claimMethod = "qr",
  ) => {
    const res = await api<{ status: "ok" } & QrApproveOutcome>(
      "/auth/qr/approve",
      {
        method: "POST",
        body: { id, suffix, targetUserId, claimMethod },
      },
    );
    return res;
  },

  pollQrLogin: async (request, otp) => {
    // POST: claiming a session is a state change; GET only reads status
    // (login-CSRF hardening). The claim secret rides in the body, never the
    // query string, so it stays out of platform logs and proxy traces.
    const res = await api<QrClaimResult>("/auth/qr/status", {
      method: "POST",
      body: {
        code: request.code,
        claimSecret: request.claimSecret,
        ticket: request.ticket,
        ...(otp ? { otp } : {}),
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

setPermissionHandlers(
  (role, version, context, workRoleVersion) => {
    const state = useAuth.getState();
    const user = state.user;
    if (
      !user ||
      context !== bootstrapGeneration ||
      (version <= user.permissionVersion &&
        role === user.role &&
        workRoleVersion === (user.workRole?.version ?? 0))
    )
      return;
    ++bootstrapGeneration;
    const updated = {
      ...user,
      role,
      permissionVersion: version,
      workRole: null,
    };
    invalidateDataCaches();
    cacheSession({ user: updated });
    useAuth.setState({ user: updated });
    void useAuth.getState().bootstrap();
  },
  () => {
    if (useAuth.getState().status === "authed")
      void useAuth.getState().bootstrap();
  },
  () => bootstrapGeneration,
  (session) => {
    // A 401 from a request that belongs to a superseded session must never sign
    // the current one out: applySession() and signOut() move this generation, so
    // an older value proves the answer is about a session already replaced.
    // Deliberately not bootstrapGeneration, which a foreground reconcile or a
    // permission bump moves without touching the session, so keying on it would
    // make a genuinely dead session look stale.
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
  () => sessionGeneration,
);
