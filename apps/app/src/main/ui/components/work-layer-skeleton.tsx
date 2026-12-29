import type { ReactNode } from "react";
import { ChevronDown, Plus, Printer } from "lucide-react";
import { BackButton, CloseButton } from "@/ui/components/icon-button";
import { PageLayout } from "@/ui/components/page-layout";
import { Skeleton, TextBar } from "@/ui/components/motion";
import { LoadingBadge } from "@/ui/components/register-loading";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { Textarea } from "@/ui/components/ui/textarea";
import { cn } from "@/ui/lib/cn";
import { usePageHeading } from "@/ui/components/page-heading";
import { useShellBackAction } from "@/ui/components/shell-back";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { Button } from "@/ui/components/ui/button";
import { WorkPageActions } from "@/ui/components/work-page-actions";
// The work page geometry this placeholder borrows rides with it, so the page
// header and body never paint unstyled while the route chunk loads.
import "@/ui/components/shell.css";
import "@/ui/components/box-rows.css";
import "@/ui/components/challan-delivery.css";
import "@/ui/components/challan-series-page.css";
import "@/ui/components/job-lots/job-lots.css";
import "@/ui/styles/draft-forms.css";
import "@/ui/styles/job-work.css";
import "@/ui/styles/order-details.css";
import "@/ui/styles/order-rows.css";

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

/** The series names in the wide window's rail while they load. */
export function SeriesRailSkeleton() {
  return [0, 1, 2].map((row) => (
    <div
      key={row}
      className="settings-nav-item challan-series-nav-item"
      aria-current={row === 0 ? "page" : undefined}
      aria-hidden
    >
      <span className="challan-series-nav-copy">
        <span className="challan-series-nav-code">
          <TextBar className="w-8" />
        </span>
        <span className="challan-series-nav-label">
          <TextBar className="w-24" />
        </span>
      </span>
    </div>
  ));
}

/** One series' settings while they load. */
export function SeriesFormSkeleton() {
  const wide = useWideLayout();
  return (
    <section
      className="challan-series-selected"
      role="status"
      aria-label="Loading series…"
    >
      <div className="challan-series-summary" aria-hidden>
        <div className="challan-series-summary-head">
          {!wide && (
            <h2 className="section-title">
              <TextBar className="w-32" />
            </h2>
          )}
          <div className="challan-series-badges">
            <span className="challan-series-code">
              <TextBar className="w-8" />
            </span>
          </div>
        </div>
        <dl className="challan-series-facts">
          {["Numbering", "Financial year"].map((label) => (
            <div key={label} className="challan-series-fact">
              <dt className="challan-series-fact-label">{label}</dt>
              <dd className="challan-series-fact-value">
                <TextBar className="w-20" />
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <section className="challan-series-section" aria-hidden>
        <h3 className="sub-title">Numbering</h3>
        <div className="challan-series-fields">
          <div className="draft-pair-grid">
            <FieldSkeleton label="Prefix" />
            <FieldSkeleton label="Suffix" />
          </div>
          <div className="challan-series-preview">
            <span className="challan-series-preview-label">Next number</span>
            <span className="challan-series-preview-value">
              <TextBar className="w-14" />
            </span>
          </div>
          <div className="challan-series-reset">
            <span>Reset on 1 April</span>
            <Skeleton shape="pill" className="h-6 w-10" />
          </div>
        </div>
      </section>
      <section className="challan-series-section" aria-hidden>
        <h3 className="sub-title">Terms</h3>
        <div className="challan-series-fields">
          <Textarea rows={4} disabled />
        </div>
      </section>
    </section>
  );
}

/** The phone page's series choice and Add button while the series load. */
export function SeriesPickerSkeleton() {
  return (
    <div className="challan-series-picker" aria-hidden>
      <FieldSkeleton label="Series" />
      <AddButton label="Add custom series" className="challan-series-add" />
    </div>
  );
}

/** Challan series while it opens: the Settings-style window on wide, the
 *  dedicated page on a phone. */
export function ChallanSeriesSkeleton({ onBack }: { onBack: () => void }) {
  const wide = useWideLayout();
  const actions = (
    <>
      <Button variant="outline" disabled>
        Cancel
      </Button>
      <Button disabled>Save changes</Button>
    </>
  );
  if (!wide) {
    return (
      <WorkLayerFrame
        width="compact"
        title="Challan series"
        onBack={onBack}
        actions={actions}
      >
        <div className="challan-series-phone">
          <SeriesPickerSkeleton />
          <SeriesFormSkeleton />
        </div>
      </WorkLayerFrame>
    );
  }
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
        className="ui-dialog settings-dialog challan-series-dialog fixed z-(--z-overlay) rounded-(--radius-overlay) border border-border bg-popover text-(length:--text-body) text-popover-foreground outline-none"
        aria-hidden
      >
        <header className="settings-dialog-header">
          <h2 className="settings-dialog-title font-heading text-(length:--text-title) leading-snug font-semibold tracking-(--tracking-section)">
            Challan series
          </h2>
          <span className="settings-dialog-separator" aria-hidden="true">
            /
          </span>
          <p className="settings-dialog-section-title">
            <TextBar className="w-32" />
          </p>
          <CloseButton
            label="Close challan series"
            className="settings-dialog-close"
            disabled
          />
        </header>
        <div className="settings-dialog-body">
          <nav className="settings-dialog-navigation challan-series-navigation">
            <div className="settings-nav-group">
              <p className="settings-nav-category">Challan types</p>
              <div className="settings-nav-list">
                <SeriesRailSkeleton />
              </div>
            </div>
            <AddButton
              label="Add custom series"
              size="sm"
              className="challan-series-add"
            />
          </nav>
          <div className="settings-dialog-main challan-series-main">
            <section className="settings-dialog-pane challan-series-pane">
              <SeriesFormSkeleton />
            </section>
            <footer className="challan-series-footer">{actions}</footer>
          </div>
        </div>
      </div>
    </>
  );
}

/** Wide order details open as a Settings-style dialog; this placeholder
 * wears the same frame and scrim so the window lands in one box. */
export function OrderDetailsWindowSkeleton({ title }: { title?: string }) {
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
        className="ui-dialog settings-dialog order-details-dialog fixed z-(--z-overlay) rounded-(--radius-overlay) border border-border bg-popover text-(length:--text-body) text-popover-foreground outline-none"
        aria-hidden
      >
        <header className="settings-dialog-header">
          <p className="settings-dialog-section-title">
            {title ?? <TextBar className="w-48" />}
          </p>
          <CloseButton
            label="Close order"
            className="settings-dialog-close"
            disabled
          />
        </header>
        <div className="order-details-body">
          <section className="settings-dialog-pane order-details-pane">
            <RecordBodySkeleton />
          </section>
        </div>
      </div>
    </>
  );
}

/** The page heading every work layer paints while it loads. */
function WorkLayerFrame({
  width,
  title,
  description,
  onBack,
  backLabel = "Back",
  actions,
  actionsClassName,
  children,
}: {
  width: "form" | "compact" | "standard" | "wide";
  title?: string;
  description?: ReactNode;
  onBack: () => void;
  backLabel?: string;
  actions?: ReactNode;
  actionsClassName?: string;
  children: ReactNode;
}) {
  // The placeholder heading is the loaded page's heading, so the phone title
  // pill names this layer exactly as it will once the record arrives.
  const headingRef = usePageHeading(title ?? "");
  const wide = useWideLayout();
  const renderedActions = actions ? (
    <WorkPageActions
      className={actionsClassName}
      placement={wide ? "header" : "footer"}
    >
      {actions}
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
            <h1 ref={headingRef} className="page-title">
              {title ?? <TextBar className="w-48" />}
            </h1>
            {wide && renderedActions && (
              <div className="page-header-action">{renderedActions}</div>
            )}
          </div>
          {description && <p className="page-description">{description}</p>}
        </div>
      </div>
      <div className="work-page-body" aria-hidden>
        {children}
        {!wide && renderedActions}
      </div>
    </PageLayout>
  );
}

/** A record page while it loads: its summary card, then its list of rows. */
export function WorkLayerSkeleton({
  width = "compact",
  hasDescription = false,
  onBack,
  title,
  description,
  actionLabel,
  backLabel,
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
   * Real static title when known upfront. Omit only when the loaded title
   * itself is a fetched record name or number.
   */
  title?: string;
  /** Real static description when known upfront. */
  description?: string;
  /** The page's one action, drawn disabled; a page without one omits it. */
  actionLabel?: string;
  /** Real static Back button label when known (defaults to "Back"). */
  backLabel?: string;
}) {
  return (
    <WorkLayerFrame
      width={width}
      title={title}
      description={
        description ?? (hasDescription ? <TextBar className="w-64" /> : null)
      }
      onBack={onBack}
      backLabel={backLabel}
      actions={actionLabel ? <Button disabled>{actionLabel}</Button> : null}
    >
      <RecordBodySkeleton />
    </WorkLayerFrame>
  );
}

/** A record's summary card and row cards, the shape every record page has. */
function RecordBodySkeleton() {
  return (
    <>
      <section className="order-detail-compact-summary">
        <div className="order-detail-summary-top">
          <LoadingBadge />
        </div>
        <div className="order-detail-meta-grid">
          {["w-40", "w-28", "w-32"].map((width) => (
            <div key={width} className="order-detail-meta-item">
              <TextBar className={width} />
            </div>
          ))}
        </div>
      </section>
      <section className="job-section">
        <h2 className="section-title">
          <TextBar className="w-20" />
        </h2>
        <div className="order-detail-row-list">
          {[0, 1].map((row) => (
            <div key={row} className="order-detail-row-card">
              <p className="order-row-title">
                <TextBar className="w-40" />
              </p>
              <p className="order-row-sub">
                <TextBar className="w-56" />
              </p>
              <p className="order-row-now">
                <TextBar className="w-28" />
              </p>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

/** A field with its real label over an empty control of the real size. */
function FieldSkeleton({
  label,
  area = false,
  className,
}: {
  label: string;
  area?: boolean;
  className?: string;
}) {
  return (
    <Field className={className}>
      <FieldLabel>{label}</FieldLabel>
      {area ? (
        <Textarea rows={2} disabled />
      ) : (
        <Skeleton shape="control" className="h-(--control-h) w-full" />
      )}
    </Field>
  );
}

type EntryColumn = { label: string; className?: string };

const BOX_COLUMNS: readonly EntryColumn[] = [
  { label: "Lot", className: "br-col-lot" },
  { label: "Denier", className: "br-col-yarn" },
  { label: "Color", className: "br-col-yarn" },
  { label: "Box", className: "br-col-box" },
  { label: "Cones", className: "entry-th-num br-col-count" },
  { label: "Gross kg", className: "entry-th-num br-col-weight" },
  { label: "Tare kg", className: "entry-th-num br-col-weight" },
  { label: "Net kg", className: "entry-th-num br-col-weight" },
];

const ORDER_COLUMNS: readonly EntryColumn[] = [
  { label: "#" },
  { label: "Denier / quality", className: "entry-col-picker" },
  { label: "Color", className: "entry-col-picker" },
  { label: "Cones", className: "entry-th-num entry-col-count" },
  { label: "Rough weight (kg)", className: "entry-th-num entry-col-num" },
  { label: "Job worker", className: "entry-col-picker" },
];

function EntryTableSkeleton({
  columns,
  className,
  actions = true,
}: {
  columns: readonly EntryColumn[];
  className: string;
  actions?: boolean;
}) {
  return (
    <div className="entry-table-frame">
      <div className="entry-table-wrap">
        <table
          className={cn("entry-table", className)}
          data-actions={actions ? undefined : "none"}
        >
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column.label} scope="col" className={column.className}>
                  {column.label}
                </th>
              ))}
              <th scope="col" className="entry-th-actions" />
            </tr>
          </thead>
          <tbody>
            <tr>
              {columns.map((column) => (
                <td key={column.label}>
                  {column.label === "#" ? (
                    <div className="entry-row-index">1</div>
                  ) : (
                    <Skeleton
                      shape="control"
                      className="h-(--control-h) w-full"
                    />
                  )}
                </td>
              ))}
              <td className="entry-cell-actions" />
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AddButton({
  label,
  size,
  className = "self-start",
}: {
  className?: string;
  label: string;
  size?: "sm" | "default";
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size={size}
      className={className}
      disabled
    >
      <Plus aria-hidden />
      {label}
    </Button>
  );
}

export type WorkForm = "order" | "challan" | "jobWork";

/**
 * An order, challan or job work form while it loads: the form's own labels,
 * buttons and grids in their final places, with empty boxes for the controls.
 */
export function FormLayerSkeleton({
  form,
  title,
  editing = false,
  onBack,
}: {
  form: WorkForm;
  title?: string;
  /** Editing a saved record offers Save changes and no draft. */
  editing?: boolean;
  onBack: () => void;
}) {
  const phone = useFormFactor();
  const save = editing ? "Save changes" : null;
  if (form === "order") {
    return (
      <WorkLayerFrame
        width="standard"
        title={title}
        onBack={onBack}
        actions={<Button disabled>{save ?? "Save order"}</Button>}
      >
        <div className="work-page-form">
          <div className="receipt-details-grid order-header-grid">
            <div className="party-address-pair">
              <FieldSkeleton label="Party" />
              <FieldSkeleton label="Address" />
            </div>
            <FieldSkeleton label="Order date" />
            <FieldSkeleton label="Delivery date" />
          </div>
          <div className="job-section">
            <h2 className="section-title">Items</h2>
            {phone ? (
              <AddButton label="Add item" size="sm" />
            ) : (
              <>
                <EntryTableSkeleton
                  columns={ORDER_COLUMNS}
                  className="order-entry-table"
                  actions={false}
                />
                <div className="entry-table-toolbar">
                  <AddButton label="Add item" size="sm" />
                </div>
              </>
            )}
          </div>
          <FieldSkeleton label="Notes" area />
        </div>
      </WorkLayerFrame>
    );
  }
  if (form === "challan") {
    return (
      <WorkLayerFrame
        width="wide"
        title={title}
        onBack={onBack}
        actionsClassName="form-page-actions"
        actions={
          <>
            {!editing && (
              <Button variant="outline" disabled>
                Save draft
              </Button>
            )}
            <Button variant="outline" disabled>
              <Printer aria-hidden />
              Save &amp; print
            </Button>
            <Button disabled>{save ?? "Save challan"}</Button>
          </>
        }
      >
        <div className="work-page-form">
          <div className="receipt-details-grid challan-header-grid">
            <FieldSkeleton label="Challan date" />
            <FieldSkeleton label="Challan type" className="md:min-w-53" />
            <div className="party-address-pair">
              <FieldSkeleton label="Party" />
              <FieldSkeleton label="Address" />
            </div>
          </div>
          <div className="job-section">
            <div className="dc-section-head">
              <h2 className="section-title">Yarn</h2>
              <Button type="button" variant="ghost" size="sm" disabled>
                Tare items
                <ChevronDown aria-hidden />
              </Button>
            </div>
            {phone ? (
              <div className="dc-groups">
                <section className="dc-group-card">
                  <div className="dc-group-head">
                    <h3 className="dc-group-title">
                      <TextBar className="w-20" />
                    </h3>
                  </div>
                  <div className="dc-group-fields">
                    <FieldSkeleton label="Denier" />
                    <FieldSkeleton label="Color" />
                    <FieldSkeleton label="Lot" />
                  </div>
                </section>
              </div>
            ) : (
              <EntryTableSkeleton columns={BOX_COLUMNS} className="br-table" />
            )}
            <div className="dc-groups-toolbar">
              <AddButton label="Add yarn without an order" size="sm" />
            </div>
          </div>
          <div className="job-section">
            <FieldSkeleton label="Remarks" area />
          </div>
        </div>
      </WorkLayerFrame>
    );
  }
  return (
    <WorkLayerFrame
      width="wide"
      title={title}
      // A new challan names its next number here, so the line stands from the
      // first paint.
      description={editing ? null : <TextBar className="w-36" />}
      onBack={onBack}
      actions={
        <>
          {!editing && (
            <Button variant="outline" disabled>
              Save draft
            </Button>
          )}
          <Button variant="outline" disabled>
            <Printer aria-hidden />
            Save &amp; print
          </Button>
          <Button disabled>Save</Button>
        </>
      }
    >
      <div className="grid gap-(--space-4)">
        <section className="jw-send-top">
          <div className="jw-send-header">
            <FieldSkeleton label="Job worker" />
            <FieldSkeleton label="Address" />
            <FieldSkeleton label="Date" />
            <div className="jw-switch-row">
              <Skeleton shape="pill" className="h-6 w-10" />
              <span>Make challan</span>
            </div>
          </div>
        </section>
        <section className="grid gap-(--space-3)">
          {phone ? (
            <div className="jw-lot-card">
              <div className="jw-lot-card-fields">
                <FieldSkeleton label="Denier" />
                <FieldSkeleton label="Color" />
                <FieldSkeleton label="Lot number" />
              </div>
            </div>
          ) : (
            <EntryTableSkeleton columns={BOX_COLUMNS} className="br-table" />
          )}
          <div>
            <AddButton label="Add lot" />
          </div>
        </section>
        <FieldSkeleton label="Remarks" />
      </div>
    </WorkLayerFrame>
  );
}
