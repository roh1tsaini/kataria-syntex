import { nextApp } from "../../eslint.config.mjs";

export default nextApp({
  ignores: [
    ".next/",
    ".wrangler/",
    "out/",
    "node_modules/",
    "next-env.d.ts",
    "cloudflare-env.d.ts",
  ],
});
