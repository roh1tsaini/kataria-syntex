import { useContext, type ReactNode } from "react";
import { Ellipsis, Plus, Printer } from "lucide-react";
import { BackButton, CloseButton } from "@/ui/components/icon-button";
import { PageLayout } from "@/ui/components/page-layout";
import { Skeleton, TextBar } from "@/ui/components/motion";
import {
  ChallanFoot,
  EMPTY_CHALLAN_TOTALS,
} from "@/ui/components/challan-summary";
import { RegisterCard } from "@/ui/components/register-card";
import { LoadingBadge } from "@/ui/components/register-loading";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { Switch } from "@/ui/components/ui/switch";
import { Textarea } from "@/ui/components/ui/textarea";
import { cn } from "@/ui/lib/cn";
import { usePageHeading } from "@/ui/components/page-heading";
import { useShellBackAction } from "@/ui/components/shell-back";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { Button } from "@/ui/components/ui/button";
import {
  WorkLayerContext,
  useWorkPresentation,
  type WorkPageWidth,
} from "@/ui/lib/work-layer-context";
import { loadingRows } from "@/ui/lib/loaded-shape";
import { WorkPageActions } from "@/ui/components/work-page-actions";
// The work page geometry this placeholder borrows rides with it, so the page
// header and body never paint unstyled while the route chunk loads.
import "@/ui/components/shell.css";
import "@/ui/components/box-rows.css";
import "@/ui/components/challan-delivery.css";
import "@/ui/components/challan-types.css";
import "@/ui/components/work-window.css";
import "@/ui/styles/masters.css";
import "@/ui/components/settings-group.css";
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

/** The name the loaded list is remembered under. */
export const CHALLAN_TYPES_LIST = "Challan types";

/** The firm's challan types while they load. */
export function ChallanTypeRowsSkeleton() {
  const rows = loadingRows(CHALLAN_TYPES_LIST, 2, 12);
  return (
    <RegisterCard>
      <div
        className="draft-list"
        role="status"
        aria-label="Loading challan types…"
      >
        {Array.from({ length: rows }, (_, row) => (
          <div key={row} className="draft-row" aria-hidden>
            <div className="register-record draft-row-text">
              <span className="record-link draft-row-title">
                <TextBar className="w-40" />
              </span>
              <p className="register-record-secondary">
                <TextBar className="w-24" />
              </p>
            </div>
            <div className="challan-type-next">
              <span className="challan-type-next-label">Next number</span>
              <span className="challan-type-next-value">
                <TextBar className="w-14" />
              </span>
            </div>
            <Button
              variant="outline"
              size="icon"
              shape="circle"
              className="register-more-button"
              disabled
            >
              <Ellipsis aria-hidden />
            </Button>
          </div>
        ))}
      </div>
    </RegisterCard>
  );
}

export function ChallanTypesSkeleton({ onBack }: { onBack: () => void }) {
  return (
    <WorkLayerFrame
      width="compact"
      title="Challan types"
      onBack={onBack}
      actions={
        <Button disabled>
          <Plus aria-hidden />
          Add type
        </Button>
      }
    >
      <ChallanTypeRowsSkeleton />
    </WorkLayerFrame>
  );
}

/** One challan type's form while it loads. */
export function ChallanTypeFormSkeleton({
  editing = false,
  onBack,
}: {
  editing?: boolean;
  onBack: () => void;
}) {
  return (
    <WorkLayerFrame
      width="form"
      title={editing ? undefined : "Add challan type"}
      onBack={onBack}
      actions={
        <Button disabled>{editing ? "Save changes" : "Add type"}</Button>
      }
    >
      <div className="work-page-form">
        {editing ? (
          <p className="challan-type-hint">
            <TextBar className="w-64" />
          </p>
        ) : (
          <Field>
            <FieldLabel>What it does</FieldLabel>
            <div className="tick-choice-list">
              {["Job work", "Delivery", "Print only"].map((label) => (
                <div key={label} className="tick-choice-row">
                  <span className="challan-type-text">
                    <span className="tick-choice-label">{label}</span>
                    <span className="challan-type-hint">
                      <TextBar className="w-56" />
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </Field>
        )}
        <FieldSkeleton label="Name" />
        <section className="challan-type-section">
          <h2 className="sub-title">Numbering</h2>
          <div className="challan-type-numbers">
            <FieldSkeleton label="Prefix" />
            <FieldSkeleton label={editing ? "Next number" : "Start from"} />
            <FieldSkeleton label="Suffix" />
          </div>
          <div className="challan-type-preview">
            <span className="challan-type-hint">Next challan prints as</span>
            <span className="challan-type-preview-value">
              <TextBar className="w-14" />
            </span>
          </div>
          <div className="settings-list">
            <div className="settings-list-row">
              <p className="settings-list-title settings-list-main">
                Start again from 1 every 1 April
              </p>
              <Switch
                checked={false}
                disabled
                aria-label="Start again from 1 every 1 April"
                onCheckedChange={() => undefined}
              />
            </div>
          </div>
        </section>
        <FieldSkeleton label="Terms" area={4} />
      </div>
    </WorkLayerFrame>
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

type FrameProps = {
  width: WorkPageWidth;
  title?: string;
  description?: ReactNode;
  onBack: () => void;
  backLabel?: string;
  actions?: ReactNode;
  actionsClassName?: string;
  children: ReactNode;
};

/** What a work layer paints while it loads: a window or a whole page, exactly
 *  as the layer itself will open. */
function WorkLayerFrame(props: FrameProps) {
  return useWorkPresentation(props.width) === "window" ? (
    <WindowFrame {...props} />
  ) : (
    <PageFrame {...props} />
  );
}

/** `WorkWindow` without its dialog, so the frame costs no overlay code. */
function WindowFrame({
  title,
  description,
  onBack,
  actions,
  children,
}: FrameProps) {
  const { top, overWindow } = useContext(WorkLayerContext);
  if (!top) return null;
  return (
    <>
      <span className="sr-only" role="status">
        Loading…
      </span>
      <div
        data-slot="dialog-overlay"
        className="fixed inset-0 isolate z-(--z-overlay) bg-(--overlay-scrim)"
        aria-hidden
      />
      <div className="ui-dialog ui-form-dialog master-dialog work-window fixed z-(--z-overlay) flex flex-col overflow-hidden rounded-(--radius-overlay) border border-border bg-popover text-(length:--text-body) text-popover-foreground outline-none">
        <div className="master-dialog-header">
          {overWindow && <BackButton label="Back" onClick={onBack} />}
          <div className="work-window-heading">
            <h2
              data-slot="dialog-title"
              className="font-heading text-(length:--text-title) leading-(--leading-heading) font-semibold tracking-(--tracking-section)"
            >
              {title ?? <TextBar className="w-48" />}
            </h2>
            {description && (
              <p className="work-window-description">{description}</p>
            )}
          </div>
          {!overWindow && (
            <CloseButton className="master-dialog-close" onClick={onBack} />
          )}
        </div>
        <div className="master-dialog-body work-window-body" aria-hidden>
          {children}
        </div>
        {actions && (
          <div className="master-dialog-footer" aria-hidden>
            {actions}
          </div>
        )}
      </div>
    </>
  );
}

/** The page heading every full-page layer paints while it loads. */
function PageFrame({
  width,
  title,
  description,
  onBack,
  backLabel = "Back",
  actions,
  actionsClassName,
  children,
}: FrameProps) {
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
  /** A text box, and how many lines it stands tall. */
  area?: boolean | number;
  className?: string;
}) {
  return (
    <Field className={className}>
      <FieldLabel>{label}</FieldLabel>
      {area ? (
        <Textarea rows={area === true ? 2 : area} disabled />
      ) : (
        <Skeleton shape="control" className="h-(--control-h) w-full" />
      )}
    </Field>
  );
}

type EntryColumn = { label: string; className?: string };

const BOX_COLUMNS: readonly EntryColumn[] = [
  { label: "Box / Bag", className: "br-col-pack" },
  { label: "Number", className: "br-col-box" },
  { label: "Cones", className: "entry-th-num br-col-count" },
  { label: "Gross kg", className: "entry-th-num br-col-weight" },
  { label: "Packing tare", className: "entry-th-num br-col-weight" },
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

const LOT_HEADING = (
  <div className="br-lot">
    {["Lot", "Denier", "Color"].map((label) => (
      <Field key={label} className={label === "Lot" ? "br-lot-number" : ""}>
        <FieldLabel required={label === "Denier"}>{label}</FieldLabel>
        <Skeleton shape="control" className="h-(--control-h)" />
      </Field>
    ))}
  </div>
);

function EntryTableSkeleton({
  columns,
  className,
  actions = true,
  lead,
}: {
  columns: readonly EntryColumn[];
  className: string;
  /** The first group's heading, across every column. */
  lead?: ReactNode;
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
            {lead && (
              <tr className="entry-row-sub br-lot-row">
                <td colSpan={columns.length + 1}>{lead}</td>
              </tr>
            )}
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
        description={editing ? null : <TextBar className="w-36" />}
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
            <FieldSkeleton label="Challan type" />
            <FieldSkeleton label="Challan date" />
            <div className="party-address-pair">
              <FieldSkeleton label="Party" />
              <FieldSkeleton label="Address" />
            </div>
          </div>
          <div className="job-section">
            <h2 className="section-title">Yarn</h2>
            <AddButton label="Add tare" size="sm" />
            {phone ? (
              <div className="dc-groups">
                <section className="dc-group-card">
                  <div className="dc-group-fields">
                    <FieldSkeleton label="Lot" />
                    <FieldSkeleton label="Denier" />
                    <FieldSkeleton label="Color" />
                  </div>
                </section>
              </div>
            ) : (
              <EntryTableSkeleton
                columns={BOX_COLUMNS}
                className="br-table"
                lead={LOT_HEADING}
              />
            )}
            <div className="dc-groups-toolbar">
              <AddButton label="Add yarn without an order" size="sm" />
            </div>
          </div>
          <ChallanFoot totals={EMPTY_CHALLAN_TOTALS}>
            <FieldSkeleton label="Remarks" area={3} />
          </ChallanFoot>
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
      <div className="grid gap-(--space-4)">
        <section className="jw-send-top">
          <div className="jw-send-header">
            <FieldSkeleton label="Challan type" />
            <FieldSkeleton label="Challan date" />
            <FieldSkeleton label="Job worker" />
            <FieldSkeleton label="Address" />
          </div>
        </section>
        <section className="grid gap-(--space-3)">
          <AddButton label="Add tare" size="sm" />
          {phone ? (
            <div className="jw-lot-card">
              <div className="dc-group-fields">
                <FieldSkeleton label="Lot" />
                <FieldSkeleton label="Denier" />
                <FieldSkeleton label="Color" />
              </div>
            </div>
          ) : (
            <EntryTableSkeleton
              columns={BOX_COLUMNS}
              className="br-table"
              lead={LOT_HEADING}
            />
          )}
          <div>
            <AddButton label="Add lot" size="sm" />
          </div>
        </section>
        <ChallanFoot totals={EMPTY_CHALLAN_TOTALS}>
          <FieldSkeleton label="Remarks" area={3} />
        </ChallanFoot>
      </div>
    </WorkLayerFrame>
  );
}
