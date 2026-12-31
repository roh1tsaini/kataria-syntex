import { HeadingText, slashTitle } from "@/ui/components/heading-text";
import { PhoneInputSkeleton } from "@/ui/components/phone-field";
import { Badge } from "@/ui/components/ui/badge";
import { fmtInt } from "@kataria-syntex/shared/format";
import type { JobWorkRecord } from "@kataria-syntex/shared/job-work-flow";
import {
  formatQtyPair,
  lotTitleText,
} from "@/ui/components/job-lots/job-work-format";
import { useContext, type ReactNode } from "react";
import {
  Ellipsis,
  PencilLine,
  Plus,
  Printer,
  Trash,
  Tag,
  Check,
} from "lucide-react";
import {
  ACCESS_AREAS,
  ACCESS_AREA_LABELS,
} from "@kataria-syntex/shared/access";
import {
  CHALLAN_TYPES,
  CHALLAN_TYPE_LABELS,
  type ChallanType,
} from "@kataria-syntex/shared/challan-core";
import {
  MASTER_LISTS,
  type MasterKind,
} from "@kataria-syntex/shared/master-kinds";
import {
  TARE_APPLIES_TO,
  TARE_APPLIES_TO_LABELS,
} from "@kataria-syntex/shared/masters";
import { BackButton, CloseButton } from "@/ui/components/icon-button";
import { PageLayout } from "@/ui/components/page-layout";
import { Skeleton, TextBar } from "@/ui/components/motion";
import {
  ChallanFoot,
  EMPTY_CHALLAN_TOTALS,
} from "@/ui/components/challan-summary";
import { PackSwitch } from "@/ui/components/pack-switch";
import { RegisterCard } from "@/ui/components/register-card";
import { EmptyLoading, LoadingBadge } from "@/ui/components/register-loading";
import { Radio } from "@/ui/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { SheetTopBar } from "@/ui/components/ui/sheet-top-bar";
import { Switch } from "@/ui/components/ui/switch";
import { Textarea } from "@/ui/components/ui/textarea";
import { cn } from "@/ui/lib/cn";
import { usePageHeading } from "@/ui/components/page-heading";
import { useShellBackAction } from "@/ui/components/shell-back";
import { useAccess } from "@/ui/hooks/use-access";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { Button } from "@/ui/components/ui/button";
import { DotsButton } from "@/ui/components/dots-button";
import { useWindowHandoff } from "@/ui/lib/window-handoff";
import {
  WorkLayerContext,
  useWorkPresentation,
  type WorkPageWidth,
} from "@/ui/lib/work-layer-context";
import { loadingRows } from "@/ui/lib/loaded-shape";
import {
  LotCards,
  LotFact,
  LotHead,
  LotTable,
  SavedLotTable,
  TYPED_LOT_SPANS,
  boxColumns,
} from "@/ui/components/box-table-parts";
import { savedBoxColumns } from "@/ui/components/saved-box-table";
import { WorkPageActions } from "@/ui/components/work-page-actions";
// The work page geometry this placeholder borrows rides with it, so the page
// header and body never paint unstyled while the route chunk loads.
import "@/ui/components/shell.css";
import "@/ui/components/box-rows.css";
import "@/ui/components/challan-delivery.css";
import "@/ui/components/challan-types.css";
import "@/ui/components/tare-controls.css";
import "@/ui/components/work-window.css";
import "@/ui/styles/masters.css";
import "@/ui/components/settings-group.css";
import "@/ui/components/job-lots/job-lots.css";
import "@/ui/styles/draft-forms.css";
import "@/ui/styles/job-work.css";
import "@/ui/styles/order-details.css";
import "@/ui/styles/order-rows.css";
import "@/ui/styles/users.css";

/** Shared plain-English descriptions shown on challan type form and skeleton. */
export const CHALLAN_TYPE_PURPOSE_HINTS: Readonly<Record<ChallanType, string>> =
  {
    job_work: "Sends yarn to a job worker and tracks what comes back.",
    delivery: "Sends yarn to a party and updates their orders.",
    custom: "Prints a challan. Orders and job work stay as they are.",
  };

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
  if (rows === 0) {
    return (
      <div role="status" aria-label="Loading challan types…">
        <EmptyLoading />
      </div>
    );
  }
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
            <DotsButton
              place="row"

              className="register-more-button"
              disabled
            />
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
  first = false,
  use = null,
  onBack,
}: {
  editing?: boolean;
  first?: boolean;
  use?: ChallanType | null;
  onBack: () => void;
}) {
  return (
    <WorkLayerFrame
      width="form"
      title={editing ? undefined : "Add challan type"}
      description={
        first ? "Set this up once, then your challan opens." : undefined
      }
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
        ) : use ? (
          <p className="challan-type-hint">
            {CHALLAN_TYPE_LABELS[use]}: {CHALLAN_TYPE_PURPOSE_HINTS[use]}
          </p>
        ) : (
          <Field>
            <FieldLabel required>Type</FieldLabel>
            <div className="tick-choice-list">
              {CHALLAN_TYPES.map((option) => (
                <div key={option} className="tick-choice-row">
                  <span className="challan-type-text">
                    <span className="tick-choice-label">
                      {CHALLAN_TYPE_LABELS[option]}
                    </span>
                    <span className="challan-type-hint">
                      {CHALLAN_TYPE_PURPOSE_HINTS[option]}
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

/** A circle More trigger matching `MoreMenu` while a record loads. */
function DisabledMoreButton({ label }: { label: string }) {
  return (
    <DotsButton
      place="bar"

      className="register-more-button"
      aria-label={label}
      disabled
    />
  );
}

/** Order linked-records loading frame, shared by loaded and loading states. */
export function OrderLinkedRecordsSkeleton({ wide }: { wide: boolean }) {
  if (!wide) {
    return (
      <ul className="job-list" aria-label="Loading linked lots and challans…">
        {[0, 1].map((row) => (
          <li key={row} aria-hidden>
            <div className="grid min-w-0 gap-1">
              <span className="register-badges">
                <TextBar className="w-20" />
                <LoadingBadge />
              </span>
              <span className="job-fact-note">
                <TextBar className="w-36" />
              </span>
            </div>
            <span className="job-list-value">
              <TextBar className="w-16" />
            </span>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div
      className="order-details-table-frame"
      role="status"
      aria-label="Loading linked lots and challans…"
    >
      <div className="order-details-table-wrap">
        <table className="order-details-table">
          <thead>
            <tr>
              <th scope="col">Record</th>
              <th scope="col">Type</th>
              <th scope="col">Status</th>
              <th scope="col">Date</th>
              <th scope="col">Party</th>
              <th scope="col" className="order-details-num">
                Net weight (kg)
              </th>
              <th scope="col" className="order-details-num">
                Cones
              </th>
            </tr>
          </thead>
          <tbody>
            {[0, 1].map((row) => (
              <tr key={row} aria-hidden>
                <td>
                  <TextBar className="w-20" />
                </td>
                <td>
                  <TextBar className="w-16" />
                </td>
                <td>
                  <LoadingBadge />
                </td>
                <td>
                  <TextBar className="w-20" />
                </td>
                <td>
                  <TextBar className="w-28" />
                </td>
                <td className="order-details-num">
                  <TextBar className="w-14" />
                </td>
                <td className="order-details-num">
                  <TextBar className="w-10" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function OrderDetailsFiguresSkeleton() {
  return (
    <div className="order-detail-figures" aria-hidden>
      {[
        "Ordered",
        "Sent",
        "Good",
        "Rejected",
        "Lost",
        "Delivered",
        "Left",
        "Weight diff",
      ].map((label) => (
        <div key={label} className="order-detail-figure">
          <dt>{label}</dt>
          <dd>
            <span className="order-detail-figure-value">
              <TextBar className="w-10" />
            </span>
          </dd>
        </div>
      ))}
    </div>
  );
}

function OrderDetailsBodySkeleton({ wide }: { wide: boolean }) {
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
        <div className="order-detail-summary-totals">
          <OrderDetailsFiguresSkeleton />
        </div>
      </section>
      <section
        className={wide ? "order-details-section" : "job-section"}
        aria-label="Rows"
      >
        <h2 className="section-title">Rows</h2>
        <div className="order-detail-row-list">
          {[0, 1].map((row) => (
            <div key={row} className="order-detail-row-card">
              <div className="order-row-top">
                <div className="order-row-identity">
                  <div className="order-row-title-row">
                    <span className="text-(length:--text-body) font-semibold">
                      <TextBar className="w-40" />
                    </span>
                    <LoadingBadge />
                  </div>
                </div>
              </div>
              <OrderDetailsFiguresSkeleton />
              <div className="order-row-foot">
                <p className="order-row-now">
                  <TextBar className="w-28" />
                </p>
                <div className="order-row-foot-actions">
                  <Button type="button" size="sm" variant="outline" disabled>
                    History
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
      <section
        className="order-details-section"
        aria-label="Linked lots and challans"
      >
        <h2 className="section-title">Linked lots and challans</h2>
        {wide ? (
          <OrderLinkedRecordsSkeleton wide />
        ) : (
          <div className="order-detail-compact-summary">
            <OrderLinkedRecordsSkeleton wide={false} />
          </div>
        )}
      </section>
    </>
  );
}

/** Wide order details open as a Settings-style dialog; this placeholder
 * wears the same frame, scrim, headings and footer so the window lands in one
 * box with no blink or jump. */
export function OrderDetailsWindowSkeleton({ title }: { title?: string }) {
  const takesOver = useWindowHandoff("loading");
  const orders = useAccess("orders");
  return (
    <>
      <span className="sr-only" role="status">
        Loading order…
      </span>
      <div
        data-slot="dialog-overlay"
        data-takeover={takesOver || undefined}
        className="fixed inset-0 isolate z-(--z-overlay) bg-(--overlay-scrim)"
        aria-hidden
      />
      <div
        data-slot="dialog-content"
        data-takeover={takesOver || undefined}
        className="ui-dialog settings-dialog order-details-dialog fixed z-(--z-overlay) rounded-(--radius-overlay) border border-border bg-popover text-(length:--text-body) text-popover-foreground outline-none"
        aria-hidden
      >
        <header className="settings-dialog-header">
          <h1 className="settings-dialog-section-title">
            {title ? (
              <HeadingText text={title} />
            ) : (
              <TextBar className="w-48" />
            )}
          </h1>
          <CloseButton
            label="Close order"
            className="settings-dialog-close"
            disabled
          />
        </header>
        <div className="order-details-body">
          <section className="settings-dialog-pane order-details-pane">
            <OrderDetailsBodySkeleton wide />
          </section>
          {(orders.edit || orders.remove) && (
            <footer className="order-details-footer">
              {orders.remove && (
                <Button variant="destructive-outline" disabled>
                  <Trash aria-hidden />
                  Delete order
                </Button>
              )}
              {orders.edit && (
                <div className="order-details-footer-actions">
                  <DisabledMoreButton label="More order actions" />
                  <Button disabled>Edit order</Button>
                </div>
              )}
            </footer>
          )}
        </div>
      </div>
    </>
  );
}

/** Phone order details placeholder matching the loaded page and access. */
export function OrderDetailsPhoneSkeleton({
  title,
  onBack,
}: {
  title?: string;
  onBack: () => void;
}) {
  const orders = useAccess("orders");
  return (
    <WorkLayerFrame
      width="compact"
      title={title}
      onBack={onBack}
      actionsClassName="job-detail-footer"
      actions={
        orders.edit ? (
          <>
            <DisabledMoreButton label="More order actions" />
            <Button disabled>Edit order</Button>
          </>
        ) : undefined
      }
    >
      <OrderDetailsBodySkeleton wide={false} />
      {orders.remove && (
        <div className="job-detail-danger">
          <Button variant="destructive-outline" disabled>
            <Trash aria-hidden />
            Delete order
          </Button>
        </div>
      )}
    </WorkLayerFrame>
  );
}

/** Saved box table skeleton shared by Challan and Job work detail frames. */
/** One lot of a saved record, as far as it is known. */
type KnownLot = {
  key: string;
  lotNo: string;
  denier: string;
  color: string;
  boxes: number;
};

const UNKNOWN_LOTS: readonly KnownLot[] = [
  { key: "lot", lotNo: "", denier: "", color: "", boxes: 2 },
];

function SavedBoxTableSkeleton({
  label,
  lots = UNKNOWN_LOTS,
}: {
  label: string;
  lots?: readonly KnownLot[];
}) {
  return (
    <LotCards label={label}>
      {lots.map((lot) => (
        <SavedLotTable key={lot.key}>
          <LotHead
            columns={savedBoxColumns()}
            cells={[
              {
                key: "lot",
                span: 1,
                content: (
                  <LotFact label="Lot">
                    {lot.lotNo || <TextBar className="w-12" />}
                  </LotFact>
                ),
              },
              {
                key: "denier",
                span: 2,
                content: (
                  <LotFact label="Denier">
                    {lot.denier || <TextBar className="w-20" />}
                  </LotFact>
                ),
              },
              {
                key: "color",
                span: 2,
                content: (
                  <LotFact label="Color">
                    {lot.color ||
                      (lot.denier ? "-" : <TextBar className="w-16" />)}
                  </LotFact>
                ),
              },
            ]}
          />
          {Array.from({ length: lot.boxes }, (_, row) => (
            <tr key={row}>
              <td>
                <TextBar className="w-10" />
              </td>
              <td className="br-num">
                <TextBar className="w-10" />
              </td>
              <td className="br-num">
                <TextBar className="w-14" />
              </td>
              <td className="br-num">
                <TextBar className="w-12" />
              </td>
              <td className="br-num br-strong">
                <TextBar className="w-14" />
              </td>
            </tr>
          ))}
        </SavedLotTable>
      ))}
    </LotCards>
  );
}

/** Challan detail placeholder matching the real summary, boxes and actions. */
export function ChallanDetailsSkeleton({
  title,
  description,
  custom = false,
  onBack,
}: {
  title?: string;
  description?: string;
  custom?: boolean;
  onBack: () => void;
}) {
  const phone = useFormFactor();
  const access = useAccess("challans");
  const sectionLabel = custom ? "Items" : "Yarn";
  return (
    <WorkLayerFrame
      width="compact"
      title={title}
      description={description ?? <TextBar className="w-56" />}
      onBack={onBack}
      actionsClassName="job-detail-footer"
      actions={
        <>
          <DisabledMoreButton label="More challan actions" />
          {access.edit && (
            <Button disabled>
              <PencilLine aria-hidden />
              Edit challan
            </Button>
          )}
        </>
      }
    >
      <section className="ui-surface job-summary dc-summary-card">
        <div className="job-summary-head">
          <div className="job-summary-lead">
            <span className="job-summary-label">Total net</span>
            <div className="job-summary-figure">
              <span className="job-summary-value">
                <TextBar className="w-24" />
              </span>
            </div>
            <p className="text-(length:--text-meta) text-muted-foreground">
              Gross <TextBar className="w-14" /> · Tare{" "}
              <TextBar className="w-12" /> kg
            </p>
          </div>
        </div>
        <dl className="job-facts">
          <div>
            <dt>Address</dt>
            <dd>
              <TextBar className="w-40" />
            </dd>
          </div>
        </dl>
      </section>
      <section className="job-section" aria-label={sectionLabel}>
        <h2 className="section-title">{sectionLabel}</h2>
        {!phone ? (
          <SavedBoxTableSkeleton label={sectionLabel} />
        ) : (
          <section className="job-batch">
            <div className="dc-detail-group-head">
              <h3 className="sub-title">
                <TextBar className="w-36" />
              </h3>
            </div>
            <div className="dc-detail-table-wrap">
              <table className="dc-detail-table">
                <thead>
                  <tr>
                    <th scope="col">Box</th>
                    <th scope="col">Cones</th>
                    <th scope="col">Gross</th>
                    <th scope="col">Tare</th>
                    <th scope="col">Net</th>
                  </tr>
                </thead>
                <tbody>
                  {[0, 1].map((row) => (
                    <tr key={row}>
                      <td>
                        <TextBar className="w-8" />
                      </td>
                      <td>
                        <TextBar className="w-8" />
                      </td>
                      <td>
                        <TextBar className="w-12" />
                      </td>
                      <td>
                        <TextBar className="w-10" />
                      </td>
                      <td>
                        <TextBar className="w-12" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="dc-detail-unit-note">Weights in kg.</p>
          </section>
        )}
      </section>
      {access.remove && (
        <div className="job-detail-danger">
          <Button variant="destructive-outline" disabled>
            <Trash aria-hidden />
            Delete challan
          </Button>
        </div>
      )}
    </WorkLayerFrame>
  );
}

/** Job work detail placeholder matching the real summary, lots, boxes and actions. */
export function JobWorkDetailsSkeleton({
  title = "Job work",
  description,
  makeChallan,
  record,
  onBack,
}: {
  title?: string;
  description?: string;
  makeChallan?: boolean;
  /** The saved record, when the list it was opened from already holds it. Only
   *  what has come back since is then still to be read. */
  record?: JobWorkRecord;
  onBack: () => void;
}) {
  const phone = useFormFactor();
  const access = useAccess("job_work");
  const canViewOrders = useAccess("orders").view;
  const showMore = makeChallan !== false;
  const lots = record?.lots ?? [null];
  const weighed = record && record.totalGrossKg !== null;
  return (
    <WorkLayerFrame
      width="compact"
      title={title}
      description={description ?? <TextBar className="w-56" />}
      onBack={onBack}
      actionsClassName="job-detail-footer"
      actions={
        access.edit || showMore ? (
          <>
            {showMore && <DisabledMoreButton label="More job work actions" />}
            {access.edit && (
              <Button disabled>
                <PencilLine aria-hidden />
                Edit
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      <section className="jw-panel job-summary">
        <div className="job-summary-head">
          <div className="job-summary-lead">
            <span className="job-summary-label">Total sent</span>
            <div className="job-summary-figure">
              <span className="job-summary-value">
                {(record &&
                  formatQtyPair(record.totalCones, record.totalNetKg)) || (
                  <TextBar className="w-32" />
                )}
              </span>
            </div>
            {weighed && (
              <p className="text-(length:--text-meta) text-muted-foreground">
                <TextBar className="w-40" />
              </p>
            )}
          </div>
        </div>
        {record &&
          (record.tareItems.length > 0 ||
            record.deliveryLocationLabel ||
            record.remarks) && (
            <dl className="job-facts">
              {record.tareItems.length > 0 && (
                <div>
                  <dt>Tare items</dt>
                  <dd>
                    <TextBar className="w-40" />
                  </dd>
                </div>
              )}
              {record.deliveryLocationLabel && (
                <div>
                  <dt>Address</dt>
                  <dd className="whitespace-pre-wrap wrap-anywhere">
                    {record.deliveryLocationLabel}
                  </dd>
                </div>
              )}
              {record.remarks && (
                <div>
                  <dt>Remarks</dt>
                  <dd className="whitespace-pre-wrap wrap-anywhere">
                    {record.remarks}
                  </dd>
                </div>
              )}
            </dl>
          )}
      </section>
      <section className="job-section" aria-label="Lots">
        <h2 className="section-title">Lots</h2>
        {lots.map((lot, index) => (
          <article key={lot?.key ?? index} className="job-batch">
            <div className="flex flex-wrap items-start justify-between gap-(--space-2)">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-(--space-2)">
                  <h3 className="sub-title tabular-nums">
                    {lot ? (
                      lotTitleText(lot.lotNo, lot.colorLabel, lot.denier)
                    ) : (
                      <TextBar className="w-40" />
                    )}
                  </h3>
                  <LoadingBadge className="w-28" />
                  {lot?.isRedye && <Badge variant="warning">Re-dye</Badge>}
                </div>
                <div className="jw-lot-meta-list mt-(--space-1)">
                  {lot ? (
                    lot.allocations.length > 0 ? (
                      lot.allocations.map((order) => (
                        <span
                          key={order.orderLineId}
                          className={
                            canViewOrders ? "jw-chain-link" : undefined
                          }
                        >
                          {order.partyName || "Order"} {order.orderNo}
                          {order.cones !== null && ` (${fmtInt(order.cones)})`}
                        </span>
                      ))
                    ) : (
                      <span>No order</span>
                    )
                  ) : (
                    <TextBar className="w-32" />
                  )}
                </div>
              </div>
              {access.edit && (
                <div className="flex flex-wrap gap-(--space-1-5)">
                  <Button type="button" variant="outline" size="sm" disabled>
                    <Tag aria-hidden />
                    {lot?.allocations.length
                      ? "Edit color / order"
                      : "Set color / order"}
                  </Button>
                  <Button type="button" variant="outline" size="sm" disabled>
                    Return with count
                  </Button>
                  <Button type="button" size="sm" disabled>
                    <Check aria-hidden />
                    Mark returned
                  </Button>
                </div>
              )}
            </div>
            <dl className="job-facts jw-lot-facts">
              {[
                "Sent",
                "Returned good",
                "Rejected",
                "Lost",
                "Still with job worker",
              ].map((label) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    <TextBar className="w-20" />
                  </dd>
                </div>
              ))}
            </dl>
            {phone && (
              <div className="jw-lot-table-wrap">
                <table className="jw-lot-table">
                  <thead>
                    <tr>
                      <th>Box</th>
                      <th>Cones</th>
                      <th>Gross kg</th>
                      <th>Tare kg</th>
                      <th>Net kg</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from(
                      { length: lot?.boxes.length ?? 2 },
                      (_, row) => (
                        <tr key={row}>
                          <td>
                            <TextBar className="w-8" />
                          </td>
                          <td>
                            <TextBar className="w-8" />
                          </td>
                          <td>
                            <TextBar className="w-12" />
                          </td>
                          <td>
                            <TextBar className="w-10" />
                          </td>
                          <td>
                            <TextBar className="w-12" />
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </article>
        ))}
      </section>
      {!phone && (
        <section className="job-section" aria-label="Boxes">
          <h2 className="section-title">Boxes</h2>
          <SavedBoxTableSkeleton
            label="Boxes"
            lots={record?.lots.map((lot) => ({
              key: lot.key,
              lotNo: lot.lotNo,
              denier: lot.denier,
              color: lot.colorLabel,
              boxes: lot.boxes.length,
            }))}
          />
        </section>
      )}
      {access.remove && (
        <div className="job-detail-danger">
          <Button variant="destructive-outline" disabled>
            <Trash aria-hidden />
            Delete job work
          </Button>
        </div>
      )}
    </WorkLayerFrame>
  );
}

/** Master form dialog placeholder matching each master kind's exact fields. */
export function MasterLoadingDialog({
  kind,
  editing = false,
  title,
  onBack,
}: {
  kind: MasterKind;
  editing?: boolean;
  title: string;
  onBack: () => void;
}) {
  const phone = useFormFactor();
  const singular =
    MASTER_LISTS.find((list) => list.kind === kind)?.singular ?? "record";
  const submitLabel = editing ? "Save changes" : `Add ${singular}`;
  return (
    <Dialog
      handoff="loading"
      open
      onOpenChange={(next) => {
        if (!next) onBack();
      }}
    >
      <DialogContent
        presentation="form"
        className="master-dialog"
        showCloseButton={false}
        data-kind={kind}
        aria-describedby={undefined}
      >
        {phone ? (
          <SheetTopBar
            title={title}
            back={{ label: "Close", onClick: onBack }}
            action={{ label: submitLabel, disabled: true }}
          />
        ) : (
          <div className="master-dialog-header">
            <DialogTitle>{title}</DialogTitle>
            <DialogClose
              render={<CloseButton className="master-dialog-close" />}
            />
          </div>
        )}
        <div className="master-dialog-body" role="status" aria-label="Loading…">
          <div className="master-fields" aria-hidden>
            {kind === "tare_item" ? (
              <>
                <div className="master-field-grid">
                  <FieldSkeleton label="Name" />
                  <FieldSkeleton label="Weight (kg)" />
                </div>
                <Field>
                  <FieldLabel>Applies to</FieldLabel>
                  <div className="tick-choice-list">
                    {TARE_APPLIES_TO.map((option) => (
                      <div key={option} className="tick-choice-row">
                        <Radio
                          name="loading-tare-applies"
                          checked={false}
                          disabled
                          onChange={() => undefined}
                        />
                        <span className="tick-choice-label">
                          {TARE_APPLIES_TO_LABELS[option]}
                        </span>
                      </div>
                    ))}
                  </div>
                </Field>
              </>
            ) : (
              <FieldSkeleton label="Name" />
            )}
            {kind === "company" && (
              <>
                <FieldSkeleton label="Address" area={2} />
                <Field>
                  <FieldLabel>Phone numbers</FieldLabel>
                  <div className="master-phone-list">
                    <div className="master-phone-row">
                      <div className="master-phone-entry">
                        <PhoneInputSkeleton />
                      </div>
                    </div>
                  </div>
                  <div className="master-phone-add">
                    <AddButton label="Add phone" size="sm" />
                  </div>
                </Field>
                <div className="master-field-grid">
                  <FieldSkeleton label="Email" />
                  <FieldSkeleton label="Website" />
                </div>
                <div className="master-field-grid">
                  <FieldSkeleton label="GST number" />
                  <FieldSkeleton label="PAN number" />
                </div>
              </>
            )}
            {kind === "party" && (
              <>
                <div className="master-field-grid">
                  <FieldSkeleton label="GSTIN" />
                  <Field>
                    <FieldLabel>Mobile number</FieldLabel>
                    <PhoneInputSkeleton />
                  </Field>
                </div>
                <section className="master-fields">
                  <div className="master-section-head">
                    <h3 className="sub-title">Addresses</h3>
                  </div>
                  <div className="entry-table-toolbar">
                    <AddButton label="Add address" size="sm" />
                  </div>
                </section>
              </>
            )}
          </div>
        </div>
        {!phone && (
          <div className="master-dialog-footer">
            <DialogClose render={<Button variant="outline">Cancel</Button>} />
            <Button disabled>{submitLabel}</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** User add/edit form placeholder matching `UserFormPage`. */
export function UserFormSkeleton({
  editing = false,
  onBack,
}: {
  editing?: boolean;
  onBack: () => void;
}) {
  return (
    <WorkLayerFrame
      width="form"
      title={editing ? undefined : "Add user"}
      onBack={onBack}
      actions={
        <Button disabled>{editing ? "Save changes" : "Add user"}</Button>
      }
    >
      <div className="work-page-form">
        <FieldSkeleton label="Name" />
        <div className="user-contact">
          <div className="job-field-grid">
            <Field>
              <FieldLabel>Phone</FieldLabel>
              <PhoneInputSkeleton />
            </Field>
            <FieldSkeleton label="Email" />
          </div>
          <p className="user-hint">
            Give a phone number, an email or both. They sign in with it.
          </p>
        </div>
        <section className="job-section">
          <h2 className="section-title">Access</h2>
          <div className="settings-list">
            {ACCESS_AREAS.map((area) => (
              <div key={area} className="settings-list-row">
                <p className="settings-list-title">
                  {ACCESS_AREA_LABELS[area]}
                </p>
                <Skeleton shape="control" className="h-(--control-h-sm) w-28" />
              </div>
            ))}
            <div className="settings-list-row">
              <p className="settings-list-title settings-list-main">
                Can delete and restore
              </p>
              <Switch
                checked={false}
                disabled
                aria-label="Can delete and restore"
                onCheckedChange={() => undefined}
              />
            </div>
          </div>
        </section>
      </div>
    </WorkLayerFrame>
  );
}

/** User detail placeholder matching `UserDetailsPage`. */
export function UserDetailsSkeleton({ onBack }: { onBack: () => void }) {
  return (
    <WorkLayerFrame
      width="compact"
      onBack={onBack}
      actionsClassName="job-detail-footer"
      actions={
        <>
          <DisabledMoreButton label="More user actions" />
          <Button disabled>
            <PencilLine aria-hidden />
            Edit
          </Button>
        </>
      }
    >
      <dl className="job-facts">
        <div>
          <dt>Role</dt>
          <dd>
            <TextBar className="w-16" />
          </dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>
            <LoadingBadge />
          </dd>
        </div>
        <div>
          <dt>Last seen</dt>
          <dd>
            <TextBar className="w-24" />
          </dd>
        </div>
      </dl>
      <section className="job-section">
        <h2 className="section-title">Access</h2>
        <dl className="settings-list">
          {ACCESS_AREAS.map((area) => (
            <div key={area} className="settings-list-row">
              <dt className="settings-list-title">
                {ACCESS_AREA_LABELS[area]}
              </dt>
              <dd>
                <TextBar className="w-16" />
              </dd>
            </div>
          ))}
          <div className="settings-list-row">
            <dt className="settings-list-title">Can delete and restore</dt>
            <dd>
              <TextBar className="w-8" />
            </dd>
          </div>
        </dl>
      </section>
      <section className="job-section">
        <h2 className="section-title">Devices</h2>
        <div className="settings-list">
          <div className="settings-list-row">
            <p className="settings-list-title settings-list-main">
              <TextBar className="w-36" />
            </p>
            <TextBar className="w-16" />
          </div>
        </div>
      </section>
    </WorkLayerFrame>
  );
}

/** Return sheet body placeholder matching single-lot fields or multi-lot rows. */
export function ReturnSheetBodySkeleton({
  count = 1,
  multi = false,
}: {
  count?: number;
  multi?: boolean;
}) {
  if (multi) {
    const rows = Math.min(Math.max(count, 2), 4);
    return (
      <ul
        className="jw-return-lot-list"
        role="status"
        aria-label="Loading lots…"
      >
        {Array.from({ length: rows }, (_, index) => (
          <li key={index} className="jw-return-lot-item" aria-hidden>
            <div className="min-w-0">
              <div className="jw-return-title">
                <TextBar className="w-36" />
              </div>
              <div className="jw-return-sub">
                <TextBar className="w-48" />
              </div>
            </div>
            <Button type="button" variant="outline" size="sm" disabled>
              Count
            </Button>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div
      className="grid gap-(--space-3)"
      role="status"
      aria-label="Loading lots…"
    >
      <div className="jw-return-grid" aria-hidden>
        <FieldSkeleton label="Cones back" />
        <FieldSkeleton label="Rejected" />
        <FieldSkeleton label="Weight (kg)" />
      </div>
      <div
        className="text-(length:--text-meta) text-muted-foreground"
        aria-hidden
      >
        More
      </div>
    </div>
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
  const takesOver = useWindowHandoff("loading");
  if (!top) return null;
  return (
    <>
      <span className="sr-only" role="status">
        Loading…
      </span>
      <div
        data-slot="dialog-overlay"
        data-takeover={takesOver || undefined}
        className="fixed inset-0 isolate z-(--z-overlay) bg-(--overlay-scrim)"
        aria-hidden
      />
      <div
        data-slot="dialog-content"
        data-takeover={takesOver || undefined}
        className="ui-dialog ui-form-dialog master-dialog work-window fixed z-(--z-overlay) flex flex-col overflow-hidden rounded-(--radius-overlay) border border-border bg-popover text-(length:--text-body) text-popover-foreground outline-none"
      >
        <div className="master-dialog-header">
          {overWindow && <BackButton label="Back" onClick={onBack} />}
          <div className="work-window-heading">
            <h2
              data-slot="dialog-title"
              className="font-heading text-(length:--text-title) leading-(--leading-heading) font-semibold tracking-(--tracking-section)"
            >
              {title ? (
                <HeadingText text={title} />
              ) : (
                <TextBar className="w-48" />
              )}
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
              {title ? (
                <HeadingText text={title} />
              ) : (
                <TextBar className="w-48" />
              )}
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
  required = false,
  className,
}: {
  label: string;
  required?: boolean;
  /** A text box, and how many lines it stands tall. */
  area?: boolean | number;
  className?: string;
}) {
  return (
    <Field className={className}>
      <FieldLabel required={required}>{label}</FieldLabel>
      {area ? (
        <Textarea rows={area === true ? 2 : area} disabled />
      ) : (
        <Skeleton shape="control" className="h-(--control-h) w-full" />
      )}
    </Field>
  );
}

type EntryColumn = { label: string; className?: string };

const ORDER_COLUMNS: readonly EntryColumn[] = [
  { label: "#" },
  { label: "Denier / quality", className: "entry-col-picker" },
  { label: "Color", className: "entry-col-picker" },
  { label: "Cones", className: "entry-th-num entry-col-count" },
  { label: "Rough weight (kg)", className: "entry-th-num entry-col-num" },
  { label: "Job worker", className: "entry-col-picker" },
];

const CUSTOM_CHALLAN_COLUMNS: readonly EntryColumn[] = [
  { label: "#" },
  { label: "Box / Bag", className: "entry-col-pack" },
  { label: "Box #", className: "entry-col-code" },
  { label: "Lot #", className: "entry-col-code" },
  { label: "Denier / quality", className: "entry-col-picker" },
  { label: "Color", className: "entry-col-picker" },
  { label: "Gross (kg)", className: "entry-th-num entry-col-num" },
  { label: "Packing tare", className: "entry-th-num entry-col-num" },
  { label: "Net (kg)", className: "entry-th-num entry-col-num" },
  { label: "Bags", className: "entry-th-num entry-col-count" },
  { label: "Cones", className: "entry-th-num entry-col-count" },
];

/** The one lot and box a new challan starts with, on the real table's grid. */
function BoxTableSkeleton() {
  const columns = boxColumns(false);
  return (
    <LotTable hasTareItems={false}>
      <LotHead
        columns={columns}
        cells={[
          {
            key: "lot",
            span: TYPED_LOT_SPANS.lot,
            content: <FieldSkeleton label="Lot" />,
          },
          {
            key: "denier",
            span: TYPED_LOT_SPANS.denier,
            content: <FieldSkeleton label="Denier" required />,
          },
          {
            key: "color",
            content: <FieldSkeleton label="Color" />,
          },
        ]}
        end={{}}
      />
      <tr>
        {columns.map((column, index) => (
          <td key={column.label}>
            {index === 0 ? (
              <PackSwitch
                value="box"
                label="row 1"
                disabled
                onChange={() => undefined}
              />
            ) : (
              <Skeleton shape="control" className="h-(--control-h) w-full" />
            )}
          </td>
        ))}
        <td className="entry-cell-actions" />
      </tr>
      <tr className="entry-row-sub">
        <td colSpan={columns.length + 1}>
          <div className="br-meta">
            <Button variant="ghost" size="sm" className="br-add" disabled>
              <Plus aria-hidden />
              Add box
            </Button>
          </div>
        </td>
      </tr>
    </LotTable>
  );
}

function PhoneBoxCardSkeleton({ groupLabel }: { groupLabel: string }) {
  return (
    <div className="br-wrap">
      <div className="br-card">
        <div className="br-card-head">
          <span className="br-card-title">Box 1</span>
          <PackSwitch
            value="box"
            label={`${groupLabel}, box 1`}
            disabled
            onChange={() => undefined}
          />
        </div>
        <div className="br-card-fields">
          <FieldSkeleton label="Number" />
          <FieldSkeleton label="Cones" />
          <FieldSkeleton label="Gross kg" />
          <FieldSkeleton label="Packing tare" />
        </div>
        <div className="br-net" data-empty="true">
          <span>Net - kg</span>
        </div>
      </div>
    </div>
  );
}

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
                  ) : column.label === "Box / Bag" ? (
                    <PackSwitch
                      value="box"
                      label="row 1"
                      disabled
                      onChange={() => undefined}
                    />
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

export type WorkForm = "order" | "challan" | "custom" | "jobWork";

/**
 * An order, challan (delivery or print-only) or job work form while it loads:
 * the form's own labels, buttons and grids in their final places.
 */
export function FormLayerSkeleton({
  form,
  title,
  editing = false,
  noChallan = false,
  nextNumber,
  onBack,
}: {
  form: WorkForm;
  title?: string;
  /** Editing a saved record offers Save changes and no draft. */
  editing?: boolean;
  /** Job work without a challan hides Save & print and saves as Save. */
  noChallan?: boolean;
  /** Known next challan number from cached types, avoiding a blank bar. */
  nextNumber?: string;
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
  const challanTitle =
    editing || title !== "New challan"
      ? title
      : slashTitle(title, noChallan ? "No number" : (nextNumber ?? "…"));
  const challanActions = (
    <>
      {!editing && (
        <Button variant="outline" disabled>
          Save draft
        </Button>
      )}
      {!(form === "jobWork" && noChallan) && (
        <Button variant="outline" disabled>
          <Printer aria-hidden />
          Save &amp; print
        </Button>
      )}
      <Button disabled>
        {save ?? (form === "jobWork" && noChallan ? "Save" : "Save challan")}
      </Button>
    </>
  );
  if (form === "custom") {
    return (
      <WorkLayerFrame
        width="wide"
        title={challanTitle}
        onBack={onBack}
        actionsClassName="form-page-actions"
        actions={challanActions}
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
            <h2 className="section-title">Challan items</h2>
            <div className="tare-bar">
              <AddButton label="Add tare" size="sm" />
            </div>
            {phone ? (
              <>
                {editing && (
                  <div className="dc-group-card">
                    <p className="order-row-title">
                      <TextBar className="w-20" />
                    </p>
                    <p className="order-row-sub">
                      <TextBar className="w-44" />
                    </p>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-(--space-inline) self-start">
                  <AddButton label="Add item" size="sm" />
                </div>
              </>
            ) : (
              <>
                <EntryTableSkeleton
                  columns={CUSTOM_CHALLAN_COLUMNS}
                  className="challan-entry-table"
                  actions={false}
                />
                <div className="entry-table-toolbar">
                  <AddButton label="Add item" size="sm" />
                </div>
              </>
            )}
          </div>
          <ChallanFoot totals={EMPTY_CHALLAN_TOTALS}>
            <FieldSkeleton label="Remarks" area={3} />
            {editing && <FieldSkeleton label="Reason for changes" />}
          </ChallanFoot>
        </div>
      </WorkLayerFrame>
    );
  }
  if (form === "challan") {
    return (
      <WorkLayerFrame
        width="wide"
        title={challanTitle}
        onBack={onBack}
        actionsClassName="form-page-actions"
        actions={challanActions}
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
            <div className="tare-bar">
              <AddButton label="Add tare" size="sm" />
            </div>
            {phone ? (
              <div className="dc-groups">
                <section className="dc-group-card">
                  <div className="dc-group-fields">
                    <FieldSkeleton label="Lot" />
                    <FieldSkeleton label="Denier" />
                    <FieldSkeleton label="Color" />
                  </div>
                  <PhoneBoxCardSkeleton groupLabel="yarn 1" />
                </section>
              </div>
            ) : (
              <BoxTableSkeleton />
            )}
            <div className="dc-groups-toolbar">
              <AddButton label="Add yarn without an order" size="sm" />
            </div>
          </div>
          <ChallanFoot totals={EMPTY_CHALLAN_TOTALS}>
            <FieldSkeleton label="Remarks" area={3} />
            {editing && <FieldSkeleton label="Reason for changes" />}
          </ChallanFoot>
        </div>
      </WorkLayerFrame>
    );
  }
  return (
    <WorkLayerFrame
      width="wide"
      title={challanTitle}
      onBack={onBack}
      actionsClassName="form-page-actions"
      actions={challanActions}
    >
      <div className="grid gap-(--space-4)">
        <section className="jw-send-top">
          <div className="jw-send-header">
            <FieldSkeleton label="Challan type" />
            <FieldSkeleton label="Challan date" />
            <FieldSkeleton label="Job worker" />
            <FieldSkeleton label="Address" />
          </div>
          {editing && <FieldSkeleton label="Edit note" />}
        </section>
        <section className="grid gap-(--space-3)">
          <div className="tare-bar">
            <AddButton label="Add tare" size="sm" />
          </div>
          {phone ? (
            <div className="jw-lot-card">
              <div className="dc-group-fields">
                <FieldSkeleton label="Lot" />
                <FieldSkeleton label="Denier" />
                <FieldSkeleton label="Color" />
              </div>
              <PhoneBoxCardSkeleton groupLabel="lot 1" />
            </div>
          ) : (
            <BoxTableSkeleton />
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
