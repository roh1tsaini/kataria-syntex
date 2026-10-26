import { useEffect, useId, useMemo, useRef, useState } from "react";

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
import { LoadingButton } from "@/ui/components/loading-button";
import { DialogIconButton } from "@/ui/components/icon-button";
import { Button } from "@/ui/components/ui/button";
import { DateField, todayIso } from "@/ui/components/ui/date-field";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/components/ui/select";

/**
 * One dialog for adding and editing a raw entry (spec.md "Raw material").
 * Date defaults to today, the owner to the active company; supplier, denier
 * and the rest start empty every time. Gross below net is blocked inline; a
 * duplicate supplier challan only warns — the save goes through.
 */

type WeightUnit = "kg" | "g";

const UNITS: WeightUnit[] = ["kg", "g"];

const UNIT_ITEMS = UNITS.map((value) => ({ value, label: value }));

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
  if (kg < 0.001) return null;
  const rounded = Math.round(kg * 1000) / 1000;
  return rounded > 0 ? rounded : null;
}

function convertText(text: string, from: WeightUnit, to: WeightUnit): string {
  const raw = text.trim();
  if (!raw) return text;
  const value = Number(raw);
  if (!Number.isFinite(value)) return text;
  const kg = from === "g" ? value / 1000 : value;
  const out = to === "g" ? kg * 1000 : kg;
  return String(Number(out.toPrecision(15)));
}

/** Label with the muted optional marker — placeholders stay for formats. */
function OptionalFieldLabel({
  htmlFor,
  label,
}: {
  htmlFor: string;
  label: string;
}) {
  return (
    <FieldLabel htmlFor={htmlFor}>
      <span>
        {label}{" "}
        <span className="font-normal text-muted-foreground">(optional)</span>
      </span>
    </FieldLabel>
  );
}

function WeightField({
  label,
  value,
  onChange,
  unit,
  optional,
  error,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  unit: WeightUnit;
  optional?: boolean;
  error?: string;
}) {
  const fieldId = useId();
  return (
    <Field data-invalid={error ? true : undefined}>
      {optional ? (
        <OptionalFieldLabel htmlFor={fieldId} label={label} />
      ) : (
        <FieldLabel htmlFor={fieldId}>{label}</FieldLabel>
      )}
      <InputGroup>
        <InputGroupInput
          id={fieldId}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          inputMode="decimal"
          enterKeyHint="next"
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          className="tabular-nums"
        />
        <InputGroupAddon align="inline-end" className="text-xs">
          {unit}
        </InputGroupAddon>
      </InputGroup>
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
  deleting = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Null = add; an entry = edit that record. */
  editing: RawEntry | null;
  /** Runs after a save lands, so the page refetches its list. */
  onSaved: () => void;
  /** Delete from the edit dialog; the page owns the confirm and the call. */
  onDelete: (entry: RawEntry) => void;
  /** The page's delete is in flight; the Delete action shows its busy state. */
  deleting?: boolean;
}) {
  const companies = useMasters((s) => s.companies);
  const parties = useMasters((s) => s.parties);
  const qualities = useMasters((s) => s.qualities);
  const activeCompanyId = useMasters((s) => s.activeCompanyId);
  const addParty = useMasters((s) => s.addParty);
  const addQuality = useMasters((s) => s.addQuality);

  const [date, setDate] = useState(todayIso());
  const [dateInvalid, setDateInvalid] = useState(false);
  const dateInputRef = useRef<HTMLInputElement>(null);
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
  const savingRef = useRef(false);
  const [dupDate, setDupDate] = useState<string | null>(null);

  // A save closes on its own; every user dismissal waits for it to land.
  const handleOpenChange = (next: boolean) => {
    if (!next && savingRef.current) return;
    onOpenChange(next);
  };

  // Only the field that changed drops its message — untouched fields keep the
  // error from the last submit.
  const clearError = (...keys: (keyof FormErrors)[]) => {
    setErrors((prev) => {
      if (!keys.some((key) => prev[key] !== undefined)) return prev;
      const next = { ...prev };
      for (const key of keys) delete next[key];
      return next;
    });
  };

  // One reset per open — the dialog instance is reused for add and edit.
  useEffect(() => {
    if (!open) return;
    setDate(editing?.date ?? todayIso());
    setDateInvalid(false);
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
    let current = true;
    const timer = window.setTimeout(() => {
      checkChallan({
        company: activeCompanyId,
        supplier: supplierId,
        challan,
        exclude: editing?.id,
      })
        .then((res) => {
          if (current) setDupDate(res.found ? res.date : null);
        })
        .catch(() => {
          if (current) setDupDate(null);
        });
    }, 400);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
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
    // Both numbers were rewritten, so both weight messages are stale.
    clearError("net", "gross");
  };

  const submit = async () => {
    if (savingRef.current) return;
    if (!editing && !activeCompanyId) {
      toastError("Choose a company before saving.");
      return;
    }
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
    if (dateInvalid) {
      dateInputRef.current?.scrollIntoView({ block: "center" });
      dateInputRef.current?.focus();
    }
    if (
      Object.keys(nextErrors).length > 0 ||
      dateInvalid ||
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

    savingRef.current = true;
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
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        showCloseButton={false}
        presentation="form"
        initialFocus={dateInputRef}
        className="flex h-dvh max-h-dvh flex-col gap-0 overflow-hidden p-0"
      >
        <DialogIconButton className="top-[calc(var(--safe-area-inset-top)+var(--card-pad))] right-(--card-pad)" />
        <DialogHeader className="shrink-0 border-b border-border px-(--card-pad) pt-[calc(var(--card-pad)+var(--safe-area-inset-top))] pb-(--card-pad) pr-16">
          <DialogTitle>
            {editing ? "Edit raw entry" : "New raw entry"}
          </DialogTitle>
        </DialogHeader>
        <form
          id="raw-material-form"
          onSubmit={(e) => {
            // A nested dialog's submit bubbles through the React tree (portals
            // keep the DOM apart, not the tree) — only this form's own submit
            // may run the save.
            if (e.target !== e.currentTarget) return;
            e.preventDefault();
            void submit();
          }}
          noValidate
          className="grid min-h-0 flex-1 content-start gap-(--space-field) overflow-y-auto p-(--card-pad) md:grid-cols-2"
        >
          <DateField
            key={open ? (editing?.id ?? "new") : "closed"}
            label="Date"
            value={date}
            onChange={(value) => {
              setDate(value);
            }}
            onInvalidChange={setDateInvalid}
            inputRef={dateInputRef}
          />
          <PickerField
            label="Supplier"
            value={supplierId}
            options={supplierOptions}
            onChange={(id) => {
              setSupplierId(id);
              clearError("supplier");
            }}
            placeholder="Choose supplier"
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
            description="Own stock, or a party's yarn for job work."
            error={errors.owner}
          />
          <div className="flex flex-col gap-(--space-field) md:col-span-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold tracking-tight">
                Weights
              </span>
              <Select
                sheetTitle="Choose weight unit"
                items={UNIT_ITEMS}
                value={unit}
                onValueChange={(next) => {
                  if (next) switchUnit(next);
                }}
              >
                <SelectTrigger size="sm" aria-label={`Weight unit: ${unit}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end">
                  {UNITS.map((option) => (
                    <SelectItem key={option} value={option}>
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-1 gap-(--space-field) md:grid-cols-2">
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
                optional
                error={errors.gross}
              />
            </div>
          </div>
          <Field>
            <OptionalFieldLabel htmlFor="raw-lot-no" label="Lot no" />
            <Input
              id="raw-lot-no"
              value={lotNo}
              onChange={(e) => {
                setLotNo(e.target.value);
              }}
              maxLength={40}
              autoComplete="off"
              enterKeyHint="next"
            />
          </Field>
          <PickerField
            label="Denier"
            value={denier}
            options={qualityOptions}
            onChange={(value) => {
              setDenier(value);
            }}
            placeholder="Choose denier"
            addLabel="Add denier"
            onAdd={async (name) => (await addQuality(name)).name}
            optional
            clearLabel="No denier"
          />
          <Field>
            <OptionalFieldLabel
              htmlFor="raw-challan-no"
              label="Supplier challan no"
            />
            <Input
              id="raw-challan-no"
              value={challanNo}
              onChange={(e) => {
                setChallanNo(e.target.value);
              }}
              maxLength={60}
              autoComplete="off"
              enterKeyHint="done"
            />
            {dupDate && (
              <p role="status" className="text-xs text-warning">
                Already entered on {fmtDay(dupDate)}.
              </p>
            )}
          </Field>
        </form>
        <DialogFooter className="flex-row shrink-0 border-t border-border bg-card px-(--card-pad) pt-3 pb-[calc(12px+var(--safe-area-inset-bottom))]">
          {editing && (
            <LoadingButton
              variant="destructive"
              type="button"
              onClick={() => onDelete(editing)}
              loading={deleting}
              className="mr-auto touch-44"
            >
              Delete
            </LoadingButton>
          )}
          <Button
            variant="outline"
            type="button"
            onClick={() => handleOpenChange(false)}
            disabled={saving}
            className="hidden md:inline-flex"
          >
            Cancel
          </Button>
          <LoadingButton
            type="submit"
            form="raw-material-form"
            loading={saving}
            className="flex-1 md:flex-none"
          >
            {editing ? "Save changes" : "Add entry"}
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
