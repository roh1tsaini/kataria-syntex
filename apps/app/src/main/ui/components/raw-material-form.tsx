import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { CircleAlert, Trash2 } from "lucide-react";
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
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/ui/components/ui/field";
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
import { cn } from "@/ui/lib/cn";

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
  hint,
  emphasis = false,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  unit: WeightUnit;
  optional?: boolean;
  error?: string;
  hint?: string;
  emphasis?: boolean;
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
          className={cn(
            "h-full tabular-nums",
            emphasis && "text-base font-semibold",
          )}
        />
        <InputGroupAddon align="inline-end" className="text-xs">
          {unit}
        </InputGroupAddon>
      </InputGroup>
      {hint && <FieldDescription>{hint}</FieldDescription>}
      {error && <FieldError>{error}</FieldError>}
    </Field>
  );
}

function FormSection({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id}>
      <div className="form-section-heading">
        <h2 id={id} className="form-section-title">
          {title}
        </h2>
        <p className="form-section-description">{description}</p>
      </div>
      {children}
    </section>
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
  onDelete?: (entry: RawEntry) => void;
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
  const titleRef = useRef<HTMLHeadingElement>(null);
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
    if (!next && (savingRef.current || deleting)) return;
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
    setDupDate(null);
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
    if (savingRef.current || deleting) return;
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
        initialFocus={titleRef}
        className="gap-0 overflow-hidden p-0"
      >
        <DialogIconButton className="top-[calc(var(--safe-area-inset-top)+0.75rem)] right-4 md:top-5 md:right-5" />
        <DialogHeader className="shrink-0 border-b border-border px-4 pt-[calc(1rem+var(--safe-area-inset-top))] pr-16 pb-3.5 md:px-5 md:pt-5 md:pb-4">
          <DialogTitle ref={titleRef} tabIndex={-1} className="outline-none">
            {editing ? "Edit receipt" : "New receipt"}
          </DialogTitle>
          <DialogDescription>
            {editing
              ? "Changes are saved as a new version in this entry's history."
              : "Record yarn received from a supplier."}
          </DialogDescription>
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
          className="min-h-0 flex-1 overflow-y-auto"
        >
          <fieldset
            disabled={saving || deleting}
            className="receipt-form-content"
          >
            <FormSection
              id="raw-receipt-heading"
              title="Receipt"
              description="When the yarn arrived and who sent it."
            >
              <div className="grid gap-4 md:grid-cols-2 md:gap-3">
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
                <div className="md:col-span-2">
                  <PickerField
                    label="Owner"
                    value={ownerId}
                    options={ownerOptions}
                    onChange={(id) => {
                      setOwnerId(id);
                      clearError("owner");
                    }}
                    placeholder="Choose owner"
                    error={errors.owner}
                  />
                </div>
              </div>
            </FormSection>

            <section
              aria-labelledby="raw-weight-heading"
              className="receipt-weights"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 id="raw-weight-heading" className="form-section-title">
                    Weights
                  </h2>
                  <p className="form-section-description">
                    Net weight enters stock. Gross is optional.
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="text-xs text-muted-foreground">Unit</span>
                  <Select
                    sheetTitle="Choose weight unit"
                    items={UNIT_ITEMS}
                    value={unit}
                    onValueChange={(next) => {
                      if (next) switchUnit(next);
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label={`Weight unit: ${unit}`}
                      className="w-16"
                    >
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
              </div>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <WeightField
                  label="Net weight"
                  value={netText}
                  onChange={(value) => {
                    setNetText(value);
                    clearError("net");
                  }}
                  unit={unit}
                  error={errors.net}
                  emphasis
                />
                <WeightField
                  label="Gross weight"
                  value={grossText}
                  onChange={(value) => {
                    setGrossText(value);
                    clearError("gross");
                  }}
                  unit={unit}
                  optional
                  error={errors.gross}
                  hint="Cannot be below net."
                />
              </div>
            </section>

            <FormSection
              id="raw-optional-heading"
              title="Optional details"
              description="Lot, denier and the supplier's challan number."
            >
              <div className="grid gap-4 md:grid-cols-2 md:gap-3">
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
                    <p
                      role="status"
                      className="flex items-center gap-1.5 text-xs text-warning"
                    >
                      <CircleAlert className="size-3.5 shrink-0" aria-hidden />
                      Already entered on {fmtDay(dupDate)}.
                    </p>
                  )}
                </Field>
              </div>
            </FormSection>
          </fieldset>
        </form>

        <DialogFooter
          presentation="form"
          className="border-t border-border bg-card px-4 pt-3 pb-[calc(0.75rem+var(--safe-area-inset-bottom))] md:px-5"
        >
          {editing && onDelete && (
            <LoadingButton
              variant="destructive"
              type="button"
              onClick={() => onDelete(editing)}
              loading={deleting}
              disabled={saving}
              className="receipt-delete mr-auto touch-44"
              aria-label="Delete entry"
              title="Delete entry"
            >
              {!deleting && <Trash2 className="size-4" aria-hidden />}
              <span className="max-md:sr-only">Delete</span>
            </LoadingButton>
          )}
          <Button
            variant="outline"
            type="button"
            onClick={() => handleOpenChange(false)}
            disabled={saving || deleting}
          >
            Cancel
          </Button>
          <LoadingButton
            type="submit"
            form="raw-material-form"
            loading={saving}
            disabled={deleting}
            className="flex-1 md:flex-none"
          >
            {editing ? "Save changes" : "Add entry"}
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
