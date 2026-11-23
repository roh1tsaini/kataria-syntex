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

export default [javascript, typescript, tsx];
