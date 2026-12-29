import { friendlyError } from "@kataria-syntex/app-core/errors";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { Button } from "@/ui/components/ui/button";

/** What a company's page shows when the company list could not be read. */
export function CompanyLoadError({
  title,
  failure,
  onRetry,
}: {
  title: string;
  failure: unknown;
  onRetry: () => void;
}) {
  return (
    <PageLayout>
      <PageHeader title={title} />
      <ScreenNotice
        tone="error"
        action={
          <Button variant="outline" size="sm" onClick={onRetry}>
            Try again
          </Button>
        }
      >
        {friendlyError(failure, "Could not load your companies.")}
      </ScreenNotice>
    </PageLayout>
  );
}
