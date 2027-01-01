/** The orders being entered: a table on a PC, one card each on a phone. */
import { memo, type RefObject } from "react";
import { Trash } from "lucide-react";
import { randomId } from "@kataria-syntex/app-core/id";
import { MAX_ORDERS_PER_SAVE } from "@kataria-syntex/shared/orders-core";
import type { YarnOptions } from "@/ui/hooks/use-entry-masters";
import { AddRowButton, LotTable, ORDER_COLUMNS } from "./box-table-parts";
import { UnitSuffixInput } from "./suffix-input";
import { Button } from "./ui/button";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { PickerField, type PickerOption } from "./ui/picker";

/** One order being typed. */
export type OrderRowDraft = {
  key: string;
  denier: string;
  colorId: string | null;
  cones: string;
  kg: string;
  jobWorkerId: string | null;
  /** The job worker the row above gave it, which nobody typed. */
  copiedWorkerId: string | null;
};
export type OrderRowErrors = Partial<Record<"denier" | "cones" | "kg", string>>;

/** A new row goes on with the job worker of the row above it. */
export const blankOrderRow = (
  jobWorkerId: string | null = null,
): OrderRowDraft => ({
  key: randomId(),
  denier: "",
  colorId: null,
  cones: "",
  kg: "",
  jobWorkerId,
  copiedWorkerId: jobWorkerId,
});

/** Nothing was typed or chosen in it. */
export const isBlankOrderRow = (row: OrderRowDraft): boolean =>
  !row.denier &&
  !row.colorId &&
  !row.cones.trim() &&
  !row.kg.trim() &&
  row.jobWorkerId === row.copiedWorkerId;

type RowHandlers = {
  onPatch: (key: string, change: Partial<OrderRowDraft>) => void;
  onRemove: (key: string) => void;
};

const QUANTITIES = {
  cones: { label: "Cones", unit: "cones", mode: "numeric" },
  kg: { label: "Rough weight", unit: "kg", mode: "decimal" },
} as const;

/** One order. It renders again only when its own details change. */
const OrderRow = memo(function OrderRow({
  row,
  serial,
  alone,
  phone,
  yarn,
  workers,
  errors = {},
  onPatch,
  onRemove,
}: RowHandlers & {
  row: OrderRowDraft;
  /** Its place in the form, from 1. */
  serial: number;
  /** The only row: nothing to tell it from, and it cannot be removed. */
  alone: boolean;
  phone: boolean;
  yarn: YarnOptions;
  workers: PickerOption[];
  errors?: OrderRowErrors;
}) {
  const named = (field: string) =>
    alone ? field : `${field}, row ${String(serial)}`;
  const picker = { hideLabel: !phone };
  const denier = (
    <PickerField
      {...picker}
      label="Denier / quality"
      accessibleLabel={named("Denier / quality")}
      value={row.denier || null}
      options={yarn.qualityOptions}
      placeholder="Choose"
      error={errors.denier}
      required
      onChange={(next) => onPatch(row.key, { denier: next ?? "" })}
    />
  );
  const color = (
    <PickerField
      {...picker}
      label="Color"
      accessibleLabel={named("Color")}
      value={row.colorId}
      options={yarn.colorOptions}
      placeholder="Choose"
      optional
      onChange={(colorId) => onPatch(row.key, { colorId })}
    />
  );
  const worker = (
    <PickerField
      {...picker}
      label="Job worker"
      accessibleLabel={named("Job worker")}
      value={row.jobWorkerId}
      options={workers}
      placeholder="None"
      optional
      onChange={(jobWorkerId) => onPatch(row.key, { jobWorkerId })}
    />
  );
  const quantity = (field: keyof typeof QUANTITIES) => {
    const { label, unit, mode } = QUANTITIES[field];
    const shared = {
      "aria-label": named(label),
      "aria-invalid": Boolean(errors[field]) || undefined,
      inputMode: mode,
      maxLength: 24,
      value: row[field],
    };
    return phone ? (
      <Field data-invalid={Boolean(errors[field]) || undefined}>
        <FieldLabel>{label}</FieldLabel>
        <UnitSuffixInput
          {...shared}
          suffix={unit}
          onChange={(value) => onPatch(row.key, { [field]: value })}
        />
      </Field>
    ) : (
      <Input
        {...shared}
        autoComplete="off"
        enterKeyHint="next"
        placeholder={field === "kg" ? unit : undefined}
        className="br-input-num"
        onChange={(event) => onPatch(row.key, { [field]: event.target.value })}
      />
    );
  };
  const removeLabel = `Remove row ${String(serial)}`;

  if (phone)
    return (
      <div className="br-card" data-order-row={row.key}>
        <div className="br-card-head">
          <span className="br-card-title">
            <span className="br-serial">Sr. {serial}</span>
          </span>
          {!alone && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              shape="circle"
              aria-label={removeLabel}
              onClick={() => onRemove(row.key)}
            >
              <Trash aria-hidden />
            </Button>
          )}
        </div>
        <div className="br-card-fields order-card-fields">
          {denier}
          {color}
          {quantity("cones")}
          {quantity("kg")}
          {worker}
        </div>
      </div>
    );
  return (
    <tr data-order-row={row.key}>
      <td className="br-serial">{serial}</td>
      <td>{denier}</td>
      <td>{color}</td>
      <td>{quantity("cones")}</td>
      <td>{quantity("kg")}</td>
      <td>{worker}</td>
      <td className="entry-cell-actions">
        <span className="br-actions">
          {!alone && (
            <button
              type="button"
              className="entry-row-remove"
              aria-label={removeLabel}
              onClick={() => onRemove(row.key)}
            >
              <Trash aria-hidden />
            </button>
          )}
        </span>
      </td>
    </tr>
  );
});

/** Every order of the form. Each row is saved as an order of its own. */
export function OrderRows({
  rows,
  errors,
  phone,
  yarn,
  workers,
  rootRef,
  onAdd,
  ...handlers
}: RowHandlers & {
  rows: readonly OrderRowDraft[];
  /** What is wrong with each row, by its key. */
  errors: Record<string, OrderRowErrors>;
  phone: boolean;
  yarn: YarnOptions;
  workers: PickerOption[];
  rootRef: RefObject<HTMLDivElement | null>;
  /** Left out where the form holds one saved order. */
  onAdd?: () => void;
}) {
  const shown = rows.map((row, index) => (
    <OrderRow
      key={row.key}
      {...handlers}
      row={row}
      serial={index + 1}
      alone={rows.length === 1}
      phone={phone}
      yarn={yarn}
      workers={workers}
      errors={errors[row.key]}
    />
  ));
  const add = onAdd && (
    <AddRowButton
      disabled={rows.length >= MAX_ORDERS_PER_SAVE}
      onClick={onAdd}
    />
  );
  if (phone)
    return (
      <div ref={rootRef} className="br-wrap">
        {shown}
        {add && <div className="br-foot">{add}</div>}
      </div>
    );
  return (
    <LotTable
      label="Orders"
      columns={ORDER_COLUMNS}
      editable
      foot={add}
      frameRef={rootRef}
      frameProps={{ className: "order-rows" }}
    >
      {shown}
    </LotTable>
  );
}
