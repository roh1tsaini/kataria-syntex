import { BackButton, CloseButton } from "@/ui/components/icon-button";
import { PageLayout } from "@/ui/components/page-layout";
import { Skeleton } from "@/ui/components/motion";
import { usePageHeading } from "@/ui/components/page-heading";
import { useShellBackAction } from "@/ui/components/shell-back";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { Button } from "@/ui/components/ui/button";
import { WorkPageActions } from "@/ui/components/work-page";
// The work page geometry this placeholder borrows rides with it, so the page
// header and body never paint unstyled while the route chunk loads.
import "@/ui/components/shell.css";

/** A working Back while the record loads, so a slow or stalled load never traps staff. */
function SkeletonBack({
  onBack,
  label,
}: {
  onBack: () => void;
  label: string;
}) {
  const phone = useFormFactor();
  useShellBackAction({ onBack, label });
  return phone ? null : (
    <BackButton label={label} className="work-page-back" onClick={onBack} />
  );
}

/** Wide Challan series opens as a Settings-style dialog; this placeholder
 * wears the same frame and scrim so the window lands in one box. */
export function ChallanSeriesWindowSkeleton() {
  return (
    <>
      <span className="sr-only" role="status">
        Loading challan series…
      </span>
      <div
        data-slot="dialog-overlay"
        className="fixed inset-0 isolate z-(--z-overlay) bg-(--overlay-scrim)"
        aria-hidden
      />
      <div
        className="ui-dialog settings-dialog fixed z-(--z-overlay) rounded-(--radius-overlay) border border-border bg-popover text-(length:--text-body) text-popover-foreground outline-none"
        aria-hidden
      >
        <header className="settings-dialog-header">
          <h2 className="settings-dialog-title">Challan series</h2>
          <span className="settings-dialog-separator" aria-hidden="true">
            /
          </span>
          <Skeleton className="h-6 w-32 max-w-full" />
          <CloseButton
            label="Close challan series"
            className="settings-dialog-close"
            disabled
          />
        </header>
        <div className="settings-dialog-body">
          <nav className="settings-dialog-navigation">
            <div className="settings-nav-list">
              {[0, 1, 2, 3].map((row) => (
                <div key={row} className="settings-nav-item">
                  <Skeleton className="h-4 w-28 max-w-full" />
                </div>
              ))}
            </div>
          </nav>
          <div className="settings-dialog-main">
            <section className="settings-dialog-pane">
              <div className="flex flex-col gap-(--space-4)">
                <Skeleton className="h-4 w-72 max-w-full" />
                <Skeleton className="h-28 w-full rounded-(--radius-surface)" />
                <Skeleton className="h-5 w-28" />
                <div className="grid grid-cols-2 gap-(--space-3)">
                  <Skeleton className="h-(--control-h) w-full rounded-(--radius-control)" />
                  <Skeleton className="h-(--control-h) w-full rounded-(--radius-control)" />
                </div>
                <Skeleton className="h-12 w-full rounded-(--radius-control)" />
              </div>
            </section>
            <footer className="flex flex-none flex-wrap justify-end gap-(--space-2) border-t border-border bg-popover py-(--space-3) px-(--overlay-padding)">
              <Skeleton className="h-(--control-h) w-20 rounded-(--radius-control)" />
              <Skeleton className="h-(--control-h) w-28 rounded-(--radius-control)" />
            </footer>
          </div>
        </div>
      </div>
    </>
  );
}

/** Wide order details open as a Settings-style dialog; this placeholder
 * wears the same frame and scrim so the window lands in one box. */
export function OrderDetailsWindowSkeleton() {
  return (
    <>
      <span className="sr-only" role="status">
        Loading order…
      </span>
      <div
        data-slot="dialog-overlay"
        className="fixed inset-0 isolate z-(--z-overlay) bg-(--overlay-scrim)"
        aria-hidden
      />
      <div
        className="ui-dialog settings-dialog fixed z-(--z-overlay) rounded-(--radius-overlay) border border-border bg-popover text-(length:--text-body) text-popover-foreground outline-none"
        aria-hidden
      >
        <div data-slot="dialog-body" className="ui-dialog-body">
          <header className="settings-dialog-header">
            <h2 className="settings-dialog-title">Order</h2>
            <span className="settings-dialog-separator" aria-hidden="true">
              /
            </span>
            <Skeleton className="h-6 w-32 max-w-full" />
            <CloseButton
              label="Close order"
              className="settings-dialog-close"
              disabled
            />
          </header>
          <div className="flex min-h-0 flex-1 flex-col">
            <section className="settings-dialog-pane">
              <div className="flex flex-col gap-(--space-4)">
                <Skeleton className="h-28 w-full rounded-(--radius-surface)" />
                <Skeleton className="h-5 w-28" />
                <Skeleton className="h-40 w-full rounded-(--radius-surface)" />
              </div>
            </section>
            <footer className="flex flex-none flex-wrap items-center justify-between gap-(--space-2) border-t border-border bg-popover py-(--space-3) px-(--overlay-padding)">
              <Skeleton className="h-(--control-h) w-28 rounded-(--radius-control)" />
              <div className="flex flex-wrap items-center gap-(--space-2)">
                <Skeleton className="h-(--control-h) w-20 rounded-(--radius-control)" />
                <Skeleton className="h-(--control-h) w-28 rounded-(--radius-control)" />
              </div>
            </footer>
          </div>
        </div>
      </div>
    </>
  );
}

/** Placeholder shown while a task layer waits for its record to load. */
export function WorkLayerSkeleton({
  width = "compact",
  hasDescription = false,
  onBack,
  title,
  description,
  actionLabel,
  backLabel = "Back",
}: {
  width?: "form" | "compact" | "standard" | "wide";
  /**
   * The loaded work page shows a description line under its title. Pages
   * without one keep the skeleton without it too, so the header never jumps
   * when the real page paints.
   */
  hasDescription?: boolean;
  /** A real Back for the layer being opened, wide and on phone hardware back. */
  onBack: () => void;
  /**
   * Real static title when known upfront (e.g., "New order", "Edit receipt").
   * Omit only when the loaded title itself is a fetched record name or number.
   */
  title?: string;
  /** Real static description when known upfront. */
  description?: string;
  /**
   * Real static primary action label for forms (e.g., "Save order"). Renders
   * a real disabled button; read-only layers omit it and show no footer.
   */
  actionLabel?: string;
  /** Real static Back button label when known (defaults to "Back"). */
  backLabel?: string;
}) {
  // The placeholder heading is the loaded page's heading, so the phone title
  // pill names this layer exactly as it will once the record arrives.
  const headingRef = usePageHeading(title ?? "");
  const wide = useWideLayout();
  const renderedActions = actionLabel ? (
    <WorkPageActions placement={wide ? "header" : "footer"}>
      <Button disabled>{actionLabel}</Button>
    </WorkPageActions>
  ) : null;
  return (
    <PageLayout width={width} className="work-page" role="status">
      <span className="sr-only">Loading page…</span>
      <div
        className="work-page-heading"
        data-work-page-actions={wide && renderedActions ? "true" : undefined}
      >
        <div className="work-page-topline settings-back-wide">
          <SkeletonBack onBack={onBack} label={backLabel} />
        </div>
        <div className="page-header" aria-hidden>
          <div className="page-header-main">
            {title ? (
              <h1 ref={headingRef} className="page-title">
                {title}
              </h1>
            ) : (
              <Skeleton className="h-9 w-56 max-w-full" />
            )}
            {wide && renderedActions && (
              <div className="page-header-action">{renderedActions}</div>
            )}
          </div>
          {description ? (
            <p className="page-description">{description}</p>
          ) : (
            hasDescription && (
              <Skeleton className="page-description h-4 w-80 max-w-full" />
            )
          )}
        </div>
      </div>
      <div className="work-page-body" aria-hidden>
        <div className="work-loading-fields">
          {[0, 1, 2, 3].map((field) => (
            <Skeleton
              key={field}
              className="h-(--control-h) w-full rounded-(--radius-control)"
            />
          ))}
        </div>
        <Skeleton className="h-24 w-full rounded-(--radius-control)" />
        {!wide && renderedActions}
      </div>
    </PageLayout>
  );
}
