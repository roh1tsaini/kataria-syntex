import type { Metadata, Viewport } from "next";
import { SHARED_DOCS_ORIGIN } from "@kataria-syntex/shared";
import { themeColors } from "@/content/brand";
import { copy } from "@/content/copy";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(SHARED_DOCS_ORIGIN),
  title: copy.meta.title,
  description: copy.meta.description,
  applicationName: copy.site.name,
  // Every response is also marked noindex in public/_headers and robots.txt.
  referrer: "no-referrer",
  robots: { index: false, follow: false },
  formatDetection: { telephone: false, email: false, address: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: themeColors.light },
    { media: "(prefers-color-scheme: dark)", color: themeColors.dark },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    // theme-init.js may set `data-theme` before React hydrates.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* A same-origin file, not an inline script, so the saved Light or
            Dark pick applies before first paint under a strict CSP. It must
            block rendering, which is the point. */}
        {/* eslint-disable-next-line @next/next/no-sync-scripts -- must run before first paint to avoid a theme flash */}
        <script src="/theme-init.js" />
      </head>
      <body className="flex min-h-svh flex-col">{children}</body>
    </html>
  );
}
