import { createContext, useCallback, useContext, type ReactNode } from "react";
import { useLocation, useNavigate, type Location } from "react-router-dom";

/**
 * Modal routes (`/settings`, App.tsx): the overlay renders at the modal
 * pathname while the shell underneath keeps rendering the screen it was
 * opened from. That background location is the shell's truth for anything
 * structural — page-transition key, skeleton lookup, scroll resets — because
 * the overlay's own pathname must never remount or reset the screen behind
 * it.
 */
const BackgroundLocationContext = createContext<Location | null>(null);

export function BackgroundLocationProvider({
  value,
  children,
}: {
  value: Location | null;
  children: ReactNode;
}) {
  return (
    <BackgroundLocationContext.Provider value={value}>
      {children}
    </BackgroundLocationContext.Provider>
  );
}

/** The shell's effective view pathname: the background screen's while a modal
 *  route is open, the real pathname otherwise. */
export function useViewPathname(): string {
  const background = useContext(BackgroundLocationContext);
  const location = useLocation();
  return background?.pathname ?? location.pathname;
}

const SETTINGS_PATH = "/settings";

/** A direct `/settings` load has no screen behind it — the window opens over
 *  Home. */
const HOME_BACKGROUND: Location = {
  pathname: "/",
  search: "",
  hash: "",
  state: null,
  key: "settings-background",
};

/** `/settings/` resolves to the same overlay as `/settings`. */
function isSettingsPath(pathname: string): boolean {
  return pathname.replace(/\/+$/, "") === SETTINGS_PATH;
}

/** The screen to keep rendering while `/settings` is open, or null when it is
 *  not the current route — App.tsx gates the overlay and the background
 *  router on this one value. */
export function settingsBackground(location: Location): Location | null {
  if (!isSettingsPath(location.pathname)) return null;
  const state = location.state as { background?: Location } | null;
  return state?.background ?? HOME_BACKGROUND;
}

/** Closing the settings overlay: back to the screen it was opened from, or
 *  Home for a direct load. */
export function useCloseSettings(): () => void {
  const location = useLocation();
  const navigate = useNavigate();
  return useCallback(() => {
    if (!isSettingsPath(location.pathname)) return;
    const state = location.state as { background?: Location } | null;
    if (state?.background) {
      navigate(-1);
    } else {
      navigate("/", { replace: true });
    }
  }, [location, navigate]);
}
