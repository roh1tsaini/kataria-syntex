import type { Metadata } from "next";
import { SiteFooter } from "@/components/shell/site-footer";
import { SiteHeader } from "@/components/shell/site-header";
import { StatePanel } from "@/components/state-panel";
import { ButtonLink } from "@/components/ui/button";
import { copy } from "@/content/copy";

export const metadata: Metadata = {
  title: copy.notFound.heading,
  robots: { index: false, follow: false },
};

/** Static 404 page; Cloudflare serves it for any unknown path. */
export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main id="main" tabIndex={-1} className="flex-1 outline-none">
        <div className="docs-enter">
          <StatePanel heading={copy.notFound.heading} body={copy.notFound.body}>
            <ButtonLink href="/">{copy.notFound.action}</ButtonLink>
          </StatePanel>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
