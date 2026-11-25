import { readReceiptSaveContext } from "@/lib/receipt-save-context";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { CircleAlert, Trash2 } from "lucide-react";
import { canWork, fmtDay, type RawEntry } from "@kataria-syntex/shared";
import {
  RawCreateSaveController,
  friendlyError,
  toastError,
  toastSuccess,
  useAuth,
  type RawCreateSaveState,
} from "@kataria-syntex/app-core";

import {
  checkChallan,
  updateRawEntry,
  type RawEntryInput,
} from "@/lib/business-api";
import { useMasters } from "@/store/masters";
import { LoadingButton } from "@/ui/components/loading-button";
import { WorkPage } from "@/ui/components/work-page";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { Button } from "@/ui/components/ui/button";
import { DateField, todayIso } from "@/ui/components/ui/date-field";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { Textarea } from "@/ui/components/ui/textarea";
import { WeightInput } from "@/ui/components/weight-input";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { cn } from "@/ui/lib/cn";
import type { WeightUnit } from "@/ui/lib/weight-scan";
import "@/ui/styles/job-work.css";

/**
 * The dedicated receipt work page (spec.md "Raw material"). Date defaults to
 * today and the owner to the active company. Sender and references stay
 * optional. Invalid weight combinations are blocked inline; a duplicate
 * sender challan only warns — the save goes through.
 */

const UNITS: WeightUnit[] = ["kg", "g"];

function isBlockingRejection(
  state: RawCreateSaveState,
): state is Extract<RawCreateSaveState, { status: "rejected" }> {
  return (
    state.status === "rejected" &&
    (state.reason === "conflict" || state.reason === "expired")
  );
}

/** Short, neutral status for an unresolved create. No failure claims. */
function recoveryText(state: RawCreateSaveState): string {
  if (state.status === "saving")
    return "Saving receipt. Keep this open until it finishes.";
  if (state.status === "checking") return "Checking save status.";
  if (state.status === "uncertain")
    return state.retryBlocked
      ? "Save not confirmed. This save can't be retried; check its status."
      : "Save not confirmed. Check its status before trying again.";
  if (isBlockingRejection(state))
    return "This save can't be retried. Check its status instead.";
  return "";
}

function trimNumber(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/** Parses a typed weight in the given unit; null when unusable. Rounds the
 *  kg result to 3 decimals — the stock unit's ceiling. */
function toKg(
  text: string,
  unit: WeightUnit,
  allowZero = false,
): number | null {
  const raw = text.trim();
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || (allowZero ? value < 0 : value <= 0))
    return null;
  const kg = unit === "g" ? value / 1000 : value;
  if (kg < (allowZero ? 0 : 0.001)) return null;
  const rounded = Math.round(kg * 1000) / 1000;
  if ((!allowZero && rounded < 0.001) || rounded > 100_000_000) return null;
  return rounded;
}

function toCount(text: string): number | null {
  const raw = text.trim();
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

function fromKg(value: number, unit: WeightUnit): string {
  return trimNumber(unit === "g" ? value * 1000 : value);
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

/** Shared weight field reused by the receipt form and receipt weight correction. */
export function ReceiptWeightField({
  label,
  value,
  onChange,
  unit,
  error,
  hint,
  emphasis = false,
  readOnly = false,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  unit: WeightUnit;
  error?: string;
  hint?: string;
  emphasis?: boolean;
  readOnly?: boolean;
}) {
  const fieldId = useId();
  const visibleHint = !error ? hint : undefined;
  return (
    <Field
      data-invalid={error ? true : undefined}
      className={emphasis ? "receipt-net-field" : undefined}
    >
      <FieldLabel htmlFor={fieldId}>{label}</FieldLabel>
      <WeightInput
        id={fieldId}
        label={label}
        unit={unit}
        showUnit
        value={value}
        readOnly={readOnly}
        onChange={onChange}
        aria-invalid={error ? true : undefined}
        aria-describedby={
          error
            ? `${fieldId}-error`
            : visibleHint
              ? `${fieldId}-hint`
              : undefined
        }
        className={cn(emphasis && "receipt-net-input")}
      />
      {visibleHint && (
        <FieldDescription id={`${fieldId}-hint`}>
          {visibleHint}
        </FieldDescription>
      )}
      {error && <FieldError id={`${fieldId}-error`}>{error}</FieldError>}
    </Field>
  );
}

function CountField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  error?: string;
}) {
  const fieldId = useId();
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={fieldId}>{label}</FieldLabel>
      <Input
        id={fieldId}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        inputMode="numeric"
        enterKeyHint="next"
        autoComplete="off"
        className="tabular-nums"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${fieldId}-error` : undefined}
      />
      {error && <FieldError id={`${fieldId}-error`}>{error}</FieldError>}
    </Field>
  );
}

function FormSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id}>
      <div className="form-section-heading">
        <h2 id={id} className="job-detail-title">
          {title}
        </h2>
      </div>
      {children}
    </section>
  );
}

type FormErrors = {
  owner?: string;
  net?: string;
  gross?: string;
  tare?: string;
  bags?: string;
  cones?: string;
};

export function RawMaterialFormPage({
  editing,
  onBack,
  onSaved,
  onDelete,
  deleting = false,
  onOpenStock,
}: {
  /** Null = add; an entry = edit that record. */
  editing: RawEntry | null;
  /** Pop this layer of the task stack; returns to the parent page. */
  onBack: () => void;
  /** Runs after a save lands, so the page refetches its list. */
  onSaved: () => void;
  /** Delete from the edit page; the parent owns the confirm and the call. */
  onDelete?: (entry: RawEntry) => void;
  /** The parent's delete is in flight; the Delete action shows its busy state. */
  deleting?: boolean;
  /** Opens the stock work page above this one; the draft stays mounted. */
  onOpenStock?: (entry: RawEntry) => void;
}) {
  const companies = useMasters((s) => s.companies);
  const parties = useMasters((s) => s.parties);
  const qualities = useMasters((s) => s.qualities);
  const activeCompanyId = useMasters((s) => s.activeCompanyId);
  const addParty = useMasters((s) => s.addParty);
  const addQuality = useMasters((s) => s.addQuality);

  const [date, setDate] = useState(() => editing?.date ?? todayIso());
  const [dateInvalid, setDateInvalid] = useState(false);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const [supplierId, setSupplierId] = useState<string | null>(
    editing?.supplierId ?? null,
  );
  const [ownerId, setOwnerId] = useState<string | null>(
    editing?.ownerId ?? activeCompanyId,
  );
  const [lotNo, setLotNo] = useState(editing?.lotNo ?? "");
  const [notes, setNotes] = useState(editing?.notes ?? "");
  const [unit, setUnit] = useState<WeightUnit>("kg");
  const [netText, setNetText] = useState(
    editing?.netKg != null ? trimNumber(editing.netKg) : "",
  );
  const [grossText, setGrossText] = useState(
    editing?.grossKg != null ? trimNumber(editing.grossKg) : "",
  );
  const [tareText, setTareText] = useState(
    editing?.tareKg != null ? trimNumber(editing.tareKg) : "",
  );
  const [bagsText, setBagsText] = useState(
    editing?.bags != null ? String(editing.bags) : "",
  );
  const [conesText, setConesText] = useState(
    editing?.cones != null ? String(editing.cones) : "",
  );
  const [denier, setDenier] = useState<string | null>(editing?.denier ?? null);
  const [challanNo, setChallanNo] = useState(editing?.challanNo ?? "");
  const [errors, setErrors] = useState<FormErrors>({});
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [dupDate, setDupDate] = useState<string | null>(null);
  const [createState, setCreateState] = useState<RawCreateSaveState>({
    status: "idle",
  });
  const controllerRef = useRef<RawCreateSaveController | null>(null);
  const createActionRef = useRef(false);
  const commitHandledRef = useRef(false);
  const sessionRef = useRef(0);
  const mountedRef = useRef(true);
  const contextKeyRef = useRef<string | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const wasLockedRef = useRef(false);

  const authStatus = useAuth((s) => s.status);
  const authUser = useAuth((s) => s.user);
  const canManage = canWork(authUser, "receipts.manage");
  const contextKey = [
    authStatus,
    authUser?.id ?? "",
    authUser?.role ?? "",
    authUser?.permissionVersion ?? 0,
    authUser?.workRole?.version ?? 0,
    activeCompanyId ?? "",
  ].join(":");

  const createBlocked =
    !editing &&
    (createState.status === "saving" ||
      createState.status === "checking" ||
      createState.status === "uncertain" ||
      createState.status === "committed" ||
      isBlockingRejection(createState));
  const createRecovery =
    !editing &&
    (createState.status === "saving" ||
      createState.status === "checking" ||
      createState.status === "uncertain" ||
      isBlockingRejection(createState));
  const formLocked = saving || deleting || createBlocked;
  const checkAvailable =
    createRecovery &&
    createState.status !== "saving" &&
    createState.status !== "checking";
  const retryAllowed =
    createState.status === "uncertain" && !createState.retryBlocked;

  usePendingSaveGuard(formLocked);

  const clearError = (...keys: (keyof FormErrors)[]) => {
    setErrors((prev) => {
      if (!keys.some((key) => prev[key] !== undefined)) return prev;
      const next = { ...prev };
      for (const key of keys) delete next[key];
      return next;
    });
  };

  useEffect(() => {
    controllerRef.current?.dispose();
    controllerRef.current = null;
    createActionRef.current = false;
    commitHandledRef.current = false;
    sessionRef.current += 1;
    wasLockedRef.current = false;
    setCreateState({ status: "idle" });
  }, []);

  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  useEffect(() => {
    if (contextKeyRef.current === null) {
      contextKeyRef.current = contextKey;
      return;
    }
    if (contextKeyRef.current === contextKey) return;
    contextKeyRef.current = contextKey;
    controllerRef.current?.dispose();
    controllerRef.current = null;
    createActionRef.current = false;
    commitHandledRef.current = false;
    sessionRef.current += 1;
    wasLockedRef.current = false;
    setCreateState({ status: "idle" });
    onBackRef.current();
  }, [contextKey]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionRef.current += 1;
      controllerRef.current?.dispose();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (createBlocked && !wasLockedRef.current)
      statusRef.current?.focus({ preventScroll: true });
    wasLockedRef.current = createBlocked;
  }, [createBlocked]);

  useEffect(() => {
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
  }, [challanNo, supplierId, activeCompanyId, editing?.id]);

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

  const qualityOptions = useMemo<PickerOption[]>(
    () =>
      qualities.map((quality) => ({ id: quality.name, name: quality.name })),
    [qualities],
  );

  const switchUnit = (next: WeightUnit) => {
    if (next === unit) return;
    setNetText(convertText(netText, unit, next));
    setGrossText(convertText(grossText, unit, next));
    setTareText(convertText(tareText, unit, next));
    setUnit(next);
    clearError("net", "gross", "tare");
  };

  const grossKg = toKg(grossText, unit);
  const tareKg = toKg(tareText, unit, true);
  const hasCalculatedNet =
    grossText.trim() !== "" &&
    tareText.trim() !== "" &&
    grossKg !== null &&
    tareKg !== null;
  const calculatedNetKg =
    hasCalculatedNet && grossKg !== null && tareKg !== null
      ? Math.round((grossKg - tareKg) * 1000) / 1000
      : null;
  const displayedNetText =
    calculatedNetKg === null ? netText : fromKg(calculatedNetKg, unit);

  const handleCreateState = (result: RawCreateSaveState) => {
    const state = controllerRef.current?.getState() ?? result;
    if (state.status === "committed") {
      if (commitHandledRef.current) return;
      commitHandledRef.current = true;
      setCreateState(state);
      toastSuccess("Entry saved.");
      onSaved();
      onBackRef.current();
      return;
    }
    if (state.status === "invalidated") {
      controllerRef.current = null;
      setCreateState({ status: "idle" });
      onBackRef.current();
      return;
    }
    if (state.status === "rejected") {
      if (state.reason === "conflict" || state.reason === "expired") {
        setCreateState(state);
        return;
      }
      controllerRef.current?.dispose();
      controllerRef.current = null;
      commitHandledRef.current = false;
      setCreateState({ status: "idle" });
      toastError("Could not save entry", state.error.message);
      return;
    }
    setCreateState(state);
  };

  const checkSave = async () => {
    const controller = controllerRef.current;
    if (!controller || createActionRef.current) return;
    if (createState.status === "saving" || createState.status === "checking")
      return;
    createActionRef.current = true;
    const session = sessionRef.current;
    setCreateState({ status: "checking" });
    try {
      const state = await controller.check();
      if (!mountedRef.current || session !== sessionRef.current) return;
      handleCreateState(state);
    } catch (err) {
      if (!mountedRef.current || session !== sessionRef.current) return;
      toastError("Could not check save status", friendlyError(err));
      setCreateState(controller.getState());
    } finally {
      createActionRef.current = false;
    }
  };

  const retrySave = async () => {
    const controller = controllerRef.current;
    if (!controller || createActionRef.current) return;
    if (createState.status !== "uncertain" || createState.retryBlocked) return;
    createActionRef.current = true;
    const session = sessionRef.current;
    setCreateState({ status: "saving" });
    try {
      const state = await controller.retry();
      if (!mountedRef.current || session !== sessionRef.current) return;
      handleCreateState(state);
    } catch (err) {
      if (!mountedRef.current || session !== sessionRef.current) return;
      toastError("Could not save entry", friendlyError(err));
      setCreateState(controller.getState());
    } finally {
      createActionRef.current = false;
    }
  };

  const submit = async () => {
    if (
      !canWork(useAuth.getState().user, "receipts.manage") ||
      savingRef.current ||
      deleting ||
      createBlocked ||
      createActionRef.current
    )
      return;
    if (!editing && !activeCompanyId) {
      toastError("Choose a company before saving.");
      return;
    }
    const nextErrors: FormErrors = {};
    if (!ownerId) nextErrors.owner = "Choose an owner.";
    const netRaw = netText.trim();
    const manualNetKg = netRaw ? toKg(netText, unit) : null;
    const netKg = calculatedNetKg ?? manualNetKg;
    if (netRaw && calculatedNetKg === null && manualNetKg === null) {
      nextErrors.net = "Enter a valid net weight.";
    } else if (netKg !== null && netKg < 0.001) {
      nextErrors.net = "Gross must be greater than tare.";
    }
    const grossRaw = grossText.trim();
    if (grossRaw && grossKg === null) {
      nextErrors.gross = "Enter a valid gross weight.";
    } else if (
      grossKg !== null &&
      tareText.trim() === "" &&
      netKg !== null &&
      grossKg < netKg
    ) {
      nextErrors.gross = "Gross can't be below net.";
    }
    const tareRaw = tareText.trim();
    if (tareRaw && tareKg === null)
      nextErrors.tare = "Enter a valid tare weight.";
    const receiptBags = toCount(bagsText);
    if (bagsText.trim() && receiptBags === null)
      nextErrors.bags = "Enter a valid non-negative whole number.";
    const receiptCones = toCount(conesText);
    if (conesText.trim() && receiptCones === null)
      nextErrors.cones = "Enter a valid non-negative whole number.";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0 || dateInvalid || !ownerId) return;

    const input: RawEntryInput = {
      date,
      supplierId,
      ownerId,
      lotNo: lotNo.trim() || null,
      netKg,
      grossKg,
      tareKg,
      bags: receiptBags,
      cones: receiptCones,
      notes: notes.trim() || null,
      denier: denier || null,
      challanNo: challanNo.trim() || null,
    };

    if (editing) {
      savingRef.current = true;
      setSaving(true);
      try {
        await updateRawEntry(editing.id, input);
        toastSuccess("Entry saved.");
        onSaved();
        onBackRef.current();
      } catch (err) {
        toastError("Could not save entry", friendlyError(err));
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
      return;
    }

    const controller =
      controllerRef.current ??
      new RawCreateSaveController({
        readCurrentContext: readReceiptSaveContext,
      });
    controllerRef.current = controller;
    createActionRef.current = true;
    const session = sessionRef.current;
    setCreateState({ status: "saving" });
    try {
      const state = await controller.submit(input);
      if (!mountedRef.current || session !== sessionRef.current) return;
      handleCreateState(state);
    } catch (err) {
      if (!mountedRef.current || session !== sessionRef.current) return;
      toastError("Could not save entry", friendlyError(err));
      controller.dispose();
      controllerRef.current = null;
      setCreateState({ status: "idle" });
    } finally {
      createActionRef.current = false;
    }
  };

  const requestBack = () => {
    if (formLocked || savingRef.current || createActionRef.current) return;
    onBackRef.current();
  };

  return (
    <WorkPage
      id="receipt"
      width="form"
      title={
        editing
          ? canManage
            ? "Edit receipt"
            : "Receipt details"
          : "New receipt"
      }
      description="Only date and owner are needed."
      onBack={requestBack}
      backDisabled={formLocked}
    >
      <form
        id="raw-material-form"
        onSubmit={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          void submit();
        }}
        noValidate
        className="work-page-form"
      >
        <fieldset
          disabled={formLocked || !canManage}
          data-save-locked={(formLocked && canManage) || undefined}
          className="work-page-form"
        >
          <FormSection id="raw-receipt-heading" title="Receipt details">
            <div className="receipt-details-grid">
              <DateField
                label="Date"
                value={date}
                onChange={(value) => {
                  setDate(value);
                }}
                onInvalidChange={setDateInvalid}
                inputRef={dateInputRef}
              />
              <PickerField
                label="Sender"
                value={supplierId}
                options={supplierOptions}
                onChange={(id) => {
                  setSupplierId(id);
                }}
                placeholder="Choose or type a sender"
                addLabel="Add sender"
                onAdd={
                  canWork(authUser, "masters.manage")
                    ? async (name) => (await addParty(name)).id
                    : undefined
                }
                optional
                clearLabel="No sender"
              />
              <PickerField
                label="Owner"
                value={ownerId}
                options={ownerOptions}
                onChange={(id) => {
                  setOwnerId(id);
                  clearError("owner");
                }}
                placeholder="Choose or search owners"
                error={errors.owner}
              />
            </div>
          </FormSection>

          <section
            aria-labelledby="raw-weight-heading"
            className="receipt-weights-plain"
          >
            <div className="receipt-weights-head">
              <h2 id="raw-weight-heading" className="job-detail-title">
                Weights
              </h2>
              <SlidingChoiceGroup
                role="group"
                aria-label="Weight unit"
                className="receipt-unit-switch"
              >
                {UNITS.map((option) => {
                  const active = unit === option;
                  return (
                    <Button
                      key={option}
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-pressed={active}
                      data-choice-item=""
                      onClick={() => switchUnit(option)}
                    >
                      <SlidingChoiceIndicator active={active} />
                      {option}
                    </Button>
                  );
                })}
              </SlidingChoiceGroup>
            </div>
            <ReceiptWeightField
              label="Net weight"
              value={displayedNetText}
              onChange={(value) => {
                setNetText(value);
                clearError("net", "gross");
              }}
              unit={unit}
              error={errors.net}
              hint={
                calculatedNetKg === null
                  ? "Leave blank if not weighed."
                  : "Calculated from gross minus tare."
              }
              emphasis
              readOnly={calculatedNetKg !== null}
            />
            <div className="receipt-gt-grid">
              <ReceiptWeightField
                label="Gross weight"
                value={grossText}
                onChange={(value) => {
                  setGrossText(value);
                  clearError("gross", "net");
                }}
                unit={unit}
                error={errors.gross}
              />
              <ReceiptWeightField
                label="Tare weight"
                value={tareText}
                onChange={(value) => {
                  setTareText(value);
                  clearError("tare", "net", "gross");
                }}
                unit={unit}
                error={errors.tare}
              />
            </div>
          </section>

          <FormSection id="raw-optional-heading" title="Details">
            <div className="receipt-reference-grid">
              <Field>
                <FieldLabel htmlFor="raw-lot-no">Lot no</FieldLabel>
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
                placeholder="Choose or type denier"
                addLabel="Add denier"
                onAdd={
                  canWork(authUser, "masters.manage")
                    ? async (name) => (await addQuality(name)).name
                    : undefined
                }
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
                    className="flex items-center gap-1.5 text-(length:--text-meta) text-warning"
                  >
                    <CircleAlert className="size-3.5 shrink-0" aria-hidden />
                    Already entered on {fmtDay(dupDate)}.
                  </p>
                )}
              </Field>
            </div>
            <Field className="mt-4">
              <FieldLabel htmlFor="raw-notes">
                Notes / other references
              </FieldLabel>
              <Textarea
                id="raw-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={1000}
                rows={3}
                autoComplete="off"
              />
            </Field>
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <CountField
                label="Bags"
                value={bagsText}
                onChange={(value) => {
                  setBagsText(value);
                  clearError("bags");
                }}
                error={errors.bags}
              />
              <CountField
                label="Cones"
                value={conesText}
                onChange={(value) => {
                  setConesText(value);
                  clearError("cones");
                }}
                error={errors.cones}
              />
            </div>
          </FormSection>
        </fieldset>
      </form>

      <div className="work-page-actions">
        {createRecovery && (
          <div className="receipt-recovery">
            <p
              ref={statusRef}
              role="status"
              aria-live="polite"
              aria-atomic="true"
              tabIndex={-1}
              className="receipt-recovery-status"
            >
              {recoveryText(createState)}
            </p>
            <div className="receipt-recovery-actions">
              <LoadingButton
                variant="outline"
                type="button"
                onClick={() => void checkSave()}
                loading={createState.status === "checking"}
                disabled={!checkAvailable}
              >
                Check save status
              </LoadingButton>
              {retryAllowed && (
                <Button
                  variant="outline"
                  type="button"
                  onClick={() => void retrySave()}
                >
                  Retry original save
                </Button>
              )}
            </div>
          </div>
        )}
        {editing && onDelete && canManage && (
          <LoadingButton
            variant="destructive"
            type="button"
            onClick={() => onDelete(editing)}
            loading={deleting}
            disabled={formLocked}
            className="mr-auto"
            aria-label="Delete entry"
            title="Delete entry"
          >
            <Trash2 className="size-4" aria-hidden />
            <span>Delete</span>
          </LoadingButton>
        )}
        {editing && onOpenStock && (
          <Button
            type="button"
            variant="outline"
            disabled={formLocked}
            onClick={() => onOpenStock(editing)}
          >
            Stock
          </Button>
        )}
        {canManage && !createRecovery && createState.status !== "committed" && (
          <LoadingButton
            type="submit"
            form="raw-material-form"
            loading={saving}
            disabled={deleting}
          >
            {editing ? "Save changes" : "Add entry"}
          </LoadingButton>
        )}
      </div>
    </WorkPage>
  );
}
