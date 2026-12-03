import { defineConfig, type Plugin, type UserConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Single source of truth for the app version across both shells (web,
// Electron). Baked into the renderer as __APP_VERSION__.
const APP_VERSION = (
  JSON.parse(
    readFileSync(resolve(import.meta.dirname, "package.json"), "utf8"),
  ) as { version: string }
).version;

// Injects the backend origin into the CSP at build time. Installed shells
// (Electron app://bundle) may not be same-origin with the
// API, so the built HTML allowlists APP_URL / VITE_API_URL. Local builds
// with neither set drop the placeholder and stay same-origin only.
function appOrigin(): Plugin {
  return {
    name: "kataria-app-origin",
    transformIndexHtml(html) {
      const raw = process.env.APP_URL ?? process.env.VITE_API_URL ?? "";
      if (!raw) {
        return html.replace(" https://CHANGE_ME_APP_ORIGIN", "");
      }
      const origin = `https://${raw.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
      return html.replaceAll("https://CHANGE_ME_APP_ORIGIN", origin);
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
    name: "kataria-font-preload",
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

// Web build — served same-origin by the Hono server in production.
// Electron packages the same renderer output (see electron/build.ts for
// main/preload).
export default defineConfig(async ({ command, mode, isPreview }) => {
  const demo = mode === "demo";
  const uiTest = demo && process.env.KC_UI_TEST === "1";
  if (demo && (command !== "serve" || isPreview)) {
    throw new Error("The UI demo is local-only. Use bun run dev:demo.");
  }
  const demoPlugins = demo
    ? [(await import("./scripts/demo/plugin.ts")).demoPlugin()]
    : [];

  return {
    // Public build inputs come from the process/CI. The renderer never reads private environment files.
    envDir: false,
    envPrefix: demo ? [] : undefined,
    define: {
      __APP_VERSION__: JSON.stringify(APP_VERSION),
      ...(demo ? { "import.meta.env.VITE_API_URL": JSON.stringify("") } : {}),
    },
    plugins: [
      ...demoPlugins,
      appOrigin(),
      fontPreload(),
      react(),
      tailwindcss(),
    ],
    resolve: {
      alias: [
        // Browser tests script the scale reader; real builds never see this.
        ...(uiTest
          ? [
              {
                find: /^@\/lib\/scale-reading$/,
                replacement: resolve(
                  import.meta.dirname,
                  "tests/ui/fixtures/fake-scale-reading.ts",
                ),
              },
            ]
          : []),
        { find: "@", replacement: resolve(import.meta.dirname, "src/main") },
      ],
      // Bun can physically nest react under apps/app even when versions match,
      // which splits react (nested) from react-dom (hoisted) into two instances
      // — hooks then crash with "Cannot read properties of null (reading
      // 'useRef')". Pin every react import to one copy.
      dedupe: ["react", "react-dom"],
    },
    clearScreen: false,
    server: {
      // A browser journey must not lose an open form to a development reload.
      hmr: uiTest ? false : undefined,
      watch: uiTest ? null : undefined,
      port: 1420,
      strictPort: true,
      host: !demo && process.env.KC_DEV_LAN === "1" ? "0.0.0.0" : "localhost",
      proxy: demo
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
        input: {
          index: resolve(import.meta.dirname, "index.html"),
          whatsapp: resolve(import.meta.dirname, "whatsapp.html"),
        },
        output: {
          codeSplitting: {
            minSize: 15000,
            groups: [
              {
                name: "vendor-react",
                test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              },
              {
                name: "vendor-router",
                test: /node_modules[\\/](react-router|react-router-dom)[\\/]/,
              },
              {
                name: "vendor-ui",
                test: /node_modules[\\/]@base-ui[\\/]/,
              },
              {
                name: "vendor-data",
                test: /node_modules[\\/](?:@tanstack[\\/](?:react-query|query-core|react-virtual|virtual-core)|zustand)[\\/]/,
              },
              {
                name: "vendor-icons",
                test: /node_modules[\\/]lucide-react[\\/]/,
              },
              {
                name: "vendor-capacitor",
                test: /node_modules[\\/]@capacitor[\\/]/,
              },
              {
                name: "vendor-zod",
                test: /node_modules[\\/]zod[\\/]/,
              },
              {
                name: "shell-shared",
                test: /src[\\/]main[\\/](?:lib[\\/](?:platform|masters-api|next-path|device-permissions)|store[\\/](?:masters|updates)|ui[\\/](?:lib[\\/](?:motion|task-stack|keyboard-inset)|components[\\/](?:icon-button|page-layout|page-header|page-skeletons|public-skeletons|protected-route|error-boundary|register-chrome|register-loading|title-bar|loading-button|theme-select|toast|toast-store)))\./,
              },
              {
                name: "ui-forms",
                test: /src[\\/]main[\\/](?:lib[\\/]indexed-errors|ui[\\/](?:hooks[\\/]use-pending-save-guard|components[\\/](?:disclosure-row|dye-suggestion-field|lead-tile|query-more|screen-notice|sliding-choice|suffix-input|history-comparison|history-version-card|job-work-fields|weight-input|ui[\\/](?:badge|checkbox|combobox|date-field|picker|textarea))))\./,
              },
            ],
          },
        },
      },
      target: "es2022",
      outDir: "dist",
      emptyOutDir: true,
    },
  } satisfies UserConfig;
});
