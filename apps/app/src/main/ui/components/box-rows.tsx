import {
  memo,
  useCallback,
  useRef,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Trash } from "lucide-react";
import { fmtKg } from "@kataria-syntex/shared/format";
import {
  MAX_CHALLAN_BOXES,
  PACK_TYPE_LABELS,
} from "@kataria-syntex/shared/challan-core";
import type { TareItemSnapshot } from "@kataria-syntex/shared/tare-item";
import { boxNumbers, focusBox, type BoxDraft } from "@/ui/hooks/use-box-groups";
import { LOT_IS_FULL } from "@/ui/lib/challan-issues";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import { computeBoxMetrics, type BoxErrors } from "@/ui/lib/weight-field";
import { Button } from "./ui/button";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { PackSwitch } from "./pack-switch";
import { TareWorking } from "./tare-controls";
import { AddRowButton, LotTable, boxColumns } from "./box-table-parts";

type BoxField = "boxNo" | "cones" | "grossKg" | "packingTareKg";

const FIELD_ORDER: readonly BoxField[] = [
  "boxNo",
  "cones",
  "grossKg",
  "packingTareKg",
];

const FIELD_NAMES: Record<BoxField, string> = {
  boxNo: "Box number",
  cones: "Cones",
  grossKg: "Gross weight",
  packingTareKg: "Packing tare",
};

type BoxHandlers = {
  onChange: (boxKey: string, change: Partial<BoxDraft>) => void;
  onRemove: (boxKey: string) => void;
  /** Leaves a tare item out of these boxes, or puts it back. */
  onSkipTare: (
    itemId: string,
    boxKeys: readonly string[],
    skip: boolean,
  ) => void;
};

/** One box. It renders again only when its own figures change. */
const BoxRow = memo(function BoxRow({
  box,
  label,
  serial,
  autoNumber,
  last,
  removable,
  phone,
  disabled,
  weightRequired,
  conesListId,
  tareItems,
  errors = {},
  onChange,
  onRemove,
  onSkipTare,
  onEnter,
}: BoxHandlers & {
  box: BoxDraft;
  label: string;
  /** Its place among all the rows of the challan, from 1. */
  serial: number;
  /** The number it gets on saving while none is typed. */
  autoNumber: string;
  last: boolean;
  removable: boolean;
  phone: boolean;
  disabled: boolean;
  weightRequired: boolean;
  conesListId?: string;
  tareItems: readonly TareItemSnapshot[];
  errors?: BoxErrors;
  onEnter: (event: KeyboardEvent<HTMLInputElement>) => void;
}) {
  const { tare, netKg } = computeBoxMetrics(box, tareItems);
  const invalid: Record<BoxField, boolean> = {
    boxNo: false,
    cones: Boolean(errors.cones),
    grossKg: Boolean(errors.grossKg),
    packingTareKg: Boolean(errors.packingTareKg ?? errors.netKg),
  };
  const input = (field: BoxField) => (
    <Input
      data-dc-box={box.key}
      data-dc-field={field}
      aria-label={`${FIELD_NAMES[field]}, ${label}`}
      aria-invalid={invalid[field] || undefined}
      autoComplete="off"
      inputMode={
        field === "boxNo"
          ? undefined
          : field === "cones"
            ? "numeric"
            : "decimal"
      }
      enterKeyHint={last && field === "packingTareKg" ? "done" : "next"}
      maxLength={field === "boxNo" ? 32 : 24}
      list={field === "cones" ? conesListId : undefined}
      required={field === "grossKg" && weightRequired}
      placeholder={
        field === "boxNo"
          ? autoNumber
          : field === "packingTareKg"
            ? "0"
            : undefined
      }
      disabled={disabled}
      value={box[field]}
      className={
        field === "boxNo" ? "tabular-nums br-input-auto" : "br-input-num"
      }
      onKeyDown={onEnter}
      onChange={(event) => onChange(box.key, { [field]: event.target.value })}
    />
  );
  const packSwitch = (
    <PackSwitch
      value={box.packType}
      label={label}
      disabled={disabled}
      onChange={(packType) => onChange(box.key, { packType })}
    />
  );
  const working = (
    <TareWorking
      breakdown={tare}
      weighed={netKg !== null}
      label={`Total tare, ${label}`}
      onSkip={
        disabled
          ? undefined
          : (itemId, skip) => onSkipTare(itemId, [box.key], skip)
      }
    />
  );
  const net = {
    "data-invalid":
      (netKg !== null && netKg < 0) || errors.netKg ? "true" : undefined,
    "data-empty": netKg === null ? "true" : undefined,
    "aria-live": "polite",
  } as const;
  const netText = netKg === null ? "-" : fmtKg(netKg);

  if (phone) {
    const field = (name: BoxField, text: string) => (
      <Field data-invalid={invalid[name] || undefined}>
        <FieldLabel>{text}</FieldLabel>
        {input(name)}
      </Field>
    );
    return (
      <div className="br-card">
        <div className="br-card-head">
          <span className="br-card-title">
            <span className="br-serial">
              <span className="sr-only">Sr. </span>
              {serial}
            </span>{" "}
            {PACK_TYPE_LABELS[box.packType]} {box.boxNo.trim() || autoNumber}
          </span>
          {packSwitch}
          {removable && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              shape="circle"
              disabled={disabled}
              aria-label={`Remove ${label}`}
              onClick={() => onRemove(box.key)}
            >
              <Trash aria-hidden />
            </Button>
          )}
        </div>
        <div className="br-card-fields">
          {field("boxNo", "Box number")}
          {field("cones", "Cones")}
          {field("grossKg", "Gross kg")}
          {field("packingTareKg", "Packing tare")}
        </div>
        <div className="br-net" {...net}>
          {tareItems.length > 0 && (
            <span className="br-net-tare">Tare {working} kg</span>
          )}
          <span>Net {netText} kg</span>
        </div>
      </div>
    );
  }
  return (
    <tr>
      <td className="br-serial">{serial}</td>
      <td>{packSwitch}</td>
      {FIELD_ORDER.map((field) => (
        <td key={field}>{input(field)}</td>
      ))}
      {tareItems.length > 0 && (
        <td>
          <output className="br-net br-derived">{working}</output>
        </td>
      )}
      <td>
        <output className="br-net" {...net}>
          {netText}
        </output>
      </td>
      <td className="entry-cell-actions">
        <span className="br-actions">
          {removable && (
            <button
              type="button"
              className="entry-row-remove"
              disabled={disabled}
              aria-label={`Remove ${label}`}
              onClick={() => onRemove(box.key)}
            >
              <Trash aria-hidden />
            </button>
          )}
        </span>
      </td>
    </tr>
  );
});

/**
 * The boxes of one lot, on every challan form: a table on a PC, cards on a
 * phone. Enter goes across Box, Cones, Gross and Packing tare, then to the next
 * box's weight; on the last box it adds one, which copies the cones and starts
 * at its weight.
 */
export function BoxRows({
  groupKey,
  label,
  boxes,
  firstRow,
  firstNumber,
  errors,
  tareItems,
  phone,
  disabled,
  weightRequired,
  conesListId,
  onAdd,
  footerStart,
  footerNote,
  header,
  frameProps,
  ...handlers
}: BoxHandlers & {
  groupKey: string;
  label: string;
  boxes: readonly BoxDraft[];
  /** The serial of its first row. */
  firstRow: number;
  /** The number the first unnumbered box gets on saving, once known. */
  firstNumber: number | undefined;
  /** What is wrong with each box, by its key. */
  errors: Record<string, BoxErrors>;
  /** What the challan deducts. Without any, the total tare column stays out. */
  tareItems: readonly TareItemSnapshot[];
  phone: boolean;
  disabled: boolean;
  weightRequired: boolean;
  conesListId?: string;
  onAdd: (groupKey: string) => void;
  /** At the right of the foot, beside Add row. */
  footerStart?: ReactNode;
  /** On its own line under the foot. */
  footerNote?: ReactNode;
  /** Wide: what the lot is, above its boxes. A phone draws it itself. */
  header: ReactNode;
  /** Wide: attributes for the lot's card. */
  frameProps: ComponentProps<typeof LotTable>["frameProps"];
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const onEnter = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.nativeEvent.isComposing || event.key !== "Enter") return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
        return;
      event.preventDefault();
      event.nativeEvent.stopPropagation();
      const { dcBox = "", dcField } = event.currentTarget.dataset;
      const next =
        FIELD_ORDER[FIELD_ORDER.findIndex((field) => field === dcField) + 1];
      if (next) {
        focusBox(rootRef.current, dcBox, next);
        return;
      }
      const weights = [
        ...(rootRef.current?.querySelectorAll<HTMLInputElement>(
          '[data-dc-field="grossKg"]',
        ) ?? []),
      ];
      const below =
        weights[
          weights.findIndex((input) => input.dataset.dcBox === dcBox) + 1
        ];
      if (below) below.focus();
      else if (weights.length < MAX_CHALLAN_BOXES) onAdd(groupKey);
      else notifyFormErrors(LOT_IS_FULL);
    },
    [groupKey, onAdd],
  );
  const numbers = boxNumbers(boxes, firstNumber);
  const rows = boxes.map((box, index) => (
    <BoxRow
      key={box.key}
      {...handlers}
      box={box}
      label={`${label}, box ${index + 1}`}
      autoNumber={numbers[index]}
      serial={firstRow + index}
      last={index === boxes.length - 1}
      removable={boxes.length > 1}
      phone={phone}
      disabled={disabled}
      weightRequired={weightRequired}
      conesListId={conesListId}
      tareItems={tareItems}
      errors={errors[box.key]}
      onEnter={onEnter}
    />
  ));
  const foot = (
    <>
      <AddRowButton
        label={label}
        disabled={disabled || boxes.length >= MAX_CHALLAN_BOXES}
        onClick={() => onAdd(groupKey)}
      />
      {footerStart}
      {footerNote && <div className="br-foot-note">{footerNote}</div>}
    </>
  );

  if (phone)
    return (
      <div ref={rootRef} className="br-wrap">
        {rows}
        <div className="br-foot">{foot}</div>
      </div>
    );
  return (
    <LotTable
      label={label}
      columns={boxColumns(tareItems.length > 0)}
      editable
      header={header}
      foot={foot}
      frameProps={frameProps}
      frameRef={rootRef}
    >
      {rows}
    </LotTable>
  );
}
