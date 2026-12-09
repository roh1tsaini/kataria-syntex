import type { Metadata, Viewport } from "next";
import { SHARED_DOCS_ORIGIN } from "@kataria-syntex/shared/shared-documents";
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

/**
 * Runs before first paint: applies a saved Light or Dark pick as
 * `data-theme`. Inlined (and pinned by hash in the CSP at build time, like
 * every other inline script here) so a document open never waits on a
 * separate request for 300 bytes. No saved pick means System: the
 * stylesheet then follows the device setting on its own.
 */
const THEME_INIT = `(function () {
  try {
    var saved = localStorage.getItem("kataria-theme");
    if (saved === "light" || saved === "dark") {
      document.documentElement.setAttribute("data-theme", saved);
    }
  } catch {
    // Blocked storage: follow the device setting.
  }
})();`;

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    // The inline theme script above may set `data-theme` before React
    // hydrates.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
      </head>
      <body className="flex min-h-svh flex-col">{children}</body>
    </html>
  );
}
