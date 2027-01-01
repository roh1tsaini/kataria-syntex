import { memo, type ReactNode } from "react";
import { Trash } from "lucide-react";
import type { TareItemSnapshot } from "@kataria-syntex/shared/tare-item";
import { colorNameOf, type YarnOptions } from "@/ui/hooks/use-entry-masters";
import type {
  GroupEdits,
  GroupErrors,
  YarnGroup,
} from "@/ui/hooks/use-box-groups";
import { BoxRows } from "./box-rows";
import { TYPED_LOT_SPANS, type LotCell } from "./box-table-parts";
import { Button } from "./ui/button";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { PickerField } from "./ui/picker";
import "./challan-delivery.css";

/** What every lot card of a challan form is given, whatever the challan. */
export type YarnCardProps<Group extends YarnGroup> = {
  group: Group;
  /** Its place in the form, from 0. */
  index: number;
  removable: boolean;
  phone: boolean;
  disabled: boolean;
  options: YarnOptions;
  tareItems: readonly TareItemSnapshot[];
  errors: GroupErrors;
  /** The numbers this lot and its first box would get, once known. */
  autoLot: string;
  firstBox: number | undefined;
  edits: GroupEdits<Group>;
};

/**
 * One lot of a challan being filled in: its number, denier and color, then its
 * boxes. Delivery and job work challans both use it and add only what they know
 * about the lot.
 */
export const YarnCard = memo(function YarnCard({
  group,
  name,
  boxLabel,
  title,
  badges,
  cells,
  note,
  weightRequired,
  conesListId,
  footerStart,
  footerNote,
  removable,
  phone,
  disabled,
  options,
  tareItems,
  errors,
  autoLot,
  firstBox,
  edits,
}: Omit<YarnCardProps<YarnGroup>, "index"> & {
  /** Tells its fields apart from another lot's, such as "lot 2". */
  name: string;
  /** Names the lot in front of each box. */
  boxLabel: string;
  /** Phone: the heading of a lot that is fixed by its order. */
  title?: ReactNode;
  badges?: ReactNode;
  /** Wide: the details of a lot that is fixed by its order, instead of fields. */
  cells?: readonly LotCell[];
  /** The orders behind the lot. */
  note?: ReactNode;
  weightRequired: boolean;
  conesListId?: string;
  footerStart?: ReactNode;
  footerNote?: ReactNode;
}) {
  const lotId = `${group.key}-lot`;
  const fields: readonly LotCell[] = [
    {
      key: "lot",
      span: TYPED_LOT_SPANS.lot,
      content: (
        <Field>
          <FieldLabel htmlFor={lotId}>Lot</FieldLabel>
          <Input
            id={lotId}
            aria-label={`Lot number, ${name}`}
            value={group.lotNo}
            placeholder={autoLot}
            maxLength={60}
            autoComplete="off"
            enterKeyHint="next"
            disabled={disabled}
            className="tabular-nums br-input-auto"
            onChange={(event) =>
              edits.patchGroup(group.key, { lotNo: event.target.value })
            }
          />
        </Field>
      ),
    },
    {
      key: "denier",
      span: TYPED_LOT_SPANS.denier,
      content: (
        <PickerField
          label="Denier"
          accessibleLabel={`Denier, ${name}`}
          value={group.denier || null}
          options={options.qualityOptions}
          placeholder="Choose denier"
          error={errors.deniers[group.key]}
          required
          disabled={disabled}
          onChange={(denier) =>
            edits.patchGroup(group.key, { denier: denier ?? "" })
          }
        />
      ),
    },
    {
      key: "color",
      content: (
        <PickerField
          label="Color"
          accessibleLabel={`Color, ${name}`}
          value={group.colorId}
          options={options.colorOptions}
          placeholder="Choose color"
          optional
          disabled={disabled}
          onChange={(colorId) =>
            edits.patchGroup(group.key, {
              colorId,
              colorLabel: colorNameOf(options.colorOptions, colorId),
            })
          }
        />
      ),
    },
  ];
  const remove = removable ? () => edits.removeGroup(group.key) : undefined;
  const boxes = (
    <BoxRows
      groupKey={group.key}
      label={boxLabel}
      boxes={group.boxes}
      firstNumber={firstBox}
      errors={errors.boxes}
      tareItems={tareItems}
      phone={phone}
      disabled={disabled}
      weightRequired={weightRequired}
      conesListId={conesListId}
      onChange={edits.patchBox}
      onAdd={edits.addBox}
      onRemove={edits.removeBox}
      onSkipTare={edits.skipTare}
      footerStart={footerStart}
      footerNote={footerNote}
      lotCells={cells ?? fields}
      lotNote={
        badges || note ? (
          <>
            {badges}
            {note}
          </>
        ) : undefined
      }
      frameProps={{ className: "dc-group-card", "data-group-key": group.key }}
      onRemoveGroup={remove}
    />
  );
  if (!phone) return boxes;
  return (
    <section
      className="dc-group-card"
      data-group-key={group.key}
      aria-label={boxLabel}
    >
      {(title || badges || remove) && (
        <div className="dc-group-head">
          <div className="dc-group-identity">
            {title}
            {badges && <div className="dc-group-badges">{badges}</div>}
          </div>
          {remove && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              shape="circle"
              disabled={disabled}
              aria-label={`Remove ${name}`}
              onClick={remove}
            >
              <Trash aria-hidden />
            </Button>
          )}
        </div>
      )}
      {!cells && (
        <div className="dc-group-fields">
          {fields.map((field) => (
            <div key={field.key}>{field.content}</div>
          ))}
        </div>
      )}
      {!title && note}
      {boxes}
    </section>
  );
});
