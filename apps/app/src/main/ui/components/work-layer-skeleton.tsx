import { PageLayout } from "@/ui/components/page-layout";
import { Skeleton } from "@/ui/components/motion";

/** Placeholder shown while a task layer waits for its record to load. */
export function WorkLayerSkeleton({
  width = "compact",
}: {
  width?: "compact" | "standard";
}) {
  return (
    <PageLayout width={width} className="work-page">
      <div role="status" className="flex flex-col gap-4">
        <span className="sr-only">Loading page</span>
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-80 max-w-full" />
        <Skeleton className="h-72 w-full rounded-(--radius-surface)" />
      </div>
    </PageLayout>
  );
}
