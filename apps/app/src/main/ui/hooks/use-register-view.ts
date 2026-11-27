import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import { useLocation } from "react-router-dom";

export type RegisterView = "list" | "board";

export function useRegisterView(defaultView: RegisterView = "list") {
  const [params, setParams] = useLiveSearchParams();
  const location = useLocation();
  const requested = params.get("view");
  const path = location.pathname.replace(/\/+$/, "") || "/";
  const key = path === "/" ? null : `register-view:${path}`;
  let saved: string | null = null;
  if (key) {
    try {
      saved = localStorage.getItem(key);
    } catch {
      // The current URL still carries the choice when storage is unavailable.
    }
  }
  const view: RegisterView =
    requested === "board" || requested === "list"
      ? requested
      : saved === "board" || saved === "list"
        ? saved
        : defaultView;
  const setView = (nextView: RegisterView) => {
    if (key) {
      try {
        localStorage.setItem(key, nextView);
      } catch {
        // Keep the choice in the URL for the current visit.
      }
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
