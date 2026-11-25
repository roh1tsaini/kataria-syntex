import { PageLayout } from "@/ui/components/page-layout";
import { Skeleton } from "@/ui/components/motion";

/** Placeholder shown while a task layer waits for its record to load. */
export function WorkLayerSkeleton({
  width = "compact",
}: {
  width?: "form" | "compact" | "standard";
}) {
  return (
    <PageLayout width={width} className="work-page" role="status">
      <span className="sr-only">Loading page</span>
      <div className="work-page-heading" aria-hidden>
        <div className="work-page-topline settings-back-wide">
          <Skeleton className="h-(--control-h) w-(--control-h) rounded-(--radius-full)" />
        </div>
        <div className="page-header">
          <div className="page-header-main">
            <Skeleton className="h-9 w-56 max-w-full" />
          </div>
          <Skeleton className="page-description h-4 w-80 max-w-full" />
        </div>
      </div>
      <div className="work-page-body" aria-hidden>
        <div className="work-loading-fields">
          {[0, 1, 2, 3].map((field) => (
            <div key={field} className="space-y-2">
              <Skeleton className="h-4 w-28 max-w-full" />
              <Skeleton className="h-(--control-h) w-full rounded-(--radius-control)" />
            </div>
          ))}
        </div>
        <div className="space-y-2">
          <Skeleton className="h-4 w-32 max-w-full" />
          <Skeleton className="h-24 w-full rounded-(--radius-control)" />
        </div>
        <div className="work-page-actions">
          <Skeleton className="h-(--control-h) w-28 rounded-(--radius-full)" />
        </div>
      </div>
    </PageLayout>
  );
}
