import { readReceiptSaveContext } from "@/lib/receipt-save-context";
import { qualityPickerOptions } from "@/lib/master-options";
import { memo, useEffect, useId, useMemo, useRef, useState } from "react";

import { TriangleAlert, Trash } from "lucide-react";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import type { RawEntry, RawEntryKind } from "@kataria-syntex/shared/business";
import {
  isTooPreciseWeight,
  weightPrecisionError,
} from "@kataria-syntex/shared/grams";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  RawCreateSaveController,
  type RawCreateSaveState,
} from "@kataria-syntex/app-core/raw-create-save";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError, toastSuccess } from "@kataria-syntex/app-core/toast";

import {
  checkChallan,
  updateRawEntry,
  type RawEntryInput,
} from "@/lib/business-api";
import { useMasters } from "@/store/masters";
import { DisclosureGroup, DisclosureRow } from "@/ui/components/disclosure-row";
import { LoadingButton } from "@/ui/components/loading-button";
import { nearestScrollContainer, WorkPage } from "@/ui/components/work-page";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { Button } from "@/ui/components/ui/button";
import { Checkbox } from "@/ui/components/ui/checkbox";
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
import { focusFirstInvalid } from "@/ui/components/ui/row-sheet";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { cn } from "@/ui/lib/cn";
import {
  convertWeightText,
  readFormWeightUnit,
  rememberFormWeightUnit,
} from "@/ui/lib/form-weight-unit";
import {
  readRawReceiptPicks,
  rememberRawReceiptPicks,
} from "@/ui/lib/raw-receipt-picks";
import type { WeightUnit } from "@/ui/lib/weight-scan";
import "@/ui/styles/job-work.css";
import { fmtInt } from "@kataria-syntex/shared/format";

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

/** Parses a typed weight in the given unit; null when unusable. The kg
 *  result keeps at most 3 decimals, the stock unit's ceiling. */
function toKg(
  text: string,
  unit: WeightUnit,
  allowZero = false,
): number | null {
  const raw = text.trim();
  if (!raw || isTooPreciseWeight(raw, unit)) return null;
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
  disabled = false,
  dataReceiptNet = false,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  unit: WeightUnit;
  error?: string;
  hint?: string;
  emphasis?: boolean;
  readOnly?: boolean;
  disabled?: boolean;
  dataReceiptNet?: boolean;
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
        // A calculated weight reads as a result, not an editable field.
        data-readonly={readOnly ? "" : undefined}
        disabled={disabled}
        onChange={onChange}
        data-receipt-net={dataReceiptNet ? "true" : undefined}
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

type FormErrors = {
  owner?: string;
  net?: string;
  gross?: string;
  tare?: string;
  bags?: string;
  eachBagKg?: string;
  cones?: string;
  boxes?: string;
};

type SaveMode = "close" | "addAnother";

function buildReceiptSnapshot(values: {
  date: string;
  supplierId: string | null;
  ownerId: string | null;
  lotNo: string;
  notes: string;
  netText: string;
  grossText: string;
  tareText: string;
  bagsText: string;
  eachBagText: string;
  conesText: string;
  boxesText: string;
  denier: string | null;
  doNo: string;
  challanNo: string;
  invoiceNo: string;
  creditNoteWithStock: boolean;
}) {
  // The kg/g switch is a display choice, not saved data: switching units on
  // blank weights leaves the saved record identical, so it stays out.
  return [
    values.date,
    values.supplierId,
    values.ownerId,
    values.lotNo,
    values.notes,
    values.netText,
    values.grossText,
    values.tareText,
    values.bagsText,
    values.eachBagText,
    values.conesText,
    values.boxesText,
    values.denier,
    values.doNo,
    values.challanNo,
    values.invoiceNo,
    values.creditNoteWithStock,
  ];
}

/**
 * Memoized because the layer stack re-renders on its own: a deferred route
 * update, a sibling layer or a toast redraws the page around an open form, and
 * the form's fifteen field primitives are the most expensive subtree here.
 */
export const RawMaterialFormPage = memo(function RawMaterialFormPage({
  editing,
  initialKind = "receipt",
  onBack,
  onSaved,
  onDelete,
  deleting = false,
  onOpenStock,
}: {
  /** Null = add; an entry = edit that record. */
  editing: RawEntry | null;
  /** Receipt or explicit opening stock when creating a new entry. */
  initialKind?: RawEntryKind;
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
  const entryKind: RawEntryKind = editing?.entryKind ?? initialKind;
  const isOpeningStock = entryKind === "opening_stock";
  const companies = useMasters((s) => s.companies);
  const parties = useMasters((s) => s.parties);
  const qualities = useMasters((s) => s.qualities);
  const activeCompanyId = useMasters((s) => s.activeCompanyId);
  const addParty = useMasters((s) => s.addParty);
  const addQuality = useMasters((s) => s.addQuality);
  const formId = useId();

  const [rememberedSenderId, setRememberedSenderId] = useState<string | null>(
    () =>
      editing ? null : (readRawReceiptPicks(activeCompanyId)?.senderId ?? null),
  );
  const [date, setDate] = useState(() => editing?.date ?? todayIso());
  const [dateInvalid, setDateInvalid] = useState(false);
  const [supplierId, setSupplierId] = useState<string | null>(
    isOpeningStock ? null : (editing?.supplierId ?? null),
  );
  const [ownerId, setOwnerId] = useState<string | null>(
    editing?.ownerId ?? activeCompanyId,
  );
  const [lotNo, setLotNo] = useState(editing?.lotNo ?? "");
  const [notes, setNotes] = useState(editing?.notes ?? "");
  const [unit, setUnit] = useState<WeightUnit>(() =>
    editing ? "kg" : readFormWeightUnit(activeCompanyId, "receipt"),
  );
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
  const [eachBagText, setEachBagText] = useState(
    editing?.eachBagKg != null ? trimNumber(editing.eachBagKg) : "",
  );
  const [conesText, setConesText] = useState(
    editing?.cones != null ? String(editing.cones) : "",
  );
  const [boxesText, setBoxesText] = useState(
    editing?.boxes != null ? String(editing.boxes) : "",
  );
  const [denier, setDenier] = useState<string | null>(editing?.denier ?? null);
  const [doNo, setDoNo] = useState(editing?.doNo ?? "");
  const [challanNo, setChallanNo] = useState(editing?.challanNo ?? "");
  const [invoiceNo, setInvoiceNo] = useState(editing?.invoiceNo ?? "");
  const [creditNoteWithStock, setCreditNoteWithStock] = useState(
    editing?.creditNoteWithStock ?? false,
  );
  const [detailsReset, setDetailsReset] = useState(0);
  const [resetFocusTick, setResetFocusTick] = useState(0);
  const [errors, setErrors] = useState<FormErrors>({});
  const [saving, setSaving] = useState(false);
  const [saveMode, setSaveMode] = useState<SaveMode>("close");
  const savingRef = useRef(false);
  const saveIntentRef = useRef<SaveMode>("close");
  const pendingFocusRef = useRef<string | null>(null);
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
  const formRef = useRef<HTMLFormElement>(null);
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
  const fieldsDisabled = formLocked || !canManage;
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
    setCreateState((current) =>
      current.status === "idle" ? current : { status: "idle" },
    );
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
    saveIntentRef.current = "close";
    setSaveMode("close");
    sessionRef.current += 1;
    wasLockedRef.current = false;
    setCreateState((current) =>
      current.status === "idle" ? current : { status: "idle" },
    );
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
    if (resetFocusTick === 0) return;
    const selector = pendingFocusRef.current;
    pendingFocusRef.current = null;
    if (!selector) return;
    const form = formRef.current;
    if (!form) return;
    nearestScrollContainer(form)?.scrollTo({ top: 0, behavior: "instant" });
    form.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  }, [resetFocusTick]);

  useEffect(() => {
    if (createBlocked && !wasLockedRef.current)
      statusRef.current?.focus({ preventScroll: true });
    wasLockedRef.current = createBlocked;
  }, [createBlocked]);

  useEffect(() => {
    setDupDate(null);
    const challan = challanNo.trim();
    if (!challan || !supplierId || !activeCompanyId) return;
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

  const supplierOptions = useMemo<PickerOption[]>(() => {
    const options = parties.map(({ id, name, tags }) => ({ id, name, tags }));
    const recent = options.find((option) => option.id === rememberedSenderId);
    return recent
      ? [recent, ...options.filter((option) => option !== recent)]
      : options;
  }, [parties, rememberedSenderId]);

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
    () => qualityPickerOptions(qualities),
    [qualities],
  );

  const switchUnit = (next: WeightUnit) => {
    if (next === unit) return;
    setNetText(convertWeightText(netText, unit, next));
    setGrossText(convertWeightText(grossText, unit, next));
    setTareText(convertWeightText(tareText, unit, next));
    setEachBagText(convertWeightText(eachBagText, unit, next));
    setUnit(next);
    clearError("net", "gross", "tare", "eachBagKg");
  };

  const grossKg = toKg(grossText, unit);
  const tareKg = toKg(tareText, unit, true);
  const eachBagKg = toKg(eachBagText, unit);
  const parsedBags = toCount(bagsText);
  const derivedBagsTotalKg =
    parsedBags !== null && parsedBags > 0 && eachBagKg !== null
      ? Math.round(parsedBags * Math.round(eachBagKg * 1000)) / 1000
      : null;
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

  const syncBagWeightToNet = (
    nextBagsText: string,
    nextEachBagText: string,
  ) => {
    if (calculatedNetKg !== null) return;
    const countValue = toCount(nextBagsText);
    const bagKg = toKg(nextEachBagText, unit);
    if (countValue !== null && countValue > 0 && bagKg !== null) {
      const totalKg = Math.round(countValue * Math.round(bagKg * 1000)) / 1000;
      if (totalKg >= 0.001 && totalKg <= 100_000_000) {
        setNetText(fromKg(totalKg, unit));
        clearError("net");
      }
    }
  };

  const handleCreateState = (result: RawCreateSaveState) => {
    const state = controllerRef.current?.getState() ?? result;
    if (state.status === "committed") {
      if (commitHandledRef.current) return;
      commitHandledRef.current = true;
      if (activeCompanyId && state.entry.entryKind === "receipt") {
        rememberRawReceiptPicks(activeCompanyId, {
          senderId: state.entry.supplierId,
        });
        setRememberedSenderId(state.entry.supplierId);
        rememberFormWeightUnit(activeCompanyId, "receipt", unit);
      }
      toastSuccess("Entry saved");
      onSaved();
      if (saveIntentRef.current === "addAnother") {
        // Dispose the committed controller so the next entry starts with a
        // fresh save reference and operation id while keeping date and sender.
        controllerRef.current?.dispose();
        controllerRef.current = null;
        commitHandledRef.current = false;
        createActionRef.current = false;
        wasLockedRef.current = false;
        sessionRef.current += 1;
        saveIntentRef.current = "close";
        setSaveMode("close");
        setCreateState({ status: "idle" });
        const nextSupplierId = isOpeningStock ? null : supplierId;
        const nextOwnerId = activeCompanyId;
        setDateInvalid(false);
        setOwnerId(nextOwnerId);
        setLotNo("");
        setNotes("");
        setNetText("");
        setGrossText("");
        setTareText("");
        setBagsText("");
        setEachBagText("");
        setConesText("");
        setBoxesText("");
        setDenier(null);
        setDoNo("");
        setChallanNo("");
        setInvoiceNo("");
        setCreditNoteWithStock(false);
        setDupDate(null);
        setErrors({});
        setDetailsReset((current) => current + 1);
        setBaseline(
          buildReceiptSnapshot({
            date,
            supplierId: nextSupplierId,
            ownerId: nextOwnerId,
            lotNo: "",
            notes: "",
            netText: "",
            grossText: "",
            tareText: "",
            bagsText: "",
            eachBagText: "",
            conesText: "",
            boxesText: "",
            denier: null,
            doNo: "",
            challanNo: "",
            invoiceNo: "",
            creditNoteWithStock: false,
          }),
        );
        pendingFocusRef.current =
          !isOpeningStock && !nextSupplierId
            ? '[aria-label="Sender"]'
            : '[data-receipt-net="true"]';
        setResetFocusTick((current) => current + 1);
        return;
      }
      setCreateState(state);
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

  const submit = async (mode: SaveMode = "close") => {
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
      nextErrors.net = isTooPreciseWeight(netText, unit)
        ? weightPrecisionError(unit)
        : "Enter a valid net weight.";
    } else if (netKg !== null && netKg < 0.001) {
      // Net comes from gross minus tare, so the fix is one of those two.
      nextErrors.gross = "Net weight must be above zero. Check gross and tare.";
    }
    const grossRaw = grossText.trim();
    if (grossRaw && grossKg === null) {
      nextErrors.gross = isTooPreciseWeight(grossText, unit)
        ? weightPrecisionError(unit)
        : "Enter a valid gross weight.";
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
      nextErrors.tare = isTooPreciseWeight(tareText, unit)
        ? weightPrecisionError(unit)
        : "Enter a valid tare weight.";
    const receiptBags = toCount(bagsText);
    if (bagsText.trim() && receiptBags === null)
      nextErrors.bags = "Enter a valid non-negative whole number.";
    const eachBagRaw = eachBagText.trim();
    if (eachBagRaw && eachBagKg === null) {
      nextErrors.eachBagKg = isTooPreciseWeight(eachBagText, unit)
        ? weightPrecisionError(unit)
        : "Enter a valid each-bag weight.";
    } else if (
      eachBagKg !== null &&
      (receiptBags === null || receiptBags < 1)
    ) {
      nextErrors.eachBagKg =
        "Enter at least 1 bag when setting each-bag weight.";
    } else if (
      derivedBagsTotalKg !== null &&
      derivedBagsTotalKg > 100_000_000
    ) {
      nextErrors.eachBagKg = "Total bag weight exceeds 100,000,000 kg.";
    }
    const receiptCones = toCount(conesText);
    if (conesText.trim() && receiptCones === null)
      nextErrors.cones = "Enter a valid non-negative whole number.";
    const receiptBoxes = toCount(boxesText);
    if (boxesText.trim() && receiptBoxes === null)
      nextErrors.boxes = "Enter a valid non-negative whole number.";
    if (
      nextErrors.bags ||
      nextErrors.eachBagKg ||
      nextErrors.cones ||
      nextErrors.boxes
    )
      setDetailsReset((current) => current + 1);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0 || dateInvalid || !ownerId) {
      // The errors render in the next frame; reveal and focus the first one.
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }

    const input: RawEntryInput = {
      entryKind,
      date,
      supplierId: isOpeningStock ? null : supplierId,
      ownerId,
      lotNo: lotNo.trim() || null,
      netKg,
      grossKg,
      tareKg,
      bags: receiptBags,
      eachBagKg,
      cones: receiptCones,
      boxes: receiptBoxes,
      notes: notes.trim() || null,
      denier: denier || null,
      doNo: isOpeningStock ? null : doNo.trim() || null,
      challanNo: isOpeningStock ? null : challanNo.trim() || null,
      invoiceNo: isOpeningStock ? null : invoiceNo.trim() || null,
      creditNoteWithStock: isOpeningStock ? false : creditNoteWithStock,
    };

    if (editing) {
      saveIntentRef.current = "close";
      setSaveMode("close");
      savingRef.current = true;
      setSaving(true);
      try {
        await updateRawEntry(editing.id, input);
        toastSuccess("Entry saved");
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

    saveIntentRef.current = mode;
    setSaveMode(mode);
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
      saveIntentRef.current = "close";
      setSaveMode("close");
      setCreateState({ status: "idle" });
    } finally {
      createActionRef.current = false;
    }
  };

  const snapshot = useMemo(
    () =>
      buildReceiptSnapshot({
        date,
        supplierId,
        ownerId,
        lotNo,
        notes,
        netText,
        grossText,
        tareText,
        bagsText,
        eachBagText,
        conesText,
        boxesText,
        denier,
        doNo,
        challanNo,
        invoiceNo,
        creditNoteWithStock,
      }),
    [
      date,
      supplierId,
      ownerId,
      lotNo,
      notes,
      netText,
      grossText,
      tareText,
      bagsText,
      eachBagText,
      conesText,
      boxesText,
      denier,
      doNo,
      challanNo,
      invoiceNo,
      creditNoteWithStock,
    ],
  );
  const [baseline, setBaseline] = useState(snapshot);
  const { requestBack: confirmBack, dialog } = useDiscardGuard(
    canManage && isSnapshotDirty(baseline, snapshot),
    onBack,
  );
  const requestBack = () => {
    if (formLocked || savingRef.current || createActionRef.current) return;
    confirmBack();
  };
  useEnterToNext(formRef);

  return (
    <WorkPage
      id="receipt"
      width="form"
      title={
        editing
          ? canManage
            ? isOpeningStock
              ? "Edit opening stock"
              : "Edit receipt"
            : isOpeningStock
              ? "Opening stock details"
              : "Receipt details"
          : isOpeningStock
            ? "Opening stock"
            : "New receipt"
      }
      description={
        isOpeningStock
          ? "Existing yarn on hand at start, kept separate from supplier receipts."
          : undefined
      }
      onBack={requestBack}
      backDisabled={formLocked}
    >
      {dialog}
      <form
        id={formId}
        ref={formRef}
        onSubmit={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          void submit();
        }}
        noValidate
        className="work-page-form"
      >
        <fieldset
          disabled={fieldsDisabled}
          data-save-locked={(formLocked && canManage) || undefined}
          className="work-page-form"
        >
          <div
            className={cn(
              "receipt-details-grid",
              isOpeningStock && "receipt-details-grid-opening",
            )}
          >
            <DateField
              label="Date"
              value={date}
              onChange={(value) => {
                setDate(value);
              }}
              onInvalidChange={setDateInvalid}
              required
            />
            {!isOpeningStock && (
              <PickerField
                label="Sender"
                value={supplierId}
                options={supplierOptions}
                onChange={(id) => {
                  setSupplierId(id);
                }}
                placeholder="Choose sender"
                addLabel="Add sender"
                onAdd={
                  canWork(authUser, "masters.manage")
                    ? async (name) => (await addParty(name)).id
                    : undefined
                }
                optional
                clearLabel="No sender"
              />
            )}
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
              required
            />
          </div>

          <section
            aria-labelledby={`${formId}-weights`}
            className="receipt-weights-plain"
          >
            <div className="receipt-weights-head">
              <h2 id={`${formId}-weights`} className="job-detail-title">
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
              dataReceiptNet
              readOnly={calculatedNetKg !== null}
              disabled={fieldsDisabled}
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
                disabled={fieldsDisabled}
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
                disabled={fieldsDisabled}
              />
            </div>
          </section>
        </fieldset>

        <DisclosureGroup>
          <DisclosureRow
            key={detailsReset}
            summary="More details"
            defaultOpen={Boolean(
              lotNo ||
              denier ||
              doNo ||
              challanNo ||
              invoiceNo ||
              notes ||
              bagsText ||
              eachBagText ||
              conesText ||
              boxesText ||
              creditNoteWithStock,
            )}
            openWhen={Boolean(
              errors.bags || errors.eachBagKg || errors.cones || errors.boxes,
            )}
          >
            <fieldset
              disabled={fieldsDisabled}
              data-save-locked={(formLocked && canManage) || undefined}
              className="work-page-form"
            >
              <div className="grid gap-(--space-grid) md:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor={`${formId}-lot`}>Lot number</FieldLabel>
                  <Input
                    id={`${formId}-lot`}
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
                  label="Denier / quality"
                  value={denier}
                  options={qualityOptions}
                  onChange={(value) => {
                    setDenier(value);
                  }}
                  placeholder="Choose denier"
                  addLabel="Add denier"
                  onAdd={
                    canWork(authUser, "masters.manage")
                      ? async (name) => (await addQuality(name)).name
                      : undefined
                  }
                  optional
                  clearLabel="No denier"
                />
              </div>
              {!isOpeningStock && (
                <div className="receipt-reference-grid">
                  <Field>
                    <FieldLabel htmlFor={`${formId}-do`}>DO no</FieldLabel>
                    <Input
                      id={`${formId}-do`}
                      value={doNo}
                      onChange={(e) => {
                        setDoNo(e.target.value);
                      }}
                      maxLength={60}
                      autoComplete="off"
                      enterKeyHint="next"
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${formId}-challan`}>
                      Godown challan no
                    </FieldLabel>
                    <Input
                      id={`${formId}-challan`}
                      value={challanNo}
                      onChange={(e) => {
                        setChallanNo(e.target.value);
                      }}
                      maxLength={60}
                      autoComplete="off"
                      enterKeyHint="next"
                    />
                    {dupDate && (
                      <p
                        role="status"
                        className="flex items-center gap-1.5 text-(length:--text-meta) text-warning"
                      >
                        <TriangleAlert
                          className="size-3.5 shrink-0"
                          aria-hidden
                        />
                        Already entered on {fmtDay(dupDate)}.
                      </p>
                    )}
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${formId}-invoice`}>
                      Supplier invoice no
                    </FieldLabel>
                    <Input
                      id={`${formId}-invoice`}
                      value={invoiceNo}
                      onChange={(e) => {
                        setInvoiceNo(e.target.value);
                      }}
                      maxLength={60}
                      autoComplete="off"
                      enterKeyHint="next"
                    />
                  </Field>
                </div>
              )}
              <div className="grid gap-(--space-grid) md:grid-cols-2">
                <CountField
                  label="Bags"
                  value={bagsText}
                  onChange={(value) => {
                    setBagsText(value);
                    clearError("bags", "eachBagKg");
                    syncBagWeightToNet(value, eachBagText);
                  }}
                  error={errors.bags}
                />
                <ReceiptWeightField
                  label="Each bag weight"
                  value={eachBagText}
                  onChange={(value) => {
                    setEachBagText(value);
                    clearError("eachBagKg");
                    syncBagWeightToNet(bagsText, value);
                  }}
                  unit={unit}
                  error={errors.eachBagKg}
                  hint={
                    derivedBagsTotalKg !== null
                      ? `${fmtInt(parsedBags ?? 0)} × ${fmtKg(eachBagKg ?? 0)} kg = ${fmtKg(derivedBagsTotalKg)} kg (fills Net weight)`
                      : "Fills Net weight from bags × each bag."
                  }
                  disabled={fieldsDisabled}
                />
              </div>
              <div className="grid gap-(--space-grid) md:grid-cols-2">
                <CountField
                  label="Cones"
                  value={conesText}
                  onChange={(value) => {
                    setConesText(value);
                    clearError("cones");
                  }}
                  error={errors.cones}
                />
                <CountField
                  label="Boxes"
                  value={boxesText}
                  onChange={(value) => {
                    setBoxesText(value);
                    clearError("boxes");
                  }}
                  error={errors.boxes}
                />
              </div>
              <Field>
                <FieldLabel htmlFor={`${formId}-notes`}>Notes</FieldLabel>
                <Textarea
                  id={`${formId}-notes`}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={1000}
                  rows={3}
                  autoComplete="off"
                />
              </Field>
              {!isOpeningStock && (
                <label className="job-check">
                  <Checkbox
                    checked={creditNoteWithStock}
                    onChange={(event) =>
                      setCreditNoteWithStock(event.target.checked)
                    }
                  />
                  Credit note with stock (sales return)
                </label>
              )}
            </fieldset>
          </DisclosureRow>
        </DisclosureGroup>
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
            variant="destructive-outline"
            type="button"
            onClick={() => onDelete(editing)}
            loading={deleting}
            disabled={formLocked}
            className="md:mr-auto"
            aria-label="Delete entry"
            title="Delete entry"
          >
            <Trash aria-hidden />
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
          <>
            {!editing && (
              <LoadingButton
                type="button"
                variant="outline"
                loading={saving && saveMode === "addAnother"}
                disabled={deleting || formLocked}
                onClick={() => void submit("addAnother")}
              >
                Save &amp; add another
              </LoadingButton>
            )}
            <LoadingButton
              type="submit"
              form={formId}
              loading={saving && saveMode === "close"}
              disabled={deleting || formLocked}
            >
              {editing
                ? "Save changes"
                : isOpeningStock
                  ? "Save opening stock"
                  : "Save receipt"}
            </LoadingButton>
          </>
        )}
      </div>
    </WorkPage>
  );
});
