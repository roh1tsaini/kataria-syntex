import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from "react";
import { Trash } from "lucide-react";
import type { TareItemSnapshot } from "@kataria-syntex/shared/tare-item";
import { colorNameOf, type YarnOptions } from "@/ui/hooks/use-entry-masters";
import type {
  GroupEdits,
  GroupErrors,
  YarnGroup,
} from "@/ui/hooks/use-box-groups";
import { whenReleased } from "@/ui/lib/keyboard-inset";
import { BoxRows } from "./box-rows";
import { LotLine } from "./box-table-parts";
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
  /** The serial of its first row, counted through every lot. */
  firstRow: number;
  edits: GroupEdits<Group>;
};

/**
 * Whether a lot shows its fields or the one line they become. They close once
 * the person goes on to the boxes with a denier chosen, and stay open while the
 * denier is missing or wrong.
 */
function useLotFields(hasDenier: boolean, wrong: boolean) {
  const [open, setOpen] = useState(!hasDenier);
  const fieldsRef = useRef<HTMLDivElement>(null);
  const focusFirst = useRef(false);
  const waiting = useRef(() => {});
  const mustShow = !hasDenier || wrong;
  if (mustShow && !open) setOpen(true);

  useEffect(() => () => waiting.current(), []);
  useEffect(() => {
    if (!open || !focusFirst.current) return;
    focusFirst.current = false;
    fieldsRef.current?.querySelector("input")?.focus();
  }, [open]);

  const closeOnBoxes = useCallback(
    ({ target }: FocusEvent<HTMLElement>) => {
      if (!open || mustShow || !target.closest(".br-table tbody, .br-card"))
        return;
      waiting.current();
      let stop = () => {};
      // Closing moves the boxes up, so it waits for the press that is still
      // under way: a click always ends on the field it was aimed at.
      const frame = requestAnimationFrame(() => {
        stop = whenReleased(() => {
          const fields = fieldsRef.current;
          if (
            fields?.contains(document.activeElement) ||
            fields?.querySelector('[aria-expanded="true"]')
          )
            return;
          setOpen(false);
        });
      });
      waiting.current = () => {
        cancelAnimationFrame(frame);
        stop();
      };
    },
    [open, mustShow],
  );
  return {
    open,
    fieldsRef,
    closeOnBoxes,
    edit: () => {
      focusFirst.current = true;
      setOpen(true);
    },
  };
}

/**
 * One lot of a challan being filled in: its number, denier and color, then its
 * boxes. Delivery and job work challans both use it and add only what they know
 * about the lot.
 */
export const YarnCard = memo(function YarnCard({
  group,
  name,
  boxLabel,
  badges,
  fixedLot,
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
  firstRow,
  edits,
}: Omit<YarnCardProps<YarnGroup>, "index"> & {
  /** Tells its fields apart from another lot's, such as "lot 2". */
  name: string;
  /** Names the lot in front of each box. */
  boxLabel: string;
  badges?: ReactNode;
  /** The lot of an order, whose denier and color cannot be changed here. */
  fixedLot?: ReactNode;
  /** The orders behind the lot. */
  note?: ReactNode;
  weightRequired: boolean;
  conesListId?: string;
  footerStart?: ReactNode;
  footerNote?: ReactNode;
}) {
  const lotId = `${group.key}-lot`;
  const hasDenier = Boolean(group.denier.trim());
  const { open, fieldsRef, closeOnBoxes, edit } = useLotFields(
    hasDenier,
    Boolean(errors.deniers[group.key]),
  );
  const showFields = open && !fixedLot;

  /** Goes on to what has to be typed next, which also closes the fields. */
  const startOnBoxes = () =>
    requestAnimationFrame(() => {
      const inputs = [
        ...(fieldsRef.current
          ?.closest("[data-group-key]")
          ?.querySelectorAll<HTMLInputElement>(
            `[data-dc-field="${weightRequired ? "grossKg" : "cones"}"]`,
          ) ?? []),
      ];
      (inputs.find((input) => !input.value.trim()) ?? inputs[0])?.focus();
    });

  const fields = (
    <div
      ref={fieldsRef}
      className="lot-fields"
      data-removable={removable ? "" : undefined}
    >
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
      <PickerField
        label="Color"
        accessibleLabel={`Color, ${name}`}
        value={group.colorId}
        options={options.colorOptions}
        placeholder="Choose color"
        optional
        disabled={disabled}
        onChange={(colorId) => {
          edits.patchGroup(group.key, {
            colorId,
            colorLabel: colorNameOf(options.colorOptions, colorId),
          });
          if (colorId && hasDenier) startOnBoxes();
        }}
      />
    </div>
  );
  const details = showFields ? (
    fields
  ) : (
    <LotLine
      lot={fixedLot ?? `Lot ${group.lotNo.trim() || autoLot || "auto"}`}
      denier={group.denier}
      color={
        colorNameOf(options.colorOptions, group.colorId) || group.colorLabel
      }
      edit={
        fixedLot
          ? undefined
          : { label: `Edit lot details, ${name}`, disabled, onClick: edit }
      }
    />
  );
  const remove = removable && (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      shape="circle"
      className="br-lot-remove"
      disabled={disabled}
      aria-label={`Remove ${name}`}
      onClick={() => edits.removeGroup(group.key)}
    >
      <Trash aria-hidden />
    </Button>
  );
  const header = (
    <>
      {details}
      {remove}
      {(badges || note) && (
        <div className="br-meta br-lot-note">
          {badges}
          {note}
        </div>
      )}
    </>
  );
  const frameProps = {
    className: "dc-group-card",
    "data-group-key": group.key,
    onFocus: closeOnBoxes,
  };
  const boxes = (
    <BoxRows
      groupKey={group.key}
      label={boxLabel}
      boxes={group.boxes}
      firstRow={firstRow}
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
      header={header}
      frameProps={frameProps}
    />
  );
  if (!phone) return boxes;
  return (
    <section {...frameProps} aria-label={boxLabel}>
      <div className="br-lot-bar">{header}</div>
      {boxes}
    </section>
  );
});
