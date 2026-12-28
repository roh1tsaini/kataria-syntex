import { useCallback, useState } from "react";
import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import { useLocation } from "react-router-dom";

export type OrdersViewMode = "rows" | "orders";

const STORAGE_KEY = "orders-view-mode";

function parseMode(value: string | null): OrdersViewMode | null {
  return value === "rows" || value === "orders" ? value : null;
}

/** The view Orders opens in on this device; `null` means the default, Rows. */
export function readSavedMode(): OrdersViewMode | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return parseMode(localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

function saveMode(mode: OrdersViewMode) {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Keep choice in URL/memory when storage is unavailable.
  }
}

/**
 * Remembers the user's single Orders switch ("Rows" or "Orders") on this
 * device, defaulting to "Rows" per the owner's order flow plan.
 */
export function useOrdersMode(): {
  mode: OrdersViewMode;
  setMode: (next: OrdersViewMode) => void;
} {
  const [params, setParams] = useLiveSearchParams();
  const location = useLocation();
  const [fallbackMode] = useState<OrdersViewMode>(
    () => readSavedMode() ?? "rows",
  );
  const urlMode = parseMode(params.get("view"));
  const mode: OrdersViewMode = urlMode ?? readSavedMode() ?? fallbackMode;

  const setMode = useCallback(
    (next: OrdersViewMode) => {
      saveMode(next);
      setParams(
        (current) => {
          const updated = new URLSearchParams(current);
          updated.set("view", next);
          return updated;
        },
        { replace: true, state: location.state, preventScrollReset: true },
      );
    },
    [location.state, setParams],
  );

  return { mode, setMode };
}
