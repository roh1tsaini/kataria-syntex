import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import jsxA11y from "eslint-plugin-jsx-a11y";
import globals from "globals";
import {
  javascript,
  javascriptFiles,
  typescript,
  typescriptFiles,
  tsx,
} from "../../eslint.config.mjs";

// A root barrel re-exports every module, so one import from it keeps the whole
// package in the chunk that imports it. Subpaths import only what is used.
const sharedBarrel = {
  name: "@kataria-syntex/shared",
  message:
    "Import a subpath (@kataria-syntex/shared/<module>) instead of the root barrel.",
};
const appCoreBarrel = {
  name: "@kataria-syntex/app-core",
  message:
    "Import a subpath (@kataria-syntex/app-core/<module>) instead of the root barrel.",
};
// The `z` namespace carries every schema helper into the bundle. A type-only
// namespace import erases at build time, so only the value import is banned.
const zodNamespace = {
  name: "zod",
  importNames: ["z"],
  allowTypeImports: true,
  message:
    "Use named Zod imports (object, string, ...) instead of the z namespace for tree-shaking.",
};
// The Worker talks to TiDB over HTTP with the `tidb-serverless` driver.
// Drizzle's D1, SQLite, Postgres and MySQL drivers never belong in this bundle.
const nonWorkerDrivers = [
  "drizzle-orm/d1",
  "drizzle-orm/sqlite-core",
  "drizzle-orm/migrator",
  "drizzle-orm/postgres-js",
  "drizzle-orm/better-sqlite3",
  "mysql2",
];

// Every named hook in this app that reads a Zustand store. A call with no
// selector subscribes to the whole store, so the component re-renders on every
// field the store writes; an object-returning selector without `useShallow`
// hands React a new object on every store tick. `useStore` takes the store
// first, so its unselected form has one argument while the `create()` hooks
// have none.
const STORE_HOOKS = [
  "useStore",
  "useAuth",
  "useMasters",
  "useWorkTabs",
  "useDraftWorkspaces",
  "useShell",
  "useUpdates",
  "useSync",
];
const CREATE_STORE_HOOKS = STORE_HOOKS.filter((hook) => hook !== "useStore");

const zustandSelectorRules = [
  {
    selector: 'CallExpression[callee.name="useStore"][arguments.length=1]',
    message:
      "Pass a narrow selector as the second argument of useStore() instead of subscribing to the whole store.",
  },
  {
    selector: `CallExpression[callee.name=/^(${CREATE_STORE_HOOKS.join("|")})$/][arguments.length=0]`,
    message:
      "Pass a narrow selector to this store hook instead of subscribing to the whole store.",
  },
  {
    // The selector is a direct argument. Wrapped in useShallow its arrow
    // sits one level deeper, which is the shape this rule asks for.
    selector: `CallExpression[callee.name=/^(${STORE_HOOKS.join("|")})$/] > ArrowFunctionExpression > ObjectExpression`,
    message:
      "Wrap object-returning store selectors in useShallow() so they do not re-render on every store tick.",
  },
];

const eslintConfig = [
  {
    // Build outputs are never linted.
    ignores: [
      "dist/",
      "dist-demo/",
      "dist-electron/",
      "out/",
      "release/",
      "node_modules/",
      "build/",
      ".wrangler/",
      "tmp/",
      "test-results/",
      "playwright-report/",
      "coverage/",
    ],
  },
  javascript,
  typescript,
  tsx,
  {
    files: [javascriptFiles, typescriptFiles],
    plugins: {
      react,
      "jsx-a11y": jsxA11y,
    },
    languageOptions: {
      ecmaVersion: "latest",
      globals: { ...globals.browser, ...globals.node },
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    settings: {
      react: { version: "detect" },
    },
    rules: {
      ...react.configs.flat.recommended.rules,
      ...jsxA11y.configs.recommended.rules,
      "react/react-in-jsx-scope": "off",
      "react/prop-types": "off",
      // App-owned Checkbox and Radio render a native input inside the label.
      "jsx-a11y/label-has-associated-control": [
        "error",
        { controlComponents: ["Checkbox", "Radio"], depth: 3 },
      ],
    },
  },
  {
    files: ["src/main/**/*.{js,mjs,cjs,ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    // This renderer uses manual React memoization. Check Hook usage and
    // dependencies without requiring React Compiler eligibility.
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      "no-restricted-imports": [
        "error",
        { paths: [sharedBarrel, appCoreBarrel, zodNamespace] },
      ],
      // A Context value built in the render body is a new value on every
      // render, so every consumer of the provider re-renders with it.
      "react/jsx-no-constructed-context-values": "error",
      // Plain-http LAN pages are not secure contexts, so randomUUID is missing.
      // Locale-sensitive calls build a formatter per call; hoisted `Intl`
      // instances and `fmtInt`/`fmtDay`/`foldSearch` answer the same.
      "no-restricted-properties": [
        "error",
        {
          object: "crypto",
          property: "randomUUID",
          message: "Use randomId() from @kataria-syntex/app-core.",
        },
        {
          property: "toLocaleString",
          message:
            "Use a hoisted Intl.NumberFormat / fmtInt / fmtKg helper instead of per-call toLocaleString.",
        },
        {
          property: "toLocaleDateString",
          message:
            "Use hoisted date formatters (fmtDay / fmtDateTime) instead of per-call toLocaleDateString.",
        },
        {
          property: "toLocaleTimeString",
          message:
            "Use hoisted time formatters (fmtTime) instead of per-call toLocaleTimeString.",
        },
        {
          property: "toLocaleLowerCase",
          message:
            "Use foldSearch() or toLowerCase() instead of locale-sensitive toLocaleLowerCase.",
        },
      ],
      "no-restricted-syntax": ["error", ...zustandSelectorRules],
    },
  },
  {
    files: ["electron/**/*.{js,mjs,cjs,ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        { paths: [sharedBarrel, appCoreBarrel, zodNamespace] },
      ],
    },
  },
  {
    files: ["src/server/**/*.{ts,tsx}"],
    // Migration tests read the migration folder through drizzle-orm/migrator.
    ignores: ["src/server/**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        { paths: [sharedBarrel, zodNamespace, ...nonWorkerDrivers] },
      ],
    },
  },
];

export default eslintConfig;
