import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { SECTIONS } from "@/ui/components/nav-config";
import { useFormFactor } from "@/ui/hooks/use-form-factor";

const backgroundRoutes = new Set(
  SECTIONS.flatMap((section) => section.items)
    .map((item) => item.to)
    .filter((path) => path !== "/settings"),
);

export function settingsBackground(state: unknown): string | null {
  if (!state || typeof state !== "object" || !("settingsBackground" in state)) {
    return null;
  }
  const path = state.settingsBackground;
  return typeof path === "string" && backgroundRoutes.has(path.split(/[?#]/)[0])
    ? path
    : null;
}

export function useOpenSettings() {
  const location = useLocation();
  const navigate = useNavigate();
  const phone = useFormFactor();
  return useCallback(() => {
    if (phone) {
      if (
        location.pathname !== "/settings" ||
        location.search ||
        location.hash
      ) {
        navigate("/settings");
      }
      return;
    }
    if (location.pathname === "/settings") return;
    navigate("/settings", {
      state: {
        settingsBackground: `${location.pathname}${location.search}${location.hash}`,
      },
    });
  }, [location, navigate, phone]);
}
