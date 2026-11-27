import { Link } from "react-router-dom";
import { FileQuestion } from "lucide-react";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { Button } from "@/ui/components/ui/button";
import { PageLayout } from "@/ui/components/page-layout";

/**
 * Unknown addresses inside the signed-in shell. The shell already shows the
 * product identity and appearance controls, so this is a calm centered empty
 * state rather than a second signed-out page.
 */
export function NotFoundPage() {
  return (
    // The shell stage is a start-aligned grid, so vertical centring needs a
    // minimum height; it matches the crash fallback in error-boundary.css.
    <PageLayout
      width="compact"
      className="min-h-[min(40rem,72dvh)] justify-center"
    >
      <Empty>
        <EmptyMedia variant="icon">
          <FileQuestion aria-hidden />
        </EmptyMedia>
        <EmptyHeader>
          <EmptyTitle
            role="heading"
            aria-level={1}
            className="text-(length:--text-page)"
          >
            Page not found
          </EmptyTitle>
          <EmptyDescription>Check the link and try again.</EmptyDescription>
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
