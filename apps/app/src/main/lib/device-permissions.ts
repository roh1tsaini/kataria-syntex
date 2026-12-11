import { useEffect } from "react";
import { createStore, useStore, type StoreApi } from "zustand";
import { useShallow } from "zustand/react/shallow";
import {
  devicePermissions,
  type DevicePermissionKey,
  type DevicePermissionsBridge,
  type DevicePermissionsMap,
  type DevicePermissionStatus,
} from "./platform";

type DevicePermission = {
  title: string;
  stepHeading: string;
  summary: string;
  reasons: readonly string[];
  allowLabel: string;
  settingsHint: string;
  requiredForSetup: boolean;
  kind: "runtime" | "system-settings";
};

const permissionDetails = {
  camera: {
    title: "Camera",
    stepHeading: "Allow camera access",
    summary: "Scan weighing-scale displays and device sign-in QR codes.",
    reasons: [
      "Read yarn weights directly from factory LED scales.",
      "Scan QR codes when approving a sign-in on another device.",
    ],
    allowLabel: "Allow camera",
    settingsHint: "Turn camera access back on in Android settings.",
    requiredForSetup: true,
    kind: "runtime",
  },
  install_packages: {
    title: "Install app updates",
    stepHeading: "Allow app updates",
    summary: "Install Kataria Syntex updates directly on this device.",
    reasons: [
      "Download and install new Kataria Syntex releases without leaving the app.",
      "Prevent delays when a required app update arrives.",
    ],
    allowLabel: "Open update settings",
    settingsHint:
      "Turn on “Allow from this source” for Kataria Syntex, then come back to continue.",
    requiredForSetup: true,
    kind: "system-settings",
  },
} as const satisfies Record<DevicePermissionKey, DevicePermission>;

export const DEVICE_PERMISSIONS: readonly (DevicePermission & {
  key: DevicePermissionKey;
})[] = (Object.keys(permissionDetails) as DevicePermissionKey[]).map((key) => ({
  key,
  ...permissionDetails[key],
}));

/** Where Settings opens the guided setup on demand. */
export const PERMISSIONS_SETUP_PATH = "/permissions/setup";

const SETUP_KEY = "ks-permissions-setup.v1";
let inMemoryCompletion: boolean | undefined;

export function hasCompletedPermissionsSetup(): boolean {
  if (inMemoryCompletion !== undefined) return inMemoryCompletion;
  let completed = false;
  try {
    completed = localStorage.getItem(SETUP_KEY) === "1";
  } catch {
    // Storage unavailable, so the in-memory answer is the only one there is.
  }
  // Kept for this session: the read is a synchronous storage round-trip on
  // Android, so nobody pays for it twice.
  inMemoryCompletion = completed;
  return completed;
}

function setPermissionsSetupCompleted(completed: boolean): void {
  // The memory copy is the session's answer whether or not storage works.
  inMemoryCompletion = completed;
  try {
    if (completed) localStorage.setItem(SETUP_KEY, "1");
    else localStorage.removeItem(SETUP_KEY);
  } catch {
    // Blocked storage still leaves the in-memory answer authoritative.
  }
  sharedStore?.getState().setSetupCompleted(completed);
}

export function markPermissionsSetupCompleted(): void {
  setPermissionsSetupCompleted(true);
}

export function resetPermissionsSetup(): void {
  setPermissionsSetupCompleted(false);
}

export type DevicePermissionsState = {
  supported: boolean;
  statuses: DevicePermissionsMap | null;
  isLoading: boolean;
  busy: Partial<Record<DevicePermissionKey, boolean>>;
  errors: Partial<Record<DevicePermissionKey, string>>;
  refreshError: string | null;
  setupCompleted: boolean;
  needsGuidedSetup: boolean;
  refresh(): Promise<void>;
  requestPermission(
    key: DevicePermissionKey,
  ): Promise<DevicePermissionStatus | null>;
  openPermissionSettings(
    key: DevicePermissionKey,
  ): Promise<DevicePermissionStatus | null>;
};

type StoreState = DevicePermissionsState & {
  connect(): () => void;
  setSetupCompleted(completed: boolean): void;
};

export function createDevicePermissionsStore(
  bridge: DevicePermissionsBridge | null,
): StoreApi<StoreState> {
  return createStore<StoreState>()((set, get) => {
    let readRevision = 0;
    let hasCheckedPermissions = false;
    let subscribers = 0;
    let stopWatching: (() => void) | undefined;
    let refreshAfterAction = false;
    /** A bridge read is open right now; a second one would only cross the
     *  native bridge for an answer the first is already carrying. */
    let refreshInFlight = false;
    let activeAction:
      | {
          key: DevicePermissionKey;
          kind: "request" | "settings";
          result: Promise<DevicePermissionStatus | null>;
        }
      | undefined;

    function needsSetup(
      statuses: DevicePermissionsMap | null,
      completed: boolean,
    ): boolean {
      return Boolean(
        bridge &&
        statuses &&
        !completed &&
        DEVICE_PERMISSIONS.some(
          ({ key, requiredForSetup }) =>
            requiredForSetup &&
            statuses[key] !== "granted" &&
            statuses[key] !== "unavailable",
        ),
      );
    }

    function setStatuses(
      statuses: DevicePermissionsMap,
      setupCompleted = get().setupCompleted,
    ) {
      set({
        statuses,
        isLoading: false,
        refreshError: null,
        setupCompleted,
        needsGuidedSetup: needsSetup(statuses, setupCompleted),
      });
    }

    async function refresh(): Promise<void> {
      if (!bridge) return;
      if (activeAction) {
        refreshAfterAction = true;
        return;
      }
      const revision = ++readRevision;
      refreshInFlight = true;
      if (!get().statuses) set({ isLoading: true });
      try {
        const statuses = await bridge.checkAll();
        if (revision !== readRevision) return;
        const completeOnFirstCheck =
          !hasCheckedPermissions &&
          !get().setupCompleted &&
          !needsSetup(statuses, false);
        hasCheckedPermissions = true;
        if (completeOnFirstCheck) markPermissionsSetupCompleted();
        setStatuses(statuses, completeOnFirstCheck || get().setupCompleted);
      } catch {
        if (revision === readRevision) {
          set({
            isLoading: false,
            refreshError: "Could not check device permissions. Try again.",
          });
        }
      } finally {
        refreshInFlight = false;
      }
    }

    function runAction(
      key: DevicePermissionKey,
      kind: "request" | "settings",
    ): Promise<DevicePermissionStatus | null> {
      if (!bridge) return Promise.resolve(null);
      if (activeAction) {
        return activeAction.key === key && activeAction.kind === kind
          ? activeAction.result
          : Promise.resolve(null);
      }

      // An earlier read may complete after a permission is changed.
      readRevision += 1;
      const result = Promise.resolve().then(async () => {
        try {
          if (kind === "settings") {
            const statuses = await bridge.openSettings(key);
            setStatuses(statuses);
            return statuses[key];
          }
          const status = await bridge.request(key);
          const statuses = get().statuses;
          if (statuses) setStatuses({ ...statuses, [key]: status });
          return status;
        } catch {
          const message =
            kind === "settings"
              ? "Could not open device settings. Try again."
              : "Could not change this permission. Try again.";
          set(({ errors }) => ({ errors: { ...errors, [key]: message } }));
          return null;
        } finally {
          activeAction = undefined;
          set(({ busy }) => ({ busy: { ...busy, [key]: false } }));
          if (refreshAfterAction || !get().statuses) {
            refreshAfterAction = false;
            void refresh();
          }
        }
      });
      activeAction = { key, kind, result };
      set(({ busy, errors }) => {
        const nextErrors = { ...errors };
        delete nextErrors[key];
        return { busy: { ...busy, [key]: true }, errors: nextErrors };
      });
      return result;
    }

    return {
      supported: bridge !== null,
      statuses: null,
      isLoading: bridge !== null,
      busy: {},
      errors: {},
      refreshError: null,
      setupCompleted: hasCompletedPermissionsSetup(),
      needsGuidedSetup: false,
      refresh,
      requestPermission: (key) => runAction(key, "request"),
      openPermissionSettings: (key) => runAction(key, "settings"),
      setSetupCompleted: (completed) =>
        set({
          setupCompleted: completed,
          needsGuidedSetup: needsSetup(get().statuses, completed),
        }),
      connect: () => {
        if (!bridge) return () => {};
        subscribers += 1;
        if (subscribers === 1) {
          stopWatching = bridge.watchResume(() => void refresh());
          // `prewarmDevicePermissions` opens the first read on a native cold
          // start, before this hook mounts, and a resume can land first too.
          // That read publishes exactly the statuses this mount would ask for,
          // so only a store with no read open and no statuses yet (a prewarm
          // that never ran, or one that failed) starts a read here.
          if (!refreshInFlight && !get().statuses) void refresh();
        }
        return () => {
          subscribers -= 1;
          if (subscribers === 0) {
            stopWatching?.();
            stopWatching = undefined;
          }
        };
      },
    };
  });
}

let sharedStore: StoreApi<StoreState> | undefined;

/** The one store for the app, created on first use by a hook or
 *  prewarmDevicePermissions, whichever runs first. */
function permissionsStore(): StoreApi<StoreState> {
  return (sharedStore ??= createDevicePermissionsStore(devicePermissions()));
}

/**
 * Starts the first permission read before the shell mounts, so the native
 * `checkAll` call overlaps auth bootstrap instead of waiting for the first
 * page that shows permissions. Called once from main.tsx.
 */
export function prewarmDevicePermissions(): void {
  const state = permissionsStore().getState();
  if (!state.supported) return;
  void state.refresh();
}

export function useDevicePermissions(): DevicePermissionsState {
  const store = permissionsStore();
  // A shallow compare of the state object: the store updates on every
  // permission read, and a hook that only reads one field must not re-render
  // for the others.
  const state = useStore(
    store,
    useShallow((current) => current),
  );
  const { connect } = state;
  useEffect(() => connect(), [connect]);
  return state;
}

/** Whether this shell has a device-permission bridge at all. */
export function useDevicePermissionsSupported(): boolean {
  return useStore(permissionsStore(), (state) => state.supported);
}

/** The camera's status, or null until the first read answers. Connects like
 *  the full hook does, so a weight field mounted without the shell's
 *  permissions setup (a fixture page, a standalone sheet) still loads the
 *  statuses it reads instead of waiting on a connection nobody opened. */
export function useCameraPermissionStatus(): DevicePermissionStatus | null {
  const store = permissionsStore();
  const status = useStore(store, (state) => state.statuses?.camera ?? null);
  const connect = store.getState().connect;
  useEffect(() => connect(), [connect]);
  return status;
}

export type DevicePermissionsSetupState = {
  supported: boolean;
  isLoading: boolean;
  needsGuidedSetup: boolean;
  setupCompleted: boolean;
};

/** Everything the guided-setup gate needs, and nothing that changes on every
 *  permission read. Connects like useDevicePermissions, so mounting this hook
 *  is enough on its own. */
export function useDevicePermissionsSetupState(): DevicePermissionsSetupState {
  const store = permissionsStore();
  const state = useStore(
    store,
    useShallow((current) => ({
      supported: current.supported,
      isLoading: current.isLoading,
      needsGuidedSetup: current.needsGuidedSetup,
      setupCompleted: current.setupCompleted,
    })),
  );
  // The store's connect is stable for its lifetime.
  const connect = store.getState().connect;
  useEffect(() => connect(), [connect]);
  return state;
}
