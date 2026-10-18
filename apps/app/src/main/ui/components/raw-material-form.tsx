import { useEffect, useId, useMemo, useState } from "react";

import { fmtDay, type RawEntry } from "@kataria-syntex/shared";
import {
  friendlyError,
  toastError,
  toastSuccess,
} from "@kataria-syntex/app-core";

import {
  checkChallan,
  createRawEntry,
  updateRawEntry,
  type RawEntryInput,
} from "@/lib/business-api";
import { useMasters } from "@/store/masters";
import { Button } from "@/ui/components/ui/button";
import { DateField, todayIso } from "@/ui/components/ui/date-field";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import { cn } from "@/ui/lib/cn";

/**
 * One dialog for adding and editing a raw entry (spec.md "Raw material").
 * Date defaults to today, the owner to the active company; supplier, denier
 * and the rest start empty every time. Gross below net is blocked inline; a
 * duplicate supplier challan only warns — the save goes through.
 */

type WeightUnit = "kg" | "g";

const UNITS: WeightUnit[] = ["kg", "g"];

function trimNumber(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/** Parses a typed weight in the given unit; null when unusable. Rounds the
 *  kg result to 3 decimals — the stock unit's ceiling. */
function toKg(text: string, unit: WeightUnit): number | null {
  const raw = text.trim();
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;
  const kg = unit === "g" ? value / 1000 : value;
  return Math.round(kg * 1000) / 1000;
}

function convertText(text: string, from: WeightUnit, to: WeightUnit): string {
  const raw = text.trim();
  if (!raw) return text;
  const value = Number(raw);
  if (!Number.isFinite(value)) return text;
  const kg = from === "g" ? value / 1000 : value;
  const out = to === "g" ? kg * 1000 : kg;
  return String(Math.round(out * 1000) / 1000);
}

function WeightField({
  label,
  value,
  onChange,
  unit,
  placeholder,
  error,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  unit: WeightUnit;
  placeholder?: string;
  error?: string;
}) {
  const fieldId = useId();
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={fieldId}>{label}</FieldLabel>
      <div className="relative">
        <Input
          id={fieldId}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          inputMode="decimal"
          autoComplete="off"
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          className="pr-10 tabular-nums"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground"
        >
          {unit}
        </span>
      </div>
      {error && <FieldError>{error}</FieldError>}
    </Field>
  );
}

type FormErrors = {
  supplier?: string;
  owner?: string;
  net?: string;
  gross?: string;
};

export function RawMaterialFormDialog({
  open,
  onOpenChange,
  editing,
  onSaved,
  onDelete,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Null = add; an entry = edit that record. */
  editing: RawEntry | null;
  /** Runs after a save lands, so the page refetches its list. */
  onSaved: () => void;
  /** Delete from the edit dialog; the page owns the confirm and the call. */
  onDelete: (entry: RawEntry) => void;
}) {
  const companies = useMasters((s) => s.companies);
  const parties = useMasters((s) => s.parties);
  const qualities = useMasters((s) => s.qualities);
  const activeCompanyId = useMasters((s) => s.activeCompanyId);
  const addParty = useMasters((s) => s.addParty);
  const addQuality = useMasters((s) => s.addQuality);

  const [date, setDate] = useState(todayIso());
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [lotNo, setLotNo] = useState("");
  const [unit, setUnit] = useState<WeightUnit>("kg");
  const [netText, setNetText] = useState("");
  const [grossText, setGrossText] = useState("");
  const [denier, setDenier] = useState<string | null>(null);
  const [challanNo, setChallanNo] = useState("");
  const [errors, setErrors] = useState<FormErrors>({});
  const [saving, setSaving] = useState(false);
  const [dupDate, setDupDate] = useState<string | null>(null);

  // A field's error clears the moment its value changes — a corrected value
  // never keeps a stale message.
  const clearError = (key: keyof FormErrors) => {
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  // One reset per open — the dialog instance is reused for add and edit.
  useEffect(() => {
    if (!open) return;
    setDate(editing?.date ?? todayIso());
    setSupplierId(editing?.supplierId ?? null);
    setOwnerId(editing?.ownerId ?? activeCompanyId);
    setLotNo(editing?.lotNo ?? "");
    setUnit("kg");
    setNetText(editing ? trimNumber(editing.netKg) : "");
    setGrossText(editing?.grossKg != null ? trimNumber(editing.grossKg) : "");
    setDenier(editing?.denier ?? null);
    setChallanNo(editing?.challanNo ?? "");
    setErrors({});
    setDupDate(null);
  }, [open, editing, activeCompanyId]);

  // Live duplicate check — same supplier, same number, trimmed and
  // case-insensitive (spec.md). Purely a warning; failures stay silent.
  useEffect(() => {
    if (!open) return;
    const challan = challanNo.trim();
    if (!challan || !supplierId || !activeCompanyId) {
      setDupDate(null);
      return;
    }
    const timer = window.setTimeout(() => {
      checkChallan({
        company: activeCompanyId,
        supplier: supplierId,
        challan,
        exclude: editing?.id,
      })
        .then((res) => setDupDate(res.found ? res.date : null))
        .catch(() => setDupDate(null));
    }, 400);
    return () => window.clearTimeout(timer);
  }, [open, challanNo, supplierId, activeCompanyId, editing?.id]);

  const supplierOptions = useMemo<PickerOption[]>(
    () =>
      parties.map((party) => ({
        id: party.id,
        name: party.name,
        tags: party.tags,
      })),
    [parties],
  );

  const ownerOptions = useMemo<PickerOption[]>(
    () => [
      ...companies.map((company) => ({
        id: company.id,
        name: company.name,
        group: "My companies",
      })),
      ...parties.map((party) => ({
        id: party.id,
        name: party.name,
        group: "Parties",
      })),
    ],
    [companies, parties],
  );

  // The denier list stores plain values — the picked name IS the value.
  const qualityOptions = useMemo<PickerOption[]>(
    () =>
      qualities.map((quality) => ({ id: quality.name, name: quality.name })),
    [qualities],
  );

  const switchUnit = (next: WeightUnit) => {
    if (next === unit) return;
    setNetText(convertText(netText, unit, next));
    setGrossText(convertText(grossText, unit, next));
    setUnit(next);
  };

  const submit = async () => {
    const nextErrors: FormErrors = {};
    if (!supplierId) nextErrors.supplier = "Choose a supplier.";
    if (!ownerId) nextErrors.owner = "Choose an owner.";
    const netKg = toKg(netText, unit);
    if (netKg === null) nextErrors.net = "Enter the net weight.";
    const grossRaw = grossText.trim();
    const grossKg = grossRaw ? toKg(grossText, unit) : null;
    if (grossRaw && grossKg === null) {
      nextErrors.gross = "Enter a valid gross weight.";
    } else if (grossKg !== null && netKg !== null && grossKg < netKg) {
      nextErrors.gross = "Gross can't be below net.";
    }
    setErrors(nextErrors);
    if (
      Object.keys(nextErrors).length > 0 ||
      !supplierId ||
      !ownerId ||
      netKg === null
    ) {
      return;
    }

    const input: RawEntryInput = {
      date,
      supplierId,
      ownerId,
      lotNo: lotNo.trim() || null,
      netKg,
      grossKg,
      denier: denier || null,
      challanNo: challanNo.trim() || null,
    };

    setSaving(true);
    try {
      if (editing) {
        await updateRawEntry(editing.id, input);
      } else if (activeCompanyId) {
        await createRawEntry(activeCompanyId, input);
      }
      toastSuccess("Entry saved.");
      onSaved();
      onOpenChange(false);
    } catch (err) {
      toastError("Could not save entry", friendlyError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[min(46rem,calc(100dvh-2rem))] max-w-md flex-col gap-4 max-sm:max-h-[92dvh]">
        <DialogHeader className="shrink-0 pr-8">
          <DialogTitle>
            {editing ? "Edit raw entry" : "New raw entry"}
          </DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            // A nested dialog's submit bubbles through the React tree (portals
            // keep the DOM apart, not the tree) — only this form's own submit
            // may run the save.
            if (e.target !== e.currentTarget) return;
            e.preventDefault();
            void submit();
          }}
          noValidate
          className="flex min-h-0 flex-1 flex-col gap-4"
        >
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
            <DateField label="Date" value={date} onChange={setDate} />
            <PickerField
              label="Supplier"
              value={supplierId}
              options={supplierOptions}
              onChange={(id) => {
                setSupplierId(id);
                clearError("supplier");
              }}
              placeholder="Choose supplier"
              dialogTitle="Supplier"
              addLabel="Add supplier"
              onAdd={async (name) => (await addParty(name, "supplier")).id}
              error={errors.supplier}
            />
            <PickerField
              label="Owner"
              value={ownerId}
              options={ownerOptions}
              onChange={(id) => {
                setOwnerId(id);
                clearError("owner");
              }}
              placeholder="Choose owner"
              dialogTitle="Owner"
              dialogDescription="Own stock, or a party's yarn for job work."
              error={errors.owner}
            />
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="micro-label">Weights</span>
                <div
                  role="group"
                  aria-label="Weight unit"
                  className="flex items-center gap-1 rounded-full bg-muted/60 p-1 shadow-[var(--specular)]"
                >
                  {UNITS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={unit === option}
                      aria-label={option === "kg" ? "Kilograms" : "Grams"}
                      onClick={() => switchUnit(option)}
                      className={cn(
                        "btn-motion grid h-10 min-w-12 touch-44 place-items-center rounded-full px-3 text-xs font-semibold",
                        unit === option
                          ? "bg-card text-foreground shadow-[var(--shadow-soft)]"
                          : "text-muted-foreground [@media(hover:hover)]:hover:text-foreground active:text-foreground",
                      )}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <WeightField
                  label="Net"
                  value={netText}
                  onChange={(value) => {
                    setNetText(value);
                    clearError("net");
                  }}
                  unit={unit}
                  error={errors.net}
                />
                <WeightField
                  label="Gross"
                  value={grossText}
                  onChange={(value) => {
                    setGrossText(value);
                    clearError("gross");
                  }}
                  unit={unit}
                  placeholder="Optional"
                  error={errors.gross}
                />
              </div>
            </div>
            <Field>
              <FieldLabel htmlFor="raw-lot-no">Lot no</FieldLabel>
              <Input
                id="raw-lot-no"
                value={lotNo}
                onChange={(e) => setLotNo(e.target.value)}
                placeholder="Optional"
                maxLength={40}
                autoComplete="off"
              />
            </Field>
            <PickerField
              label="Denier"
              value={denier}
              options={qualityOptions}
              onChange={setDenier}
              placeholder="Choose denier"
              dialogTitle="Denier"
              addLabel="Add denier"
              onAdd={async (name) => (await addQuality(name)).name}
              optional
              clearLabel="No denier"
            />
            <Field>
              <FieldLabel htmlFor="raw-challan-no">
                Supplier challan no
              </FieldLabel>
              <Input
                id="raw-challan-no"
                value={challanNo}
                onChange={(e) => setChallanNo(e.target.value)}
                placeholder="Optional"
                maxLength={60}
                autoComplete="off"
              />
              {dupDate && (
                <p role="status" className="text-xs text-warning">
                  Already entered on {fmtDay(dupDate)}.
                </p>
              )}
            </Field>
          </div>
          <div className="flex shrink-0 items-center justify-between gap-2 pt-1">
            {editing ? (
              <Button
                variant="ghost"
                type="button"
                onClick={() => onDelete(editing)}
                className="text-destructive [@media(hover:hover)]:hover:text-destructive"
              >
                Delete
              </Button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                type="button"
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button type="submit" loading={saving}>
                {editing ? "Save changes" : "Add entry"}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
