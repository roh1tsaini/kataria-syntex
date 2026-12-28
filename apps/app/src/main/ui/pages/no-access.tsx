import { Link } from "react-router-dom";
import { Lock } from "lucide-react";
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

/** A link or a held tab that points at something this person may not open. */
export function NoAccessPage() {
  const headingRef = usePageHeading("No access");
  return (
    <PageLayout width="compact" className="page-empty-stage">
      <Empty>
        <EmptyMedia variant="icon">
          <Lock aria-hidden />
        </EmptyMedia>
        <EmptyHeader>
          <EmptyTitle
            ref={headingRef}
            level={1}
            /* The phone header already shows a short title, so this stays
               visible: it is the whole message of the page. */
            className="text-(length:--text-page) tracking-(--tracking-page)"
          >
            You do not have access
          </EmptyTitle>
          <EmptyDescription>Ask an admin if you need it.</EmptyDescription>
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
