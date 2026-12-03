// Self-hosted Inter Variable with its optical-size axis (latin and latin-ext).
// Bundled by Vite, so the app renders offline in Electron and Capacitor Android.
import "@/ui/fonts.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { appQueryClient } from "@/lib/query";
import { configureToasts, useAuth } from "@kataria-syntex/app-core";
import { toast } from "@/ui/components/toast";
import "@/ui/globals.css";
// Part of the eager boot shell stylesheet set with globals.css: the shell
// chunk that otherwise carries it loads after first paint, and the
// ShellBootSkeleton and route skeletons draw from it. Both stay above the
// App import so in dev mode the base styles evaluate before any component
// CSS the app graph pulls in.
import "@/ui/components/shell.css";
import { App, prefetchRoute } from "@/ui/App";
import { initTheme } from "@/ui/hooks/use-theme";
import { initKeyboardInset } from "@/ui/lib/keyboard-inset";
import {
  configureWebCore,
  initializeDesktopChrome,
  hydrateAndroidStorage,
  initAndroidDeepLinks,
  isAndroid,
} from "@/lib/platform";
import { reloadOnStaleChunk } from "@/lib/lazy-route";
import { installWorkShortcuts } from "@/ui/lib/work-shortcuts";

initTheme();
// One soft-keyboard subscription for every shell: page scrollers, sheets and
// the scan pill read the same occlusion state (ui/lib/keyboard-inset.ts).
initKeyboardInset();
// Shell shortcuts answer from the first paint: the shell mounts only after
// sign-in resolves, so a key pressed before that is queued, not dropped.
installWorkShortcuts();

// Shell boot: adapter (host/token/storage/network seam) + toast sink before
// the first render, so no store or API call can run unconfigured.
configureWebCore(__APP_VERSION__);

// The entry document is always the "/" route: any shell that hands it a
// literal /index.html path would land the router on the 404 route.
if (location.pathname.endsWith("/index.html")) {
  history.replaceState(
    null,
    "",
    location.pathname.slice(0, -"index.html".length),
  );
}

// Preload AppShell and the active route chunk before awaiting Android storage
// hydration so chunk fetches overlap with LocalCache.readAll().
prefetchRoute(location.pathname);

// Android's sync storage is a session map over async Preferences — hydrate it
// before the first render so the offline engine never reads an empty store.
if (isAndroid()) {
  await hydrateAndroidStorage();
  // Deep links (kataria:// and the release origin's /login/scan/<id>) hand
  // the app a URL on launch or resume. Wired before first render so a
  // cold-start link routes the initial location instead of arriving after the
  // router already painted the default route.
  void initAndroidDeepLinks();
}
configureToasts({
  success: (title, description) => toast.success(title, { description }),
  error: (title, description) => toast.error(title, { description }),
  update: (title, description) => toast.update(title, { description }),
});

void useAuth.getState().bootstrap();

initializeDesktopChrome();

// Native Select All can still create a range in a read-only field despite CSS.
document.addEventListener("select", (event) => {
  const field = event.target;
  if (
    !(
      field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
    ) ||
    field.matches(":read-write")
  ) {
    return;
  }

  const end = field.selectionEnd;
  if (end !== null && field.selectionStart !== end) {
    field.setSelectionRange(end, end);
  }
});

// No service worker anywhere: web freshness rides the HTTP cache headers
// (public/_headers) — index.html revalidates on every navigation.

// Vite fires this before React's lazy catch sees the failure. Route it
// through the same per-asset guard so one deploy gets one reload.
window.addEventListener("vite:preloadError", (event) => {
  if (reloadOnStaleChunk(event.payload)) event.preventDefault();
});

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("Root element #root not found");

createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={appQueryClient}>
      {/* Commit the location with shell controls. The shell defers page content itself. */}
      <BrowserRouter useTransitions={false}>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
