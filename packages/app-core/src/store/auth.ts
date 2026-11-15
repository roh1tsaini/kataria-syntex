import { create } from "zustand";
import { api, ApiError, setPermissionHandlers } from "../api";
import {
  parseAuthUser,
  type AuthUser,
  type AuthConfig,
  type AuthSessionPayload,
  type ConfirmOwnerEnrollment,
  type OwnerEnrollment,
  type OwnerEnrollmentProof,
  type OwnerLoginProofResult,
  type QrApproveOutcome,
  type QrClaimResult,
  type SignInRequest,
  type CreateStaffInput,
  type StaffListResponse,
  type StartSignIn,
  type UpdateStaffInput,
  type StaffLoginRequest,
} from "@kataria-syntex/shared";
import { core } from "../adapter";
import { cacheSession, clearSessionCache, readSession } from "../offline/core";
import { invalidateDataCaches } from "../data-caches";

export type User = AuthUser;

export type Device = {
  id: string;
  label: string;
  platform: string;
  userAgent: string | null;
  lastSeenAt: string;
  isCurrent: boolean;
};

type MePayload = {
  user: User;
};

/** QR payloads are URLs (`<origin>/login/scan/<id>`) so any camera works;
 *  the link carries the request id only, never the code. */
export type QrLoginCode = SignInRequest;
type SessionPayload = AuthSessionPayload;

type AuthState = {
  status: "loading" | "guest" | "authed";
  user: User | null;
  devices: Device[];
  bootstrap: () => Promise<void>;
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
  startQrLogin: (input?: StartSignIn) => Promise<QrLoginCode>;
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
  listStaff: (cursor?: string) => Promise<StaffListResponse>;
  createStaff: (input: CreateStaffInput) => Promise<{ id: string }>;
  updateStaff: (id: string, input: UpdateStaffInput) => Promise<{ ok: true }>;
};

async function applySession(
  set: (
    partial: Partial<AuthState> | ((state: AuthState) => Partial<AuthState>),
  ) => void,
  payload: SessionPayload,
): Promise<void> {
  // A fresh login supersedes any in-flight bootstrap reconciliation.
  const generation = ++bootstrapGeneration;
  ++sessionGeneration;
  const user = parseAuthUser(payload.user);
  if (!user || !/^[A-Za-z0-9_-]{43}$/.test(payload.token))
    throw new ApiError(401, "unauthorized");
  await persistToken(payload.token);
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

  bootstrap: async () => {
    const generation = ++bootstrapGeneration;
    const current = () => generation === bootstrapGeneration;
    // Cached session first: a device that signed in before (or is offline)
    // starts usable, then /auth/me reconciles with the server.
    const cached = readSession();
    if (cached && current()) {
      set({
        status: "authed",
        user: cached.user,
      });
    }
    try {
      const me = await api<MePayload>("/auth/me", {});
      if (!current()) return;
      const user = parseAuthUser(me.user);
      if (!user) throw new ApiError(401, "unauthorized");
      const previous = get().user;
      if (
        previous &&
        (previous.id !== me.user.id ||
          previous.permissionVersion !== me.user.permissionVersion ||
          previous.role !== me.user.role ||
          previous.workRole?.id !== user.workRole?.id ||
          previous.workRole?.version !== user.workRole?.version)
      ) {
        invalidateDataCaches();
      }
      set({ status: "authed", user });
      cacheSession({ user });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        if (!current()) return;
        ++sessionGeneration;
        clearSessionCache();
        invalidateDataCaches();
        set({ status: "guest", user: null, devices: [] });
        await persistToken(null).catch(() => {});
      } else {
        if (!current()) return;
        // Only a definite 401 proves that the server rejected this session.
        // Keep the cached or in-memory profile during offline/temporary errors;
        // requests still check current server permissions when connectivity returns.
        const user = readSession()?.user ?? get().user;
        if (user) {
          set({ status: "authed", user });
          return;
        }
        set({ status: "guest" });
      }
    }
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

  logout: async () => {
    ++bootstrapGeneration;
    ++sessionGeneration;
    try {
      await api("/auth/logout", { method: "POST" });
    } catch {
      // Server unreachable — local teardown below must always win, otherwise
      // the user is stuck "logged in" on a dead session.
    } finally {
      try {
        await persistToken(null);
      } finally {
        // A keychain failure must still discard the current account's data.
        clearSessionCache();
        invalidateDataCaches();
        set({ status: "guest", user: null, devices: [] });
      }
    }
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
    const res = await api<QrLoginCode>("/auth/qr/start", {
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

  listStaff: (cursor) =>
    api<StaffListResponse>(
      `/auth/staff${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
    ),
  createStaff: (input) =>
    api<{ id: string }>("/auth/staff", { method: "POST", body: input }),
  updateStaff: (id, input) =>
    api<{ ok: true }>(`/auth/staff/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: input,
    }),
}));

let refreshingPermission = false;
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
    if (!refreshingPermission) {
      refreshingPermission = true;
      void useAuth
        .getState()
        .bootstrap()
        .finally(() => {
          refreshingPermission = false;
        });
    }
  },
  () => {
    if (refreshingPermission || useAuth.getState().status !== "authed") return;
    refreshingPermission = true;
    void useAuth
      .getState()
      .bootstrap()
      .finally(() => {
        refreshingPermission = false;
      });
  },
  () => bootstrapGeneration,
);
