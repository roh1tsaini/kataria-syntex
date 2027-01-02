// Self-hosted Inter Variable with its optical-size axis (latin and latin-ext).
// Bundled by Vite, so the app renders offline in Electron and Capacitor Android.
import "@/ui/fonts.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { appQueryClient } from "@/lib/query";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { configureToasts } from "@kataria-syntex/app-core/toast";
import { toast } from "@/ui/components/toast";
import "@/ui/globals.css";
// Part of the eager boot stylesheet set with globals.css. This is the frame
// CSS the boot frame, route skeletons and page headers draw from: the app
// scroll host, the page column, the headers and the brand lockup. It is
// imported here, above the App import, so its cascade sits ahead of
// shell.css, which carries the chrome only a mounted shell wears (sidebar,
// top bar, drawer, tab strip) and arrives with the boot frame and the lazy
// shell chunk both.
import "@/ui/components/shell-frame.css";
import { App, prefetchRoute, prefetchRouteData } from "@/ui/App";
import { initTheme } from "@/ui/hooks/use-theme";
import { initKeyboardInset } from "@/ui/lib/keyboard-inset";
import {
  configureWebCore,
  initializeDesktopChrome,
  hydrateAndroidStorage,
  initAndroidDeepLinks,
  isAndroid,
  prewarmAndroidToken,
} from "@/lib/platform";
import { listenForStationJobs } from "@/lib/platform-station";
import { restoreAddress } from "@/lib/restart-memory";
import { TaskSkeleton } from "@/ui/components/page-skeletons";
import { WORK_LAYER_PARAM } from "@/ui/lib/work-layer-param";
import { ShellBootSkeleton } from "@/ui/components/shell-boot-skeleton";
import { prewarmDevicePermissions } from "@/lib/device-permissions";
import { reloadOnStaleChunk } from "@/lib/lazy-route";
import { installWorkShortcuts } from "@/ui/lib/work-shortcuts";
import { onActiveCompanyReady, useMasters } from "@/store/masters";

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
// Capgo's readiness deadline starts before application network requests. The
// Android-only module loads beside route preloading; web and Electron never
// download its native updater code.
const androidWebReady = isAndroid()
  ? import("./lib/platform-android-web")
      .then(({ notifyAndroidWebBundleReady }) => notifyAndroidWebBundleReady())
      .catch(() => undefined)
  : null;

// The entry document is always the "/" route: any shell that hands it a
// literal /index.html path would land the router on the 404 route.
if (location.pathname.endsWith("/index.html")) {
  history.replaceState(
    null,
    "",
    location.pathname.slice(0, -"index.html".length),
  );
}

// After an update restart the app opens on the page it closed on.
restoreAddress();

// Preload AppShell and the active route chunk before awaiting Android storage
// hydration so chunk fetches overlap with LocalCache.readAll(). No profile is
// hydrated yet, so this pass can only start chunks; the landing route's first
// query is seeded below, once bootstrap() has an account to scope it to.
prefetchRoute(location.pathname);

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("Root element #root not found");
const root = createRoot(rootEl);

// Android's sync storage is a session map over async Preferences, so hydrate it
// before the app renders so the offline engine never reads an empty store.
// The boot skeleton paints first, though: it is the same frame the app shows
// while auth resolves, so the swap below is invisible and first paint no
// longer waits on the storage round-trip.
if (isAndroid()) {
  // The saved token comes out of the keystore in a separate bridge call. Start
  // it before the storage read so both waits overlap instead of queueing.
  prewarmAndroidToken();
  root.render(
    <BrowserRouter useTransitions={false}>
      <ShellBootSkeleton />
    </BrowserRouter>,
  );
  // Finish the readiness signal before auth or business API requests start.
  if (androidWebReady) await androidWebReady;
  await hydrateAndroidStorage();
  // Deep links (threads:// and the release origin's /login/scan/<id>) hand
  // the app a URL on launch or resume. Wired before the app renders so a
  // cold-start link routes the initial location instead of arriving after the
  // router already painted the default route.
  void initAndroidDeepLinks();
}
configureToasts({
  success: (title, description) => toast.success(title, { description }),
  error: (title, description) => toast.error(title, { description }),
  update: (title, description) => toast.update(title, { description }),
});

// These three start together rather than one after another:
// - bootstrap() hydrates the cached user synchronously, then reconciles it
//   with the server.
// - Device permissions are read per platform and only feed the setup screen.
// - The active route's chunk and data, then the master lists every form picks
//   from. Masters need a signed-in account, not a confirmed one, so they load
//   beside /auth/me instead of after it.
void useAuth.getState().bootstrap();
prewarmDevicePermissions();
// Only the query is left to seed: the chunks above are already downloading,
// and the profile bootstrap() just hydrated is what the landing route's first
// query needs to run at all.
prefetchRouteData(location.pathname + location.search);
// That seed runs before companies arrive, so it reads the company that was open
// last, and the first rows come beside the company list instead of after it.
// A device with none stored, or whose company is gone, is seeded once more with
// the first company the load picks; for everyone else that pass finds the read
// already done. No page shows a company before the list has confirmed it.
const stopLandingSeed = onActiveCompanyReady(() => {
  stopLandingSeed();
  prefetchRouteData(location.pathname + location.search);
});
if (useAuth.getState().user) {
  void useMasters
    .getState()
    .load()
    .catch(() => undefined);
}

initializeDesktopChrome();
listenForStationJobs();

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
// (public/_headers): index.html revalidates on every navigation.

// Vite fires this before React's lazy catch sees the failure. Route it
// through the same per-asset guard so one deploy gets one reload.
window.addEventListener("vite:preloadError", (event) => {
  if (reloadOnStaleChunk(event.payload)) event.preventDefault();
});

// An address that opens a form or a record paints as that form or record. Its
// loading frame is a small file of its own, so it lands before the first paint.
if (new URLSearchParams(location.search).has(WORK_LAYER_PARAM))
  await TaskSkeleton.preload().catch(() => undefined);

root.render(
  <StrictMode>
    <QueryClientProvider client={appQueryClient}>
      {/* Commit the location with shell controls. The shell defers page content itself. */}
      <BrowserRouter useTransitions={false}>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
