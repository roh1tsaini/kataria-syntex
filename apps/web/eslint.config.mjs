import next from "@next/eslint-plugin-next";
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

const eslintConfig = [
  {
    ignores: [
      "design-compare/",
      ".next/",
      "out/",
      ".wrangler/",
      "node_modules/",
      "next-env.d.ts",
      "cloudflare-env.d.ts",
    ],
  },
  javascript,
  typescript,
  tsx,
  {
    files: [javascriptFiles, typescriptFiles],
    plugins: {
      "@next/next": next,
      react,
      "react-hooks": reactHooks,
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
      ...next.configs.recommended.rules,
      ...next.configs["core-web-vitals"].rules,
      ...react.configs.flat.recommended.rules,
      ...reactHooks.configs.flat.recommended.rules,
      ...jsxA11y.configs.recommended.rules,
      "react/react-in-jsx-scope": "off",
    },
  },
  {
    files: [typescriptFiles],
    rules: { "react/prop-types": "off" },
  },
];

export default eslintConfig;
