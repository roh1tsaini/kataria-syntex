import { defineConfig, type Plugin, type UserConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import tailwindcss from "@tailwindcss/vite";
import { createHash } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { plainSelectors } from "./scripts/plain-selectors.ts";

// Single source of truth for the app version across both shells (web,
// Electron). Baked into the renderer as __APP_VERSION__.
const APP_VERSION = (
  JSON.parse(
    readFileSync(resolve(import.meta.dirname, "package.json"), "utf8"),
  ) as { version: string }
).version;

// The UI suite loads its regression fixtures straight from the repo
// (`/tests/ui/fixtures/buttons.html` and friends), which only the dev server
// serves. A UI-test build emits those pages as extra entries so the static
// Dev mode server answers the same URLs. Production never sees them.
const UI_TEST_PAGES = [
  "buttons",
  "contrast",
  "controls",
  "overlays",
  "text-size",
] as const;

/**
 * Modules a UI spec imports at runtime by its dev-server URL, keyed by entry
 * name. Each is already on the app's own module graph, so the emitted entry
 * re-exports that module rather than copying it: the store stays the single
 * instance the screen reads, and it must keep the exact URL the spec asks
 * for, which a hashed `/assets/` name would not.
 */
const UI_TEST_MODULES: Record<string, { source: string; output: string }> = {
  "account-caches": {
    source: "tests/ui/fixtures/account-caches.ts",
    output: "tests/ui/fixtures/account-caches.ts",
  },
  "toast-store": {
    source: "src/main/ui/components/toast-store.ts",
    output: "src/main/ui/components/toast-store.ts",
  },
};

// Injects the backend origin into the CSP at build time. Installed shells
// (Electron app://bundle) may not be same-origin with the
// API, so the built HTML allowlists APP_URL / VITE_API_URL. Local builds
// with neither set drop the placeholder and stay same-origin only.
function appOrigin(): Plugin {
  return {
    name: "threads-app-origin",
    transformIndexHtml(html) {
      const raw = process.env.APP_URL ?? process.env.VITE_API_URL ?? "";
      if (!raw) {
        return html.replace(" https://CHANGE_ME_APP_ORIGIN", "");
      }
      const origin = `https://${raw.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
      const hint =
        `  <link rel="preconnect" href="${origin}" crossorigin />\n` +
        `  <link rel="dns-prefetch" href="${origin}" />\n`;
      return html
        .replaceAll("https://CHANGE_ME_APP_ORIGIN", origin)
        .replace("</head>", `${hint}</head>`);
    },
  };
}

// The Vite HMR socket is a development-only grant: connect-src must reach the
// dev server's own port while serving, and no build (web, Android bundle,
// Electron) may allow a cleartext socket to a port any local process can
// bind. Replacing the source and its leading space with nothing keeps the
// built directive list clean.
function devWsSource(): Plugin {
  let serving = false;
  let port = 1420;
  return {
    name: "threads-dev-ws-source",
    configResolved(config) {
      serving = config.command === "serve";
      port = config.server.port;
    },
    transformIndexHtml: {
      order: "post",
      handler: (html) =>
        html.replaceAll(
          " CHANGE_ME_DEV_WS",
          serving ? ` ws://localhost:${port}` : "",
        ),
    },
  };
}

// Inter carries every letter in the app, and its latin face is the only font
// the first paint needs. Preloading that one emitted asset keeps the swap off
// the critical path; the other subsets stay discovered from CSS. Dev is
// untouched: the hashed name only exists in a build.
const INTER_LATIN_ASSET = /^assets\/inter-latin-opsz-normal-[\w-]+\.woff2$/;

function fontPreload(): Plugin {
  return {
    name: "threads-font-preload",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        if (ctx.path.split("/").pop() !== "index.html") return html;
        const font = Object.keys(ctx.bundle ?? {}).find((fileName) =>
          INTER_LATIN_ASSET.test(fileName),
        );
        if (!font) return html;
        const tag = `<link rel="preload" as="font" type="font/woff2" href="/${font}" crossorigin />`;
        return html.replace("</head>", `  ${tag}\n  </head>`);
      },
    },
  };
}

// theme-init.js applies the saved theme before the first frame, so it has to
// stay a synchronous script in <head>. From public/ it was fetched as an
// unhashed URL, which the deploy serves with must-revalidate: one blocking
// round trip on every cold load and every reload before anything paints.
// Emitting the same bytes as a content-hashed asset under /assets/ inherits the
// immutable year-long Cache-Control on Workers and Electron, and moving the tag
// to the end of <head> lets the preload scanner reach the stylesheet, the
// modulepreload links and the font first. It still runs before <body> parses.
// public/theme-init.js is the source the dev server serves; a production build
// emits only the hashed asset (see `themeInitAsset` below).
const THEME_INIT_FILE = "public/theme-init.js";
const THEME_INIT_TAG = '<script src="/theme-init.js"></script>';
const THEME_INIT_COMMENT =
  "<!-- Color, skin and text size applied before paint. -->";
/** The documents this app deploys; every other HTML entry is a test fixture. */
const APP_PAGE_FILES = new Set([
  "index.html",
  "whatsapp.html",
  "whatsapp-menu.html",
]);

/**
 * The hashed asset path and bytes for public/theme-init.js. The hash is
 * computed here rather than by the bundler: an emitted asset has no name to
 * look up until the bundle is written, and the path has to be known while the
 * HTML is transformed.
 */
function themeInitOutput(): { fileName: string; source: string } {
  const source = readFileSync(
    resolve(import.meta.dirname, THEME_INIT_FILE),
    "utf8",
  );
  const hash = createHash("sha256").update(source).digest("hex").slice(0, 12);
  return { fileName: `assets/theme-init-${hash}.js`, source };
}

function themeInitAsset(keepPublicCopy: boolean): Plugin {
  let outDir = "";
  return {
    name: "threads-theme-init-asset",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      // The source stays in public/ because the dev server and the UI-test
      // fixture pages read it at /theme-init.js. A deploy must not publish a
      // second, unhashed copy of it under the revalidate rule, and the two app
      // documents already carry the hashed asset, so the copy is dropped from
      // the production output.
      if (keepPublicCopy) return;
      rmSync(join(outDir, "theme-init.js"), { force: true });
    },
    buildStart() {
      // One build, one asset; both HTML entries point at it.
      const { fileName, source } = themeInitOutput();
      this.emitFile({ type: "asset", fileName, source });
    },
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        // Only the app's own documents. A UI-test build also emits the suite's
        // fixture pages, and those read what this script applied in the order
        // they authored; the dev server leaves them alone, so a build must too.
        const page = ctx.path.split("/").pop() ?? "";
        if (!APP_PAGE_FILES.has(page) || !html.includes(THEME_INIT_TAG))
          return html;
        const { fileName } = themeInitOutput();
        const withoutEarlyTag = html
          .split("\n")
          .filter((line) => {
            const trimmed = line.trim();
            return trimmed !== THEME_INIT_TAG && trimmed !== THEME_INIT_COMMENT;
          })
          .join("\n");
        return withoutEarlyTag.replace(
          "</head>",
          `  <script src="/${fileName}"></script>\n  </head>`,
        );
      },
    },
  };
}

/**
 * The extra entries a UI-test build emits. The dev server reads the whole
 * repo, so the suite's fixture pages and its runtime module imports work
 * there without a build step; the static Dev mode server can only serve what
 * the build wrote, so each entry reproduces the URL the spec asks for.
 */
function uiTestInputs(): Record<string, string> {
  const pages = Object.fromEntries(
    UI_TEST_PAGES.map((page) => [
      page,
      resolve(import.meta.dirname, `tests/ui/fixtures/${page}.html`),
    ]),
  );
  const modules = Object.fromEntries(
    Object.entries(UI_TEST_MODULES).map(([entry, { source }]) => [
      entry,
      resolve(import.meta.dirname, source),
    ]),
  );
  return { ...pages, ...modules };
}

/** Every entry keeps Vite's hashed asset path except the spec-loaded modules. */
function uiTestEntryFileNames(chunk: { name: string }): string {
  return UI_TEST_MODULES[chunk.name]?.output ?? "assets/[name]-[hash].js";
}

// Web build, served same-origin by the Hono server in production.
// Electron packages the same renderer output (see electron/build.ts for
// main/preload).
export default defineConfig(async ({ command, mode, isPreview }) => {
  const devMode = mode === "dev-mode";
  const uiTest = devMode && process.env.KC_UI_TEST === "1";
  // Dev mode runs from the dev server only. A UI-test run is the one
  // exception: its static server builds the same bundle into `dist-test/`,
  // which keeps a plain `vite build --mode dev-mode` local-only.
  if (devMode && !uiTest && (command !== "serve" || isPreview)) {
    throw new Error("Dev mode is local-only. Use bun run dev:mode.");
  }
  // devPlugin() is dev-server middleware (it answers /api/* from the local
  // Dev mode API), so a dev-mode build leaves it out.
  const devModePlugins =
    devMode && command === "serve"
      ? [(await import("./scripts/dev-mode/plugin.ts")).devPlugin()]
      : [];

  return {
    // Public build inputs come from the process/CI. The renderer never reads private environment files.
    envDir: false,
    envPrefix: devMode ? [] : undefined,
    define: {
      __APP_VERSION__: JSON.stringify(APP_VERSION),
      ...(devMode
        ? { "import.meta.env.VITE_API_URL": JSON.stringify("") }
        : {}),
      // The Android permissions preview bridge is dev-mode-only and reads
      // `import.meta.env.DEV` (lib/platform.ts), so a dev-mode *build* would
      // fold it away while the same bundle in the dev server keeps it. The UI
      // tests drive it through `?androidPermissions=1`, so the test build pins
      // the literal the dev server bakes. Production builds never see this.
      ...(uiTest ? { "import.meta.env.DEV": "true" } : {}),
    },
    plugins: [
      ...devModePlugins,
      appOrigin(),
      devWsSource(),
      fontPreload(),
      themeInitAsset(uiTest),
      react(),
      tailwindcss(),
    ],
    // Read by the build's minifier only: the dev server keeps CSS as written.
    css: {
      lightningcss: { visitor: plainSelectors },
    },
    resolve: {
      alias: [
        { find: "@", replacement: resolve(import.meta.dirname, "src/main") },
      ],
      // Bun can physically nest react under apps/app even when versions match,
      // which splits react (nested) from react-dom (hoisted) into two instances,
      // so hooks then crash with "Cannot read properties of null (reading
      // 'useRef')". Pin every react import to one copy.
      dedupe: ["react", "react-dom"],
    },
    clearScreen: false,
    // The QR reader runs in a module worker whose jsqr import is dynamic. The
    // worker owns the only jsQR copy: the page graph imports no jsqr, because
    // a second dynamic import shipped a second full copy of the decoder.
    worker: { format: "es" },
    server: {
      // A browser journey must not lose an open form to a development reload.
      hmr: uiTest ? false : undefined,
      watch: uiTest ? null : undefined,
      port: 1420,
      strictPort: true,
      host:
        !devMode && process.env.KC_DEV_LAN === "1" ? "0.0.0.0" : "localhost",
      proxy: devMode
        ? undefined
        : {
            "/api": {
              target: process.env.VITE_PROXY_TARGET ?? "http://localhost:3000",
              changeOrigin: false,
            },
          },
    },
    preview: {
      port: 1420,
      host: process.env.KC_DEV_LAN === "1" ? "0.0.0.0" : "localhost",
      proxy: {
        "/api": {
          target: process.env.VITE_PROXY_TARGET ?? "http://localhost:3000",
          changeOrigin: false,
        },
      },
    },
    build: {
      // Every supported engine preloads modules natively; the polyfill would
      // otherwise become an extra shared chunk once there are two pages.
      modulePreload: { polyfill: false },
      rolldownOptions: {
        // The desktop WhatsApp window's title bar and attach card are a
        // separate small page (electron/whatsapp/window.ts).
        // A spec imports some modules by URL, so those entries must keep their
        // exports instead of collapsing to a bare import of the shared chunk.
        ...(uiTest ? { preserveEntrySignatures: "strict" as const } : {}),
        input: {
          index: resolve(import.meta.dirname, "index.html"),
          whatsapp: resolve(import.meta.dirname, "whatsapp.html"),
          whatsappMenu: resolve(import.meta.dirname, "whatsapp-menu.html"),
          ...(uiTest ? uiTestInputs() : {}),
        },
        output: {
          ...(uiTest ? { entryFileNames: uiTestEntryFileNames } : {}),
          codeSplitting: {
            minSize: 0,
            groups: [
              {
                name: "vendor-react",
                test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                priority: 100,
              },
              {
                name: "vendor-router",
                test: /node_modules[\\/](react-router|react-router-dom)[\\/]/,
                priority: 90,
              },
              {
                // The shared overlay core: floating focus, portal, tree,
                // dismiss and click hooks plus the transition and popup
                // internals every family reads. Dialog owns the same modules
                // it always did, so splitting them out of the dialog chunk
                // adds only chunk overhead to the shell closure. Select, menu,
                // drawer and the progress/separator chunk read this instead of
                // importing the dialog family.
                name: "vendor-overlay-shared",
                test: /node_modules[\\/](?:@base-ui[\\/]react[\\/](?:floating-ui-react[\\/](?:components|utils)[\\/]|floating-ui-react[\\/]hooks[\\/](?:useClick|useDismiss|useSyncedFloatingRootContext)\.|floating-ui-react[\\/]utils\.|internals[\\/](?:use-button[\\/]|(?:TransitionStatusDataAttributes|stateAttributesMapping|useAnimationsFinished|useOpenChangeComplete|useTransitionStatus|useUnmountAfterClose|constants|composite[\\/]composite|composite[\\/]root[\\/]CompositeRootContext|useRenderElement|useBaseUiId|getStateAttributesProps|reasons|reason-parts|createBaseUIEventDetails|useValueChanged)\.)|utils[\\/](?:popups[\\/](?!useTriggerFocusGuards\.)|(?:CommonPopupDataAttributes|CommonTriggerDataAttributes|FocusGuard|InternalBackdrop|NullStore|getFiniteAnimations|popupStateMapping|resolveRef|useOpenInteractionType)\.)|tooltip[\\/]trigger[\\/]TooltipTriggerDataAttributes\.)|@base-ui[\\/]utils[\\/](?!areArraysEqual\.|clamp\.|formatNumber\.|isElementDisabled\.|stringifyLocale\.|useControlled\.|useOnFirstRender\.|usePreviousValue\.)|@floating-ui[\\/]utils[\\/]|use-sync-external-store[\\/])/,
                priority: 19,
              },
              {
                // Small utilities shared by select, menu, drawer and the
                // progress/separator chunk but not read by dialog. Keeping
                // them out of `vendor-overlay-shared` keeps the shell's dialog
                // closure at the same module set as before the split.
                name: "vendor-overlay-utils",
                test: /node_modules[\\/](?:@base-ui[\\/]utils[\\/](?:areArraysEqual|clamp|formatNumber|isElementDisabled|stringifyLocale|useControlled|useOnFirstRender|usePreviousValue)\.|@base-ui[\\/]react[\\/](?:utils[\\/](?:scrollable|useRegisteredLabelId)\.|separator[\\/]SeparatorDataAttributes\.))/,
                priority: 18.8,
              },
              {
                // Floating positioning, list navigation, typeahead, hover and
                // focus hooks, composite lists and the @floating-ui core that
                // select and menu share. Dialog does not read this chunk, so
                // the shell never downloads positioning for a confirm dialog.
                name: "vendor-overlay-positioning",
                test: /node_modules[\\/](?:@base-ui[\\/]react[\\/](?:floating-ui-react[\\/](?:hooks[\\/]|middleware[\\/]|safePolygon\.)|internals[\\/](?:(?:composite[\\/](?:list|item)|csp-context|direction-context)[\\/]|(?:filter|getDisabledMountTransitionStyles|itemEquality|resolveValueLabel|serializeValue|useAnchorPositioning|useInitialLiveRegionTextMutation|resolvePopupLabel|resolveRenderedId|useItemRegistry|useTriggerSwitchTransition)\.)|utils[\\/](?:CommonPositionerCssVars|ItemIndicator|adaptiveOriginConstants|getHighlightReason|getPseudoElementBounds|hideMiddleware|resolveAriaLabelledBy|scrollEdges|styles|useAnchoredPopupScrollLock|usePositioner|closePart|popups[\\/]useTriggerFocusGuards|useMixedToggleClickHandler)\.|toolbar[\\/]root[\\/]ToolbarRootContext\.)|@floating-ui[\\/](?:core|dom|react-dom)[\\/])/,
                priority: 18.5,
              },
              {
                // One overlay family per chunk, claimed ahead of the catch-all
                // below. Dialog imports only `vendor-overlay-shared`; select
                // and menu import shared, positioning and utils; the
                // progress/separator chunk imports shared and utils only.
                // Drawer imports dialog because Base UI Drawer is built on
                // Dialog (DialogRootContext, DialogPortal, DialogTitle and
                // friends), which is a real dependency rather than chunk
                // capture. No family imports select or menu.
                name: "vendor-overlay-dialog",
                test: /node_modules[\\/](?:@base-ui)[\\/]react[\\/](?:dialog|alert-dialog)[\\/]/,
                priority: 18,
              },
              {
                name: "vendor-overlay-drawer",
                test: /node_modules[\\/](?:@base-ui)[\\/]react[\\/](?:drawer)[\\/]/,
                priority: 17,
              },
              {
                name: "vendor-overlay-select",
                test: /node_modules[\\/](?:@base-ui)[\\/]react[\\/]select[\\/]/,
                priority: 16,
              },
              {
                // Apart from select: every list page has a plain select, and
                // only a form has a field that searches as it is typed in.
                name: "vendor-overlay-combobox",
                test: /node_modules[\\/](?:@base-ui)[\\/]react[\\/](?:combobox|autocomplete)[\\/]/,
                priority: 16,
              },
              {
                name: "vendor-overlay-menu",
                test: /node_modules[\\/](?:@base-ui)[\\/]react[\\/](?:menu|context-menu|menubar|popover|tooltip|preview-card)[\\/]/,
                priority: 15,
              },
              {
                // The remaining base-ui modules: progress and separator plus
                // any module no family or shared group claimed. It imports
                // `vendor-overlay-shared` and `vendor-overlay-utils` only, so
                // a page that shows a progress bar never downloads the dialog,
                // drawer, select or menu families. `shell-shared` claims its
                // own dependencies first, so the boot chunk reaches no overlay
                // family and this one is reachable only from lazy route and
                // sheet chunks.
                name: "vendor-ui-overlays",
                test: /node_modules[\\/](?:@base-ui|@floating-ui)[\\/]/,
                priority: 10,
              },
              {
                // Query and store state only. Virtualizer code belongs to the
                // register pages that render long lists, never to boot.
                name: "vendor-data",
                test: /node_modules[\\/](?:@tanstack[\\/](?:react-query|query-core)|zustand)[\\/]/,
                priority: 80,
              },
              {
                name: "vendor-capacitor",
                test: /node_modules[\\/]@capacitor[\\/]/,
                priority: 70,
              },
              {
                name: "vendor-zod",
                test: /node_modules[\\/]zod[\\/]/,
                priority: 60,
              },
              {
                // Appearance has no imports and is the only app-module runtime
                // dependency of whatsapp.html. Claim it before the shell so the
                // plain-DOM overlay never imports the shell's React dependency
                // closure just to read saved colors and text size.
                // Production captures only this pure module; UI tests keep Rolldown's recursive default, with purity guarded by chunk-graph.contract.test.ts.
                name: "appearance",
                test: /src[\\/]main[\\/]ui[\\/]lib[\\/]appearance\./,
                priority: 40,
                ...(uiTest ? {} : { includeDependenciesRecursively: false }),
              },
              {
                // The boot shell's own dependencies, shared by the shell chunk
                // and every page chunk. keyboard-inset stays here because the
                // first paint subscribes to it, and `shell-boot-skeleton` stays
                // because that is the frame painted before the shell mounts.
                // `page-skeletons`, `register-chrome` and `register-loading`
                // are reached through `shell-boot-skeleton`'s dependency
                // capture; the select trigger class lives in
                // `ui/lib/select-trigger-class`, so that capture stays off
                // the select overlay family. The theme hook, the
                // shortcut table, the shell's session and document helpers,
                // the overlay registry, `cn`, the form-factor and
                // loading-delay hooks, the work-route map and the nav config
                // are all read before the first paint, so naming them here
                // reaches the browser inside this one chunk instead of four
                // more requests.
                name: "shell-shared",
                test: /src[\\/]main[\\/](?:lib[\\/](?:platform|platform-keyboard|platform-whatsapp|masters-api|device-permissions|work-route|lazy-route|warm-code)|store[\\/]masters|ui[\\/](?:lib[\\/](?:motion|keyboard-inset|work-shortcuts|session-hint|document-tabbed|overlay-registry|choice-open|cn|skeleton-presence|window-handoff|loaded-shape|date-iso|login-mode)|hooks[\\/](?:use-theme|use-form-factor)|components[\\/](?:icon-button|page-layout|page-header|shell-boot-skeleton|public-skeletons|phone-field|india-flag-icon|protected-route|error-boundary|title-bar|loading-button|toast|toast-store|nav-config|ui[\\/]lazy-boundary)))\./,
                priority: 30,
              },
              {
                // The shell's shared motion primitives: page transition, view
                // switch, expand/collapse. The signed-in shell, Home, the board
                // and the form chunks all read them, so no page group may claim
                // them. It stays out of `shell-shared` because only the
                // signed-in shell needs it and that chunk is preloaded on the
                // sign-in first paint.
                name: "shell-motion",
                test: /src[\\/]main[\\/]ui[\\/]components[\\/]ui[\\/]motion-helpers\./,
                minSize: 0,
                priority: 20,
              },
              {
                // Dialog and sheet primitives the shell's confirm and notice
                // dialogs mount. Claimed ahead of `ui-form-fields` so the
                // shell never pulls the picker, calendar and virtualizer stack
                // just to show a dialog.
                name: "ui-dialog",
                test: /src[\\/]main[\\/]ui[\\/]components[\\/]ui[\\/](?:dialog|alert-dialog|action-sheet|sheet-morph|sheet-motion|sheet-top-bar)\./,
                priority: 14,
              },
              {
                // The two small primitives the sign-in screen and scan-approve
                // read directly. Claimed ahead of `ui-form-fields` so that
                // chunk does not capture them and pull the overlay stack
                // into guest pages.
                name: "ui-form-primitives",
                test: /src[\\/]main[\\/]ui[\\/]components[\\/]ui[\\/](?:field|label)\./,
                priority: 13,
              },
              {
                // What a list page needs of the form stack: the windowed rows
                // and the plain select of its toolbar. Claimed ahead of
                // `ui-form-fields`, which would take them along with every
                // picker and the calendar.
                name: "vendor-virtual",
                test: /node_modules[\\/]@tanstack[\\/](?:react-virtual|virtual-core)[\\/]/,
                priority: 65,
              },
              {
                name: "ui-select",
                test: /src[\\/]main[\\/]ui[\\/]components[\\/]ui[\\/]select\./,
                priority: 12.5,
              },
              {
                // Fields only a dialog or a form screen mounts: pickers, date
                // fields, the calendar and the weight keypad.
                // Nothing the sign-in screen or the shell paints first reads
                // them, so they stay off that path while the small primitives
                // above ride with their importers.
                name: "ui-form-fields",
                test: /src[\\/]main[\\/]ui[\\/]components[\\/](?:ui[\\/](?:picker|combobox|date-field|calendar)|weight-input)\./,
                priority: 12,
              },
              {
                // Small form primitives the dialog and form screens mount.
                name: "ui-forms",
                test: /src[\\/]main[\\/](?:lib[\\/]indexed-errors|ui[\\/](?:hooks[\\/]use-pending-save-guard|components[\\/](?:disclosure-row|lead-tile|screen-notice|suffix-input|ui[\\/](?:badge|checkbox|textarea|sliding-choice))))\./,
              },
              {
                // The search category list is read by the shell's Search page
                // and by the register query modules. Its own tiny chunk keeps
                // the shell from pulling the query modules and Zod just to
                // render the category chips.
                name: "search-categories",
                test: /packages[\\/]shared[\\/]src[\\/]search-categories\./,
                minSize: 0,
                priority: 25,
              },
              {
                // The order and lot rules every board and list works with. They
                // import no Zod, and Home needs nothing more: left to
                // `register-queries` they brought the schemas along.
                name: "flow-rules",
                test: /packages[\\/]shared[\\/]src[\\/](?:flow-core|orders-core|weight)\./,
                minSize: 0,
                priority: 25,
              },
              {
                // The register query modules a route prefetches as soon as it
                // mounts. Left to automatic chunking each one became its own
                // sliver chunk of a re-export, so a register paid ten requests
                // for what is one module graph. `minSize: 0` keeps the group
                // even when the captured modules minify below the global floor.
                // Nothing here is reachable from boot: every entry in this list
                // is imported by a lazy page or its loader.
                name: "register-queries",
                test: /src[\\/]main[\\/]lib[\\/](?:master-register-queries|orders-queries|operation-queries|recycle-bin-queries)\./,
                minSize: 0,
              },
            ],
          },
        },
      },
      target: "es2022",
      // A UI-test build is a Dev mode bundle for the Playwright static server.
      // It writes its own folder so it can never clobber the production
      // `dist/` the Worker deploys from.
      outDir: uiTest ? "dist-test" : "dist",
      emptyOutDir: true,
    },
  } satisfies UserConfig;
});
