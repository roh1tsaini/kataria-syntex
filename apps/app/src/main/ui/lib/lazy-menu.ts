import { useCallback, useEffect, useState } from "react";

export type BaseUiMenuModule = typeof import("@base-ui/react/menu");

let loaded: BaseUiMenuModule | null = null;
let pending: Promise<BaseUiMenuModule> | null = null;

/**
 * Loads the Base UI Menu family on demand. The phone More menus render only
 * the action sheet, so the wide menu chunk stays off every phone open; a
 * failed load clears the pending promise so the next call retries.
 */
export function loadBaseUiMenu(): Promise<BaseUiMenuModule> {
  if (loaded) return Promise.resolve(loaded);
  pending ??= import("@base-ui/react/menu").then(
    (module) => {
      loaded = module;
      return module;
    },
    (error: unknown) => {
      pending = null;
      throw error;
    },
  );
  return pending;
}

/**
 * The Menu module once loaded, or null while loading or disabled. `failed`
 * lets the caller show a retry instead of a blank menu, and `load` starts a
 * fresh import after a failure.
 */
export function useBaseUiMenu(enabled: boolean) {
  const [module, setModule] = useState<BaseUiMenuModule | null>(loaded);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled || module) return;
    let active = true;
    setFailed(false);
    void loadBaseUiMenu().then(
      (next) => {
        if (active) setModule(next);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [enabled, module, attempt]);
  const load = useCallback(() => {
    if (module) return;
    setAttempt((value) => value + 1);
  }, [module]);
  return { module, failed, load };
}
