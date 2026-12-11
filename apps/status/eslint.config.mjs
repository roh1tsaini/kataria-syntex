import { baseApp } from "../../eslint.config.mjs";

export default baseApp({
  ignores: ["dist/", "node_modules/", "test-results/", "playwright-report/"],
});
