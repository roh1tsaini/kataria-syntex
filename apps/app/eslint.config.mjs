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
    // Build outputs are never linted.
    ignores: [
      "dist/",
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
      // Plain-http LAN pages are not secure contexts, so randomUUID is missing.
      "no-restricted-properties": [
        "error",
        {
          object: "crypto",
          property: "randomUUID",
          message: "Use randomId() from @kataria-syntex/app-core.",
        },
      ],
    },
  },
];

export default eslintConfig;
