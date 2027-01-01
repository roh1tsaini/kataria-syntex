import { cachedNumberParts } from "@/lib/challan-types";
import {
  headingLabel,
  HeadingPlace,
  HeadingText,
  type TitleNumber,
} from "@/ui/components/heading-text";
import { PhoneInputSkeleton } from "@/ui/components/phone-field";
import { fmtDay, fmtInt } from "@kataria-syntex/shared/format";
import { SELECT_TRIGGER_CLASS } from "@/ui/lib/select-trigger-class";
import type { JobWorkRecord } from "@kataria-syntex/shared/job-work-flow";
import { lotTitleText } from "@/ui/components/job-lots/job-work-format";
import { useContext, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  PencilLine,
  Plus,
  Printer,
  Tag,
  Trash,
} from "lucide-react";
import {
  ACCESS_AREAS,
  ACCESS_AREA_LABELS,
} from "@kataria-syntex/shared/access";
import { FIXED_CHALLAN_NAMES } from "@kataria-syntex/shared/challan-core";
import {
  masterList,
  type MasterKind,
} from "@kataria-syntex/shared/master-kinds";
import {
  TARE_APPLIES_TO,
  TARE_APPLIES_TO_LABELS,
} from "@kataria-syntex/shared/masters";
import {
  BackButton,
  CloseButton,
  ViewSizeButton,
} from "@/ui/components/icon-button";
import { PageLayout } from "@/ui/components/page-layout";
import { Skeleton, TextBar } from "@/ui/components/motion";
import {
  ChallanFoot,
  EMPTY_CHALLAN_TOTALS,
} from "@/ui/components/challan-summary";
import {
  CUSTOM_CHALLANS_LIST,
  ChallanTypeLists,
} from "@/ui/components/challan-type-lists";
import { PackSwitch } from "@/ui/components/pack-switch";
import { LoadingBadge } from "@/ui/components/register-loading";
import { Radio } from "@/ui/components/ui/checkbox";
import { RecordFacts, RecordSection } from "@/ui/components/record-view";
import { Switch } from "@/ui/components/ui/switch";
import { Textarea } from "@/ui/components/ui/textarea";
import { jobWorkName } from "@/ui/components/job-lots/job-work-format";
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
import { useLayerHeading } from "@/ui/lib/layer-heading";
import { loadingRows } from "@/ui/lib/loaded-shape";
import {
  AddRowButton,
  LotCards,
  LotLine,
  LotTable,
  ORDER_COLUMNS,
  boxColumns,
} from "@/ui/components/box-table-parts";
import {
  savedBoxColumns,
  type SavedBoxColumnFlags,
} from "@/ui/components/saved-box-table";
import {
  MasterRecipesLoading,
  OrderHistoryLoading,
} from "@/ui/components/record-loading";
import { RecordFigures, RecordName } from "@/ui/components/record-view";
import { WorkPageActions } from "@/ui/components/work-page-actions";
import type { WorkFrame } from "@/ui/components/work-page";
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
import "@/ui/styles/users.css";
import "./order-rows.css";

/** A working Back while the record loads, so a stalled load never traps staff. */
function SkeletonBack({ onBack }: { onBack: () => void }) {
  const phone = useFormFactor();
  useShellBackAction({ onBack, label: "Back" });
  return phone ? null : (
    <BackButton label="Back" className="work-page-back" onClick={onBack} />
  );
}

/** Challan settings while the numbers load. */
export function ChallanTypeListsSkeleton() {
  const challans = useAccess("challans");
  const dots = challans.edit && (
    <DotsButton place="row" className="register-more-button" disabled />
  );
  const row = (id: string, name: ReactNode) => ({
    id,
    name,
    next: <TextBar className="w-14" />,
    actions: dots,
  });
  const custom = loadingRows(CUSTOM_CHALLANS_LIST, 0, 12);
  return (
    <div role="status" aria-label="Loading challan settings…">
      <ChallanTypeLists
        fixed={Object.entries(FIXED_CHALLAN_NAMES)
          .filter(([id]) => challans.view || id === "job_work")
          .map(([id, name]) => row(id, name))}
        custom={
          challans.view
            ? Array.from({ length: custom }, (_, index) =>
                row(String(index), <TextBar className="w-36" />),
              )
            : null
        }
        none={<TextBar className="w-16" />}
      />
    </div>
  );
}

/** One challan's settings while they load. */
export function ChallanTypeDetailsSkeleton({ onBack }: { onBack: () => void }) {
  const access = useAccess("challans");
  return (
    <WorkLayerFrame
      view
      width="compact"
      title="Settings"
      onBack={onBack}
      actions={access.edit ? <EditButton /> : undefined}
      danger={access.remove ? <DeleteButton /> : undefined}
    >
      <LoadingName />
      <RecordFacts
        facts={[
          bar("Next number", "w-16"),
          bar("Restarts every 1 April", "w-8"),
        ]}
      />
    </WorkLayerFrame>
  );
}

export function ChallanTypesSkeleton({ onBack }: { onBack: () => void }) {
  const { edit } = useAccess("challans");
  return (
    <WorkLayerFrame
      width="compact"
      title="Settings"
      name="Challan settings"
      onBack={onBack}
      actions={
        edit ? (
          <Button disabled>
            <Plus aria-hidden />
            Add custom challan
          </Button>
        ) : undefined
      }
    >
      <ChallanTypeListsSkeleton />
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
      title="Settings"
      name="Order settings"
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

/** A challan's settings form while it loads. */
export function ChallanTypeFormSkeleton({
  editing = false,
  fixed = false,
  onBack,
}: {
  editing?: boolean;
  /** A fixed challan has no name to type. */
  fixed?: boolean;
  onBack: () => void;
}) {
  return (
    <WorkLayerFrame
      width="form"
      title={
        !editing
          ? "Add custom challan"
          : fixed
            ? undefined
            : "Edit custom challan"
      }
      onBack={onBack}
      actions={
        <Button disabled>
          {editing ? "Save changes" : "Add custom challan"}
        </Button>
      }
    >
      <div className="work-page-form">
        {!fixed && <FieldSkeleton label="Name" />}
        <div className="challan-type-section">
          <NumberingSkeleton
            nextLabel={editing ? "Next number" : "Start from"}
            previewLabel={editing ? "Prints as" : "First number"}
          />
        </div>
        <FieldSkeleton label="Terms" area={fixed ? 3 : 4} />
      </div>
    </WorkLayerFrame>
  );
}

/** A labelled value that is still on its way. */
const bar = (label: string, width: string) => ({
  label,
  value: <TextBar className={width} />,
});

/** `RecordName`, or its bar while the name is still on its way. */
function LoadingName({ name }: { name?: string }) {
  return <RecordName>{name ?? <TextBar className="w-48" />}</RecordName>;
}

function EditButton() {
  return (
    <Button disabled>
      <PencilLine aria-hidden />
      Edit
    </Button>
  );
}

function DeleteButton({ label = "Delete" }: { label?: string }) {
  return (
    <Button variant="destructive-outline" disabled>
      <Trash aria-hidden />
      {label}
    </Button>
  );
}

/** The three-dot trigger of `MoreMenu` while a record loads. */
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

function OrderDetailsBodySkeleton({ party }: { party?: string }) {
  return (
    <>
      <LoadingName name={party} />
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
          bar("Order date", "w-20"),
          bar("Denier", "w-16"),
        ]}
      />
      <RecordSection title="History">
        <OrderHistoryLoading />
      </RecordSection>
    </>
  );
}

/** Order details placeholder matching `OrderDetailsPage`. */
export function OrderDetailsSkeleton({
  order,
  onBack = () => undefined,
}: {
  /** The order, when a list already holds it. */
  order?: { orderNo: string; partyName: string };
  onBack?: () => void;
}) {
  const orders = useAccess("orders");
  const jobWork = useAccess("job_work");
  const challans = useAccess("challans");
  const hasActions = orders.edit || jobWork.edit || challans.edit;
  return (
    <WorkLayerFrame
      view
      width="compact"
      title={order?.orderNo}
      name={order?.orderNo}
      onBack={onBack}
      actionsClassName="job-detail-footer"
      danger={orders.remove ? <DeleteButton label="Delete order" /> : undefined}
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
      <OrderDetailsBodySkeleton party={order?.partyName} />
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
  firstRow = 1,
}: {
  label: string;
  lots?: readonly KnownLot[];
  hideLotHead?: boolean;
  flags?: SavedBoxColumnFlags;
  firstRow?: number;
}) {
  const columns = savedBoxColumns(flags);
  return (
    <LotCards label={label}>
      {lots.map((lot, at) => {
        const first = lots
          .slice(0, at)
          .reduce((sum, before) => sum + before.boxes, firstRow);
        return (
          <LotTable
            key={lot.key}
            label={label}
            columns={columns}
            header={
              hideLotHead ? undefined : (
                <LotLine
                  lot={lot.lotNo ? `Lot ${lot.lotNo}` : undefined}
                  denier={lot.denier || <TextBar className="w-36" />}
                  color={lot.color}
                />
              )
            }
          >
            {Array.from({ length: lot.boxes }, (_, row) => (
              <tr key={row}>
                {columns.map((column, colIdx) =>
                  column.size === "serial" ? (
                    <td key={column.label} className="br-serial">
                      {first + row}
                    </td>
                  ) : (
                    <td
                      key={column.label}
                      className={cn(
                        column.numeric && "br-num",
                        colIdx === columns.length - 1 && "br-strong",
                      )}
                    >
                      <TextBar className={column.numeric ? "w-12" : "w-10"} />
                    </td>
                  ),
                )}
              </tr>
            ))}
          </LotTable>
        );
      })}
    </LotCards>
  );
}

/** Job work detail placeholder matching `JobWorkDetails`. */
export function JobWorkDetailsSkeleton({
  record,
  onBack,
}: {
  /** The saved record, when the list it was opened from already holds it. */
  record?: JobWorkRecord;
  onBack: () => void;
}) {
  const access = useAccess("job_work");
  const showMore = record?.makeChallan !== false;
  return (
    <WorkLayerFrame
      view
      width="compact"
      title={record ? jobWorkName(record) : "Job work"}
      name={record && jobWorkName(record)}
      onBack={onBack}
      actionsClassName="job-detail-footer"
      danger={
        access.remove ? <DeleteButton label="Delete job work" /> : undefined
      }
      actions={
        access.edit || showMore ? (
          <>
            {showMore && <DisabledMoreButton label="More job work actions" />}
            {access.edit && <EditButton />}
          </>
        ) : undefined
      }
    >
      <JobWorkDetailsBodySkeleton record={record} />
    </WorkLayerFrame>
  );
}

/** What stands inside a job work view while it loads. */
export function JobWorkDetailsBodySkeleton({
  record,
}: {
  record?: JobWorkRecord;
}) {
  const access = useAccess("job_work");
  const lots = record?.lots ?? [null];
  const weighed = !record || record.totalGrossKg !== null;
  // One lot for one order names it among the facts, not on the lot.
  const onlyLot = record?.lots.length === 1 ? record.lots[0] : undefined;
  const onlyOrder =
    onlyLot?.allocations.length === 1 ? onlyLot.allocations[0] : undefined;
  const summaryFigures = weighed
    ? [
        { ...bar("Net weight", "w-14"), unit: "kg" },
        { ...bar("Gross", "w-14"), unit: "kg" },
        { ...bar("Tare", "w-12"), unit: "kg" },
        bar("Boxes", "w-8"),
        bar("Cones", "w-10"),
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
    <>
      <LoadingName name={record?.jobWorkerName} />
      <RecordFigures label="Job work figures" figures={summaryFigures} />
      <RecordFacts
        facts={[
          ...(record?.makeChallan !== false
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
                    ? "Edit color and order"
                    : "Set color and order"}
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
            firstRow={lots
              .slice(0, index)
              .reduce((sum, before) => sum + (before?.boxes.length ?? 2), 1)}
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
    </>
  );
}

/** Master form placeholder matching each master kind's exact fields. */
export function MasterFormSkeleton({
  kind,
  editing = false,
  name,
  onBack,
}: {
  kind: MasterKind;
  editing?: boolean;
  name?: string;
  onBack: () => void;
}) {
  const { singular } = masterList(kind);
  const addLabel = `Add ${singular}`;
  return (
    <WorkLayerFrame
      width="form"
      title={editing ? `Edit ${singular}` : addLabel}
      name={name}
      onBack={onBack}
      actions={<Button disabled>{editing ? "Save changes" : addLabel}</Button>}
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
                <AddButton label="Add phone" />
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
                <AddButton label="Add address" />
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
  name,
  onBack,
}: {
  kind: MasterKind;
  name?: string;
  onBack: () => void;
}) {
  const access = useAccess("masters");
  const manager = useIsManager();
  const canViewRecipes = useAccess("color_recipes").view;
  const canEdit = kind === "company" ? manager : access.edit;
  const canDelete = kind === "company" ? manager : access.remove;
  return (
    <WorkLayerFrame
      view
      width="compact"
      title={masterList(kind).label}
      name={name}
      onBack={onBack}
      actions={canEdit ? <EditButton /> : undefined}
      danger={canDelete ? <DeleteButton /> : undefined}
    >
      <LoadingName name={name} />
      {kind === "company" && (
        <RecordFacts
          facts={[
            bar("Phone", "w-28"),
            bar("Email", "w-36"),
            bar("Website", "w-32"),
            bar("GST number", "w-28"),
            bar("PAN number", "w-24"),
            { ...bar("Address", "w-56"), wide: true },
          ]}
        />
      )}
      {kind === "party" && (
        <RecordFacts
          facts={[bar("Phone", "w-28"), bar("GST number", "w-28")]}
        />
      )}
      {kind === "tare_item" && (
        <RecordFacts
          facts={[bar("Weight (kg)", "w-12"), bar("Applies to", "w-20")]}
        />
      )}
      {(kind === "color" || kind === "quality") && canViewRecipes && (
        <RecordSection title="Color recipes">
          <MasterRecipesLoading kind={kind} />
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
      view
      width="compact"
      title="Color recipes"
      onBack={onBack}
      actions={access.edit ? <EditButton /> : undefined}
      danger={access.remove ? <DeleteButton /> : undefined}
    >
      <LoadingName />
      <div className="record-card color-recipe-detail" data-has-swatch="true">
        <Skeleton className="color-recipe-detail-swatch" />
        <dl className="record-facts color-recipe-detail-facts">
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
      title={editing ? "Edit recipe" : "Add recipe"}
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
      title={editing ? "Edit user" : "Add user"}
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
        <FieldSkeleton label="Role" />
        <section className="user-access">
          <div className="user-access-head">
            <h2 className="sub-title">Access</h2>
            {!editing && (
              <div className="user-access-presets">
                <Button variant="outline" size="sm" disabled>
                  View everything
                </Button>
                <Button variant="outline" size="sm" disabled>
                  Edit everything
                </Button>
              </div>
            )}
          </div>
          <div className="settings-list">
            {ACCESS_AREAS.map((area) => (
              <div key={area} className="settings-list-row">
                <p className="settings-list-title settings-list-main">
                  {ACCESS_AREA_LABELS[area]}
                </p>
                <Skeleton
                  shape="control"
                  className="user-choice h-[max(var(--control-h),var(--touch-min))]"
                />
              </div>
            ))}
            <div className="settings-list-row">
              <div className="settings-list-main">
                <p className="settings-list-title">Can delete and restore</p>
                <p className="settings-list-meta">
                  Works in areas set to Edit.
                </p>
              </div>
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
      view
      width="compact"
      title="Users"
      onBack={onBack}
      actionsClassName="job-detail-footer"
      actions={
        <>
          <DisabledMoreButton label="More user actions" />
          <EditButton />
        </>
      }
    >
      <LoadingName />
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
      <div className="form-head jw-return-grid" aria-hidden>
        <FieldSkeleton label="Return date" />
      </div>
      <div className="jw-return-grid" aria-hidden>
        <FieldSkeleton label="Cones back" />
        <FieldSkeleton label="Rejected" />
        <FieldSkeleton label="Weight (kg)" />
      </div>
      <div className="disclosure-row" aria-hidden>
        <div className="disclosure-row-trigger">
          <span className="disclosure-row-summary">More</span>
          <ChevronDown className="disclosure-row-chevron" />
        </div>
      </div>
    </div>
  );
}

type FrameProps = {
  width: WorkPageWidth;
  title?: string;
  /** The number the loaded page has after its title, so nothing moves. */
  number?: TitleNumber;
  name?: string;
  description?: ReactNode;
  onBack: () => void;
  actions?: ReactNode;
  actionsClassName?: string;
  danger?: ReactNode;
  /** The loaded layer is a record view, which can be expanded. */
  view?: boolean;
  /** The loaded layer shows a PDF. */
  frame?: WorkFrame;
  children: ReactNode;
};

/** What a work layer paints while it loads: a window or a whole page, exactly
 *  as the layer itself will open. */
export function WorkLayerFrame(props: FrameProps) {
  return useWorkPresentation(props.width) === "window" ? (
    <WindowFrame {...props} />
  ) : (
    <PageFrame {...props} />
  );
}

/** `WorkWindow` without its dialog, so the frame costs no overlay code. */
function WindowFrame({
  title,
  number,
  name,
  description,
  onBack,
  actions,
  danger,
  view,
  children,
}: FrameProps) {
  const { top, overWindow } = useContext(WorkLayerContext);
  const place = useLayerHeading(title, name);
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
              <HeadingPlace place={place} />
              <h2
                data-slot="dialog-title"
                className="font-heading text-(length:--text-title) leading-(--leading-heading) font-semibold tracking-(--tracking-section)"
                aria-label={title && headingLabel(title, name)}
              >
                {title ? (
                  <HeadingText title={title} number={number} />
                ) : (
                  <TextBar className="w-48" />
                )}
              </h2>
            </div>
            {description && (
              <p className="work-window-description">{description}</p>
            )}
          </div>
          <div className="work-window-controls">
            {view && <ViewSizeButton expanded={false} disabled />}
            {!overWindow && <CloseButton onClick={onBack} />}
          </div>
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
  number,
  name,
  description,
  onBack,
  actions,
  actionsClassName,
  danger,
  frame,
  children,
}: FrameProps) {
  const place = useLayerHeading(title, name);
  // The placeholder heading is the loaded page's heading, so the phone title
  // pill names this layer exactly as it will once the record arrives.
  const headingRef = usePageHeading(title ?? "…", undefined, place, number);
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
    <PageLayout
      width={width}
      className="work-page"
      role="status"
      data-work-frame={frame}
    >
      <span className="sr-only">Loading page…</span>
      <div
        className="work-page-heading"
        data-work-page-actions={wide && renderedActions ? "true" : undefined}
      >
        <div className="work-page-topline settings-back-wide">
          <SkeletonBack onBack={onBack} />
        </div>
        <div className="page-header" aria-hidden>
          <div className="page-header-main">
            <div className="page-title-line">
              <HeadingPlace place={place} />
              <h1 ref={headingRef} className="page-title">
                {title ? (
                  <HeadingText title={title} number={number} />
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

/** A field with its real label over an empty control of the real size. */
function FieldSkeleton({
  label,
  area = false,
  required = false,
  value,
}: {
  label: string;
  /** What the field will hold, when it is already known. */
  value?: string;
  required?: boolean;
  /** A text box, and how many lines it stands tall. */
  area?: boolean | number;
}) {
  return (
    <Field>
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

const CUSTOM_CHALLAN_COLUMNS: readonly {
  label: string;
  className?: string;
}[] = [
  { label: "Sr." },
  { label: "Pack", className: "entry-col-pack" },
  { label: "Box number", className: "entry-col-box" },
  { label: "Lot", className: "entry-col-lot" },
  { label: "Denier", className: "entry-col-picker" },
  { label: "Color", className: "entry-col-picker" },
  { label: "Gross kg", className: "entry-th-num entry-col-num" },
  { label: "Packing tare", className: "entry-th-num entry-col-packing" },
  { label: "Net kg", className: "entry-th-num entry-col-net" },
  { label: "Bags", className: "entry-th-num entry-col-bags" },
  { label: "Cones", className: "entry-th-num entry-col-count" },
];

/** One lot of a form, as far as the list it was opened from knows. */
type SavedLot = {
  key: string;
  /** Fixed by an order, so nothing about it can be edited. */
  fixed: boolean;
  /** Names its order or its rejects under the line. */
  note: boolean;
  lotNo: string;
  denier: string;
  colorLabel: string | null;
  boxes: number;
};

type SavedLotRow = {
  orderId: string | null;
  lotId?: string | null;
  lotNo: string;
  denier: string;
  colorId?: string | null;
  colorLabel: string | null;
};

/** What is known of a saved challan or a draft: the lots of a job work one,
 *  the rows of any other. */
type KnownForm = {
  typeName: string;
  date: string;
  rows?: readonly SavedLotRow[];
  lots?: readonly {
    key: string;
    lotNo: string;
    denier: string;
    colorLabel: string | null;
    allocations: readonly unknown[];
    redyeOf: readonly unknown[];
    boxes: readonly unknown[];
  }[];
};

function savedLots({ rows = [], lots = [] }: KnownForm): SavedLot[] {
  const found = new Map<string, SavedLot>();
  for (const row of rows) {
    const key = [
      row.orderId,
      row.lotId,
      row.lotNo,
      row.denier,
      row.colorId,
    ].join("|");
    const lot = found.get(key);
    if (lot) lot.boxes += 1;
    else
      found.set(key, {
        key,
        fixed: row.orderId !== null,
        note: row.orderId !== null,
        lotNo: row.lotNo,
        denier: row.denier,
        colorLabel: row.colorLabel,
        boxes: 1,
      });
  }
  return [
    ...found.values(),
    ...lots.map((lot) => ({
      key: lot.key,
      fixed: false,
      note: lot.allocations.length + lot.redyeOf.length > 0,
      lotNo: lot.lotNo,
      denier: lot.denier,
      colorLabel: lot.colorLabel,
      boxes: Math.max(lot.boxes.length, 1),
    })),
  ];
}

/** What the lot is: its line once a denier is chosen, else its empty fields. */
function LotHeadSkeleton({ lot, filled }: { lot?: SavedLot; filled: boolean }) {
  if (lot ? !lot.denier : !filled)
    return (
      <div className="lot-fields">
        <FieldSkeleton label="Lot" />
        <FieldSkeleton label="Denier" required />
        <FieldSkeleton label="Color" />
      </div>
    );
  return (
    <>
      <LotLine
        lot={`Lot ${lot?.lotNo || "auto"}`}
        denier={lot?.denier ?? <TextBar className="w-32" />}
        color={lot?.colorLabel}
        edit={
          lot?.fixed ? undefined : { label: "Edit lot details", disabled: true }
        }
      />
      {lot?.note && (
        <div className="br-meta br-lot-note">
          <TextBar className="w-48" />
          &nbsp;
        </div>
      )}
    </>
  );
}

/** One cell of a row being entered: Box / Bag, or an empty field. */
function BoxCell({ pack }: { pack: boolean }) {
  return pack ? (
    <PackSwitch value="box" label="row 1" disabled onChange={() => undefined} />
  ) : (
    <Skeleton shape="control" className="h-(--control-h) w-full" />
  );
}

/** The lot and boxes a challan form opens with, on the real table's grid: one
 *  empty box for a new challan, or a saved challan's own lot. */
function BoxTableSkeleton({
  lot,
  filled,
  firstRow,
}: {
  lot?: SavedLot;
  filled: boolean;
  firstRow: number;
}) {
  const columns = boxColumns(false);
  return (
    <LotTable
      columns={columns}
      editable
      header={<LotHeadSkeleton lot={lot} filled={filled} />}
      foot={<AddRowButton disabled />}
    >
      {Array.from({ length: lot?.boxes ?? 1 }, (_, row) => (
        <tr key={row}>
          {columns.map((column) =>
            column.size === "serial" ? (
              <td key={column.label} className="br-serial">
                {firstRow + row}
              </td>
            ) : (
              <td key={column.label}>
                <BoxCell pack={column.size === "pack"} />
              </td>
            ),
          )}
          <td className="entry-cell-actions" />
        </tr>
      ))}
    </LotTable>
  );
}

function PhoneBoxCardSkeleton({
  groupLabel,
  serial,
}: {
  groupLabel: string;
  serial: number;
}) {
  return (
    <div className="br-wrap">
      <div className="br-card">
        <div className="br-card-head">
          <span className="br-card-title">
            <span className="br-serial">{serial}</span> Box
          </span>
          <PackSwitch
            value="box"
            label={`${groupLabel}, box 1`}
            disabled
            onChange={() => undefined}
          />
        </div>
        <div className="br-card-fields">
          <FieldSkeleton label="Box number" />
          <FieldSkeleton label="Cones" />
          <FieldSkeleton label="Gross kg" />
          <FieldSkeleton label="Packing tare" />
        </div>
        <div className="br-net" data-empty="true">
          <span>Net - kg</span>
        </div>
      </div>
      <div className="br-foot">
        <AddRowButton disabled />
      </div>
    </div>
  );
}

/** The first row of the order form, and Add row on a new one. */
function OrderRowsSkeleton({
  phone,
  editing,
}: {
  phone: boolean;
  editing: boolean;
}) {
  const add = !editing && <AddRowButton disabled />;
  if (phone)
    return (
      <div className="br-wrap">
        <div className="br-card">
          <div className="br-card-head">
            <span className="br-card-title">
              <span className="br-serial">Sr. 1</span>
            </span>
          </div>
          <div className="br-card-fields order-card-fields">
            <FieldSkeleton label="Denier" required />
            <FieldSkeleton label="Color" />
            <FieldSkeleton label="Cones" />
            <FieldSkeleton label="Rough weight" />
            <FieldSkeleton label="Job worker" />
          </div>
        </div>
        {add && <div className="br-foot">{add}</div>}
      </div>
    );
  return (
    <LotTable
      columns={ORDER_COLUMNS}
      editable
      foot={add}
      frameProps={{ className: "order-rows" }}
    >
      <tr>
        {ORDER_COLUMNS.map((column) =>
          column.size === "serial" ? (
            <td key={column.label} className="br-serial">
              1
            </td>
          ) : (
            <td key={column.label}>
              <BoxCell pack={false} />
            </td>
          ),
        )}
        <td className="entry-cell-actions" />
      </tr>
    </LotTable>
  );
}

/** The first row of a custom challan's items. */
function EntryTableSkeleton() {
  return (
    <div className="br-frame br-item-frame">
      <div className="entry-table-frame">
        <div className="entry-table-wrap">
          <table
            className="entry-table challan-entry-table"
            data-actions="none"
          >
            <thead>
              <tr>
                {CUSTOM_CHALLAN_COLUMNS.map((column) => (
                  <th
                    key={column.label}
                    scope="col"
                    className={column.className}
                  >
                    {column.label}
                  </th>
                ))}
                <th scope="col" className="entry-th-actions" />
              </tr>
            </thead>
            <tbody>
              <tr>
                {CUSTOM_CHALLAN_COLUMNS.map((column) => (
                  <td key={column.label}>
                    {column.label === "Sr." ? (
                      <div className="entry-row-index">1</div>
                    ) : (
                      <BoxCell pack={column.label === "Pack"} />
                    )}
                  </td>
                ))}
                <td className="entry-cell-actions" />
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <div className="br-foot">
        <AddRowButton disabled />
      </div>
    </div>
  );
}

function AddButton({ label }: { label: string }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="self-start"
      disabled
    >
      <Plus aria-hidden />
      {label}
    </Button>
  );
}

type WorkForm = "order" | "challan" | "custom" | "jobWork";

/**
 * An order, challan (delivery or custom) or job work form while it loads:
 * the form's own labels, buttons and grids in their final places.
 */
export function FormLayerSkeleton({
  form,
  title,
  number,
  name,
  editing = false,
  filled = editing,
  noChallan = false,
  record,
  onBack,
}: {
  form: WorkForm;
  title?: string;
  /** The challan's number after the title: its own, or the next one. */
  number?: string;
  name?: string;
  /** Editing a saved record offers Save changes and no draft. */
  editing?: boolean;
  /** Its lots come with their denier, from a saved record or from orders. */
  filled?: boolean;
  /** Job work without a challan hides Save & print and saves as Save. */
  noChallan?: boolean;
  /** The saved challan or draft, when the list already holds it. */
  record?: KnownForm;
  onBack: () => void;
}) {
  const phone = useFormFactor();
  const known = record ? savedLots(record) : [];
  const lots: readonly (SavedLot | undefined)[] = known.length
    ? known
    : [undefined];
  const rowsBefore = (index: number) =>
    lots.slice(0, index).reduce((sum, lot) => sum + (lot?.boxes ?? 1), 1);
  if (form === "order") {
    return (
      <WorkLayerFrame
        width="form"
        title={title}
        name={name}
        number={editing ? undefined : { text: "…" }}
        onBack={onBack}
        actions={
          <Button disabled>{editing ? "Save changes" : "Save order"}</Button>
        }
      >
        <div className="work-page-form">
          <div className="form-head receipt-details-grid order-header-grid">
            <FieldSkeleton label="Order date" required />
            <div className="party-address-pair">
              <FieldSkeleton label="Party" required />
              <FieldSkeleton label="Address" />
            </div>
          </div>
          <div className="job-section">
            <h2 className="section-title">Orders</h2>
            <OrderRowsSkeleton phone={phone} editing={editing} />
          </div>
          {editing && <FieldSkeleton label="Note" area />}
        </div>
      </WorkLayerFrame>
    );
  }
  const jobWork = form === "jobWork";
  const head = (
    <>
      <FieldSkeleton label="Challan type" value={record?.typeName} />
      <FieldSkeleton
        label="Challan date"
        value={record && fmtDay(record.date)}
      />
    </>
  );
  return (
    <WorkLayerFrame
      width="wide"
      title={title}
      name={name ?? (editing ? number : undefined)}
      number={
        number === undefined
          ? undefined
          : {
              text: number,
              saved: editing,
              parts: cachedNumberParts(number) ?? undefined,
            }
      }
      onBack={onBack}
      actionsClassName="form-page-actions"
      actions={
        <>
          {!editing && (
            <Button variant="outline" disabled>
              Save draft
            </Button>
          )}
          {!(jobWork && noChallan) && (
            <Button variant="outline" disabled>
              <Printer aria-hidden />
              Save &amp; print
            </Button>
          )}
          <Button disabled>
            {editing
              ? "Save changes"
              : jobWork && noChallan
                ? "Save"
                : "Save challan"}
          </Button>
        </>
      }
    >
      <div className="work-page-form">
        <div className="form-head receipt-details-grid challan-header-grid">
          {head}
          <div className="party-address-pair">
            <FieldSkeleton label={jobWork ? "Job worker" : "Party"} />
            <FieldSkeleton label="Address" />
          </div>
        </div>
        <div className="job-section">
          <div className="tare-head">
            <h2 className="section-title">
              {form === "custom" ? "Items" : "Yarn"}
            </h2>
            <AddButton label="Add tare" />
          </div>
          {form === "custom" ? (
            <>
              {!phone ? (
                <EntryTableSkeleton />
              ) : (
                <>
                  {editing && (
                    <section className="dc-group-card">
                      <TextBar className="w-20" />
                      <TextBar className="w-44" />
                    </section>
                  )}
                  <AddButton label="Add row" />
                </>
              )}
            </>
          ) : (
            <>
              {phone ? (
                <div className="dc-groups">
                  {lots.map((lot, index) => (
                    <section key={lot?.key ?? index} className="dc-group-card">
                      <div className="br-lot-bar">
                        <LotHeadSkeleton lot={lot} filled={filled} />
                      </div>
                      <PhoneBoxCardSkeleton
                        serial={rowsBefore(index)}
                        groupLabel={`${jobWork ? "lot" : "yarn"} ${index + 1}`}
                      />
                    </section>
                  ))}
                </div>
              ) : (
                <div className="br-lots">
                  {lots.map((lot, index) => (
                    <BoxTableSkeleton
                      key={lot?.key ?? index}
                      lot={lot}
                      filled={filled}
                      firstRow={rowsBefore(index)}
                    />
                  ))}
                </div>
              )}
              <div className="dc-groups-toolbar">
                <AddButton
                  label={jobWork ? "Add lot" : "Add yarn without an order"}
                />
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
