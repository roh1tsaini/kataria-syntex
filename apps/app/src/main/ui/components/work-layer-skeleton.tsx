import { BackButton } from "@/ui/components/icon-button";
import { PageLayout } from "@/ui/components/page-layout";
import { Skeleton } from "@/ui/components/motion";
import { useShellBackAction } from "@/ui/components/shell-back";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
// The work page geometry this placeholder borrows rides with it, so the page
// header and body never paint unstyled while the route chunk loads.
import "@/ui/components/shell.css";

/** A working Back while the record loads, so a slow or stalled load never traps staff. */
function SkeletonBack({ onBack }: { onBack: () => void }) {
  const phone = useFormFactor();
  useShellBackAction({ onBack, label: "Back" });
  return phone ? null : (
    <BackButton label="Back" className="work-page-back" onClick={onBack} />
  );
}

/** Placeholder shown while a task layer waits for its record to load. */
export function WorkLayerSkeleton({
  width = "compact",
  hasDescription = false,
  onBack,
}: {
  width?: "form" | "compact" | "standard" | "wide";
  /**
   * The loaded work page shows a description line under its title. Pages
   * without one keep the skeleton without it too, so the header never jumps
   * when the real page paints.
   */
  hasDescription?: boolean;
  onBack?: () => void;
}) {
  return (
    <PageLayout width={width} className="work-page" role="status">
      <span className="sr-only">Loading page</span>
      <div className="work-page-heading">
        <div className="work-page-topline settings-back-wide">
          {onBack ? (
            <SkeletonBack onBack={onBack} />
          ) : (
            <Skeleton className="h-(--control-h) w-(--control-h) rounded-(--radius-full)" />
          )}
        </div>
        <div className="page-header" aria-hidden>
          <div className="page-header-main">
            <Skeleton className="h-9 w-56 max-w-full" />
          </div>
          {hasDescription && (
            <Skeleton className="page-description h-4 w-80 max-w-full" />
          )}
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
