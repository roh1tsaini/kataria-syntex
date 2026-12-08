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
  // A different account (or the same one signing in again) must be checked
  // against the server on the next foreground return.
  lastReconcileAt = 0;
  await persistToken(token);
  if (generation !== bootstrapGeneration) return;
  invalidateDataCaches();
  set({
    status: "authed",
    user,
    devices: [],
  });
  cacheSession({ user });
}

let bootstrapGeneration = 0;
let bootstrapFlight: { generation: number; promise: Promise<void> } | null =
  null;
// Own-device reads survive permission reconciliation, but never a session change.
let sessionGeneration = 0;
// When the last /auth/me reconcile succeeded. Foreground returns within the
// window reuse that answer, because a tab switch is not new information about
// the session and every page read it would race is already in flight.
let lastReconcileAt = 0;
const FOREGROUND_RECONCILE_INTERVAL_MS = 60_000;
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
  lastReconcileAt = 0;
  try {
    await api("/auth/logout", { method: "POST" });
  } catch {
    // Server unreachable — local teardown below must always win, otherwise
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
      lastReconcileAt = 0;
      clearSessionCache();
      invalidateDataCaches();
      set({ status: "guest", user: null, devices: [] });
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
    // The server confirmed this session, so a foreground return right after
    // this one has nothing new to ask.
    lastReconcileAt = Date.now();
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
    useAuth.setState({ status: "authed", user });
    cacheSession({ user });
  } catch (err) {
    if (generation !== bootstrapGeneration) return;
    if (err instanceof ApiError && err.status === 401) {
      ++sessionGeneration;
      lastReconcileAt = 0;
      clearSessionCache();
      invalidateDataCaches();
      useAuth.setState({ status: "guest", user: null, devices: [] });
      await persistToken(null).catch(() => {});
    } else if (!useAuth.getState().user) {
      // Only a definite 401 rejects an existing session.
      useAuth.setState({ status: "guest" });
    }
  }
}

export const useAuth = create<AuthState>()((set, get) => ({
  // No storage reads at module scope — stores evaluate before the shell's
  // configureCore() runs (ES import hoisting). bootstrap() hydrates the
  // cached session before touching the network.
  status: "loading",
  user: null,
  devices: [],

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
    // work role should surface. bootstrap() performs that check and keeps the
    // in-memory profile when the server cannot answer; a check that already
    // succeeded a moment ago is reused so a quick tab switch never spends a
    // round trip on the question it just answered.
    //
    // A sign-out owns the session from its first line, while `status` is still
    // "authed" until it finishes: re-checking here would ask the server to
    // confirm a session the user is already leaving.
    if (logoutFlight) return;
    if (get().status !== "authed") return;
    if (Date.now() - lastReconcileAt < FOREGROUND_RECONCILE_INTERVAL_MS) return;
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
    // POST — claiming a session is a state change; GET only reads status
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
    // permission bump moves without touching the session — keying on it would
    // make a genuinely dead session look stale.
    if (session !== sessionGeneration) return;
    if (useAuth.getState().status !== "authed" || logoutFlight) return;
    ++bootstrapGeneration;
    ++sessionGeneration;
    bootstrapFlight = null;
    lastReconcileAt = 0;
    clearSessionCache();
    invalidateDataCaches();
    useAuth.setState({ status: "guest", user: null, devices: [] });
    // The server has already rejected the token; a keychain that cannot erase it
    // is a local failure, not a reason to keep showing the session.
    void persistToken(null).catch(() => undefined);
  },
  () => sessionGeneration,
);
