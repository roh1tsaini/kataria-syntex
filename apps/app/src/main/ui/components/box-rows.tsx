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
import { computeLotBoxNet } from "@kataria-syntex/shared/flow-core";
import { Button } from "./ui/button";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import "./box-rows.css";

export type BoxRowField = "boxNo" | "cones" | "grossKg" | "tareKg";

export type BoxRowErrors = {
  cones?: string;
  grossKg?: string;
  tareKg?: string;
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
  tareKg: string;
  /** True when tareKg is auto-derived (e.g. from a tare formula). */
  tareAuto?: boolean;
  /**
   * Optional net weight override (kg, or null when blank). When omitted,
   * net weight is derived as grossKg minus tareKg.
   */
  netKg?: number | null;
  errors?: BoxRowErrors;
  /** Optional control rendered beside the Tare input (e.g. tare breakdown). */
  tareSlot?: ReactNode;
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
  /**
   * Reserve the trailing icon slot inside the Tare column on wide layouts so
   * headings and inputs stay aligned when any row shows a tare popover button.
   */
  showTareSlot?: boolean;
  addLabel?: string;
  onChange: (
    key: string,
    change: Partial<Pick<BoxRowItem, "boxNo" | "cones" | "grossKg" | "tareKg">>,
  ) => void;
  /** Called with the last row's cones & tare so the caller can copy them down. */
  onAdd: (copyFrom?: Pick<BoxRowItem, "cones" | "tareKg">) => void;
  onRemove: (key: string) => void;
  /** Optional note rendered between the boxes and the footer row. */
  footerNote?: ReactNode;
  /** Optional content rendered on the left of the footer row beside Add box. */
  footerStart?: ReactNode;
  /**
   * Wide layout: the lot's own cells (lot number, denier, color). They sit on
   * the first box row; the lot's other boxes leave them blank.
   */
  lead: ReactNode;
  /** Wide layout: attributes for the lot's row group. */
  groupProps?: { className?: string; [attribute: `data-${string}`]: string };
  /** Wide layout: removes the whole lot from its only box row. */
  onRemoveGroup?: () => void;
};

/** Cells the lot itself takes before its box cells: lot, denier and color. */
const LEAD_COLUMNS = 3;
const TABLE_COLUMNS = LEAD_COLUMNS + 6;

/** The one wide table every lot's box rows share, so headings print once. */
export function BoxTable({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="entry-table-frame">
      <div className="entry-table-wrap">
        <table className="entry-table br-table" aria-label={label}>
          <thead>
            <tr>
              <th scope="col" className="br-col-lot">
                Lot
              </th>
              <th scope="col" className="br-col-yarn">
                Denier
              </th>
              <th scope="col" className="br-col-yarn">
                Color
              </th>
              <th scope="col" className="br-col-box">
                Box
              </th>
              <th scope="col" className="entry-th-num br-col-count">
                Cones
              </th>
              <th scope="col" className="entry-th-num br-col-weight">
                Gross kg
              </th>
              <th scope="col" className="entry-th-num br-col-weight">
                Tare kg
              </th>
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
  "tareKg",
];

/**
 * Shared weighed box-row editor for Delivery challans and Job Work send forms.
 * Enter advances across Box, Cones, Gross and Tare; Enter on Tare of the last
 * box adds a new box (copying cones and tare from the last box) and focuses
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
    showTareSlot = false,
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
    onAdd(last ? { cones: last.cones, tareKg: last.tareKg } : undefined);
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
    const net =
      row.netKg !== undefined
        ? row.netKg
        : computeLotBoxNet(row.grossKg, row.tareKg);
    const errors = row.errors ?? {};
    const negative = net !== null && net < 0;
    const tareInvalid = Boolean(errors.tareKg) || Boolean(errors.netKg);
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
        ref={setInputRef(row.key, "tareKg")}
        data-dc-group={groupId}
        data-dc-box={row.key}
        data-dc-field="tareKg"
        aria-label={`Tare weight, ${rowLabel}`}
        inputMode="decimal"
        enterKeyHint={isLast ? "done" : "next"}
        placeholder="0"
        disabled={disabled}
        value={row.tareKg}
        aria-invalid={tareInvalid || undefined}
        className={`br-input-num${row.tareAuto ? " br-input-auto br-input-auto-value" : ""}`}
        onKeyDown={(e) => handleKeyDown(e, rowIndex, "tareKg")}
        onChange={(e) => onChange(row.key, { tareKg: e.target.value })}
      />
    );

    if (phone) {
      return (
        <div key={row.key} className="br-card">
          <div className="br-card-head">
            <span className="br-card-title">
              Box {row.boxNo.trim() || preview || rowIndex + 1}
            </span>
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
              <FieldLabel>Box no</FieldLabel>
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
              <FieldLabel>Tare kg</FieldLabel>
              {showTareSlot ? (
                <div className="br-tare-cell">
                  {tareInput}
                  <span className="br-tare-cell-slot">{row.tareSlot}</span>
                </div>
              ) : (
                tareInput
              )}
            </Field>
          </div>
          <div
            className="br-net"
            data-invalid={negative || errors.netKg ? "true" : undefined}
            data-empty={net === null ? "true" : undefined}
            aria-live="polite"
          >
            Net: {netText} kg
          </div>
        </div>
      );
    }

    return (
      <tr key={row.key}>
        {rowIndex === 0 ? lead : <td colSpan={LEAD_COLUMNS} />}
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
        <td>
          {showTareSlot ? (
            <div className="br-tare-cell">
              {tareInput}
              <span className="br-tare-cell-slot">{row.tareSlot}</span>
            </div>
          ) : (
            tareInput
          )}
        </td>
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
            {(rows.length > 1 || onRemoveGroup) && (
              <button
                type="button"
                className="entry-row-remove"
                disabled={disabled}
                aria-label={
                  rows.length > 1
                    ? `Remove ${rowLabel}`
                    : `Remove ${groupLabel}`
                }
                onClick={() =>
                  rows.length > 1 ? onRemove(row.key) : onRemoveGroup?.()
                }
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
    return (
      <tbody
        {...groupProps}
        aria-label={groupLabel}
        ref={(node) => {
          rootRef.current = node;
        }}
      >
        {boxRows}
        {(footerStart || footerNote) && (
          <tr className="entry-row-sub">
            <td colSpan={TABLE_COLUMNS}>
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
