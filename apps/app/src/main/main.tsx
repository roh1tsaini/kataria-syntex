import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { appQueryClient } from "@/lib/query";
import { configureToasts } from "@kataria-syntex/app-core";
import { toast } from "@/ui/components/toast";
import { App } from "@/ui/App";
import { initTheme } from "@/ui/hooks/use-theme";
import {
  configureWebCore,
  initializeDesktopChrome,
  hydrateAndroidStorage,
  initAndroidDeepLinks,
  isAndroid,
} from "@/lib/platform";
import { reloadOnStaleChunk } from "@/lib/lazy-route";
import "@/ui/globals.css";

initTheme();

// Shell boot: adapter (host/token/storage/network seam) + toast sink before
// the first render, so no store or API call can run unconfigured.
configureWebCore(__APP_VERSION__);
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
  success: (title, description) =>
    toast.success(title, { description, duration: 4000 }),
  error: (title, description) =>
    toast.error(title, { description, duration: 8000 }),
});

// The entry document is always the "/" route: any shell that hands it a
// literal /index.html path would land the router on the 404 route.
if (location.pathname.endsWith("/index.html")) {
  history.replaceState(
    null,
    "",
    location.pathname.slice(0, -"index.html".length),
  );
}

initializeDesktopChrome();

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
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
