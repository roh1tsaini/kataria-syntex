import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Plus, Trash } from "lucide-react";
import { fmtKg } from "@kataria-syntex/shared/format";
import {
  PACK_TYPE_LABELS,
  type PackType,
  type TareBreakdown,
} from "@kataria-syntex/shared/challan-core";
import { Button } from "./ui/button";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { PackSwitch } from "./pack-switch";
import { TareWorking } from "./tare-controls";
import "./box-rows.css";

export type BoxRowField = "boxNo" | "cones" | "grossKg" | "packingTareKg";

export type BoxRowErrors = {
  cones?: string;
  grossKg?: string;
  packingTareKg?: string;
  netKg?: string;
};

export type BoxRowConesRenderProps = {
  value: string;
  ariaLabel: string;
  ariaInvalid: boolean;
  disabled: boolean;
  enterKeyHint: "next";
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  inputRef: (el: HTMLInputElement | null) => void;
};

export type BoxRowItem = {
  key: string;
  boxNo: string;
  cones: string;
  grossKg: string;
  packingTareKg: string;
  packType: PackType;
  /** Total tare and how it adds up. */
  tare: TareBreakdown;
  /** Null until the box is weighed. */
  netKg: number | null;
  errors?: BoxRowErrors;
  /** Optional custom Cones input (e.g. Job Work past-cones suggestions). */
  renderCones?: (props: BoxRowConesRenderProps) => ReactNode;
};

export type BoxRowsHandle = {
  focusField: (boxKey: string, field: BoxRowField) => void;
};

type BoxRowsProps = {
  groupId: string;
  groupLabel: string;
  rows: readonly BoxRowItem[];
  /** Auto-number placeholder preview for each row with blank `boxNo`. */
  boxPreviews?: readonly string[];
  phone: boolean;
  disabled?: boolean;
  grossRequired?: boolean;
  /** The challan deducts tare items, so their sum and the total show too. */
  hasTareItems: boolean;
  /** Leaves a tare item out of one box, or puts it back. */
  onSkipTare: (boxKey: string, itemId: string, skip: boolean) => void;
  addLabel?: string;
  onChange: (
    key: string,
    change: Partial<
      Pick<
        BoxRowItem,
        "boxNo" | "cones" | "grossKg" | "packingTareKg" | "packType"
      >
    >,
  ) => void;
  /** Called with what the new row copies from the last one. */
  onAdd: (copyFrom?: Pick<BoxRowItem, "cones" | "packType">) => void;
  onRemove: (key: string) => void;
  /** Optional note rendered between the boxes and the footer row. */
  footerNote?: ReactNode;
  /** Optional content rendered on the left of the footer row beside Add box. */
  footerStart?: ReactNode;
  /**
   * Wide layout: the lot's heading. Its lot number, denier, color and order
   * stand once above all its boxes.
   */
  lead: ReactNode;
  /** Wide layout: attributes for the lot's row group. */
  groupProps?: { className?: string; [attribute: `data-${string}`]: string };
  /** Wide layout: removes the whole lot from its heading. */
  onRemoveGroup?: () => void;
};

/** Box or bag, number, cones, gross, packing tare, net and actions. */
const TABLE_COLUMNS = 7;
/** Total tare, once the challan deducts any item. */
const TARE_COLUMNS = 1;

/** The one wide table every lot's box rows share, so headings print once. */
export function BoxTable({
  label,
  hasTareItems,
  children,
}: {
  label: string;
  hasTareItems: boolean;
  children: ReactNode;
}) {
  return (
    <div className="entry-table-frame">
      <div className="entry-table-wrap">
        <table
          className="entry-table br-table"
          data-tare-items={hasTareItems || undefined}
          aria-label={label}
        >
          <thead>
            <tr>
              <th scope="col" className="br-col-pack">
                Box / Bag
              </th>
              <th scope="col" className="br-col-box">
                Number
              </th>
              <th scope="col" className="entry-th-num br-col-count">
                Cones
              </th>
              <th scope="col" className="entry-th-num br-col-weight">
                Gross kg
              </th>
              <th scope="col" className="entry-th-num br-col-weight">
                Packing tare
              </th>
              {hasTareItems && (
                <th scope="col" className="entry-th-num br-col-weight">
                  Total tare
                </th>
              )}
              <th scope="col" className="entry-th-num br-col-weight">
                Net kg
              </th>
              <th scope="col" className="entry-th-actions">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          {children}
        </table>
      </div>
    </div>
  );
}

const FIELD_ORDER: readonly BoxRowField[] = [
  "boxNo",
  "cones",
  "grossKg",
  "packingTareKg",
];

/**
 * Shared weighed box-row editor for Delivery challans and Job Work send forms.
 * Enter advances across Box, Cones, Gross and Packing tare; Enter on the last
 * field of the last box adds a new box (copying its cones) and focuses
 * its Gross weight input.
 */
export const BoxRows = forwardRef<BoxRowsHandle, BoxRowsProps>(function BoxRows(
  {
    groupId,
    groupLabel,
    rows,
    boxPreviews,
    phone,
    disabled = false,
    grossRequired = false,
    hasTareItems,
    onSkipTare,
    addLabel = "Add box",
    onChange,
    onAdd,
    onRemove,
    footerNote,
    footerStart,
    lead,
    groupProps,
    onRemoveGroup,
  },
  ref,
) {
  const rootRef = useRef<HTMLElement | null>(null);
  const inputRefs = useRef(new Map<string, HTMLInputElement>());
  const refKey = (boxKey: string, field: BoxRowField) => `${boxKey}:${field}`;

  const setInputRef =
    (boxKey: string, field: BoxRowField) => (el: HTMLInputElement | null) => {
      const k = refKey(boxKey, field);
      if (el) inputRefs.current.set(k, el);
      else inputRefs.current.delete(k);
    };

  const focusField = useCallback(
    (boxKey: string, field: BoxRowField) => {
      const direct = inputRefs.current.get(refKey(boxKey, field));
      if (direct) {
        direct.focus();
        return;
      }
      const selector = `[data-dc-group="${CSS.escape(groupId)}"][data-dc-box="${CSS.escape(boxKey)}"][data-dc-field="${CSS.escape(field)}"]`;
      rootRef.current?.querySelector<HTMLInputElement>(selector)?.focus();
    },
    [groupId],
  );

  useImperativeHandle(ref, () => ({ focusField }), [focusField]);

  const handleAdd = () => {
    const last = rows.at(-1);
    onAdd(last ? { cones: last.cones, packType: last.packType } : undefined);
  };

  const handleKeyDown = (
    event: KeyboardEvent<HTMLInputElement>,
    rowIndex: number,
    field: BoxRowField,
  ) => {
    if (event.nativeEvent.isComposing || event.key !== "Enter") return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
      return;
    event.preventDefault();
    event.nativeEvent.stopPropagation();
    const row = rows[rowIndex];
    if (!row) return;
    const nextField = FIELD_ORDER[FIELD_ORDER.indexOf(field) + 1];
    if (nextField) {
      focusField(row.key, nextField);
      return;
    }
    const nextRow = rows[rowIndex + 1];
    if (nextRow) {
      focusField(nextRow.key, "grossKg");
      return;
    }
    handleAdd();
  };

  const boxRows = rows.map((row, rowIndex) => {
    const preview = boxPreviews?.[rowIndex] ?? "";
    const net = row.netKg;
    const errors = row.errors ?? {};
    const negative = net !== null && net < 0;
    const tareInvalid = Boolean(errors.packingTareKg) || Boolean(errors.netKg);
    const rowLabel = `${groupLabel}, box ${rowIndex + 1}`;
    const netText = net === null ? "-" : fmtKg(net);
    const isLast = rowIndex === rows.length - 1;

    const conesNode = row.renderCones ? (
      row.renderCones({
        value: row.cones,
        ariaLabel: `Cones, ${rowLabel}`,
        ariaInvalid: Boolean(errors.cones),
        disabled,
        enterKeyHint: "next",
        onChange: (cones) => onChange(row.key, { cones }),
        onKeyDown: (e) => handleKeyDown(e, rowIndex, "cones"),
        inputRef: setInputRef(row.key, "cones"),
      })
    ) : (
      <Input
        ref={setInputRef(row.key, "cones")}
        data-dc-group={groupId}
        data-dc-box={row.key}
        data-dc-field="cones"
        aria-label={`Cones, ${rowLabel}`}
        inputMode="numeric"
        enterKeyHint="next"
        disabled={disabled}
        value={row.cones}
        aria-invalid={Boolean(errors.cones) || undefined}
        className="br-input-num"
        onKeyDown={(e) => handleKeyDown(e, rowIndex, "cones")}
        onChange={(e) => onChange(row.key, { cones: e.target.value })}
      />
    );

    const tareInput = (
      <Input
        ref={setInputRef(row.key, "packingTareKg")}
        data-dc-group={groupId}
        data-dc-box={row.key}
        data-dc-field="packingTareKg"
        aria-label={`Packing tare, ${rowLabel}`}
        inputMode="decimal"
        enterKeyHint={isLast ? "done" : "next"}
        placeholder="0"
        disabled={disabled}
        value={row.packingTareKg}
        aria-invalid={tareInvalid || undefined}
        className="br-input-num"
        onKeyDown={(e) => handleKeyDown(e, rowIndex, "packingTareKg")}
        onChange={(e) => onChange(row.key, { packingTareKg: e.target.value })}
      />
    );

    const packSwitch = (
      <PackSwitch
        value={row.packType}
        label={rowLabel}
        disabled={disabled}
        onChange={(packType) => onChange(row.key, { packType })}
      />
    );

    const working = (
      <TareWorking
        breakdown={row.tare}
        weighed={net !== null}
        label={`Total tare, ${rowLabel}`}
        onSkip={
          disabled
            ? undefined
            : (itemId, skip) => onSkipTare(row.key, itemId, skip)
        }
      />
    );

    if (phone) {
      return (
        <div key={row.key} className="br-card">
          <div className="br-card-head">
            <span className="br-card-title">
              {PACK_TYPE_LABELS[row.packType]}{" "}
              {row.boxNo.trim() || preview || rowIndex + 1}
            </span>
            {packSwitch}
            {rows.length > 1 && (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                shape="circle"
                disabled={disabled}
                aria-label={`Remove ${rowLabel}`}
                onClick={() => onRemove(row.key)}
              >
                <Trash aria-hidden />
              </Button>
            )}
          </div>
          <div className="br-card-fields">
            <Field>
              <FieldLabel>Number</FieldLabel>
              <Input
                ref={setInputRef(row.key, "boxNo")}
                data-dc-group={groupId}
                data-dc-box={row.key}
                data-dc-field="boxNo"
                aria-label={`Box number, ${rowLabel}`}
                value={row.boxNo}
                placeholder={preview || "Auto"}
                maxLength={32}
                enterKeyHint="next"
                disabled={disabled}
                className="tabular-nums br-input-auto"
                onKeyDown={(e) => handleKeyDown(e, rowIndex, "boxNo")}
                onChange={(e) => onChange(row.key, { boxNo: e.target.value })}
              />
            </Field>
            <Field data-invalid={Boolean(errors.cones) || undefined}>
              <FieldLabel>Cones</FieldLabel>
              {conesNode}
            </Field>
            <Field data-invalid={Boolean(errors.grossKg) || undefined}>
              <FieldLabel>Gross kg</FieldLabel>
              <Input
                ref={setInputRef(row.key, "grossKg")}
                data-dc-group={groupId}
                data-dc-box={row.key}
                data-dc-field="grossKg"
                aria-label={`Gross weight, ${rowLabel}`}
                inputMode="decimal"
                enterKeyHint="next"
                required={grossRequired}
                disabled={disabled}
                value={row.grossKg}
                aria-invalid={Boolean(errors.grossKg) || undefined}
                className="br-input-num"
                onKeyDown={(e) => handleKeyDown(e, rowIndex, "grossKg")}
                onChange={(e) => onChange(row.key, { grossKg: e.target.value })}
              />
            </Field>
            <Field data-invalid={tareInvalid || undefined}>
              <FieldLabel>Packing tare</FieldLabel>
              {tareInput}
            </Field>
          </div>
          <div
            className="br-net"
            data-invalid={negative || errors.netKg ? "true" : undefined}
            data-empty={net === null ? "true" : undefined}
            aria-live="polite"
          >
            {hasTareItems && (
              <span className="br-net-tare">Tare {working} kg</span>
            )}
            <span>Net {netText} kg</span>
          </div>
        </div>
      );
    }

    return (
      <tr key={row.key}>
        <td>{packSwitch}</td>
        <td>
          <Input
            ref={setInputRef(row.key, "boxNo")}
            data-dc-group={groupId}
            data-dc-box={row.key}
            data-dc-field="boxNo"
            aria-label={`Box number, ${rowLabel}`}
            value={row.boxNo}
            placeholder={preview || "Auto"}
            maxLength={32}
            enterKeyHint="next"
            disabled={disabled}
            className="tabular-nums br-input-auto"
            onKeyDown={(e) => handleKeyDown(e, rowIndex, "boxNo")}
            onChange={(e) => onChange(row.key, { boxNo: e.target.value })}
          />
        </td>
        <td>{conesNode}</td>
        <td>
          <Input
            ref={setInputRef(row.key, "grossKg")}
            data-dc-group={groupId}
            data-dc-box={row.key}
            data-dc-field="grossKg"
            aria-label={`Gross weight, ${rowLabel}`}
            inputMode="decimal"
            enterKeyHint="next"
            required={grossRequired}
            disabled={disabled}
            value={row.grossKg}
            aria-invalid={Boolean(errors.grossKg) || undefined}
            className="br-input-num"
            onKeyDown={(e) => handleKeyDown(e, rowIndex, "grossKg")}
            onChange={(e) => onChange(row.key, { grossKg: e.target.value })}
          />
        </td>
        <td>{tareInput}</td>
        {hasTareItems && (
          <td>
            <output className="br-net br-derived">{working}</output>
          </td>
        )}
        <td>
          <output
            className="br-net"
            data-invalid={negative || errors.netKg ? "true" : undefined}
            data-empty={net === null ? "true" : undefined}
            aria-live="polite"
          >
            {netText}
          </output>
        </td>
        <td className="entry-cell-actions">
          <span className="br-actions">
            {isLast && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                aria-label={`${addLabel}, ${groupLabel}`}
                onClick={handleAdd}
              >
                <Plus aria-hidden />
                <span className="br-add-text">Box</span>
              </Button>
            )}
            {rows.length > 1 && (
              <button
                type="button"
                className="entry-row-remove"
                disabled={disabled}
                aria-label={`Remove ${rowLabel}`}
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

  if (!phone) {
    const columns = TABLE_COLUMNS + (hasTareItems ? TARE_COLUMNS : 0);
    return (
      <tbody
        {...groupProps}
        aria-label={groupLabel}
        ref={(node) => {
          rootRef.current = node;
        }}
      >
        <tr className="entry-row-sub br-lot-row">
          <td colSpan={columns}>
            <div className="br-lot">
              {lead}
              {onRemoveGroup && (
                <button
                  type="button"
                  className="entry-row-remove br-lot-remove"
                  disabled={disabled}
                  aria-label={`Remove ${groupLabel}`}
                  onClick={onRemoveGroup}
                >
                  <Trash aria-hidden />
                </button>
              )}
            </div>
          </td>
        </tr>
        {boxRows}
        {(footerStart || footerNote) && (
          <tr className="entry-row-sub">
            <td colSpan={columns}>
              <div className="br-meta">
                {footerStart}
                {footerNote}
              </div>
            </td>
          </tr>
        )}
      </tbody>
    );
  }

  return (
    <div
      ref={(node) => {
        rootRef.current = node;
      }}
      className="br-wrap"
    >
      {boxRows}

      {footerNote}

      <div className="br-foot">
        <div className="br-foot-start">{footerStart}</div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={handleAdd}
        >
          <Plus aria-hidden />
          {addLabel}
        </Button>
      </div>
    </div>
  );
});
