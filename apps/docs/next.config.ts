import type { NextConfig } from "next";

// Static export into `out/`, served by Cloudflare Workers static assets.
// src/worker.ts answers /api/* first (wrangler.jsonc `run_worker_first`).
// A static export ignores `headers()`, so security and cache headers live in
// public/_headers, which Next copies into `out/`.

const nextConfig: NextConfig = {
  output: "export",
  reactStrictMode: true,
  poweredByHeader: false,
  // The repo root AGENTS.md owns agent rules; stop Next writing its own copies here.
  agentRules: false,
};

export default nextConfig;
