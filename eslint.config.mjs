import babelParser from "@babel/eslint-parser";

export const javascriptFiles = "**/*.{js,mjs,cjs}";
export const typescriptFiles = "**/*.{ts,tsx}";

const sourceRules = {
  "no-debugger": "error",
  "no-unreachable": "error",
  "no-unsafe-finally": "error",
};

export const javascript = {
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
export const typescript = {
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

export const tsx = {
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

export default [javascript, typescript, tsx, sharedPackage, appCorePackage];
