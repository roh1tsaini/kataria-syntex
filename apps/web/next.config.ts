import type { NextConfig } from "next";

// Rendered by Vinext on Cloudflare Workers — see apps/web/vite.config.ts +
// wrangler.jsonc for the Workers setup.

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=31536000; includeSubDomains; preload",
  },
  {
    key: "Content-Security-Policy",
    // Next.js hydrates via inline scripts => unsafe-inline required.
    // React's dev runtime uses eval() for debugging aids, so 'unsafe-eval'
    // is allowed only in development; production never evaluates strings.
    value: [
      "default-src 'self'",
      process.env.NODE_ENV === "development"
        ? "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://challenges.cloudflare.com"
        : "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https:",
      "font-src 'self' data:",
      "connect-src 'self' https://challenges.cloudflare.com",
      // Contact page embeds a Google Maps iframe (maps.google.com).
      "frame-src https://maps.google.com https://www.google.com https://challenges.cloudflare.com",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ].join("; "),
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  output: "export",
  reactStrictMode: true,
  poweredByHeader: false,
  // Images ship as pre-optimized static WebP (public/images/) — there is no
  // server optimizer behind /_next/image (the Cloudflare adapter needs the
  // paid Images binding), so next/image serves files as-is.
  images: { unoptimized: true },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
