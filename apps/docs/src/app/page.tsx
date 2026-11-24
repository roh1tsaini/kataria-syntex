import { ChallanViewer } from "@/components/challan-viewer";
import { SiteFooter } from "@/components/shell/site-footer";
import { SiteHeader } from "@/components/shell/site-header";

/**
 * The only page. It renders the landing explanation statically and the viewer
 * takes over in the browser once a link code is present in the fragment.
 */
export default function SharedDocumentPage() {
  return (
    <>
      <SiteHeader />
      <main id="main" tabIndex={-1} className="flex-1 outline-none">
        <ChallanViewer />
      </main>
      <SiteFooter />
    </>
  );
}
