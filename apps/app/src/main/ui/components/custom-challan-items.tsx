/** The items of a print-only challan: a table on a PC, cards and a sheet on a
 *  phone. Each item has its own lot, denier and color. */
import { memo, useId, useState, type ReactNode } from "react";
import { Plus, Trash } from "lucide-react";
import { MAX_CHALLAN_BOXES } from "@kataria-syntex/shared/challan-core";
import { randomId } from "@kataria-syntex/app-core/id";
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import type { TareItemSnapshot } from "@kataria-syntex/shared/tare-item";
import {
  parseNumberField,
  type ChallanItemDraft,
} from "@/store/draft-workspaces";
import { animateRowRemoval } from "@/ui/hooks/use-added-row-motion";
import { colorNameOf, type YarnOptions } from "@/ui/hooks/use-entry-masters";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import {
  boxErrors,
  computeBoxMetrics,
  sumBoxMetrics,
  wholeNumberError,
  type BoxErrors,
} from "@/ui/lib/weight-field";
import { PackSwitch } from "./pack-switch";
import { UnitSuffixInput } from "./suffix-input";
import { TareWorking, withTareSkipped } from "./tare-controls";
import { Button } from "./ui/button";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { PickerField } from "./ui/picker";
import { RowSheetDialog, RowSummaryCard } from "./ui/row-sheet";

type ItemErrors = BoxErrors & { denier?: string; bags?: string };
export type ItemErrorsByKey = Record<string, ItemErrors>;

/** A new item copies only the pack type of the one above it. */
export function blankItem(
  packType: ChallanItemDraft["packType"] = "box",
): ChallanItemDraft {
  return {
    key: randomId(),
    boxNo: "",
    lotNo: "",
    denier: "",
    colorId: null,
    colorLabel: "",
    bags: "",
    cones: "",
    grossKg: "",
    packingTareKg: "",
    skipTareIds: [],
    packType,
    orderId: null,
    lotId: null,
  };
}

const bagCount = (item: ChallanItemDraft) =>
  wholeNumberError(item.bags, "bags") ? 0 : (parseNumberField(item.bags) ?? 0);

function itemErrors(
  item: ChallanItemDraft,
  tareItems: readonly TareItemSnapshot[],
): ItemErrors {
  const issues: ItemErrors = {};
  if (!item.denier.trim()) issues.denier = "Choose a denier or quality.";
  const bags = wholeNumberError(item.bags, "bags");
  if (bags) issues.bags = bags;
  return { ...issues, ...boxErrors(item, tareItems, "required") };
}

/** What stops each item from saving, by its key. */
export function checkItems(
  items: readonly ChallanItemDraft[],
  tareItems: readonly TareItemSnapshot[],
): ItemErrorsByKey {
  return Object.fromEntries(
    items.flatMap((item) => {
      const issues = itemErrors(item, tareItems);
      return Object.keys(issues).length ? [[item.key, issues]] : [];
    }),
  );
}

export function customTotals(
  items: readonly ChallanItemDraft[],
  tareItems: readonly TareItemSnapshot[],
) {
  return {
    ...sumBoxMetrics(items.map((item) => computeBoxMetrics(item, tareItems))),
    bags: items.reduce((sum, item) => sum + bagCount(item), 0),
  };
}

const TEXT_FIELDS = {
  boxNo: { label: "Box number", mode: undefined, length: 32, hint: "Auto" },
  lotNo: { label: "Lot number", mode: undefined, length: 60, hint: "Auto" },
  grossKg: { label: "Gross weight", mode: "decimal", length: 24, hint: "" },
  packingTareKg: {
    label: "Packing tare",
    mode: "decimal",
    length: 24,
    hint: "0",
  },
  bags: { label: "Bags", mode: "numeric", length: 24, hint: "" },
  cones: { label: "Cones", mode: "numeric", length: 24, hint: "" },
} as const;
type TextField = keyof typeof TEXT_FIELDS;

const UNITS: Partial<Record<TextField, string>> = {
  grossKg: "kg",
  packingTareKg: "kg",
  bags: "bags",
  cones: "cones",
};

/** Every field of one item. The table and the sheet only place them. */
function itemParts({
  item,
  label,
  options,
  errors,
  tareItems,
  id,
  inTable,
  onChange,
}: {
  item: ChallanItemDraft;
  label: string;
  options: YarnOptions;
  errors: ItemErrors;
  tareItems: readonly TareItemSnapshot[];
  id: string;
  /** The column headings name the fields and their units. */
  inTable: boolean;
  onChange: (change: Partial<ChallanItemDraft>) => void;
}) {
  const metrics = computeBoxMetrics(item, tareItems);
  const text = (field: TextField) => {
    const { label: name, mode, length, hint } = TEXT_FIELDS[field];
    const invalid =
      field in errors && Boolean(errors[field as keyof ItemErrors]);
    const shared = {
      id: `${id}-${field}`,
      "aria-label": inTable ? `${name}, ${label}` : undefined,
      "aria-invalid": invalid || undefined,
      inputMode: mode,
      maxLength: length,
      placeholder: hint || undefined,
      required: field === "grossKg",
      value: item[field],
    };
    const unit = UNITS[field];
    return !inTable && unit && mode ? (
      <UnitSuffixInput
        {...shared}
        inputMode={mode}
        suffix={unit}
        onChange={(value) => onChange({ [field]: value })}
      />
    ) : (
      <Input
        {...shared}
        autoComplete="off"
        enterKeyHint="next"
        className={inTable && mode ? "entry-cell-num" : "tabular-nums"}
        onChange={(event) => onChange({ [field]: event.target.value })}
      />
    );
  };
  return {
    metrics,
    text,
    pack: (
      <PackSwitch
        value={item.packType}
        label={label}
        onChange={(packType) => onChange({ packType })}
      />
    ),
    denier: (
      <PickerField
        label="Denier / quality"
        accessibleLabel={inTable ? `Denier / quality, ${label}` : undefined}
        hideLabel={inTable}
        value={item.denier || null}
        options={options.qualityOptions}
        placeholder={inTable ? "Choose" : "Choose denier"}
        error={errors.denier}
        required
        onChange={(denier) => onChange({ denier: denier ?? "" })}
      />
    ),
    color: (
      <PickerField
        label="Color"
        accessibleLabel={inTable ? `Color, ${label}` : undefined}
        hideLabel={inTable}
        value={item.colorId}
        options={options.colorOptions}
        placeholder={inTable ? "Choose" : "Choose color"}
        optional
        onChange={(colorId) =>
          onChange({
            colorId,
            colorLabel: colorNameOf(options.colorOptions, colorId),
          })
        }
      />
    ),
    tare: (
      <TareWorking
        breakdown={metrics.tare}
        weighed={metrics.grossKg !== null}
        label={inTable ? `Total tare, ${label}` : "Total tare"}
        onSkip={(itemId, skip) =>
          onChange({
            skipTareIds: withTareSkipped(item.skipTareIds, itemId, skip),
          })
        }
      />
    ),
    net: metrics.netKg === null ? "-" : fmtKg(metrics.netKg),
    netState: {
      "data-invalid": metrics.negativeNet || errors.netKg ? "" : undefined,
      "data-placeholder": metrics.netKg === null ? "" : undefined,
      "aria-live": "polite",
    } as const,
  };
}

/** The sheet's fields, in the order the table has them. */
function ItemSheetFields(
  props: Omit<Parameters<typeof itemParts>[0], "id" | "inTable" | "label">,
) {
  const id = useId();
  const parts = itemParts({ ...props, id, label: "this item", inTable: false });
  const { errors, tareItems } = props;
  const field = (name: TextField, control: ReactNode = parts.text(name)) => (
    <Field
      data-invalid={Boolean(errors[name as keyof ItemErrors]) || undefined}
    >
      <FieldLabel htmlFor={`${id}-${name}`} required={name === "grossKg"}>
        {TEXT_FIELDS[name].label}
      </FieldLabel>
      {control}
    </Field>
  );
  return (
    <div className="grid gap-(--space-grid)">
      <div className="job-field-grid">
        {field(
          "boxNo",
          <div className="pack-number">
            {parts.pack}
            {parts.text("boxNo")}
          </div>,
        )}
        {field("lotNo")}
        {parts.denier}
        {parts.color}
      </div>
      <div className="draft-field-grid-3">
        {field("grossKg")}
        {field("packingTareKg")}
        {tareItems.length > 0 && (
          <Field>
            <FieldLabel>Total tare</FieldLabel>
            <output className="draft-derived-value">
              {parts.tare}
              <span className="draft-derived-unit">kg</span>
            </output>
          </Field>
        )}
      </div>
      <div className="draft-field-grid-3">
        <Field data-invalid={Boolean(errors.netKg) || undefined}>
          <FieldLabel>Net weight</FieldLabel>
          <output className="draft-derived-value" {...parts.netState}>
            <span>{parts.net}</span>
            <span className="draft-derived-unit">kg</span>
          </output>
        </Field>
        {field("bags")}
        {field("cones")}
      </div>
    </div>
  );
}

const ItemRow = memo(function ItemRow({
  item,
  index,
  removable,
  options,
  errors = {},
  tareItems,
  onPatch,
  onRemove,
}: {
  item: ChallanItemDraft;
  index: number;
  removable: boolean;
  options: YarnOptions;
  errors?: ItemErrors;
  tareItems: readonly TareItemSnapshot[];
  onPatch: (key: string, change: Partial<ChallanItemDraft>) => void;
  onRemove: (key: string) => void;
}) {
  const label = `Item ${index + 1}`;
  const parts = itemParts({
    item,
    label,
    options,
    errors,
    tareItems,
    id: useId(),
    inTable: true,
    onChange: (change) => onPatch(item.key, change),
  });
  return (
    <tr className="entry-row" aria-label={label}>
      <td>
        <div className="entry-row-index">{index + 1}</div>
      </td>
      <td>{parts.pack}</td>
      <td>{parts.text("boxNo")}</td>
      <td>{parts.text("lotNo")}</td>
      <td className="entry-col-picker">{parts.denier}</td>
      <td className="entry-col-picker">{parts.color}</td>
      <td className="entry-cell-num">{parts.text("grossKg")}</td>
      <td className="entry-cell-num">{parts.text("packingTareKg")}</td>
      {tareItems.length > 0 && (
        <td className="entry-cell-num">
          <div className="entry-cell-derived">{parts.tare}</div>
        </td>
      )}
      <td className="entry-cell-num">
        <div className="entry-cell-derived" {...parts.netState}>
          <span>{parts.net}</span>
        </div>
      </td>
      <td className="entry-cell-num">{parts.text("bags")}</td>
      <td className="entry-cell-num">{parts.text("cones")}</td>
      <td className="entry-cell-actions">
        {removable && (
          <button
            type="button"
            className="entry-row-remove"
            aria-label={`Remove item ${index + 1}`}
            onClick={async (event) => {
              await animateRowRemoval(
                event.currentTarget.closest<HTMLElement>(".entry-row"),
              );
              onRemove(item.key);
            }}
          >
            <Trash aria-hidden />
          </button>
        )}
      </td>
    </tr>
  );
});

const COLUMNS: { label: string; className?: string }[] = [
  { label: "#" },
  { label: "Box / Bag", className: "entry-col-pack" },
  { label: "Box #", className: "entry-col-code" },
  { label: "Lot #", className: "entry-col-code" },
  { label: "Denier / quality", className: "entry-col-picker" },
  { label: "Color", className: "entry-col-picker" },
  { label: "Gross (kg)", className: "entry-th-num entry-col-num" },
  { label: "Packing tare", className: "entry-th-num entry-col-num" },
  { label: "Total tare", className: "entry-th-num entry-col-num" },
  { label: "Net (kg)", className: "entry-th-num entry-col-num" },
  { label: "Bags", className: "entry-th-num entry-col-count" },
  { label: "Cones", className: "entry-th-num entry-col-count" },
];

export function CustomChallanItems({
  items,
  phone,
  options,
  errors,
  missing,
  tareItems,
  onPatch,
  onSave,
  onRemove,
}: {
  items: readonly ChallanItemDraft[];
  phone: boolean;
  options: YarnOptions;
  errors: ItemErrorsByKey;
  /** A save was refused because there is no item yet. */
  missing: boolean;
  tareItems: readonly TareItemSnapshot[];
  onPatch: (key: string, change: Partial<ChallanItemDraft>) => void;
  /** Adds the item, or puts it in place of the one with its key. */
  onSave: (item: ChallanItemDraft) => void;
  onRemove: (key: string) => void;
}) {
  const [sheet, setSheet] = useState<{
    draft: ChallanItemDraft;
    errors: ItemErrors;
  } | null>(null);
  const editing = sheet
    ? items.findIndex((item) => item.key === sheet.draft.key)
    : -1;
  const openNew = (packType = items.at(-1)?.packType) =>
    setSheet({ draft: blankItem(packType), errors: {} });
  const commit = () => {
    if (!sheet) return false;
    const issues = itemErrors(sheet.draft, tareItems);
    if (notifyFormErrors(issues)) {
      setSheet({ ...sheet, errors: issues });
      return false;
    }
    onSave(sheet.draft);
    return true;
  };
  const add = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-invalid={missing || undefined}
      disabled={items.length >= MAX_CHALLAN_BOXES}
      onClick={() =>
        phone ? openNew() : onSave(blankItem(items.at(-1)?.packType))
      }
    >
      <Plus aria-hidden />
      Add item
    </Button>
  );

  if (!phone)
    return (
      <>
        <div className="entry-table-frame">
          <div className="entry-table-wrap">
            <table
              className="entry-table challan-entry-table"
              aria-label="Challan items"
              data-actions={items.length > 1 ? undefined : "none"}
            >
              <thead>
                <tr>
                  {COLUMNS.filter(
                    ({ label }) => label !== "Total tare" || tareItems.length,
                  ).map(({ label, className }) => (
                    <th key={label} scope="col" className={className}>
                      {label}
                    </th>
                  ))}
                  <th scope="col" className="entry-th-actions">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, index) => (
                  <ItemRow
                    key={item.key}
                    item={item}
                    index={index}
                    removable={items.length > 1}
                    options={options}
                    errors={errors[item.key]}
                    tareItems={tareItems}
                    onPatch={onPatch}
                    onRemove={onRemove}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="entry-table-toolbar">{add}</div>
      </>
    );

  return (
    <>
      {items.map((item, index) => {
        const metrics = computeBoxMetrics(item, tareItems);
        const bags = bagCount(item);
        const blank =
          !item.boxNo.trim() &&
          !item.lotNo.trim() &&
          !item.denier &&
          !item.grossKg.trim();
        return (
          <RowSummaryCard
            key={item.key}
            title={`Item ${index + 1}`}
            quantity={
              metrics.netKg === null
                ? null
                : { value: fmtKg(metrics.netKg), unit: "kg net" }
            }
            facts={
              blank
                ? []
                : [
                    item.boxNo.trim() && `Box ${item.boxNo.trim()}`,
                    item.lotNo.trim() && `Lot ${item.lotNo.trim()}`,
                    item.denier || "No denier",
                    item.colorLabel || "-",
                    bags > 0 &&
                      `${fmtInt(bags)} ${bags === 1 ? "bag" : "bags"}`,
                    metrics.cones > 0 &&
                      `${fmtInt(metrics.cones)} ${metrics.cones === 1 ? "cone" : "cones"}`,
                  ]
            }
            emptyText="Denier and weight not entered yet"
            error={Object.values(errors[item.key] ?? {})[0]}
            editLabel={`Edit item ${index + 1}`}
            onEdit={() =>
              setSheet({ draft: item, errors: errors[item.key] ?? {} })
            }
            removeLabel={`Remove item ${index + 1}`}
            onRemove={() => onRemove(item.key)}
          />
        );
      })}
      <div className="self-start">{add}</div>
      <RowSheetDialog
        open={sheet !== null}
        onOpenChange={(open) => {
          if (!open) setSheet(null);
        }}
        title={editing < 0 ? "Add item" : `Edit item ${editing + 1}`}
        submitLabel={editing < 0 ? "Add item" : "Save changes"}
        onSubmit={commit}
      >
        {sheet && (
          <ItemSheetFields
            item={sheet.draft}
            options={options}
            errors={sheet.errors}
            tareItems={tareItems}
            onChange={(change) =>
              setSheet(
                (current) =>
                  current && {
                    draft: { ...current.draft, ...change },
                    errors: {},
                  },
              )
            }
          />
        )}
        {sheet && editing < 0 && items.length + 1 < MAX_CHALLAN_BOXES && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              if (commit()) openNew(sheet.draft.packType);
            }}
          >
            <Plus aria-hidden />
            Add &amp; next
          </Button>
        )}
      </RowSheetDialog>
    </>
  );
}
