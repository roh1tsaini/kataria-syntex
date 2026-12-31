import {
  HeadingPath,
  HeadingText,
  slashTitle,
} from "@/ui/components/heading-text";
import { PhoneInputSkeleton } from "@/ui/components/phone-field";
import { Badge } from "@/ui/components/ui/badge";
import { fmtDay, fmtInt } from "@kataria-syntex/shared/format";
import { SELECT_TRIGGER_CLASS } from "@/ui/lib/select-trigger-class";
import type { JobWorkRecord } from "@kataria-syntex/shared/job-work-flow";
import { lotTitleText } from "@/ui/components/job-lots/job-work-format";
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
  RecordFacts,
  RecordSection,
  RecordTable,
  type RecordColumn,
} from "@/ui/components/record-view";
import { Switch } from "@/ui/components/ui/switch";
import { Textarea } from "@/ui/components/ui/textarea";
import { cn } from "@/ui/lib/cn";
import { usePageHeading } from "@/ui/components/page-heading";
import { useShellBackAction } from "@/ui/components/shell-back";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { useAccess, useIsManager } from "@/ui/hooks/use-access";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { Button } from "@/ui/components/ui/button";
import { DotsButton } from "@/ui/components/dots-button";
import { useWindowHandoff } from "@/ui/lib/window-handoff";
import {
  WorkLayerContext,
  useWorkPresentation,
  type WorkPageWidth,
} from "@/ui/lib/work-layer-context";
import { useLayerHeading } from "@/ui/lib/heading-path";
import { loadingRows } from "@/ui/lib/loaded-shape";
import {
  LotCards,
  LotFact,
  LotHead,
  LotTable,
  ORDER_LOT_SPANS,
  SavedLotTable,
  TYPED_LOT_SPANS,
  boxColumns,
} from "@/ui/components/box-table-parts";
import {
  savedBoxColumns,
  type SavedBoxColumnFlags,
} from "@/ui/components/saved-box-table";
import { RecordFigures } from "@/ui/components/record-view";
import { WorkPageActions } from "@/ui/components/work-page-actions";
// The work page geometry this placeholder borrows rides with it, so the page
// header and body never paint unstyled while the route chunk loads.
import "@/ui/components/record-view.css";
import "@/ui/components/shell.css";
import "@/ui/components/box-rows.css";
import "@/ui/components/challan-delivery.css";
import "@/ui/components/challan-types.css";
import "@/ui/components/tare-controls.css";
import "@/ui/components/work-window.css";
import "@/ui/styles/masters.css";
import "@/ui/styles/color-recipes.css";
import "@/ui/components/settings-group.css";
import "@/ui/components/job-lots/job-lots.css";
import "@/ui/styles/draft-forms.css";
import "@/ui/styles/job-work.css";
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

const CHALLAN_TYPE_SKELETON_COLUMNS: readonly RecordColumn<{ id: number }>[] = [
  {
    key: "name",
    label: "Name",
    className: "challan-type-col-name",
    cell: () => <TextBar className="w-36" />,
  },
  {
    key: "type",
    label: "Type",
    className: "challan-type-col-type",
    cell: () => <TextBar className="w-20" />,
  },
  {
    key: "nextNumber",
    label: "Next number",
    numeric: true,
    cell: () => <TextBar className="w-14" />,
  },
  {
    key: "actions",
    label: "Actions",
    numeric: true,
    className: "challan-type-col-actions",
    cell: () => (
      <div className="register-row-actions">
        <DotsButton place="row" className="register-more-button" disabled />
      </div>
    ),
  },
];

/** The firm's challan types while they load. */
export function ChallanTypeRowsSkeleton() {
  const phone = useFormFactor();
  const rows = loadingRows(CHALLAN_TYPES_LIST, 3, 12);
  if (rows === 0) {
    return (
      <div role="status" aria-label="Loading challan types…">
        <EmptyLoading />
      </div>
    );
  }
  const items = Array.from({ length: rows }, (_, id) => ({ id }));
  if (phone) {
    return (
      <RegisterCard>
        <div
          className="receipt-cards"
          role="status"
          aria-label="Loading challan types…"
        >
          {items.map((item, index) => (
            <div
              key={item.id}
              className="receipt-card"
              data-last={index === items.length - 1 ? "" : undefined}
              aria-hidden
            >
              <div className="receipt-card-head">
                <div className="receipt-card-head-text">
                  <p className="receipt-title">
                    <TextBar className="w-36" />
                  </p>
                  <p className="receipt-details">
                    <TextBar className="w-40" />
                  </p>
                </div>
                <div className="receipt-card-head-actions">
                  <DotsButton
                    place="row"
                    className="register-more-button"
                    disabled
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </RegisterCard>
    );
  }
  return (
    <div role="status" aria-label="Loading challan types…">
      <div aria-hidden>
        <RecordTable
          label="Challan types"
          columns={CHALLAN_TYPE_SKELETON_COLUMNS}
          rows={items}
          rowKey={(item) => item.id}
        />
      </div>
    </div>
  );
}

/** One challan type's view while it loads. */
export function ChallanTypeDetailsSkeleton({
  title,
  onBack,
}: {
  title?: string;
  onBack: () => void;
}) {
  const access = useAccess("challans");
  return (
    <WorkLayerFrame
      width="compact"
      title={title}
      within="Challan settings"
      onBack={onBack}
      actions={
        access.edit ? (
          <Button disabled>
            <PencilLine aria-hidden />
            Edit
          </Button>
        ) : undefined
      }
      danger={
        access.remove ? (
          <Button variant="destructive-outline" disabled>
            <Trash aria-hidden />
            Delete
          </Button>
        ) : undefined
      }
    >
      <RecordFacts
        facts={[
          { label: "Type", value: <TextBar className="w-20" /> },
          { label: "Next number", value: <TextBar className="w-16" /> },
          {
            label: "Restarts every 1 April",
            value: <TextBar className="w-8" />,
          },
        ]}
      />
    </WorkLayerFrame>
  );
}

export function ChallanTypesSkeleton({ onBack }: { onBack: () => void }) {
  return (
    <WorkLayerFrame
      width="compact"
      title="Challan settings"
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

/** `NumberingFields` while it loads. */
function NumberingSkeleton({
  nextLabel,
  previewLabel,
}: {
  nextLabel: string;
  previewLabel: string;
}) {
  return (
    <>
      <div className="challan-type-numbers">
        <FieldSkeleton label="Prefix" />
        <FieldSkeleton label={nextLabel} />
        <FieldSkeleton label="Suffix" />
      </div>
      <div className="challan-type-preview">
        <span className="challan-type-hint">{previewLabel}</span>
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
    </>
  );
}

/** Order settings while the numbering loads. */
export function OrderSettingsSkeleton({ onBack }: { onBack: () => void }) {
  return (
    <WorkLayerFrame
      width="form"
      title="Order settings"
      description="Orders already made keep their number."
      onBack={onBack}
      actions={<Button disabled>Save changes</Button>}
    >
      <div className="work-page-form">
        <div className="challan-type-section">
          <NumberingSkeleton
            nextLabel="Next number"
            previewLabel="Next order"
          />
        </div>
      </div>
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
      within="Challan settings"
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
          <NumberingSkeleton
            nextLabel={editing ? "Next number" : "Start from"}
            previewLabel="Next challan prints as"
          />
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

const ORDER_HISTORY_SKELETON_COLUMNS: readonly RecordColumn<number>[] = [
  {
    key: "date",
    label: "Date",
    phone: "meta",
    cell: () => <TextBar className="w-20" />,
  },
  {
    key: "what",
    label: "What happened",
    phone: "lead",
    className: "whitespace-nowrap",
    cell: () => <TextBar className="w-24" />,
  },
  {
    key: "record",
    label: "Record",
    phone: "meta",
    cell: () => <TextBar className="w-16" />,
  },
  {
    key: "cones",
    label: "Cones",
    numeric: true,
    phone: "tail",
    cell: () => <TextBar className="w-10" />,
  },
  {
    key: "weight",
    label: "Weight (kg)",
    numeric: true,
    phone: "meta",
    cell: () => <TextBar className="w-14" />,
  },
  {
    key: "note",
    label: "Note",
    phone: "meta",
    cell: () => <TextBar className="w-28" />,
  },
];

function OrderDetailsBodySkeleton() {
  return (
    <>
      <RecordFigures
        label="Order figures"
        figures={[
          "Ordered",
          "Sent",
          "Good",
          "Rejected",
          "Lost",
          "Delivered",
          "Left",
        ].map((label) => ({
          label,
          value: <TextBar className="w-10" />,
        }))}
      />
      <RecordFacts
        facts={[
          { label: "Status", value: <LoadingBadge /> },
          { label: "Order date", value: <TextBar className="w-20" /> },
          { label: "Denier", value: <TextBar className="w-16" /> },
        ]}
      />
      <RecordSection title="History">
        <RecordTable
          label="Order history"
          columns={ORDER_HISTORY_SKELETON_COLUMNS}
          rows={[0, 1, 2]}
          rowKey={(row) => row}
        />
      </RecordSection>
    </>
  );
}

/** Wide order details open inside `WorkWindow` matching `OrderDetailsPage`. */
export function OrderDetailsWindowSkeleton({
  title,
  onBack = () => undefined,
}: {
  title?: string;
  onBack?: () => void;
}) {
  const orders = useAccess("orders");
  const jobWork = useAccess("job_work");
  const challans = useAccess("challans");
  const hasActions = orders.edit || jobWork.edit || challans.edit;
  return (
    <WorkLayerFrame
      width="compact"
      title={title}
      onBack={onBack}
      actionsClassName="job-detail-footer"
      danger={
        orders.remove ? (
          <Button variant="destructive-outline" disabled>
            <Trash aria-hidden />
            Delete order
          </Button>
        ) : undefined
      }
      actions={
        hasActions ? (
          <>
            <DisabledMoreButton label="More order actions" />
            <Button disabled>
              <TextBar className="w-24" />
            </Button>
          </>
        ) : undefined
      }
    >
      <OrderDetailsBodySkeleton />
    </WorkLayerFrame>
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
  const jobWork = useAccess("job_work");
  const challans = useAccess("challans");
  const hasActions = orders.edit || jobWork.edit || challans.edit;
  return (
    <WorkLayerFrame
      width="compact"
      title={title}
      onBack={onBack}
      actionsClassName="job-detail-footer"
      danger={
        orders.remove ? (
          <Button variant="destructive-outline" disabled>
            <Trash aria-hidden />
            Delete order
          </Button>
        ) : undefined
      }
      actions={
        hasActions ? (
          <>
            <DisabledMoreButton label="More order actions" />
            <Button disabled>
              <TextBar className="w-24" />
            </Button>
          </>
        ) : undefined
      }
    >
      <OrderDetailsBodySkeleton />
    </WorkLayerFrame>
  );
}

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
  hideLotHead = false,
  flags,
}: {
  label: string;
  lots?: readonly KnownLot[];
  hideLotHead?: boolean;
  flags?: SavedBoxColumnFlags;
}) {
  const phone = useFormFactor();
  const columns = savedBoxColumns(flags);
  const headRow = (
    <tr>
      {columns.map((column) => (
        <th
          key={column.label}
          scope="col"
          className={column.numeric ? "entry-th-num" : undefined}
        >
          {column.label}
        </th>
      ))}
    </tr>
  );
  return (
    <LotCards label={label}>
      {lots.map((lot) => {
        const useInlineHead = hideLotHead || phone;
        const phoneTitle =
          phone && !hideLotHead
            ? [lot.lotNo ? `Lot ${lot.lotNo}` : "", lot.denier, lot.color]
                .filter(Boolean)
                .join(" · ")
            : "";
        return (
          <SavedLotTable
            key={lot.key}
            label={label}
            header={
              phone && !hideLotHead ? (
                <div className="br-saved-lot-bar">
                  <span className="br-saved-lot-title">
                    {phoneTitle || <TextBar className="w-36" />}
                  </span>
                </div>
              ) : undefined
            }
            head={useInlineHead ? headRow : undefined}
          >
            {!hideLotHead && !phone && (
              <LotHead
                columns={columns}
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
                    span: columns.length >= 5 ? 2 : 1,
                    content: (
                      <LotFact label="Denier">
                        {lot.denier || <TextBar className="w-20" />}
                      </LotFact>
                    ),
                  },
                  {
                    key: "color",
                    content: (
                      <LotFact label="Color">
                        {lot.color ||
                          (lot.denier ? "-" : <TextBar className="w-16" />)}
                      </LotFact>
                    ),
                  },
                ]}
              />
            )}
            {Array.from({ length: lot.boxes }, (_, row) => (
              <tr key={row}>
                {columns.map((column, colIdx) => (
                  <td
                    key={column.label}
                    className={
                      column.numeric
                        ? colIdx === columns.length - 1
                          ? "br-num br-strong"
                          : "br-num"
                        : undefined
                    }
                  >
                    <TextBar className={column.numeric ? "w-12" : "w-10"} />
                  </td>
                ))}
              </tr>
            ))}
          </SavedLotTable>
        );
      })}
    </LotCards>
  );
}

/** Challan detail placeholder matching `ChallanDetailsPage`. */
export function ChallanDetailsSkeleton({
  title,
  custom = false,
  onBack,
}: {
  title?: string;
  custom?: boolean;
  onBack: () => void;
}) {
  const access = useAccess("challans");
  const tableLabel = custom ? "Items" : "Yarn";
  const boxTable = <SavedBoxTableSkeleton label={tableLabel} />;
  return (
    <WorkLayerFrame
      width="compact"
      title={title}
      onBack={onBack}
      actionsClassName="job-detail-footer"
      danger={
        access.remove ? (
          <Button variant="destructive-outline" disabled>
            <Trash aria-hidden />
            Delete challan
          </Button>
        ) : undefined
      }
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
      <RecordFigures
        label="Challan figures"
        figures={[
          {
            label: "Net weight",
            value: <TextBar className="w-14" />,
            unit: "kg",
          },
          { label: "Gross", value: <TextBar className="w-14" />, unit: "kg" },
          { label: "Tare", value: <TextBar className="w-12" />, unit: "kg" },
          { label: "Boxes", value: <TextBar className="w-8" /> },
          { label: "Cones", value: <TextBar className="w-10" /> },
        ]}
      />
      <RecordFacts
        facts={[
          { label: "Challan type", value: <TextBar className="w-28" /> },
          { label: "Date", value: <TextBar className="w-20" /> },
        ]}
      />
      {custom ? (
        <RecordSection title="Items">{boxTable}</RecordSection>
      ) : (
        boxTable
      )}
    </WorkLayerFrame>
  );
}

/** Job work detail placeholder matching `JobWorkDetails`. */
export function JobWorkDetailsSkeleton({
  title = "Job work",
  makeChallan,
  record,
  onBack,
}: {
  title?: string;
  makeChallan?: boolean;
  /** The saved record, when the list it was opened from already holds it. */
  record?: JobWorkRecord;
  onBack: () => void;
}) {
  const access = useAccess("job_work");
  const showMore = makeChallan !== false;
  const lots = record?.lots ?? [null];
  const weighed = !record || record.totalGrossKg !== null;
  // One lot for one order names it among the facts, not on the lot.
  const onlyLot = record?.lots.length === 1 ? record.lots[0] : undefined;
  const onlyOrder =
    onlyLot?.allocations.length === 1 ? onlyLot.allocations[0] : undefined;
  const summaryFigures = weighed
    ? [
        {
          label: "Net weight",
          value: <TextBar className="w-14" />,
          unit: "kg",
        },
        { label: "Gross", value: <TextBar className="w-14" />, unit: "kg" },
        { label: "Tare", value: <TextBar className="w-12" />, unit: "kg" },
        { label: "Boxes", value: <TextBar className="w-8" /> },
        { label: "Cones", value: <TextBar className="w-10" /> },
      ]
    : [
        ...(record.totalLots > 1
          ? [{ label: "Lots", value: fmtInt(record.totalLots) }]
          : []),
        { label: "Boxes", value: fmtInt(record.totalBoxes) },
        {
          label: "Cones",
          value: record.totalCones !== null ? fmtInt(record.totalCones) : "-",
        },
      ];
  return (
    <WorkLayerFrame
      width="compact"
      title={title}
      onBack={onBack}
      actionsClassName="job-detail-footer"
      danger={
        access.remove ? (
          <Button variant="destructive-outline" disabled>
            <Trash aria-hidden />
            Delete job work
          </Button>
        ) : undefined
      }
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
      <RecordFigures label="Job work figures" figures={summaryFigures} />
      <RecordFacts
        facts={[
          ...(makeChallan !== false
            ? [
                {
                  label: "Challan type",
                  value: record?.typeName ?? <TextBar className="w-28" />,
                },
              ]
            : []),
          {
            label: "Date",
            value: record ? fmtDay(record.date) : <TextBar className="w-20" />,
          },
          ...(onlyOrder
            ? [
                {
                  label: "Order",
                  value: (
                    <span className="record-link">
                      {[onlyOrder.orderNo, onlyOrder.partyName]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  ),
                },
              ]
            : []),
          ...(record?.deliveryLocationLabel
            ? [
                {
                  label: "Address",
                  value: record.deliveryLocationLabel,
                  wide: true,
                },
              ]
            : []),
          ...(record?.remarks
            ? [{ label: "Remarks", value: record.remarks, wide: true }]
            : []),
        ]}
      />
      {lots.map((lot, index) => (
        <RecordSection
          key={lot?.key ?? index}
          title={
            lot ? lotTitleText(lot.lotNo, lot.colorLabel, lot.denier) : "Lot"
          }
          aside={<LoadingBadge className="w-24" />}
        >
          {access.edit && (
            <div className="jw-lot-bar">
              {(!onlyOrder || lot?.isRedye) && (
                <div className="jw-lot-links">
                  <TextBar className="w-32" />
                </div>
              )}
              <div className="jw-lot-actions">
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
            </div>
          )}
          <RecordFigures
            label="Lot summary"
            figures={["Sent", "Good", "Rejected", "Lost", "Still there"].map(
              (label) => ({
                label,
                value: <TextBar className="w-10" />,
                // A weighed lot has its weight under the cones it sent.
                sub:
                  label === "Sent" && weighed ? (
                    <TextBar className="w-12" />
                  ) : undefined,
              }),
            )}
          />
          <SavedBoxTableSkeleton
            label="Boxes"
            hideLotHead
            lots={[
              {
                key: lot?.key ?? `lot-${index}`,
                lotNo: lot?.lotNo ?? "",
                denier: lot?.denier ?? "",
                color: lot?.colorLabel ?? "",
                boxes: lot?.boxes.length ?? 2,
              },
            ]}
          />
        </RecordSection>
      ))}
    </WorkLayerFrame>
  );
}

/** Master form placeholder matching each master kind's exact fields. */
export function MasterFormSkeleton({
  kind,
  editing = false,
  title,
  onBack,
}: {
  kind: MasterKind;
  editing?: boolean;
  title?: string;
  onBack: () => void;
}) {
  const singular =
    MASTER_LISTS.find((list) => list.kind === kind)?.singular ?? "record";
  const submitLabel = editing ? "Save changes" : `Add ${singular}`;
  return (
    <WorkLayerFrame
      width="form"
      title={title}
      onBack={onBack}
      actions={<Button disabled>{submitLabel}</Button>}
    >
      <div className="master-fields">
        {kind === "tare_item" ? (
          <>
            <div className="master-field-grid">
              <FieldSkeleton label="Name" required />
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
          <FieldSkeleton label="Name" required />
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
              <FieldSkeleton label="GST number" />
              <Field>
                <FieldLabel>Phone</FieldLabel>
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
    </WorkLayerFrame>
  );
}

/** Master view placeholder matching `MasterDetailsPage` for each kind. */
export function MasterDetailsSkeleton({
  kind,
  title,
  onBack,
}: {
  kind: MasterKind;
  title?: string;
  onBack: () => void;
}) {
  const access = useAccess("masters");
  const manager = useIsManager();
  const canViewRecipes = useAccess("color_recipes").view;
  const canEdit = kind === "company" ? manager : access.edit;
  const canDelete = kind === "company" ? manager : access.remove;
  const recipeColumns: readonly RecordColumn<{ id: string }>[] = [
    {
      key: "name",
      label: kind === "color" ? "Denier" : "Color",
      phone: "lead",
      cell: () => <TextBar className="w-20" />,
    },
    {
      key: "shade",
      label: "Shade",
      phone: "tail",
      className: "master-recipe-shade-col",
      cell: () => <span className="master-recipe-swatch-bar" />,
    },
    {
      key: "note",
      label: "Note",
      phone: "meta",
      cell: () => <TextBar className="w-40" />,
    },
  ];
  return (
    <WorkLayerFrame
      width="compact"
      title={title}
      onBack={onBack}
      actions={
        canEdit ? (
          <Button disabled>
            <PencilLine aria-hidden />
            Edit
          </Button>
        ) : undefined
      }
      danger={
        canDelete ? (
          <Button variant="destructive-outline" disabled>
            <Trash aria-hidden />
            Delete
          </Button>
        ) : undefined
      }
    >
      {kind === "company" && (
        <RecordFacts
          facts={[
            { label: "Phone", value: <TextBar className="w-28" /> },
            { label: "Email", value: <TextBar className="w-36" /> },
            { label: "Website", value: <TextBar className="w-32" /> },
            { label: "GST number", value: <TextBar className="w-28" /> },
            { label: "PAN number", value: <TextBar className="w-24" /> },
            {
              label: "Address",
              value: <TextBar className="w-56" />,
              wide: true,
            },
          ]}
        />
      )}
      {kind === "party" && (
        <RecordFacts
          facts={[
            { label: "Phone", value: <TextBar className="w-28" /> },
            { label: "GST number", value: <TextBar className="w-28" /> },
          ]}
        />
      )}
      {kind === "tare_item" && (
        <RecordFacts
          facts={[
            { label: "Weight (kg)", value: <TextBar className="w-12" /> },
            { label: "Applies to", value: <TextBar className="w-20" /> },
          ]}
        />
      )}
      {(kind === "color" || kind === "quality") && canViewRecipes && (
        <RecordSection title="Color recipes">
          <RecordTable
            label="Color recipes"
            columns={recipeColumns}
            rows={[{ id: "row-1" }, { id: "row-2" }]}
            rowKey={(row) => row.id}
          />
        </RecordSection>
      )}
    </WorkLayerFrame>
  );
}

/** Color recipe view placeholder matching `ColorRecipeDetailsPage`. */
export function ColorRecipeDetailsSkeleton({ onBack }: { onBack: () => void }) {
  const access = useAccess("color_recipes");
  return (
    <WorkLayerFrame
      width="compact"
      onBack={onBack}
      actions={
        access.edit ? (
          <Button disabled>
            <PencilLine aria-hidden />
            Edit
          </Button>
        ) : undefined
      }
      danger={
        access.remove ? (
          <Button variant="destructive-outline" disabled>
            <Trash aria-hidden />
            Delete
          </Button>
        ) : undefined
      }
    >
      <div className="record-card color-recipe-detail" data-has-swatch="true">
        <Skeleton className="color-recipe-detail-swatch" />
        <dl className="record-facts color-recipe-detail-facts">
          <div>
            <dt>Denier</dt>
            <dd>
              <TextBar className="w-16" />
            </dd>
          </div>
          <div data-wide>
            <dt>Note</dt>
            <dd>
              <TextBar className="w-56" />
            </dd>
          </div>
        </dl>
      </div>
    </WorkLayerFrame>
  );
}

/** Color recipe form placeholder matching `ColorRecipeFormPage`. */
export function ColorRecipeFormSkeleton({
  editing = false,
  onBack,
}: {
  editing?: boolean;
  onBack: () => void;
}) {
  return (
    <WorkLayerFrame
      width="form"
      title={editing ? undefined : "Add recipe"}
      onBack={onBack}
      actions={
        <Button disabled>{editing ? "Save changes" : "Add recipe"}</Button>
      }
    >
      <div className="work-page-form">
        <FieldSkeleton label="Denier" required />
        <FieldSkeleton label="Color" required />
        <FieldSkeleton label="Note" area={3} />
      </div>
    </WorkLayerFrame>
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
  /** The same extra level the loaded layer names. */
  within?: string;
  description?: ReactNode;
  onBack: () => void;
  backLabel?: string;
  actions?: ReactNode;
  actionsClassName?: string;
  danger?: ReactNode;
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
  within,
  description,
  onBack,
  actions,
  danger,
  children,
}: FrameProps) {
  const { top, overWindow } = useContext(WorkLayerContext);
  const path = useLayerHeading(title, within);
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
            <div className="work-window-title-line">
              <HeadingPath path={path} />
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
            </div>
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
        {(actions || danger) && (
          <div className="master-dialog-footer" aria-hidden>
            {danger && <div className="record-danger-window">{danger}</div>}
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
  within,
  description,
  onBack,
  backLabel = "Back",
  actions,
  actionsClassName,
  danger,
  children,
}: FrameProps) {
  const path = useLayerHeading(title, within);
  // The placeholder heading is the loaded page's heading, so the phone title
  // pill names this layer exactly as it will once the record arrives.
  const headingRef = usePageHeading(title ?? "…", undefined, path);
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
            <div className="page-title-line">
              <HeadingPath path={path} />
              <h1 ref={headingRef} className="page-title">
                {title ? (
                  <HeadingText text={title} />
                ) : (
                  <TextBar className="w-48" />
                )}
              </h1>
            </div>
            {wide && renderedActions && (
              <div className="page-header-action">{renderedActions}</div>
            )}
          </div>
          {description && <p className="page-description">{description}</p>}
        </div>
      </div>
      <div className="work-page-body" aria-hidden>
        {children}
        {danger && <div className="record-danger-page">{danger}</div>}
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

/** A record's facts card and one section, matching every record view. */
function RecordBodySkeleton() {
  return (
    <>
      <RecordFacts
        facts={[
          { label: "Status", value: <LoadingBadge /> },
          { label: "Date", value: <TextBar className="w-20" /> },
          { label: "Party", value: <TextBar className="w-28" /> },
        ]}
      />
      <section className="record-section">
        <h2 className="section-title">
          <TextBar className="w-20" />
        </h2>
        <div className="record-card p-(--space-grid)">
          <div className="grid gap-(--space-2)">
            <TextBar className="w-40" />
            <TextBar className="w-56" />
          </div>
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
  value,
  className,
}: {
  label: string;
  /** What the field will hold, when it is already known. */
  value?: string;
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
      ) : value ? (
        <button
          type="button"
          disabled
          className={cn(
            SELECT_TRIGGER_CLASS,
            "h-(--control-h) w-full disabled:bg-card disabled:opacity-100",
          )}
        >
          {value}
        </button>
      ) : (
        <Skeleton shape="control" className="h-(--control-h) w-full" />
      )}
    </Field>
  );
}

type EntryColumn = { label: string; className?: string };

const ORDER_COLUMNS: readonly EntryColumn[] = [
  { label: "No." },
  { label: "Party", className: "entry-col-picker" },
  { label: "Address", className: "entry-col-picker" },
  { label: "Denier / quality", className: "entry-col-picker" },
  { label: "Color", className: "entry-col-picker" },
  { label: "Cones", className: "entry-th-num entry-col-count" },
  { label: "Rough weight (kg)", className: "entry-th-num entry-col-num" },
  { label: "Job worker", className: "entry-col-picker" },
  { label: "Delivery date" },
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

/** One lot of a saved challan, as far as the list it was opened from knows. */
type SavedLot = {
  key: string;
  orderId: string | null;
  lotNo: string;
  denier: string;
  colorLabel: string | null;
  boxes: number;
};

type SavedLotRow = Omit<SavedLot, "key" | "boxes"> & {
  lotId?: string | null;
  colorId?: string | null;
};

function savedLots(rows: readonly SavedLotRow[]): SavedLot[] {
  const lots = new Map<string, SavedLot>();
  for (const row of rows) {
    const key = [
      row.orderId,
      row.lotId,
      row.lotNo,
      row.denier,
      row.colorId,
    ].join("|");
    const lot = lots.get(key);
    if (lot) lot.boxes += 1;
    else
      lots.set(key, {
        key,
        orderId: row.orderId,
        lotNo: row.lotNo,
        denier: row.denier,
        colorLabel: row.colorLabel,
        boxes: 1,
      });
  }
  return [...lots.values()];
}

/** The lot and boxes a challan form opens with, on the real table's grid: one
 *  empty box for a new challan, or a saved challan's own lot. */
function BoxTableSkeleton({ lot }: { lot?: SavedLot }) {
  const columns = boxColumns(false);
  return (
    <LotTable hasTareItems={false}>
      <LotHead
        columns={columns}
        note={
          lot?.orderId ? (
            <span>
              <TextBar className="w-48" />
              &nbsp;
            </span>
          ) : undefined
        }
        cells={
          lot?.orderId
            ? [
                {
                  key: "lot",
                  span: ORDER_LOT_SPANS.lot,
                  content: <LotFact label="Lot">{lot.lotNo || "Auto"}</LotFact>,
                },
                {
                  key: "denier",
                  span: ORDER_LOT_SPANS.denier,
                  content: <LotFact label="Denier">{lot.denier}</LotFact>,
                },
                {
                  key: "color",
                  content: (
                    <LotFact label="Color">{lot.colorLabel || "-"}</LotFact>
                  ),
                },
              ]
            : [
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
              ]
        }
        end={{}}
      />
      {Array.from({ length: lot?.boxes ?? 1 }, (_, row) => (
        <tr key={row}>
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
      ))}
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
                  ) : column.label === "No." ? (
                    <div className="entry-row-index">
                      <TextBar className="w-12" />
                    </div>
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
  record,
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
  /** The saved challan, when the list already holds it. */
  record?: {
    typeName: string;
    date: string;
    rows: readonly SavedLotRow[];
  };
  onBack: () => void;
}) {
  const phone = useFormFactor();
  const lots: readonly (SavedLot | undefined)[] = record?.rows.length
    ? savedLots(record.rows)
    : [undefined];
  const save = editing ? "Save changes" : null;
  if (form === "order") {
    if (editing) {
      return (
        <WorkLayerFrame
          width="form"
          title={title}
          onBack={onBack}
          actions={<Button disabled>Save changes</Button>}
        >
          <div className="work-page-form">
            <FieldSkeleton label="Order date" required />
            <div className="job-field-grid">
              <FieldSkeleton label="Party" required />
              <FieldSkeleton label="Address" />
              <FieldSkeleton label="Denier / quality" required />
              <FieldSkeleton label="Color" />
              <FieldSkeleton label="Cones" />
              <FieldSkeleton label="Rough weight" />
              <FieldSkeleton label="Job worker" />
              <FieldSkeleton label="Delivery date" />
            </div>
            <FieldSkeleton label="Note" area />
          </div>
        </WorkLayerFrame>
      );
    }
    return (
      <WorkLayerFrame
        width="wide"
        title={title}
        onBack={onBack}
        actions={<Button disabled>Save order</Button>}
      >
        <div className="work-page-form">
          <div className="max-w-xs">
            <FieldSkeleton label="Order date" required />
          </div>
          {phone ? (
            <div className="job-section">
              <AddButton label="Add order" size="sm" />
            </div>
          ) : (
            <div className="grid gap-(--space-3)">
              <EntryTableSkeleton
                columns={ORDER_COLUMNS}
                className="order-entry-table"
                actions={false}
              />
              <div className="entry-table-toolbar">
                <AddButton label="Add order" size="sm" />
              </div>
            </div>
          )}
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
                    <p className="dc-group-title">
                      <TextBar className="w-20" />
                    </p>
                    <p className="dc-group-sub">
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
            <FieldSkeleton label="Challan type" value={record?.typeName} />
            <FieldSkeleton
              label="Challan date"
              value={record && fmtDay(record.date)}
            />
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
                {lots.map((lot, index) => (
                  <section key={lot?.key ?? index} className="dc-group-card">
                    {lot?.orderId ? (
                      <div className="dc-group-head">
                        <div className="dc-group-identity">
                          <h3 className="dc-group-title">
                            {[lot.denier, lot.colorLabel]
                              .filter(Boolean)
                              .join(" · ")}
                          </h3>
                          <p className="dc-group-sub">
                            <TextBar className="w-40" />
                            &nbsp;
                          </p>
                        </div>
                        <div className="dc-group-head-end">
                          <span className="dc-lot-pill">
                            {lot.lotNo ? `Lot ${lot.lotNo}` : "Auto"}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="dc-group-fields">
                        <FieldSkeleton label="Lot" />
                        <FieldSkeleton label="Denier" />
                        <FieldSkeleton label="Color" />
                      </div>
                    )}
                    <PhoneBoxCardSkeleton groupLabel={`yarn ${index + 1}`} />
                  </section>
                ))}
              </div>
            ) : (
              lots.map((lot, index) => (
                <BoxTableSkeleton key={lot?.key ?? index} lot={lot} />
              ))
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
