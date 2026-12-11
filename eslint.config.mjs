import babelParser from "@babel/eslint-parser";
import next from "@next/eslint-plugin-next";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import jsxA11y from "eslint-plugin-jsx-a11y";
import globals from "globals";

const javascriptFiles = "**/*.{js,mjs,cjs}";
const typescriptFiles = "**/*.{ts,tsx}";
const sourceFiles = [javascriptFiles, typescriptFiles];

const sourceRules = {
  "no-debugger": "error",
  "no-unreachable": "error",
  "no-unsafe-finally": "error",
};

const javascript = {
  files: [javascriptFiles],
  rules: {
    ...sourceRules,
    "no-undef": "error",
    "no-unused-vars": ["error", { args: "none" }],
  },
};

// Babel parses TypeScript syntax independently of the compiler.
// ESLint's core scope rules miss TypeScript type references with this parser.
// `bun run typecheck` owns type checking and TypeScript name resolution.
const typescript = {
  files: [typescriptFiles],
  languageOptions: {
    parser: babelParser,
    parserOptions: {
      requireConfigFile: false,
      babelOptions: {
        babelrc: false,
        configFile: false,
        parserOpts: { plugins: ["typescript"] },
      },
    },
  },
  rules: sourceRules,
};

const tsx = {
  files: ["**/*.tsx"],
  languageOptions: {
    parserOptions: {
      babelOptions: { parserOpts: { plugins: ["typescript", "jsx"] } },
    },
  },
};

// The `z` namespace carries every schema helper, so one `z.object` in a module
// keeps the whole namespace in the app and website bundles. Named imports let
// the bundler drop what a module never calls. A type-only namespace import
// erases at build time and stays allowed.
export const sharedPackage = {
  files: ["packages/shared/src/**/*.ts"],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        paths: [
          {
            name: "zod",
            importNames: ["z"],
            allowTypeImports: true,
            message:
              "Use named Zod imports (object, string, ...) instead of the z namespace for tree-shaking.",
          },
        ],
      },
    ],
  },
};

// `packages/app-core` is shared client logic that bundles into the app, so the
// same barrel and namespace bans apply: one root import from
// `@kataria-syntex/shared` would keep every schema in the chunk that pulls in
// any app-core module. Its tests read fixed fixtures from the barrel and never
// reach a bundle, so they stay exempt.
export const appCorePackage = {
  files: ["packages/app-core/src/**/*.ts"],
  ignores: ["packages/app-core/src/**/*.test.ts"],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        paths: [
          {
            name: "@kataria-syntex/shared",
            message:
              "Import a subpath (@kataria-syntex/shared/<module>) instead of the root barrel.",
          },
          {
            name: "zod",
            importNames: ["z"],
            allowTypeImports: true,
            message:
              "Use named Zod imports (object, string, ...) instead of the z namespace for tree-shaking.",
          },
        ],
      },
    ],
  },
};

// Browser globals, the automatic JSX runtime and the detected React version,
// which every React preset below starts from.
function reactEnvironment(plugins) {
  return {
    files: sourceFiles,
    plugins,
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
  };
}

// The presets every workspace config extends: a config passes only what
// differs, so no two apps repeat a rule body. ESLint resolves the plugins
// imported above from this file, which sits at the root where `bunfig.toml`
// hoists them.
export function baseApp({ ignores = [] } = {}) {
  return [{ ignores }, javascript, typescript];
}

// A browser React app: the base preset, the TSX parser, then the React and
// jsx-a11y rule sets. `rules` holds the app's own overrides, applied last.
export function reactApp({ ignores = [], rules = {} } = {}) {
  return [
    ...baseApp({ ignores }),
    tsx,
    {
      ...reactEnvironment({ react, "jsx-a11y": jsxA11y }),
      rules: {
        ...react.configs.flat.recommended.rules,
        ...jsxA11y.configs.recommended.rules,
        "react/react-in-jsx-scope": "off",
        ...rules,
      },
    },
  ];
}

// A Next.js app: the base preset, the TSX parser, then the Next, React,
// react-hooks and jsx-a11y rule sets.
export function nextApp({ ignores = [] } = {}) {
  return [
    ...baseApp({ ignores }),
    tsx,
    {
      ...reactEnvironment({
        "@next/next": next,
        react,
        "react-hooks": reactHooks,
        "jsx-a11y": jsxA11y,
      }),
      rules: {
        ...next.configs.recommended.rules,
        ...next.configs["core-web-vitals"].rules,
        ...react.configs.flat.recommended.rules,
        ...reactHooks.configs.flat.recommended.rules,
        ...jsxA11y.configs.recommended.rules,
        "react/react-in-jsx-scope": "off",
      },
    },
    // prop-types checks runtime values, which the TypeScript sources have by
    // signature.
    {
      files: [typescriptFiles],
      rules: { "react/prop-types": "off" },
    },
  ];
}

export default [javascript, typescript, tsx, sharedPackage, appCorePackage];
