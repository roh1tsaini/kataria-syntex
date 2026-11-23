import { javascript, typescript } from "../../eslint.config.mjs";

export default [
  { ignores: ["android/", "node_modules/", "dist/"] },
  javascript,
  typescript,
];
