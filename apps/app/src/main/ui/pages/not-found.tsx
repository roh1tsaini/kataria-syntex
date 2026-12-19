import { Link } from "react-router-dom";
import { FileQuestionMark } from "lucide-react";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { Button } from "@/ui/components/ui/button";
import { usePageHeading } from "@/ui/components/page-heading";
import { PageLayout } from "@/ui/components/page-layout";
// Shares the crash fallback's centred stage and entrance.
import "@/ui/components/error-boundary.css";

/**
 * Unknown addresses inside the signed-in shell. The shell already shows the
 * product identity and appearance controls, so this is a calm centered empty
 * state rather than a second signed-out page.
 */
export function NotFoundPage() {
  // The 404 is a page like any other, so its title joins the phone's scrolled
  // title pill instead of leaving the header naming the page before it.
  const headingRef = usePageHeading("Page not found");
  return (
    <PageLayout width="compact" className="page-empty-stage">
      <Empty>
        <EmptyMedia variant="icon">
          <FileQuestionMark aria-hidden />
        </EmptyMedia>
        <EmptyHeader>
          <EmptyTitle
            ref={headingRef}
            level={1}
            /* On a phone the floating header already owns the visible title,
               so the in-page heading stays a screen-reader label there (and
               paints in full again in print), exactly like the shared
               .page-title rule; wide layouts keep it visible in the stage. */
            className="text-(length:--text-page) max-md:sr-only print:not-sr-only"
          >
            Page not found
          </EmptyTitle>
          {/* Concise copy keeps "the app." from orphaning onto its own line
              on a narrow phone; the empty state deliberately avoids
              text-balance. */}
          <EmptyDescription>No page lives at this address.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button render={<Link to="/" />} nativeButton={false}>
            Go home
          </Button>
        </EmptyContent>
      </Empty>
    </PageLayout>
  );
}
