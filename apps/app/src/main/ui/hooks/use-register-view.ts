import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import { useLocation } from "react-router-dom";

export type RegisterView = "list" | "board";

const REGISTER_VIEW_PREFIX = "register-view:";
const viewCache = new Map<string, RegisterView | null>();
let cachedStorage: Storage | null = null;
let storageListenerAttached = false;

function parseRegisterView(value: string | null): RegisterView | null {
  return value === "board" || value === "list" ? value : null;
}

function attachStorageListener() {
  if (
    storageListenerAttached ||
    typeof window === "undefined" ||
    typeof window.addEventListener !== "function"
  ) {
    return;
  }
  storageListenerAttached = true;
  window.addEventListener("storage", (event) => {
    if (event.key === null) {
      viewCache.clear();
      return;
    }
    if (!event.key.startsWith(REGISTER_VIEW_PREFIX)) return;
    viewCache.set(event.key, parseRegisterView(event.newValue));
  });
}

function getStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function syncStorageCache(storage: Storage) {
  if (cachedStorage === storage) return;
  viewCache.clear();
  cachedStorage = storage;
}

function readSavedView(key: string): RegisterView | null {
  const storage = getStorage();
  if (!storage) return null;
  syncStorageCache(storage);
  attachStorageListener();
  if (viewCache.has(key)) return viewCache.get(key) ?? null;
  try {
    const parsed = parseRegisterView(storage.getItem(key));
    viewCache.set(key, parsed);
    return parsed;
  } catch {
    // The current URL still carries the choice when storage is unavailable.
    return null;
  }
}

export function useRegisterView(defaultView: RegisterView = "list") {
  const [params, setParams] = useLiveSearchParams();
  const location = useLocation();
  const requested = parseRegisterView(params.get("view"));
  const path = location.pathname.replace(/\/+$/, "") || "/";
  const key = path === "/" ? null : `${REGISTER_VIEW_PREFIX}${path}`;
  const saved = key ? readSavedView(key) : null;
  const view: RegisterView = requested ?? saved ?? defaultView;
  const setView = (nextView: RegisterView) => {
    if (key) {
      const storage = getStorage();
      if (storage) {
        syncStorageCache(storage);
        try {
          storage.setItem(key, nextView);
        } catch {
          // Keep the choice in the URL for the current visit.
        }
      }
      viewCache.set(key, nextView);
    }
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (!key && nextView === defaultView) next.delete("view");
        else next.set("view", nextView);
        return next;
      },
      { replace: true, state: location.state, preventScrollReset: true },
    );
  };
  return { view, setView };
}
