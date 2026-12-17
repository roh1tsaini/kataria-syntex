import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import {
  createDevicePermissionsStore,
  DEVICE_PERMISSIONS,
  hasCompletedPermissionsSetup,
  markPermissionsSetupCompleted,
  resetPermissionsSetup,
} from "../../src/main/lib/device-permissions";
import {
  devicePermissions,
  isCameraScanSupported,
  watchCameraAvailability,
  watchCameraScanSupported,
  type DevicePermissionsBridge,
  type DevicePermissionsMap,
  type DevicePermissionStatus,
} from "../../src/main/lib/platform";

const ungranted: DevicePermissionsMap = {
  camera: "prompt",
  install_packages: "denied",
};

const granted: DevicePermissionsMap = {
  camera: "granted",
  install_packages: "granted",
};

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

const restoreGlobals: (() => void)[] = [];

function setGlobal(name: string, value: unknown) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true });
  restoreGlobals.push(() => {
    if (original) Object.defineProperty(globalThis, name, original);
    else Reflect.deleteProperty(globalThis, name);
  });
}

function configureWindow(
  search: string,
  sessionStorage = memoryStorage(),
  desktop?: object,
) {
  const window = Object.assign(new EventTarget(), {
    location: { search },
    sessionStorage,
    desktop,
  });
  const document = Object.assign(new EventTarget(), {
    visibilityState: "visible",
  });
  setGlobal("window", window);
  setGlobal("document", document);
  return { window, document };
}

const originalMode = process.env.MODE;

beforeEach(() => {
  setGlobal("localStorage", memoryStorage());
  resetPermissionsSetup();
  process.env.MODE = "test";
});

afterEach(() => {
  resetPermissionsSetup();
  for (const restore of restoreGlobals.splice(0).reverse()) restore();
  if (originalMode === undefined) delete process.env.MODE;
  else process.env.MODE = originalMode;
});

function fakeBridge() {
  let statuses = { ...ungranted };
  let resume: (() => void) | undefined;
  const stopWatching = mock(() => {
    resume = undefined;
  });
  const bridge = {
    checkAll: mock(async () => ({ ...statuses })),
    check: mock<DevicePermissionsBridge["check"]>(async (key) => statuses[key]),
    request: mock<DevicePermissionsBridge["request"]>(async (key) => {
      statuses[key] = "granted";
      return statuses[key];
    }),
    openSettings: mock<DevicePermissionsBridge["openSettings"]>(async (key) => {
      if (key) statuses[key] = "granted";
      return { ...statuses };
    }),
    watchResume: mock<DevicePermissionsBridge["watchResume"]>((listener) => {
      resume = listener;
      return stopWatching;
    }),
  };
  return {
    bridge,
    stopWatching,
    resume: () => resume?.(),
    setStatuses: (next: DevicePermissionsMap) => {
      statuses = { ...next };
    },
  };
}

describe("device permission registry and setup", () => {
  test("covers each permission once and orders the required setup steps", () => {
    expect(
      DEVICE_PERMISSIONS.map(({ key, kind, requiredForSetup }) => ({
        key,
        kind,
        requiredForSetup,
      })),
    ).toEqual([
      { key: "camera", kind: "runtime", requiredForSetup: true },
      {
        key: "install_packages",
        kind: "system-settings",
        requiredForSetup: true,
      },
    ]);
    for (const entry of DEVICE_PERMISSIONS) {
      expect(entry.title).toBeTruthy();
      expect(entry.stepHeading).toBeTruthy();
      expect(entry.summary).toBeTruthy();
      expect(entry.reasons.every(Boolean)).toBe(true);
      expect(entry.reasons).toHaveLength(2);
      expect(entry.allowLabel).toBeTruthy();
      expect(entry.settingsHint).toBeTruthy();
    }
  });

  test("marks and resets local setup completion", () => {
    expect(hasCompletedPermissionsSetup()).toBe(false);
    markPermissionsSetupCompleted();
    expect(globalThis.localStorage.getItem("ks-permissions-setup.v1")).toBe(
      "1",
    );
    expect(hasCompletedPermissionsSetup()).toBe(true);
    expect(createDevicePermissionsStore(null).getState().setupCompleted).toBe(
      true,
    );
    resetPermissionsSetup();
    expect(
      globalThis.localStorage.getItem("ks-permissions-setup.v1"),
    ).toBeNull();
    expect(hasCompletedPermissionsSetup()).toBe(false);
  });

  test("continues when local storage is blocked", () => {
    const blocked = () => {
      throw new Error("Storage unavailable");
    };
    setGlobal("localStorage", {
      getItem: blocked,
      setItem: blocked,
      removeItem: blocked,
    });
    expect(hasCompletedPermissionsSetup()).toBe(false);
    markPermissionsSetupCompleted();
    expect(hasCompletedPermissionsSetup()).toBe(true);
    resetPermissionsSetup();
    expect(hasCompletedPermissionsSetup()).toBe(false);
  });

  test("gates setup on confirmed live statuses, availability and completion", async () => {
    const { bridge, setStatuses } = fakeBridge();
    const store = createDevicePermissionsStore(bridge);
    expect(store.getState().needsGuidedSetup).toBe(false);
    await store.getState().refresh();
    expect(store.getState().needsGuidedSetup).toBe(true);

    store.getState().setSetupCompleted(true);
    expect(store.getState().needsGuidedSetup).toBe(false);
    store.getState().setSetupCompleted(false);
    expect(store.getState().needsGuidedSetup).toBe(true);

    setStatuses({ ...granted, camera: "unavailable" });
    await store.getState().refresh();
    expect(store.getState().needsGuidedSetup).toBe(false);

    const unsupported = createDevicePermissionsStore(null);
    await unsupported.getState().refresh();
    expect(unsupported.getState()).toMatchObject({
      supported: false,
      isLoading: false,
      statuses: null,
      needsGuidedSetup: false,
    });
  });
});

describe("device permission state", () => {
  test.each(["granted", "unavailable"] as const)(
    "keeps setup complete after resume when the initial camera status is %s",
    async (camera) => {
      const { bridge, resume, setStatuses } = fakeBridge();
      setStatuses({ ...granted, camera });
      const store = createDevicePermissionsStore(bridge);
      const disconnect = store.getState().connect();
      await Promise.resolve();
      expect(store.getState()).toMatchObject({
        setupCompleted: true,
        needsGuidedSetup: false,
      });
      expect(hasCompletedPermissionsSetup()).toBe(true);

      setStatuses({ ...granted, camera: "denied" });
      resume();
      await Promise.resolve();
      expect(store.getState()).toMatchObject({
        statuses: { ...granted, camera: "denied" },
        setupCompleted: true,
        needsGuidedSetup: false,
      });
      disconnect();
    },
  );

  test("shares one listener, refreshes on resume and cleans up on last disconnect", async () => {
    const { bridge, resume, setStatuses, stopWatching } = fakeBridge();
    const store = createDevicePermissionsStore(bridge);
    const first = store.getState().connect();
    const second = store.getState().connect();
    await Promise.resolve();
    expect(store.getState().statuses).toEqual(ungranted);
    expect(bridge.watchResume).toHaveBeenCalledTimes(1);

    first();
    setStatuses(granted);
    resume();
    await Promise.resolve();
    expect(store.getState().statuses).toEqual(granted);
    expect(store.getState().needsGuidedSetup).toBe(false);
    expect(bridge.checkAll).toHaveBeenCalledTimes(2);
    second();
    resume();
    expect(stopWatching).toHaveBeenCalledTimes(1);
    expect(bridge.checkAll).toHaveBeenCalledTimes(2);
  });

  test("shares duplicate actions, blocks overlapping actions and retries with fresh errors", async () => {
    const { bridge } = fakeBridge();
    const store = createDevicePermissionsStore(bridge);
    await store.getState().refresh();
    const pending = Promise.withResolvers<DevicePermissionStatus>();
    bridge.request.mockReturnValueOnce(pending.promise);
    const first = store.getState().requestPermission("camera");
    expect(store.getState().requestPermission("camera")).toBe(first);
    expect(store.getState().busy).toEqual({ camera: true });
    expect(
      await store.getState().openPermissionSettings("install_packages"),
    ).toBeNull();
    expect(bridge.openSettings).not.toHaveBeenCalled();
    pending.reject(new Error("Native action failed"));
    expect(await first).toBeNull();
    expect(bridge.request).toHaveBeenCalledTimes(1);
    expect(store.getState().busy.camera).toBe(false);
    expect(store.getState().errors.camera).toBe(
      "Could not change this permission. Try again.",
    );

    const retry = store.getState().requestPermission("camera");
    expect(store.getState().errors.camera).toBeUndefined();
    expect(await retry).toBe("granted");
    expect(store.getState().statuses?.camera).toBe("granted");

    bridge.openSettings.mockRejectedValueOnce(
      new Error("No settings activity"),
    );
    expect(
      await store.getState().openPermissionSettings("install_packages"),
    ).toBeNull();
    expect(store.getState().errors.install_packages).toBe(
      "Could not open device settings. Try again.",
    );
    expect(
      await store.getState().openPermissionSettings("install_packages"),
    ).toBe("granted");
    expect(store.getState().statuses).toEqual(granted);
    expect(store.getState().needsGuidedSetup).toBe(false);
  });

  test("ignores an older read after an action and refreshes a queued resume", async () => {
    const { bridge, resume } = fakeBridge();
    const store = createDevicePermissionsStore(bridge);
    const older = Promise.withResolvers<DevicePermissionsMap>();
    bridge.checkAll.mockReturnValueOnce(older.promise);
    const disconnect = store.getState().connect();
    const action = store.getState().openPermissionSettings("camera");
    resume();
    expect(await action).toBe("granted");
    expect(bridge.checkAll).toHaveBeenCalledTimes(2);
    older.resolve(ungranted);
    await Promise.resolve();
    expect(store.getState().statuses?.camera).toBe("granted");
    disconnect();
  });

  test("reports a failed live read and clears the error on retry", async () => {
    const { bridge } = fakeBridge();
    const store = createDevicePermissionsStore(bridge);
    bridge.checkAll.mockRejectedValueOnce(new Error("Offline bridge"));
    await store.getState().refresh();
    expect(store.getState()).toMatchObject({
      isLoading: false,
      statuses: null,
      refreshError: "Could not check device permissions. Try again.",
    });
    await store.getState().refresh();
    expect(store.getState().refreshError).toBeNull();
    expect(store.getState().statuses).toEqual(ungranted);
  });
});

describe("Android camera availability", () => {
  test.each([
    ["unavailable", false],
    ["denied", true],
  ] as const)(
    "reports %s camera status as availability %s",
    async (status, available) => {
      const { window } = configureWindow("");
      Object.assign(window, {
        Capacitor: {
          isNativePlatform: () => true,
          getPlatform: () => "android",
        },
      });
      setGlobal("navigator", { mediaDevices: { getUserMedia: () => {} } });
      const bridge = devicePermissions();
      if (!bridge) throw new Error("Expected the Android permission bridge");
      const check = spyOn(bridge, "check").mockResolvedValue(status);
      const result = Promise.withResolvers<boolean>();
      const stop = watchCameraAvailability(result.resolve);
      try {
        expect(await result.promise).toBe(available);
        expect(check).toHaveBeenCalledWith("camera");
      } finally {
        stop();
        check.mockRestore();
      }
    },
  );
});

describe("device permissions adapter preview", () => {
  test("production web and Electron ignore demo URL and session flags", () => {
    const sessionStorage = memoryStorage();
    sessionStorage.setItem("ks-preview-android-permissions", "1");
    process.env.MODE = "production";
    configureWindow("?androidPermissions=1", sessionStorage);
    expect(devicePermissions()).toBeNull();
    configureWindow("?androidPermissions=1", sessionStorage, {});
    expect(devicePermissions()).toBeNull();
  });

  test("a regular demo keeps the Android permission bridge disabled", () => {
    process.env.MODE = "demo";
    configureWindow("?permCamera=denied");
    expect(devicePermissions()).toBeNull();
  });

  test("an opted-in demo supports overrides, actions, and session persistence", async () => {
    process.env.MODE = "demo";
    const sessionStorage = memoryStorage();
    configureWindow("?androidPermissions=1&permCamera=denied", sessionStorage);
    const bridge = devicePermissions();
    if (!bridge) throw new Error("Expected the demo permission bridge");
    expect(await bridge.checkAll()).toEqual({
      camera: "denied",
      install_packages: "prompt",
    });
    expect(await bridge.request("camera")).toBe("denied");
    expect(await bridge.request("install_packages")).toBe("granted");
    expect(await bridge.openSettings("camera")).toEqual(granted);
    expect(await devicePermissions()?.check("camera")).toBe("granted");

    configureWindow("", sessionStorage);
    expect(await devicePermissions()?.checkAll()).toEqual(granted);
  });

  test("session-only opt-in listens to visible returns and cleans up", async () => {
    process.env.MODE = "demo";
    const sessionStorage = memoryStorage();
    sessionStorage.setItem("ks-preview-android-permissions", "1");
    const { window, document } = configureWindow("", sessionStorage);
    const bridge = devicePermissions();
    if (!bridge) throw new Error("Expected the demo permission bridge");
    expect(await bridge.checkAll()).toEqual({
      camera: "prompt",
      install_packages: "prompt",
    });
    const listener = mock(() => {});
    const stop = bridge.watchResume(listener);
    document.visibilityState = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(listener).not.toHaveBeenCalled();
    document.visibilityState = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

// ── Camera scan support gate (phone only) ──────────────────────────────────

/** A matchMedia stub for the 768px wide query. `setWide` flips the viewport
 *  and fires change listeners, mimicking a browser window resize. */
function matchMediaStub(initialWide: boolean) {
  const state = { wide: initialWide };
  const listeners = new Set<() => void>();
  const list = {
    get matches() {
      return state.wide;
    },
    media: "(min-width: 768px)",
    addEventListener: (_event: string, listener: () => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_event: string, listener: () => void) => {
      listeners.delete(listener);
    },
  };
  return {
    matchMedia: (_query: string) => list,
    setWide: (next: boolean) => {
      state.wide = next;
      listeners.forEach((listener) => listener());
    },
  };
}

describe("isCameraScanSupported", () => {
  test("Electron never supports camera scanning", () => {
    configureWindow("", memoryStorage(), {});
    expect(isCameraScanSupported()).toBe(false);
  });

  test("Android always supports camera scanning", () => {
    const { window } = configureWindow("");
    Object.assign(window, {
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => "android",
      },
    });
    expect(isCameraScanSupported()).toBe(true);
  });

  test("web wide viewport (768px and above) does not support scanning", () => {
    const { window } = configureWindow("");
    const stub = matchMediaStub(true);
    Object.assign(window, { matchMedia: stub.matchMedia });
    expect(isCameraScanSupported()).toBe(false);
  });

  test("web phone viewport (below 768px) supports scanning", () => {
    const { window } = configureWindow("");
    const stub = matchMediaStub(false);
    Object.assign(window, { matchMedia: stub.matchMedia });
    expect(isCameraScanSupported()).toBe(true);
  });

  test("web without matchMedia does not support scanning", () => {
    configureWindow("");
    expect(isCameraScanSupported()).toBe(false);
  });
});

describe("watchCameraScanSupported", () => {
  test("emits immediately and on viewport resize", () => {
    const { window } = configureWindow("");
    const stub = matchMediaStub(false);
    Object.assign(window, { matchMedia: stub.matchMedia });
    const emissions: boolean[] = [];
    const stop = watchCameraScanSupported((supported) => {
      emissions.push(supported);
    });
    expect(emissions).toEqual([true]);
    stub.setWide(true);
    expect(emissions).toEqual([true, false]);
    stub.setWide(false);
    expect(emissions).toEqual([true, false, true]);
    stop();
    stub.setWide(true);
    expect(emissions).toEqual([true, false, true]);
  });

  test("Electron emits false once and never changes", () => {
    configureWindow("", memoryStorage(), {});
    const emissions: boolean[] = [];
    const stop = watchCameraScanSupported((supported) => {
      emissions.push(supported);
    });
    expect(emissions).toEqual([false]);
    stop();
  });
});

describe("watchCameraAvailability camera gate", () => {
  test("Electron emits false without probing enumerateDevices", async () => {
    configureWindow("", memoryStorage(), {});
    const enumerateDevices = mock(() => Promise.resolve([]));
    setGlobal("navigator", {
      mediaDevices: { getUserMedia: () => {}, enumerateDevices },
    });
    const result = Promise.withResolvers<boolean>();
    const stop = watchCameraAvailability(result.resolve);
    try {
      expect(await result.promise).toBe(false);
      expect(enumerateDevices).not.toHaveBeenCalled();
    } finally {
      stop();
    }
  });

  test("web wide viewport emits false without probing enumerateDevices", async () => {
    const { window } = configureWindow("");
    const stub = matchMediaStub(true);
    Object.assign(window, { matchMedia: stub.matchMedia });
    const enumerateDevices = mock(() =>
      Promise.resolve([{ kind: "videoinput" }]),
    );
    setGlobal("navigator", {
      mediaDevices: { getUserMedia: () => {}, enumerateDevices },
    });
    const result = Promise.withResolvers<boolean>();
    const stop = watchCameraAvailability(result.resolve);
    try {
      expect(await result.promise).toBe(false);
      expect(enumerateDevices).not.toHaveBeenCalled();
    } finally {
      stop();
    }
  });

  test("web phone viewport probes enumerateDevices", async () => {
    const { window } = configureWindow("");
    const stub = matchMediaStub(false);
    Object.assign(window, { matchMedia: stub.matchMedia });
    const enumerateDevices = mock(() =>
      Promise.resolve([{ kind: "videoinput" }]),
    );
    setGlobal("navigator", {
      mediaDevices: { getUserMedia: () => {}, enumerateDevices },
    });
    const result = Promise.withResolvers<boolean>();
    const stop = watchCameraAvailability(result.resolve);
    try {
      expect(await result.promise).toBe(true);
      expect(enumerateDevices).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });

  test("web resize from phone to wide stops probing and emits false", async () => {
    const { window } = configureWindow("");
    const stub = matchMediaStub(false);
    Object.assign(window, { matchMedia: stub.matchMedia });
    const enumerateDevices = mock(() =>
      Promise.resolve([{ kind: "videoinput" }]),
    );
    setGlobal("navigator", {
      mediaDevices: {
        getUserMedia: () => {},
        enumerateDevices,
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });
    const emissions: boolean[] = [];
    const stop = watchCameraAvailability((available) => {
      emissions.push(available);
    });
    try {
      await Promise.resolve();
      expect(emissions).toEqual([true]);
      stub.setWide(true);
      expect(emissions).toEqual([true, false]);
      expect(enumerateDevices).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });

  test("web resize from wide to phone starts probing", async () => {
    const { window } = configureWindow("");
    const stub = matchMediaStub(true);
    Object.assign(window, { matchMedia: stub.matchMedia });
    const enumerateDevices = mock(() =>
      Promise.resolve([{ kind: "videoinput" }]),
    );
    setGlobal("navigator", {
      mediaDevices: {
        getUserMedia: () => {},
        enumerateDevices,
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });
    const emissions: boolean[] = [];
    const stop = watchCameraAvailability((available) => {
      emissions.push(available);
    });
    try {
      expect(emissions).toEqual([false]);
      expect(enumerateDevices).not.toHaveBeenCalled();
      stub.setWide(false);
      await Promise.resolve();
      await Promise.resolve();
      expect(enumerateDevices).toHaveBeenCalledTimes(1);
      expect(emissions).toEqual([false, true]);
    } finally {
      stop();
    }
  });
});
