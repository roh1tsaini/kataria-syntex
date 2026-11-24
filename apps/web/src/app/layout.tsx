import type { Metadata, Viewport } from "next";
import { ACTIVE_BRAND, brands } from "@/content/brand";
import { copy } from "@/content/copy";
import { site } from "@/content/site";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: {
    default: copy.meta.home.title,
    template: `%s | ${site.name}`,
  },
  description: copy.meta.siteDescription,
  alternates: {
    canonical: "/",
  },
  openGraph: {
    siteName: site.name,
    type: "website",
    locale: "en_IN",
    url: site.url,
    title: copy.meta.home.title,
    description: copy.meta.siteDescription,
    images: [
      {
        url: "/icon.svg",
        width: 512,
        height: 512,
        alt: `${site.name} logo`,
      },
    ],
  },
  twitter: {
    card: "summary",
    title: copy.meta.home.title,
    description: copy.meta.siteDescription,
    images: ["/icon.svg"],
  },
};

export const viewport: Viewport = {
  themeColor: brands[ACTIVE_BRAND].themeColor,
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-brand={ACTIVE_BRAND} suppressHydrationWarning>
      <body className="flex min-h-svh flex-col">
        <script
          dangerouslySetInnerHTML={{
            __html: "document.documentElement.classList.add('js')",
          }}
        />
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-control focus:bg-accent focus:px-4 focus:font-semibold focus:text-on-accent"
        >
          {copy.nav.skipLink}
        </a>
        {children}
      </body>
    </html>
  );
}
