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
            className="text-(length:--text-page)"
          >
            Page not found
          </EmptyTitle>
          <EmptyDescription>
            This address does not match a page in the app.
          </EmptyDescription>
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
