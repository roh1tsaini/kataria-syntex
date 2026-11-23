import { javascript, typescript } from "../../eslint.config.mjs";

export default [
  {
    ignores: ["dist/", "node_modules/", "test-results/", "playwright-report/"],
  },
  javascript,
  typescript,
];
