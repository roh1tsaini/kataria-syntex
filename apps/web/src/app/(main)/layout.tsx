import { Suspense } from "react";
import { SiteFooter } from "@/components/shell/site-footer";
import { SiteHeader } from "@/components/shell/site-header";
import { QueryParamSync } from "@/lib/query-param-sync";

/** Shared chrome for every page except the standalone /links card. */
export default function MainLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <SiteHeader />
      {/* Search params suspend during the static export; the fallback is empty,
          so the exported HTML keeps everything each page renders itself. */}
      <Suspense fallback={null}>
        <QueryParamSync />
      </Suspense>
      <main id="main" tabIndex={-1} className="flex flex-1 flex-col">
        {children}
      </main>
      <SiteFooter />
    </>
  );
}
