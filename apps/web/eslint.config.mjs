import { nextApp } from "../../eslint.config.mjs";

export default nextApp({
  ignores: [
    "design-compare/",
    ".next/",
    "out/",
    ".wrangler/",
    "node_modules/",
    "next-env.d.ts",
    "cloudflare-env.d.ts",
  ],
});
