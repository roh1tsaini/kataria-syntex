import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import { reducedMotionList } from "@/ui/lib/motion";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  lazy,
  Suspense,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  Building2,
  FileQuestionMark,
  RotateCcwClock,
  Palette,
  PencilLine,
  Plus,
  Trash,
  Truck,
} from "lucide-react";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import {
  colourProgramCreateSchema,
  colourProgramDeliveryCreateSchema,
  colourProgramUpdateSchema,
  computeColourProgramPendingKg,
  type ColourProgramCreateInput,
  type ColourProgramDeliveryCreateInput,
  type ColourProgramEntry,
  type ColourProgramListResponse,
  type ColourProgramQuery,
  type ColourProgramUpdateInput,
} from "@kataria-syntex/shared/colour-program";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import { IN_HOUSE_PARTY_ID } from "@kataria-syntex/shared/master-kinds";
import { roundJobKg } from "@kataria-syntex/shared/job-work-core";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { randomId } from "@kataria-syntex/app-core/id";
import type { RawCreateSaveContext } from "@kataria-syntex/app-core/raw-create-save";
import type { RegisterSort } from "@kataria-syntex/app-core/registers";
import { isUncertainSaveError } from "@kataria-syntex/app-core/save-outcome-save";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastSuccess } from "@kataria-syntex/app-core/toast";
import { toast } from "@/ui/components/toast";
import {
  createColourProgramEntry,
  deleteColourProgramEntry,
  fetchColourProgramEntry,
  recordColourProgramDelivery,
  updateColourProgramEntry,
} from "@/lib/business-api";
import {
  colourProgramEntryQuery,
  colourProgramListQuery,
} from "@/lib/job-sends-queries";
import { masterListQuery } from "@/lib/masters-api";
import { qualityPickerOptions } from "@/lib/master-options";
import {
  appQueryClient,
  registerAccountKey,
  registerScopeKey,
} from "@/lib/query";
import { readWorkerSaveContext } from "@/lib/worker-save-context";
import { useMasters } from "@/store/masters";
import { JobWorkTabs } from "@/ui/components/job-work-tabs";
import { LoadingButton } from "@/ui/components/loading-button";
import { MetricStrip } from "@/ui/components/metric-strip";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import {
  RegisterActions,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
  RegisterTable,
  type RegisterAction,
} from "@/ui/components/register-card";
import {
  RegisterFilterField,
  RegisterNoMatches,
  RegisterToolbar,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  SortableHeading,
  TABLE_ROW_ESTIMATE,
  useRegisterReveal,
  useRegisterRevealEnd,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { RegisterRowsSkeleton } from "@/ui/components/register-loading";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { ColourProgramFields } from "@/ui/components/colour-program-fields";
import { KgValue, MutedValue } from "@/ui/components/detail-values";
import { MoreMenu, type MoreMenuItem } from "@/ui/components/more-menu";
import { DisclosureRow } from "@/ui/components/disclosure-row";
import { WorkLayerSkeleton } from "@/ui/components/work-layer-skeleton";
import { WorkPage } from "@/ui/components/work-page";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import { DateField, todayIso } from "@/ui/components/ui/date-field";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import { Field, FieldError, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import type { PickerOption } from "@/ui/components/ui/picker";
import { WeightInput } from "@/ui/components/weight-input";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useLoadingDelay } from "@/ui/hooks/use-loading-delay";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { useRowFocusRecovery } from "@/ui/hooks/use-row-focus-recovery";
import {
  WORK_LAYER_PARAM,
  createWorkLayers,
  isWorkLayerId,
  useWorkLayerMemory,
  useWorkLayers,
} from "@/ui/lib/work-layers";
import "@/ui/styles/job-work.css";

type ColourProgramSortKey = "date" | "pendingKg";

const SORT_OPTIONS: RegisterSortOption<ColourProgramSortKey>[] = [
  { label: "Date: newest first", sort: { key: "date", direction: "desc" } },
  { label: "Date: oldest first", sort: { key: "date", direction: "asc" } },
  {
    label: "Pending kg: high to low",
    sort: { key: "pendingKg", direction: "desc" },
  },
];

/** Module scope: the filter sheet re-maps its rows whenever the option array
 *  identity changes, so a fresh literal per render rebuilt every row. */
const STATUS_FILTER_OPTIONS: readonly {
  value: ColourProgramQuery["status"];
  label: string;
}[] = [
  { value: "all", label: "All entries" },
  { value: "pending", label: "Pending" },
  { value: "delivered", label: "Delivered" },
];

/** The register's scope line, shared by its toolbar and its placeholder. */
const REGISTER_SCOPE =
  "Planned weight against deliveries per shade, delivery party and broker.";

/** One entry by id for save recovery, or null when it is not there (yet):
 *  the single-entry read replaces downloading the whole list to find it. */
async function findColourProgramEntry(companyId: string, id: string) {
  try {
    return await fetchColourProgramEntry(companyId, id);
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 404) return null;
    throw cause;
  }
}

type ColourProgramLayer =
  | { kind: "new" }
  | { kind: "detail"; id: string; deliver?: boolean }
  | { kind: "edit"; id: string }
  | { kind: "history"; id: string };

const ColourProgramHistoryPage = lazy(() =>
  import("@/ui/components/colour-program-history").then((module) => ({
    default: module.ColourProgramHistoryPage,
  })),
);

const colourProgramLayers = createWorkLayers<ColourProgramLayer>(
  (part) => {
    if (part === "new") return { kind: "new" };
    const match = /^(detail|deliver|edit|history):(.+)$/.exec(part);
    if (!match || !isWorkLayerId(match[2])) return null;
    if (match[1] === "edit") return { kind: "edit", id: match[2] };
    if (match[1] === "history") return { kind: "history", id: match[2] };
    return { kind: "detail", id: match[2], deliver: match[1] === "deliver" };
  },
  (layer) =>
    layer.kind === "new"
      ? "new"
      : layer.kind === "edit"
        ? `edit:${layer.id}`
        : layer.kind === "history"
          ? `history:${layer.id}`
          : `${layer.deliver ? "deliver" : "detail"}:${layer.id}`,
);

function shadeDisplay(
  entry: Pick<ColourProgramEntry, "colorCode" | "colorName">,
) {
  if (!entry.colorName) return "Shade not planned";
  return entry.colorCode
    ? `${entry.colorCode} · ${entry.colorName}`
    : entry.colorName;
}

function pendingBadge(entry: ColourProgramEntry) {
  if (entry.pendingKg < 0)
    return (
      <Badge variant="warning" className="status-badge">
        Over-delivered
      </Badge>
    );
  if (entry.status === "delivered")
    return (
      <Badge variant="success" className="status-badge">
        Delivered
      </Badge>
    );
  if (entry.status === "partial")
    return (
      <Badge variant="default" className="status-badge">
        Partial
      </Badge>
    );
  return (
    <Badge variant="outline" className="status-badge">
      Pending
    </Badge>
  );
}

/** Plain balance wording: what is still to deliver, or how much went over. */
function pendingLabel(entry: Pick<ColourProgramEntry, "pendingKg">) {
  return entry.pendingKg < 0 ? "Over-delivered by" : "Pending to deliver";
}

/** Undefined figures render the strip's loading placeholders. */
function summaryMetrics(
  summary: ColourProgramListResponse["summary"] | undefined,
) {
  return [
    {
      label: "Planned",
      value: summary ? fmtKg(summary.plannedKg) : undefined,
      unit: "kg",
    },
    {
      label: "Delivered",
      value: summary ? fmtKg(summary.deliveredKg) : undefined,
      unit: "kg",
    },
    {
      label: "Pending",
      value: summary ? fmtKg(summary.pendingKg) : undefined,
      unit: "kg",
      detail: summary
        ? `${summary.pendingCount} pending · ${summary.deliveredCount} complete`
        : undefined,
    },
  ];
}

const VISIBLE_CREATE_FIELDS = new Set([
  "date",
  "plannedKg",
  "denier",
  "colorId",
  "deliveryPartyId",
  "brokerId",
  "workerId",
  "notes",
]);

type ColourProgramCreatePhase =
  "idle" | "saving" | "checking" | "uncertain" | "committed" | "invalidated";

// Identity only: a permission or work-role bump for the same user and company
// must not orphan an entry whose save is still uncertain.
function sameSaveContext(
  current: RawCreateSaveContext | null,
  expected: RawCreateSaveContext,
): boolean {
  return (
    current !== null &&
    current.userId === expected.userId &&
    current.companyId === expected.companyId
  );
}

function colourProgramPayloadKey(
  input: Omit<ColourProgramCreateInput, "id">,
): string {
  return JSON.stringify({
    companyId: input.companyId,
    date: input.date,
    workerId: input.workerId ?? null,
    denier: input.denier ?? null,
    colorId: input.colorId ?? null,
    deliveryPartyId: input.deliveryPartyId ?? null,
    brokerId: input.brokerId ?? null,
    plannedKg: roundJobKg(input.plannedKg),
    notes: input.notes ?? null,
  });
}

function matchesColourProgramCreate(
  input: ColourProgramCreateInput,
  entry: ColourProgramEntry,
): boolean {
  return (
    entry.id === input.id &&
    entry.companyId === input.companyId &&
    entry.date === input.date &&
    entry.sendId === null &&
    entry.sendRowId === null &&
    entry.workerId === (input.workerId ?? null) &&
    entry.denier === (input.denier ?? null) &&
    entry.colorId === (input.colorId ?? null) &&
    entry.deliveryPartyId === (input.deliveryPartyId ?? null) &&
    entry.brokerId === (input.brokerId ?? null) &&
    roundJobKg(entry.plannedKg) === roundJobKg(input.plannedKg) &&
    entry.notes === (input.notes ?? null)
  );
}

function matchesColourProgramUpdate(
  input: ColourProgramUpdateInput,
  entry: ColourProgramEntry,
): boolean {
  return (
    entry.id === input.id &&
    entry.companyId === input.companyId &&
    entry.date === input.date &&
    entry.workerId === input.workerId &&
    entry.denier === input.denier &&
    entry.colorId === input.colorId &&
    entry.deliveryPartyId === input.deliveryPartyId &&
    entry.brokerId === input.brokerId &&
    roundJobKg(entry.plannedKg) === roundJobKg(input.plannedKg) &&
    entry.notes === input.notes
  );
}

function NewColourProgramForm({
  companyId,
  workerOptions,
  deliveryPartyOptions,
  brokerOptions,
  colorOptions,
  qualityOptions,
  onAddQuality,
  onBack,
  onCreated,
}: {
  companyId: string;
  workerOptions: PickerOption[];
  deliveryPartyOptions: PickerOption[];
  brokerOptions: PickerOption[];
  colorOptions: PickerOption[];
  qualityOptions: PickerOption[];
  /** Present only when the user may manage masters. */
  onAddQuality?: (name: string) => Promise<string>;
  onBack: () => void;
  onCreated: (entry: ColourProgramEntry) => void;
}) {
  const [date, setDate] = useState(todayIso);
  const [invalidDate, setInvalidDate] = useState(false);
  const [denier, setDenier] = useState("");
  const [colorId, setColorId] = useState<string | null>(null);
  const [plannedKg, setPlannedKg] = useState("");
  const [workerId, setWorkerId] = useState<string | null>(null);
  const [deliveryPartyId, setDeliveryPartyId] = useState<string | null>(null);
  const [brokerId, setBrokerId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [savePhase, setSavePhase] = useState<ColourProgramCreatePhase>("idle");
  const [inRecovery, setInRecovery] = useState(false);
  const [retryBlocked, setRetryBlocked] = useState<"conflict" | null>(null);
  const [recoveryMessage, setRecoveryMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const entryIdRef = useRef(randomId());
  const lastSentPayloadKeyRef = useRef<string | null>(null);
  const uncertainAttemptRef = useRef<{
    payload: ColourProgramCreateInput;
    context: RawCreateSaveContext;
  } | null>(null);
  const actionInFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const committedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const busy = savePhase === "saving" || savePhase === "checking";
  const locked = busy || savePhase === "uncertain" || savePhase === "committed";
  const invalidated = savePhase === "invalidated";
  const fieldsDisabled = locked || invalidated;
  usePendingSaveGuard(locked);
  const snapshot = useMemo(
    () =>
      JSON.stringify([
        date,
        denier,
        colorId,
        plannedKg,
        workerId,
        deliveryPartyId,
        brokerId,
        notes,
      ]),
    [
      date,
      denier,
      colorId,
      plannedKg,
      workerId,
      deliveryPartyId,
      brokerId,
      notes,
    ],
  );
  const [baseline] = useState(snapshot);
  const { requestBack: confirmBack, dialog } = useDiscardGuard(
    !invalidated && snapshot !== baseline,
    onBack,
  );
  const requestBack = () => {
    if (locked || actionInFlightRef.current) return;
    confirmBack();
  };

  const clearFieldError = useCallback((field: string) => {
    setFieldErrors((current) => {
      if (!(field in current)) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }, []);

  const handleDateInvalidChange = useCallback(
    (invalid: boolean) => {
      setInvalidDate(invalid);
      if (!invalid) clearFieldError("date");
    },
    [clearFieldError],
  );

  const commitCreated = (entry: ColourProgramEntry) => {
    uncertainAttemptRef.current = null;
    setInRecovery(false);
    setRetryBlocked(null);
    setRecoveryMessage(null);
    setSavePhase("committed");
    if (committedRef.current) return;
    committedRef.current = true;
    toastSuccess("Color program entry added");
    onCreated(entry);
  };

  const submit = async () => {
    if (fieldsDisabled || actionInFlightRef.current) return;
    const rawKg = Number(plannedKg);
    const parsed = colourProgramCreateSchema.safeParse({
      id: entryIdRef.current,
      companyId,
      date,
      workerId,
      denier: denier.trim() || null,
      colorId,
      deliveryPartyId,
      brokerId,
      plannedKg: Number.isFinite(rawKg) ? rawKg : 0,
      notes: notes.trim() || null,
    });
    const nextErrors: Record<string, string> = {};
    let unmappedError: string | null = null;
    if (invalidDate) nextErrors.date = "Choose a valid date.";
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = typeof issue.path[0] === "string" ? issue.path[0] : "";
        if (VISIBLE_CREATE_FIELDS.has(key)) {
          if (!nextErrors[key]) {
            nextErrors[key] =
              key === "plannedKg"
                ? Number.isFinite(rawKg) && rawKg > 100_000_000
                  ? "Enter planned weight up to 100,000,000 kg."
                  : "Enter planned weight greater than zero."
                : key === "date"
                  ? "Choose a valid date."
                  : issue.message;
          }
        } else if (!unmappedError) {
          unmappedError = "Check the color program details and try again.";
        }
      }
    }
    setFieldErrors(nextErrors);
    setError(unmappedError);
    if (!parsed.success || Object.keys(nextErrors).length) return;

    const context = readWorkerSaveContext();
    if (!context || context.companyId !== companyId) {
      setSavePhase("invalidated");
      return;
    }

    const payloadKey = colourProgramPayloadKey(parsed.data);
    if (
      lastSentPayloadKeyRef.current !== null &&
      lastSentPayloadKeyRef.current !== payloadKey
    ) {
      entryIdRef.current = randomId();
    }
    const payload: ColourProgramCreateInput = {
      ...parsed.data,
      id: entryIdRef.current,
    };
    lastSentPayloadKeyRef.current = payloadKey;

    actionInFlightRef.current = true;
    setSavePhase("saving");
    setError(null);
    try {
      const created = await createColourProgramEntry(payload);
      if (!mountedRef.current) return;
      if (!sameSaveContext(readWorkerSaveContext(), context)) {
        setSavePhase("invalidated");
        return;
      }
      if (matchesColourProgramCreate(payload, created)) {
        commitCreated(created);
        return;
      }
      uncertainAttemptRef.current = { payload, context };
      setInRecovery(true);
      setRetryBlocked("conflict");
      setRecoveryMessage(
        "This save could not be matched to your entry. Use Check save status to see what was saved.",
      );
      setSavePhase("uncertain");
    } catch (failure) {
      if (!mountedRef.current) return;
      if (!sameSaveContext(readWorkerSaveContext(), context)) {
        setSavePhase("invalidated");
        return;
      }
      if (isUncertainSaveError(failure)) {
        uncertainAttemptRef.current = { payload, context };
        setInRecovery(true);
        setRetryBlocked(null);
        setRecoveryMessage(
          friendlyError(
            failure,
            "The save could not be confirmed. Check its status or retry the original save.",
          ),
        );
        setSavePhase("uncertain");
        return;
      }
      setError(friendlyError(failure));
      setSavePhase("idle");
    } finally {
      actionInFlightRef.current = false;
    }
  };

  const handleRecovery = async (mode: "check" | "retry") => {
    const attempt = uncertainAttemptRef.current;
    if (!attempt || actionInFlightRef.current || savePhase !== "uncertain")
      return;
    if (!sameSaveContext(readWorkerSaveContext(), attempt.context)) {
      setInRecovery(false);
      setRetryBlocked(null);
      setSavePhase("invalidated");
      return;
    }
    const checking = mode === "check" || Boolean(retryBlocked);
    actionInFlightRef.current = true;
    setSavePhase(checking ? "checking" : "saving");
    try {
      if (checking) {
        const found = await findColourProgramEntry(
          attempt.payload.companyId,
          attempt.payload.id,
        );
        if (!mountedRef.current) return;
        if (!sameSaveContext(readWorkerSaveContext(), attempt.context)) {
          setInRecovery(false);
          setRetryBlocked(null);
          setSavePhase("invalidated");
          return;
        }
        if (found && matchesColourProgramCreate(attempt.payload, found)) {
          commitCreated(found);
          return;
        }
        if (found) {
          setRetryBlocked("conflict");
          setRecoveryMessage(
            "This save could not be matched to your entry. Use Check save status to see what was saved.",
          );
          setSavePhase("uncertain");
          return;
        }
        setRecoveryMessage(
          "Not confirmed in the color program yet. Retry the original save or check again.",
        );
        setSavePhase("uncertain");
        return;
      }

      const created = await createColourProgramEntry(attempt.payload);
      if (!mountedRef.current) return;
      if (!sameSaveContext(readWorkerSaveContext(), attempt.context)) {
        setInRecovery(false);
        setRetryBlocked(null);
        setSavePhase("invalidated");
        return;
      }
      if (matchesColourProgramCreate(attempt.payload, created)) {
        commitCreated(created);
        return;
      }
      setRetryBlocked("conflict");
      setRecoveryMessage(
        "This save could not be matched to your entry. Use Check save status to see what was saved.",
      );
      setSavePhase("uncertain");
    } catch (failure) {
      if (!mountedRef.current) return;
      if (!sameSaveContext(readWorkerSaveContext(), attempt.context)) {
        setInRecovery(false);
        setRetryBlocked(null);
        setSavePhase("invalidated");
        return;
      }
      if (
        !checking &&
        failure instanceof ApiError &&
        failure.code === "job_work_conflict"
      ) {
        setRetryBlocked("conflict");
        setRecoveryMessage(
          "This save could not be matched to your entry. Use Check save status to see what was saved.",
        );
      } else {
        setRecoveryMessage(
          friendlyError(
            failure,
            checking
              ? "Could not check the save status. Try again."
              : "The save could not be confirmed. Check its status or retry the original save.",
          ),
        );
      }
      setSavePhase("uncertain");
    } finally {
      actionInFlightRef.current = false;
    }
  };

  const recoveryStatusText =
    retryBlocked === "conflict"
      ? (recoveryMessage ??
        "This save could not be matched to your entry. Use Check save status to see what was saved.")
      : savePhase === "checking"
        ? "Checking the original color program save…"
        : savePhase === "saving"
          ? "Retrying the original color program save…"
          : (recoveryMessage ??
            "The save could not be confirmed. Check its status or retry the original save.");

  return (
    <WorkPage
      id="colour-program-new"
      width="form"
      title="Plan color program"
      description="Track planned weight against deliveries per shade, delivery party and broker."
      onBack={requestBack}
      backDisabled={locked}
    >
      <form
        id="colour-program-form"
        className="work-page-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <fieldset
          disabled={fieldsDisabled}
          data-save-locked={locked || undefined}
          className="work-page-form"
        >
          {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
          {invalidated && (
            <ScreenNotice tone="error">
              Your session, company or permissions changed. Reopen the form
              before continuing.
            </ScreenNotice>
          )}
          {inRecovery && (
            <ScreenNotice tone="error">
              Save not confirmed. Submitted values stay locked so this colour
              program entry is not recorded twice.
            </ScreenNotice>
          )}
          <ColourProgramFields
            idPrefix="cp"
            date={date}
            plannedKg={plannedKg}
            denier={denier}
            colorId={colorId}
            deliveryPartyId={deliveryPartyId}
            brokerId={brokerId}
            workerId={workerId}
            notes={notes}
            errors={fieldErrors}
            workerOptions={workerOptions}
            deliveryPartyOptions={deliveryPartyOptions}
            brokerOptions={brokerOptions}
            colorOptions={colorOptions}
            qualityOptions={qualityOptions}
            onAddQuality={onAddQuality}
            onDate={(next) => {
              setDate(next);
              clearFieldError("date");
            }}
            onPlannedKg={(next) => {
              setPlannedKg(next);
              clearFieldError("plannedKg");
            }}
            onDenier={(next) => {
              setDenier(next);
              clearFieldError("denier");
            }}
            onColorId={(next) => {
              setColorId(next);
              clearFieldError("colorId");
            }}
            onDeliveryPartyId={(next) => {
              setDeliveryPartyId(next);
              clearFieldError("deliveryPartyId");
            }}
            onBrokerId={(next) => {
              setBrokerId(next);
              clearFieldError("brokerId");
            }}
            onWorkerId={(next) => {
              setWorkerId(next);
              clearFieldError("workerId");
            }}
            onNotes={(next) => {
              setNotes(next);
              clearFieldError("notes");
            }}
            onInvalidDateChange={handleDateInvalidChange}
          />
        </fieldset>
      </form>
      <div className="work-page-actions">
        {inRecovery ? (
          <div className="receipt-recovery">
            <p
              role="status"
              aria-live="polite"
              aria-atomic="true"
              className="receipt-recovery-status"
            >
              {recoveryStatusText}
            </p>
            <div className="receipt-recovery-actions">
              <LoadingButton
                type="button"
                variant="outline"
                loading={savePhase === "checking"}
                disabled={busy}
                onClick={() => void handleRecovery("check")}
              >
                Check save status
              </LoadingButton>
              <LoadingButton
                type="button"
                variant="outline"
                loading={savePhase === "saving"}
                disabled={busy || Boolean(retryBlocked)}
                onClick={() => void handleRecovery("retry")}
              >
                Retry original save
              </LoadingButton>
            </div>
          </div>
        ) : invalidated ? (
          <Button type="button" onClick={onBack}>
            Back to Color program
          </Button>
        ) : (
          <LoadingButton
            type="submit"
            form="colour-program-form"
            loading={busy}
            disabled={locked}
          >
            Save color program
          </LoadingButton>
        )}
      </div>
      {dialog}
    </WorkPage>
  );
}

type ColourProgramEditPhase =
  "idle" | "saving" | "checking" | "uncertain" | "conflict" | "invalidated";

/**
 * Correcting a saved entry: the plan form's fields, pre-filled. The save
 * carries the last-changed stamp the page opened, so a newer change is never
 * overwritten; a lost reply keeps the values locked while the save is checked.
 */
function EditColourProgramEntry({
  entry,
  workerOptions,
  deliveryPartyOptions,
  brokerOptions,
  colorOptions,
  qualityOptions,
  onAddQuality,
  onBack,
  onReloaded,
  onSaved,
}: {
  entry: ColourProgramEntry;
  workerOptions: PickerOption[];
  deliveryPartyOptions: PickerOption[];
  brokerOptions: PickerOption[];
  colorOptions: PickerOption[];
  qualityOptions: PickerOption[];
  /** Present only when the user may manage masters. */
  onAddQuality?: (name: string) => Promise<string>;
  onBack: () => void;
  onReloaded: () => void;
  onSaved: (entry: ColourProgramEntry) => void;
}) {
  const [date, setDate] = useState(entry.date);
  const [invalidDate, setInvalidDate] = useState(false);
  const [denier, setDenier] = useState(entry.denier ?? "");
  const [colorId, setColorId] = useState<string | null>(entry.colorId);
  const [plannedKg, setPlannedKg] = useState(
    String(roundJobKg(entry.plannedKg)),
  );
  const [workerId, setWorkerId] = useState<string | null>(entry.workerId);
  const [deliveryPartyId, setDeliveryPartyId] = useState<string | null>(
    entry.deliveryPartyId,
  );
  const [brokerId, setBrokerId] = useState<string | null>(entry.brokerId);
  const [notes, setNotes] = useState(entry.notes ?? "");
  const [revision, setRevision] = useState(entry.revision);
  const [phase, setPhase] = useState<ColourProgramEditPhase>("idle");
  const [inRecovery, setInRecovery] = useState(false);
  const [recoveryMessage, setRecoveryMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const attemptRef = useRef<{
    payload: ColourProgramUpdateInput;
    context: RawCreateSaveContext;
  } | null>(null);
  const actionInFlightRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const busy = phase === "saving" || phase === "checking";
  const locked = busy || inRecovery;
  usePendingSaveGuard(locked);
  const snapshotOf = (values: {
    date: string;
    denier: string;
    colorId: string | null;
    plannedKg: string;
    workerId: string | null;
    deliveryPartyId: string | null;
    brokerId: string | null;
    notes: string;
  }) =>
    JSON.stringify([
      values.date,
      values.denier,
      values.colorId,
      values.plannedKg,
      values.workerId,
      values.deliveryPartyId,
      values.brokerId,
      values.notes,
    ]);
  const snapshot = snapshotOf({
    date,
    denier,
    colorId,
    plannedKg,
    workerId,
    deliveryPartyId,
    brokerId,
    notes,
  });
  const [baseline, setBaseline] = useState(snapshot);
  const { requestBack: confirmBack, dialog } = useDiscardGuard(
    phase !== "invalidated" && snapshot !== baseline,
    onBack,
  );
  const requestBack = () => {
    if (locked || actionInFlightRef.current) return;
    confirmBack();
  };

  const clearFieldError = useCallback((field: string) => {
    setFieldErrors((current) => {
      if (!(field in current)) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }, []);

  const handleDateInvalidChange = useCallback(
    (invalid: boolean) => {
      setInvalidDate(invalid);
      if (!invalid) clearFieldError("date");
    },
    [clearFieldError],
  );

  const applyLatest = (latest: ColourProgramEntry) => {
    const nextDenier = latest.denier ?? "";
    const nextPlannedKg = String(roundJobKg(latest.plannedKg));
    const nextNotes = latest.notes ?? "";
    setDate(latest.date);
    setDenier(nextDenier);
    setColorId(latest.colorId);
    setPlannedKg(nextPlannedKg);
    setWorkerId(latest.workerId);
    setDeliveryPartyId(latest.deliveryPartyId);
    setBrokerId(latest.brokerId);
    setNotes(nextNotes);
    setRevision(latest.revision);
    setBaseline(
      snapshotOf({
        date: latest.date,
        denier: nextDenier,
        colorId: latest.colorId,
        plannedKg: nextPlannedKg,
        workerId: latest.workerId,
        deliveryPartyId: latest.deliveryPartyId,
        brokerId: latest.brokerId,
        notes: nextNotes,
      }),
    );
    setFieldErrors({});
    setError(null);
    setInvalidDate(false);
    setRecoveryMessage(null);
    setInRecovery(false);
    attemptRef.current = null;
    setPhase("idle");
  };

  const reload = async () => {
    if (actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    setPhase("checking");
    setError(null);
    try {
      const latest = await findColourProgramEntry(entry.companyId, entry.id);
      if (!mountedRef.current) return;
      if (!latest) {
        setError(
          "This entry is no longer in the color program. Go back and check the register.",
        );
        setPhase("conflict");
        return;
      }
      applyLatest(latest);
      onReloaded();
    } catch (cause) {
      if (!mountedRef.current) return;
      setError(friendlyError(cause));
      setPhase("conflict");
    } finally {
      actionInFlightRef.current = false;
    }
  };

  const submit = async () => {
    if (actionInFlightRef.current || locked || phase === "conflict") return;
    const rawKg = Number(plannedKg);
    const parsed = colourProgramUpdateSchema.safeParse({
      id: entry.id,
      companyId: entry.companyId,
      revision,
      date,
      workerId,
      denier: denier.trim() || null,
      colorId,
      deliveryPartyId,
      brokerId,
      plannedKg: Number.isFinite(rawKg) ? rawKg : 0,
      notes: notes.trim() || null,
    });
    const nextErrors: Record<string, string> = {};
    let unmappedError: string | null = null;
    if (invalidDate) nextErrors.date = "Choose a valid date.";
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = typeof issue.path[0] === "string" ? issue.path[0] : "";
        if (VISIBLE_CREATE_FIELDS.has(key)) {
          if (!nextErrors[key]) {
            nextErrors[key] =
              key === "plannedKg"
                ? Number.isFinite(rawKg) && rawKg > 100_000_000
                  ? "Enter planned weight up to 100,000,000 kg."
                  : "Enter planned weight greater than zero."
                : key === "date"
                  ? "Choose a valid date."
                  : issue.message;
          }
        } else if (!unmappedError) {
          unmappedError = "Check the color program details and try again.";
        }
      }
    }
    setFieldErrors(nextErrors);
    setError(unmappedError);
    if (!parsed.success || Object.keys(nextErrors).length) return;

    const context = readWorkerSaveContext();
    if (!context || context.companyId !== entry.companyId) {
      setPhase("invalidated");
      return;
    }

    actionInFlightRef.current = true;
    setPhase("saving");
    setError(null);
    try {
      const updated = await updateColourProgramEntry(parsed.data);
      if (!mountedRef.current) return;
      if (!sameSaveContext(readWorkerSaveContext(), context)) {
        setPhase("invalidated");
        return;
      }
      if (!matchesColourProgramUpdate(parsed.data, updated)) {
        attemptRef.current = { payload: parsed.data, context };
        setRecoveryMessage(
          "This save could not be matched to your entry. Check the save status before trying again.",
        );
        setInRecovery(true);
        setPhase("uncertain");
        return;
      }
      setInRecovery(false);
      toastSuccess("Color program entry updated");
      onSaved(updated);
    } catch (failure) {
      if (!mountedRef.current) return;
      if (!sameSaveContext(readWorkerSaveContext(), context)) {
        setPhase("invalidated");
        return;
      }
      if (
        failure instanceof ApiError &&
        failure.code === "colour_program_revision_conflict"
      ) {
        attemptRef.current = { payload: parsed.data, context };
        setPhase("conflict");
        return;
      }
      if (isUncertainSaveError(failure)) {
        attemptRef.current = { payload: parsed.data, context };
        setRecoveryMessage(
          friendlyError(
            failure,
            "The save could not be confirmed. Check its status or retry the save.",
          ),
        );
        setInRecovery(true);
        setPhase("uncertain");
        return;
      }
      setError(friendlyError(failure));
      setPhase("idle");
    } finally {
      actionInFlightRef.current = false;
    }
  };

  const handleRecovery = async (mode: "check" | "retry") => {
    const attempt = attemptRef.current;
    if (!attempt || actionInFlightRef.current) return;
    if (!sameSaveContext(readWorkerSaveContext(), attempt.context)) {
      setPhase("invalidated");
      return;
    }
    actionInFlightRef.current = true;
    setPhase(mode === "check" ? "checking" : "saving");
    let conflicted = false;
    try {
      if (mode === "retry") {
        try {
          const updated = await updateColourProgramEntry(attempt.payload);
          if (!mountedRef.current) return;
          if (matchesColourProgramUpdate(attempt.payload, updated)) {
            attemptRef.current = null;
            setInRecovery(false);
            toastSuccess("Color program entry updated");
            onSaved(updated);
            return;
          }
        } catch (failure) {
          if (
            failure instanceof ApiError &&
            failure.code === "colour_program_revision_conflict"
          )
            conflicted = true;
          else {
            setRecoveryMessage(
              friendlyError(
                failure,
                "The save could not be confirmed. Check its status or retry the save.",
              ),
            );
            setPhase("uncertain");
            return;
          }
        }
      }
      const found = await findColourProgramEntry(
        attempt.payload.companyId,
        attempt.payload.id,
      );
      if (!mountedRef.current) return;
      if (!sameSaveContext(readWorkerSaveContext(), attempt.context)) {
        setPhase("invalidated");
        return;
      }
      if (found && matchesColourProgramUpdate(attempt.payload, found)) {
        attemptRef.current = null;
        setInRecovery(false);
        toastSuccess("Color program entry updated");
        onSaved(found);
        return;
      }
      if (conflicted) {
        setInRecovery(false);
        setPhase("conflict");
        return;
      }
      setRecoveryMessage(
        "Not confirmed in the color program yet. Check again, or reload the entry.",
      );
      setPhase("uncertain");
    } catch (failure) {
      if (!mountedRef.current) return;
      setRecoveryMessage(
        friendlyError(failure, "Could not check the save status. Try again."),
      );
      setPhase("uncertain");
    } finally {
      actionInFlightRef.current = false;
    }
  };

  const recoveryStatusText =
    phase === "checking"
      ? "Checking the saved entry…"
      : phase === "saving"
        ? "Retrying the save…"
        : (recoveryMessage ??
          "The save could not be confirmed. Check its status or retry the save.");

  return (
    <WorkPage
      id="colour-program-edit"
      width="form"
      title="Edit color program entry"
      description={`${shadeDisplay(entry)} · ${fmtDay(entry.date)}`}
      onBack={requestBack}
      backDisabled={locked}
    >
      <form
        id="colour-program-entry-form"
        className="work-page-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <fieldset
          disabled={locked || phase === "invalidated"}
          data-save-locked={locked || undefined}
          className="work-page-form"
        >
          {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
          {phase === "conflict" && (
            <ScreenNotice
              tone="error"
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void reload()}
                >
                  Reload entry
                </Button>
              }
            >
              This entry changed elsewhere. Reload it before saving again.
            </ScreenNotice>
          )}
          {phase === "uncertain" && (
            <ScreenNotice tone="error">
              Save not confirmed. The entered values stay locked until the save
              is checked.
            </ScreenNotice>
          )}
          {phase === "invalidated" && (
            <ScreenNotice tone="error">
              Your session, company or permissions changed. Reopen the entry
              before continuing.
            </ScreenNotice>
          )}
          <ColourProgramFields
            idPrefix="cp-edit"
            date={date}
            plannedKg={plannedKg}
            denier={denier}
            colorId={colorId}
            deliveryPartyId={deliveryPartyId}
            brokerId={brokerId}
            workerId={workerId}
            notes={notes}
            errors={fieldErrors}
            workerOptions={workerOptions}
            deliveryPartyOptions={deliveryPartyOptions}
            brokerOptions={brokerOptions}
            colorOptions={colorOptions}
            qualityOptions={qualityOptions}
            onAddQuality={onAddQuality}
            onDate={(next) => {
              setDate(next);
              clearFieldError("date");
            }}
            onPlannedKg={(next) => {
              setPlannedKg(next);
              clearFieldError("plannedKg");
            }}
            onDenier={(next) => {
              setDenier(next);
              clearFieldError("denier");
            }}
            onColorId={(next) => {
              setColorId(next);
              clearFieldError("colorId");
            }}
            onDeliveryPartyId={(next) => {
              setDeliveryPartyId(next);
              clearFieldError("deliveryPartyId");
            }}
            onBrokerId={(next) => {
              setBrokerId(next);
              clearFieldError("brokerId");
            }}
            onWorkerId={(next) => {
              setWorkerId(next);
              clearFieldError("workerId");
            }}
            onNotes={(next) => {
              setNotes(next);
              clearFieldError("notes");
            }}
            onInvalidDateChange={handleDateInvalidChange}
          />
        </fieldset>
      </form>
      <div className="work-page-actions">
        {inRecovery ? (
          <div className="receipt-recovery">
            <p
              role="status"
              aria-live="polite"
              aria-atomic="true"
              className="receipt-recovery-status"
            >
              {recoveryStatusText}
            </p>
            <div className="receipt-recovery-actions">
              <LoadingButton
                type="button"
                variant="outline"
                loading={phase === "checking"}
                disabled={busy}
                onClick={() => void handleRecovery("check")}
              >
                Check save status
              </LoadingButton>
              <LoadingButton
                type="button"
                variant="outline"
                loading={phase === "saving"}
                disabled={busy}
                onClick={() => void handleRecovery("retry")}
              >
                Retry save
              </LoadingButton>
            </div>
          </div>
        ) : phase === "invalidated" ? (
          <Button type="button" onClick={onBack}>
            Back to Color program
          </Button>
        ) : (
          <LoadingButton
            type="submit"
            form="colour-program-entry-form"
            loading={phase === "saving"}
            disabled={locked || phase === "conflict"}
          >
            Save changes
          </LoadingButton>
        )}
      </div>
      {dialog}
    </WorkPage>
  );
}

function ColourProgramDetails({
  entry,
  canManage,
  initialDeliver = false,
  onBack,
  onUpdated,
  onDeleted,
  onEdit,
  onHistory,
}: {
  entry: ColourProgramEntry;
  canManage: boolean;
  initialDeliver?: boolean;
  onBack: () => void;
  onUpdated: () => void;
  onDeleted: () => void;
  onEdit: () => void;
  onHistory: () => void;
}) {
  const phone = useFormFactor();
  const [startDate] = useState(todayIso);
  const [date, setDate] = useState(startDate);
  const [invalidDate, setInvalidDate] = useState(false);
  const [kg, setKg] = useState("");
  const [challanNo, setChallanNo] = useState("");
  const [notes, setNotes] = useState("");
  const [deliveryPhase, setDeliveryPhase] = useState<
    "idle" | "saving" | "checking" | "uncertain"
  >("idle");
  const [deliveryMessage, setDeliveryMessage] = useState<string | null>(null);
  const [deliveryConfirmedUnsaved, setDeliveryConfirmedUnsaved] =
    useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kgError, setKgError] = useState<string | null>(null);
  // The next step opens the delivery form, so the summary action is its way in.
  const deliverySectionRef = useRef<HTMLElement>(null);
  const [deliveryOpen, setDeliveryOpen] = useState(
    () => initialDeliver || entry.deliveries.length === 0,
  );
  const focusDeliveryPendingRef = useRef(false);
  const deliveryIdRef = useRef(randomId());
  const deliveryAttemptRef = useRef<ColourProgramDeliveryCreateInput | null>(
    null,
  );
  const lastSentDeliveryKeyRef = useRef<string | null>(null);
  const deliveryMountedRef = useRef(true);
  useEffect(() => {
    deliveryMountedRef.current = true;
    return () => {
      deliveryMountedRef.current = false;
    };
  }, []);
  const { confirm, dialog } = useConfirm();
  const deliveryLocked = deliveryPhase !== "idle";
  const busy =
    deliveryPhase === "saving" ||
    deliveryPhase === "checking" ||
    deliveryPhase === "uncertain" ||
    deleting;
  usePendingSaveGuard(busy);
  // An unsaved delivery draft asks before Back throws it away.
  const dirty =
    date !== startDate ||
    kg.trim() !== "" ||
    challanNo.trim() !== "" ||
    notes.trim() !== "";
  const { requestBack, dialog: discardDialog } = useDiscardGuard(dirty, onBack);

  const previewPending = useMemo(() => {
    const num = Number(kg);
    if (!kg.trim() || !Number.isFinite(num) || num <= 0) return null;
    return computeColourProgramPendingKg(
      entry.plannedKg,
      roundJobKg(entry.deliveredKg + num),
    );
  }, [entry.deliveredKg, entry.plannedKg, kg]);

  const deliverySaved = (
    savedEntry: ColourProgramEntry,
    payload: ColourProgramDeliveryCreateInput,
  ) => savedEntry.deliveries.some((delivery) => delivery.id === payload.id);

  const commitDeliverySaved = () => {
    deliveryAttemptRef.current = null;
    lastSentDeliveryKeyRef.current = null;
    deliveryIdRef.current = randomId();
    setDeliveryConfirmedUnsaved(false);
    setDeliveryMessage(null);
    setDeliveryPhase("idle");
    setDate(startDate);
    setKg("");
    setChallanNo("");
    setNotes("");
    setKgError(null);
    toastSuccess("Delivery recorded");
    onUpdated();
  };

  const enterDeliveryUncertain = (
    payload: ColourProgramDeliveryCreateInput,
    message: string,
  ) => {
    deliveryAttemptRef.current = payload;
    setDeliveryConfirmedUnsaved(false);
    setDeliveryMessage(message);
    setDeliveryPhase("uncertain");
  };

  const submitDelivery = async (event: React.FormEvent) => {
    event.preventDefault();
    if (deliveryLocked) return;
    const rawKg = Number(kg);
    const parsed = colourProgramDeliveryCreateSchema.safeParse({
      id: deliveryIdRef.current,
      companyId: entry.companyId,
      entryId: entry.id,
      date,
      kg: Number.isFinite(rawKg) ? rawKg : 0,
      challanNo: challanNo.trim() || null,
      notes: notes.trim() || null,
    });
    const kgIssue =
      !parsed.success &&
      parsed.error.issues.some((issue) => issue.path[0] === "kg");
    setKgError(kgIssue ? "Enter a delivery weight greater than zero." : null);
    if (!parsed.success || invalidDate) {
      setError(
        kgIssue || invalidDate
          ? null
          : "Check the delivery details and try again.",
      );
      return;
    }
    const payloadKey = JSON.stringify([
      parsed.data.date,
      parsed.data.kg,
      parsed.data.challanNo,
      parsed.data.notes,
    ]);
    if (
      lastSentDeliveryKeyRef.current !== null &&
      lastSentDeliveryKeyRef.current !== payloadKey
    ) {
      deliveryIdRef.current = randomId();
    }
    const payload: ColourProgramDeliveryCreateInput = {
      ...parsed.data,
      id: deliveryIdRef.current,
    };
    lastSentDeliveryKeyRef.current = payloadKey;
    setDeliveryPhase("saving");
    setError(null);
    try {
      const savedEntry = await recordColourProgramDelivery(payload);
      if (!deliveryMountedRef.current) return;
      if (deliverySaved(savedEntry, payload)) {
        commitDeliverySaved();
        return;
      }
      enterDeliveryUncertain(
        payload,
        "This save could not be matched to your entry. Use Check save status to see what was saved.",
      );
    } catch (failure) {
      if (!deliveryMountedRef.current) return;
      if (isUncertainSaveError(failure)) {
        enterDeliveryUncertain(
          payload,
          friendlyError(
            failure,
            "The save could not be confirmed. Check its status or retry the original save.",
          ),
        );
        return;
      }
      setError(friendlyError(failure));
      setDeliveryPhase("idle");
    }
  };

  const handleDeliveryRecovery = async (mode: "check" | "retry" | "fresh") => {
    if (mode === "fresh") {
      if (deliveryPhase !== "uncertain" || !deliveryConfirmedUnsaved) return;
      deliveryAttemptRef.current = null;
      lastSentDeliveryKeyRef.current = null;
      deliveryIdRef.current = randomId();
      setDeliveryConfirmedUnsaved(false);
      setDeliveryMessage(null);
      setDeliveryPhase("idle");
      return;
    }
    const attempt = deliveryAttemptRef.current;
    if (!attempt || deliveryPhase !== "uncertain") return;
    if (mode === "check") {
      setDeliveryPhase("checking");
      try {
        const found = await findColourProgramEntry(entry.companyId, entry.id);
        if (!deliveryMountedRef.current) return;
        if (found && deliverySaved(found, attempt)) {
          commitDeliverySaved();
          return;
        }
        setDeliveryConfirmedUnsaved(Boolean(found));
        setDeliveryMessage(
          found
            ? "That delivery was not saved. Retry the original save, or start fresh to edit the values."
            : "Not confirmed in the color program yet. Check again.",
        );
        setDeliveryPhase("uncertain");
      } catch (failure) {
        if (!deliveryMountedRef.current) return;
        setDeliveryMessage(
          friendlyError(failure, "Could not check the save status. Try again."),
        );
        setDeliveryPhase("uncertain");
      }
      return;
    }
    setDeliveryPhase("saving");
    try {
      const savedEntry = await recordColourProgramDelivery(attempt);
      if (!deliveryMountedRef.current) return;
      if (deliverySaved(savedEntry, attempt)) {
        commitDeliverySaved();
        return;
      }
      setDeliveryConfirmedUnsaved(false);
      setDeliveryMessage(
        "This save could not be matched to your entry. Use Check save status to see what was saved.",
      );
      setDeliveryPhase("uncertain");
    } catch (failure) {
      if (!deliveryMountedRef.current) return;
      setDeliveryMessage(
        friendlyError(
          failure,
          "The save could not be confirmed. Check its status or retry the original save.",
        ),
      );
      setDeliveryPhase("uncertain");
    }
  };

  const deliveryRecoveryText =
    deliveryPhase === "checking"
      ? "Checking the original delivery save…"
      : deliveryPhase === "saving"
        ? "Retrying the original delivery save…"
        : (deliveryMessage ??
          "The save could not be confirmed. Check its status or retry the original save.");

  const remove = async () => {
    if (deleting) return;
    await confirm({
      title: "Delete this color program entry?",
      description:
        "This hides the planned color program entry and its recorded deliveries from active reports.",
      confirmLabel: "Delete",
      destructive: true,
      onConfirm: async () => {
        setDeleting(true);
        try {
          await deleteColourProgramEntry(entry.companyId, entry.id);
          toastSuccess("Color program entry deleted");
          onDeleted();
        } catch (failure) {
          toast.error("Could not delete entry", {
            description: friendlyError(failure),
          });
          throw failure;
        } finally {
          setDeleting(false);
        }
      },
    });
  };

  const focusDeliveryField = useCallback(() => {
    const section = deliverySectionRef.current;
    if (!section) return;
    const reduced = reducedMotionList()?.matches ?? false;
    section.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      block: "nearest",
    });
    section
      .querySelector<HTMLElement>(
        "input:not([disabled]), button:not(.disclosure-row-trigger):not([disabled]), select:not([disabled]), textarea:not([disabled])",
      )
      ?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!deliveryOpen || !focusDeliveryPendingRef.current) return;
    focusDeliveryPendingRef.current = false;
    const raf = requestAnimationFrame(() => focusDeliveryField());
    return () => cancelAnimationFrame(raf);
  }, [deliveryOpen, focusDeliveryField]);

  const requestDelivery = () => {
    if (deliveryOpen) {
      focusDeliveryField();
      return;
    }
    focusDeliveryPendingRef.current = true;
    setDeliveryOpen(true);
  };
  const moreItems: MoreMenuItem[] = [
    ...(canManage && !entry.sendId
      ? [
          {
            id: "edit-entry",
            label: "Edit entry",
            icon: PencilLine,
            disabled: busy,
            onSelect: onEdit,
          },
        ]
      : []),
    {
      id: "history",
      label: "Change history",
      icon: RotateCcwClock,
      disabled: busy,
      onSelect: onHistory,
    },
  ];
  const primary = canManage ? (
    <Button type="button" disabled={busy} onClick={requestDelivery}>
      Record delivery
    </Button>
  ) : null;
  const actions = (
    <>
      <MoreMenu items={moreItems} label="More entry actions" disabled={busy} />
      {primary}
    </>
  );

  return (
    <WorkPage
      id="colour-program-details"
      width="compact"
      title={shadeDisplay(entry)}
      description={`${fmtDay(entry.date)}${entry.denier ? ` · ${entry.denier}` : ""}`}
      onBack={() => {
        if (!busy) requestBack();
      }}
      backDisabled={busy}
    >
      <section className="ui-surface job-summary" aria-label="Program balance">
        <div className="job-summary-head">
          <div className="job-summary-lead">
            <span className="job-summary-label">{pendingLabel(entry)}</span>
            <div className="job-summary-figure">
              <span className="job-summary-value">
                {fmtKg(Math.abs(entry.pendingKg))}{" "}
                <span className="receipt-weight-unit">kg</span>
              </span>
              {pendingBadge(entry)}
            </div>
          </div>
          {!phone && <div className="job-summary-actions">{actions}</div>}
        </div>
        <dl className="job-facts">
          <div>
            <dt>Planned weight</dt>
            <dd>
              <KgValue kg={entry.plannedKg} />
            </dd>
          </div>
          <div>
            <dt>Delivered so far</dt>
            <dd>
              <KgValue kg={entry.deliveredKg} />
            </dd>
          </div>
          <div>
            <dt>Worker</dt>
            <dd>
              {entry.workerName ?? <MutedValue>No worker</MutedValue>}
              {entry.sendNumber ? (
                <>
                  {" · "}
                  <Link
                    className="record-link"
                    to={`/job-work?task=detail:${encodeURIComponent(entry.sendId ?? "")}`}
                  >
                    {entry.sendNumber}
                  </Link>
                </>
              ) : null}
            </dd>
          </div>
          <div>
            <dt>Delivery party</dt>
            <dd>
              {entry.deliveryPartyName ?? (
                <MutedValue>No delivery party</MutedValue>
              )}
            </dd>
          </div>
          <div>
            <dt>Broker</dt>
            <dd>{entry.brokerName ?? <MutedValue>No broker</MutedValue>}</dd>
          </div>
        </dl>
        {entry.notes && (
          <div className="job-remarks">
            <h3 className="job-fact-label">Notes</h3>
            <p>{entry.notes}</p>
          </div>
        )}
      </section>

      {canManage && (
        <section
          ref={deliverySectionRef}
          className="ui-surface job-detail-disclosures"
        >
          <DisclosureRow
            summary="New delivery"
            open={deliveryOpen}
            onOpenChange={(open) => {
              if (!open && deliveryLocked) return;
              setDeliveryOpen(open);
            }}
          >
            <form
              className="work-page-form"
              noValidate
              onSubmit={(e) => void submitDelivery(e)}
            >
              {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
              {deliveryPhase === "uncertain" && (
                <ScreenNotice tone="error">
                  Save not confirmed. Submitted values stay locked so this
                  delivery is not recorded twice.
                </ScreenNotice>
              )}
              <fieldset
                disabled={deliveryLocked}
                data-save-locked={deliveryLocked || undefined}
                className="work-page-form"
              >
                <div className="job-field-grid">
                  <DateField
                    label="Delivery date"
                    value={date}
                    onChange={setDate}
                    onInvalidChange={setInvalidDate}
                  />
                  <Field data-invalid={Boolean(kgError)}>
                    <FieldLabel htmlFor="cp-deliver-kg">
                      Delivered kg
                    </FieldLabel>
                    <WeightInput
                      id="cp-deliver-kg"
                      label="Delivered kg"
                      unit="kg"
                      value={kg}
                      onChange={(value) => {
                        setKg(value);
                        if (kgError) setKgError(null);
                      }}
                      placeholder="e.g. 80"
                      aria-invalid={Boolean(kgError)}
                      aria-describedby={
                        kgError ? "cp-deliver-kg-error" : undefined
                      }
                    />
                    <FieldError id="cp-deliver-kg-error">{kgError}</FieldError>
                  </Field>
                </div>
                <div className="job-field-grid">
                  <Field>
                    <FieldLabel htmlFor="cp-deliver-challan">
                      Challan / dispatch ref
                    </FieldLabel>
                    <Input
                      id="cp-deliver-challan"
                      value={challanNo}
                      onChange={(event) => setChallanNo(event.target.value)}
                      maxLength={60}
                      placeholder="Challan no"
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="cp-deliver-notes">Notes</FieldLabel>
                    <Input
                      id="cp-deliver-notes"
                      value={notes}
                      onChange={(event) => setNotes(event.target.value)}
                      maxLength={500}
                      placeholder="Delivery note"
                    />
                  </Field>
                </div>
                {previewPending !== null && (
                  <p className="text-(length:--text-meta) text-muted-foreground tabular-nums">
                    {previewPending < 0
                      ? `Over-delivered by ${fmtKg(Math.abs(previewPending))} kg after this delivery`
                      : `Pending to deliver after this delivery: ${fmtKg(previewPending)} kg`}
                  </p>
                )}
              </fieldset>
              <LoadingButton
                type="submit"
                loading={deliveryPhase === "saving"}
                disabled={deliveryLocked}
              >
                Save delivery
              </LoadingButton>
              {deliveryAttemptRef.current !== null &&
                deliveryPhase !== "idle" && (
                  <div className="receipt-recovery">
                    <p
                      role="status"
                      aria-live="polite"
                      aria-atomic="true"
                      className="receipt-recovery-status"
                    >
                      {deliveryRecoveryText}
                    </p>
                    <div className="receipt-recovery-actions">
                      <LoadingButton
                        type="button"
                        variant="outline"
                        loading={deliveryPhase === "checking"}
                        disabled={
                          deliveryPhase === "saving" ||
                          deliveryPhase === "checking"
                        }
                        onClick={() => void handleDeliveryRecovery("check")}
                      >
                        Check save status
                      </LoadingButton>
                      <LoadingButton
                        type="button"
                        variant="outline"
                        loading={deliveryPhase === "saving"}
                        disabled={
                          deliveryPhase === "saving" ||
                          deliveryPhase === "checking"
                        }
                        onClick={() => void handleDeliveryRecovery("retry")}
                      >
                        Retry original save
                      </LoadingButton>
                      {deliveryConfirmedUnsaved && (
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={
                            deliveryPhase === "saving" ||
                            deliveryPhase === "checking"
                          }
                          onClick={() => void handleDeliveryRecovery("fresh")}
                        >
                          Start fresh
                        </Button>
                      )}
                    </div>
                  </div>
                )}
            </form>
          </DisclosureRow>
        </section>
      )}

      <section className="ui-surface job-detail-section">
        <h2 className="job-detail-title">
          Deliveries ({entry.deliveries.length})
        </h2>
        {entry.deliveries.length === 0 ? (
          <p className="job-detail-empty">No deliveries recorded yet.</p>
        ) : (
          <ul className="job-list">
            {entry.deliveries.map((delivery) => (
              <li key={delivery.id}>
                <span className="job-list-name">
                  {fmtDay(delivery.date)}
                  {delivery.challanNo ? ` · ${delivery.challanNo}` : ""}
                  {delivery.notes ? ` · ${delivery.notes}` : ""}
                </span>
                <span className="job-list-value">{fmtKg(delivery.kg)} kg</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {canManage && !entry.sendId && (
        <div className="job-detail-danger">
          <LoadingButton
            variant="destructive-outline"
            loading={deleting}
            disabled={deliveryLocked}
            onClick={() => void remove()}
          >
            <Trash aria-hidden />
            Delete entry
          </LoadingButton>
        </div>
      )}

      {phone && (
        <div className="work-page-actions job-detail-footer">{actions}</div>
      )}

      {dialog}
      {discardDialog}
    </WorkPage>
  );
}

const ColourProgramRegisterRow = memo(function ColourProgramRegisterRow({
  entry,
  index,
  isLast,
  start,
  measure,
  canManage,
  openDetail,
  actionsFor,
}: {
  entry: ColourProgramEntry;
  index: number;
  isLast: boolean;
  start?: number;
  measure: (element: HTMLElement | null) => void;
  canManage: boolean;
  openDetail: (entry: ColourProgramEntry, deliver?: boolean) => void;
  actionsFor: (entry: ColourProgramEntry) => readonly RegisterAction[];
}) {
  const actions = actionsFor(entry);
  if (start !== undefined) {
    return (
      <li
        className="receipt-card"
        data-index={index}
        data-last={isLast ? "" : undefined}
        ref={measure}
        style={{
          transform: `translateY(${start}px)`,
        }}
      >
        <RegisterCardHeader
          quantity={
            <div className="receipt-weight">
              <span className="receipt-weight-value">
                <span className="receipt-weight-number">
                  {fmtKg(Math.abs(entry.pendingKg))}
                </span>
                <span className="receipt-weight-unit">
                  kg {entry.pendingKg < 0 ? "over" : "pending"}
                </span>
              </span>
              <p className="receipt-weight-stock">
                {fmtKg(entry.deliveredKg)} of {fmtKg(entry.plannedKg)} kg
                delivered
              </p>
            </div>
          }
        >
          <button
            type="button"
            className="receipt-title text-left"
            aria-label={`Details for ${shadeDisplay(entry)}`}
            onClick={() => openDetail(entry)}
          >
            {shadeDisplay(entry)}
          </button>
        </RegisterCardHeader>
        <RegisterCardFacts
          facts={[
            entry.denier ?? "Quality not specified",
            entry.workerName ?? "No worker",
            entry.deliveryPartyName ?? "No delivery party",
            ...(entry.brokerName ? [`Broker: ${entry.brokerName}`] : []),
            fmtDay(entry.date),
            entry.sendNumber,
          ]}
        />
        <RegisterCardActions status={pendingBadge(entry)}>
          {canManage && (
            <RegisterActions
              record={`${shadeDisplay(entry)} ${entry.id}`}
              actions={actions}
              layout="card"
            />
          )}
        </RegisterCardActions>
      </li>
    );
  }
  return (
    <tr
      data-index={index}
      data-last={isLast ? "" : undefined}
      ref={measure}
      data-opens-record=""
    >
      <td>
        <div className="min-w-0">
          <button
            type="button"
            className="record-link"
            aria-label={`Details for ${shadeDisplay(entry)}`}
            onClick={() => openDetail(entry)}
          >
            {shadeDisplay(entry)}
          </button>
          <div className="table-secondary flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{entry.denier ?? "Quality not specified"}</span>
            {pendingBadge(entry)}
          </div>
        </div>
      </td>
      <td>
        <div className="min-w-0">
          <p className="font-normal text-foreground">
            {entry.deliveryPartyName ?? (
              <MutedValue>No delivery party</MutedValue>
            )}
          </p>
          {entry.brokerName && (
            <p className="table-secondary">Broker: {entry.brokerName}</p>
          )}
        </div>
      </td>
      <td>
        <div className="min-w-0">
          <p className="text-foreground">
            {entry.workerName ?? <MutedValue>No worker</MutedValue>}
          </p>
          <p className="table-secondary tabular-nums">
            {fmtDay(entry.date)}
            {entry.sendNumber ? ` · ${entry.sendNumber}` : ""}
          </p>
        </div>
      </td>
      <td className="numeric">{fmtKg(entry.plannedKg)}</td>
      <td className="numeric">{fmtKg(entry.deliveredKg)}</td>
      <td className="numeric font-semibold text-foreground">
        {fmtKg(entry.pendingKg)}
      </td>
      {canManage && (
        <td className="register-col-actions text-right" data-actions="">
          <div className="register-row-actions">
            <RegisterActions
              record={`${shadeDisplay(entry)} ${entry.id}`}
              actions={actions}
              layout="row"
            />
          </div>
        </td>
      )}
    </tr>
  );
});

type ColourProgramListProps = {
  rows: readonly ColourProgramEntry[];
  windowKey: string;
  canManage: boolean;
  openDetail: (entry: ColourProgramEntry, deliver?: boolean) => void;
  actionsFor: (entry: ColourProgramEntry) => readonly RegisterAction[];
};

/** Owns the phone card virtualizer so scrolling never re-renders ColourProgramPage chrome. */
const ColourProgramCardList = memo(function ColourProgramCardList({
  rows,
  windowKey,
  canManage,
  openDetail,
  actionsFor,
  footer,
}: ColourProgramListProps & { footer: ReactNode }) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const cardsWindow = useRegisterWindow(rows, listRef, 132, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const cardsItems = cardsWindow.getVirtualItems();
  const cardsHeight = cardsWindow.getTotalSize();
  return (
    <>
      <ul
        ref={listRef}
        className="receipt-cards register-virtual-list"
        style={{ height: cardsHeight }}
      >
        {cardsItems.map((virtualRow) => {
          const entry = rows[virtualRow.index];
          if (!entry) return null;
          return (
            <ColourProgramRegisterRow
              key={entry.id}
              entry={entry}
              index={virtualRow.index}
              isLast={virtualRow.index === rows.length - 1}
              start={virtualRow.start}
              measure={cardsWindow.measureElement}
              canManage={canManage}
              openDetail={openDetail}
              actionsFor={actionsFor}
            />
          );
        })}
      </ul>
      {footer}
    </>
  );
});

/** Owns the wide table virtualizer so scrolling never re-renders ColourProgramPage chrome. */
const ColourProgramTableList = memo(function ColourProgramTableList({
  rows,
  windowKey,
  canManage,
  openDetail,
  actionsFor,
  footer,
  colSpan,
  sort,
  onSortChange,
}: ColourProgramListProps & {
  footer: ReactNode;
  colSpan: number;
  sort: RegisterSort<ColourProgramSortKey>;
  onSortChange: (next: RegisterSort<ColourProgramSortKey>) => void;
}) {
  const listRef = useRef<HTMLTableSectionElement | null>(null);
  const tableWindow = useRegisterWindow(rows, listRef, TABLE_ROW_ESTIMATE, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const tableItems = tableWindow.getVirtualItems();
  const tableBottom =
    tableWindow.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  return (
    <RegisterTable
      label="Color program"
      criteriaKey={windowKey}
      footer={footer}
    >
      <table className="data-table job-table">
        <thead>
          <tr>
            <th scope="col">Shade / quality</th>
            <th scope="col">Delivery party / broker</th>
            <SortableHeading
              column="date"
              sort={sort}
              onSortChange={onSortChange}
            >
              Worker / date
            </SortableHeading>
            <th scope="col" className="numeric">
              Planned kg
            </th>
            <th scope="col" className="numeric">
              Delivered kg
            </th>
            <SortableHeading
              column="pendingKg"
              sort={sort}
              onSortChange={onSortChange}
              numeric
            >
              Pending kg
            </SortableHeading>
            {canManage && (
              <th scope="col" className="register-col-actions text-right">
                Actions
              </th>
            )}
          </tr>
        </thead>
        <tbody ref={listRef}>
          <RegisterWindowRows
            items={tableItems}
            colSpan={colSpan}
            renderRow={(virtualRow) => {
              const entry = rows[virtualRow.index];
              if (!entry) return null;
              return (
                <ColourProgramRegisterRow
                  key={entry.id}
                  entry={entry}
                  index={virtualRow.index}
                  isLast={virtualRow.index === rows.length - 1}
                  measure={tableWindow.measureElement}
                  canManage={canManage}
                  openDetail={openDetail}
                  actionsFor={actionsFor}
                />
              );
            }}
          />
          <RegisterVirtualSpacer height={tableBottom} colSpan={colSpan} />
        </tbody>
      </table>
    </RegisterTable>
  );
});

export function ColourProgramPage() {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const companyId = useMasters((state) => state.activeCompanyId);
  const companiesLoaded = useMasters((state) => state.companiesLoaded);
  const parties = useMasters((state) => state.parties);
  const qualities = useMasters((state) => state.qualities);
  const addQuality = useMasters((state) => state.addQuality);
  const colorsQuery = useQuery({
    // The canonical summary colour query: picker fields only, and master
    // saves invalidate it together with every other colour picker.
    ...masterListQuery(account, "color", { summary: true }),
    enabled: Boolean(account),
  });
  const canManage = canWork(user, "job_work.manage");
  const canAddMasters = canWork(user, "masters.manage");
  const phone = useFormFactor();
  const rootRef = useRef<HTMLDivElement>(null);
  const registerTitleRef = useRef<HTMLHeadingElement>(null);
  const [params, setParams] = useLiveSearchParams();
  const [search, setSearch] = useState("");
  const deferredSearch = useDebouncedValue(search);
  const [sort, setSort] = useState<RegisterSort<ColourProgramSortKey>>({
    key: "date",
    direction: "desc",
  });
  const [statusFilter, setStatusFilter] =
    useState<ColourProgramQuery["status"]>("all");
  const [workerFilter, setWorkerFilter] = useState("");
  const [deliveryFilter, setDeliveryFilter] = useState("");
  const [brokerFilter, setBrokerFilter] = useState("");

  const layers = useMemo(
    () => colourProgramLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers, replaceLayers } = useWorkLayers(
    colourProgramLayers,
    setParams,
  );
  const suppressLayerFocusRef = useRef<() => boolean>(() => false);
  useWorkLayerMemory(rootRef, layers.length, () =>
    suppressLayerFocusRef.current(),
  );

  const scope = registerScopeKey(account, companyId);
  const lastScope = useRef(scope);
  const hadCompanyScope = useRef(Boolean(companyId));
  useEffect(() => {
    if (lastScope.current !== scope) {
      lastScope.current = scope;
      // Account, company or role changed; open task pages do not survive it.
      if (hadCompanyScope.current) closeLayers(0);
    }
    if (companyId) hadCompanyScope.current = true;
  }, [companyId, scope, closeLayers]);

  const queryCriteria: ColourProgramQuery = useMemo(
    () => ({
      company: companyId ?? "",
      q: deferredSearch.trim() || undefined,
      status: statusFilter,
      workerId: workerFilter || undefined,
      deliveryPartyId: deliveryFilter || undefined,
      brokerId: brokerFilter || undefined,
    }),
    [
      companyId,
      deferredSearch,
      statusFilter,
      workerFilter,
      deliveryFilter,
      brokerFilter,
    ],
  );

  const listQuery = useQuery({
    ...colourProgramListQuery(account, queryCriteria),
    enabled: Boolean(account && companyId),
    // New criteria keep the current rows on screen, dimmed, until the
    // matching ones arrive; never across accounts or companies.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === account &&
      previousQuery?.queryKey[2] === companyId
        ? previous
        : undefined,
  });
  // The unfiltered count rides along in the list response itself, so a
  // filtered view never downloads the whole register a second time.
  const companyTotal = listQuery.data?.total;
  const refreshing = listQuery.isPlaceholderData && listQuery.isFetching;

  const invalidate = () => {
    void appQueryClient.invalidateQueries({
      queryKey: ["job-work", account, companyId, "colour-program"],
    });
  };

  const {
    workerOptions,
    deliveryPartyOptions,
    brokerOptions,
    colorOptions,
    qualityOptions,
  } = useMemo(() => {
    const activeParties = parties.filter(
      (party) => party.id !== IN_HOUSE_PARTY_ID,
    );
    return {
      workerOptions: [
        ...activeParties.filter((p) => p.tags.includes("job worker")),
        ...activeParties.filter((p) => !p.tags.includes("job worker")),
      ].map((p) => ({ id: p.id, name: p.name })),
      deliveryPartyOptions: [
        ...activeParties.filter((p) => p.tags.includes("customer")),
        ...activeParties.filter((p) => !p.tags.includes("customer")),
      ].map((p) => ({ id: p.id, name: p.name })),
      brokerOptions: [
        ...activeParties.filter((p) => p.tags.includes("broker")),
        ...activeParties.filter((p) => !p.tags.includes("broker")),
      ].map((p) => ({ id: p.id, name: p.name })),
      colorOptions: (colorsQuery.data?.records ?? [])
        .filter((record) => record.kind === "color")
        .map((c) => ({
          id: c.id,
          name: c.code ? `${c.code} · ${c.name}` : c.name,
        })),
      qualityOptions: qualityPickerOptions(qualities),
    };
  }, [parties, colorsQuery.data, qualities]);

  // One list per filter, rebuilt only when the parties behind it change: the
  // filter sheet re-maps its rows whenever an option array changes identity.
  const workerFilterOptions = useMemo(
    () => [
      { value: "__all", label: "All workers" },
      ...workerOptions.map((item) => ({ value: item.id, label: item.name })),
    ],
    [workerOptions],
  );
  const deliveryFilterOptions = useMemo(
    () => [
      { value: "__all", label: "All parties" },
      ...deliveryPartyOptions.map((item) => ({
        value: item.id,
        label: item.name,
      })),
    ],
    [deliveryPartyOptions],
  );
  const brokerFilterOptions = useMemo(
    () => [
      { value: "__all", label: "All brokers" },
      ...brokerOptions.map((item) => ({ value: item.id, label: item.name })),
    ],
    [brokerOptions],
  );

  const items = useMemo(() => {
    const list = [...(listQuery.data?.items ?? [])];
    const dir = sort.direction === "asc" ? 1 : -1;
    list.sort((a, b) => {
      if (sort.key === "pendingKg") {
        return (
          dir * (a.pendingKg - b.pendingKg) ||
          b.date.localeCompare(a.date) ||
          b.createdAt.localeCompare(a.createdAt)
        );
      }
      return (
        dir * a.date.localeCompare(b.date) ||
        b.createdAt.localeCompare(a.createdAt)
      );
    });
    return list;
  }, [listQuery.data?.items, sort]);
  const registerSectionRef = useRef<HTMLElement>(null);
  const { recoverRowFocus, hasPendingRowFocus } = useRowFocusRecovery(
    items,
    registerSectionRef,
    { paused: layers.length > 0 },
  );
  suppressLayerFocusRef.current = hasPendingRowFocus;
  const summary = listQuery.data?.summary;
  const showLoading = useLoadingDelay(
    !companiesLoaded ||
      (Boolean(companyId) && !listQuery.data && !listQuery.error),
  );
  const viewKey = useMemo(
    () =>
      JSON.stringify([
        account,
        companyId,
        deferredSearch,
        statusFilter,
        workerFilter,
        deliveryFilter,
        brokerFilter,
        sort,
      ]),
    [
      account,
      companyId,
      deferredSearch,
      statusFilter,
      workerFilter,
      deliveryFilter,
      brokerFilter,
      sort,
    ],
  );
  const presentation = phone ? "cards" : "table";
  const reveal = useRegisterReveal(items, viewKey, presentation);
  const revealEnd = useRegisterRevealEnd(reveal);
  const tableColSpan = canManage ? 7 : 6;
  const filtered = Boolean(
    search.trim() ||
    statusFilter !== "all" ||
    workerFilter ||
    deliveryFilter ||
    brokerFilter,
  );
  const filters = [
    ...(workerFilter
      ? [
          {
            key: "worker",
            label: `Worker: ${workerOptions.find((w) => w.id === workerFilter)?.name ?? "Selected"}`,
            onRemove: () => setWorkerFilter(""),
          },
        ]
      : []),
    ...(deliveryFilter
      ? [
          {
            key: "delivery",
            label: `Delivery: ${deliveryPartyOptions.find((p) => p.id === deliveryFilter)?.name ?? "Selected"}`,
            onRemove: () => setDeliveryFilter(""),
          },
        ]
      : []),
    ...(brokerFilter
      ? [
          {
            key: "broker",
            label: `Broker: ${brokerOptions.find((b) => b.id === brokerFilter)?.name ?? "Selected"}`,
            onRemove: () => setBrokerFilter(""),
          },
        ]
      : []),
    ...(statusFilter !== "all"
      ? [
          {
            key: "status",
            label: `Status: ${statusFilter === "pending" ? "Pending" : "Delivered"}`,
            onRemove: () => setStatusFilter("all"),
          },
        ]
      : []),
  ];

  const clearAllFilters = () => {
    setSearch("");
    setStatusFilter("all");
    setWorkerFilter("");
    setDeliveryFilter("");
    setBrokerFilter("");
  };

  const openDetail = useCallback(
    (entry: ColourProgramEntry, deliver = false) =>
      appendLayer({ kind: "detail", id: entry.id, deliver }),
    [appendLayer],
  );

  // The row itself opens details, like every other register.
  const actionsFor = useCallback(
    (entry: ColourProgramEntry): RegisterAction[] =>
      canManage
        ? [
            {
              label: "Record delivery",
              name: `Record delivery for ${shadeDisplay(entry)} (${entry.id})`,
              icon: Truck,
              onSelect: () => openDetail(entry, true),
            },
          ]
        : [],
    [canManage, openDetail],
  );

  // Open layers resolve their entry by id (below the filtered rows when a
  // search excludes it) instead of through a second unfiltered list.
  const layerIds = layers.flatMap((layer) =>
    layer.kind === "new" ? [] : [layer.id],
  );
  const layerEntryQueries = useQueries({
    queries: layerIds.map((id) =>
      colourProgramEntryQuery(account, companyId, id),
    ),
  });
  const layerEntryById = new Map(
    layerIds.map((id, index) => [id, layerEntryQueries[index]]),
  );

  const renderLayer = (layer: ColourProgramLayer, index: number) => {
    const top = index === layers.length - 1;
    const key =
      layer.kind === "new"
        ? `new:${index}`
        : layer.kind === "detail"
          ? `detail:${layer.id}:${Boolean(layer.deliver)}:${index}`
          : `${layer.kind}:${layer.id}:${index}`;
    const layerProps = {
      hidden: !top,
      inert: !top,
      "data-work-layer": index,
      className: "work-page-layer",
    };
    if (layer.kind === "new") {
      if (!canManage) {
        return (
          <div key={key} {...layerProps}>
            <WorkPage
              id="colour-program-new"
              width="form"
              title="Plan color program"
              onBack={() => closeLayers(index)}
            >
              <ScreenNotice tone="error">
                Planning color programs is not available with your current
                access.
              </ScreenNotice>
            </WorkPage>
          </div>
        );
      }
      if (!companyId) return null;
      return (
        <div key={key} {...layerProps}>
          <NewColourProgramForm
            companyId={companyId}
            workerOptions={workerOptions}
            deliveryPartyOptions={deliveryPartyOptions}
            brokerOptions={brokerOptions}
            colorOptions={colorOptions}
            qualityOptions={qualityOptions}
            onAddQuality={
              canAddMasters
                ? async (name) => (await addQuality(name)).name
                : undefined
            }
            onBack={() => closeLayers(index)}
            onCreated={(created) => {
              invalidate();
              replaceLayers([{ kind: "detail", id: created.id }]);
            }}
          />
        </div>
      );
    }
    const layerEntry = layerEntryById.get(layer.id);
    const found =
      items.find((item) => item.id === layer.id) ?? layerEntry?.data;
    if (
      !found &&
      (listQuery.isPending ||
        listQuery.isFetching ||
        layerEntry?.isPending ||
        layerEntry?.isFetching)
    ) {
      return (
        <div key={key} {...layerProps}>
          <WorkLayerSkeleton
            width={layer.kind === "edit" ? "form" : "compact"}
            hasDescription
            title={
              layer.kind === "edit"
                ? "Edit color program entry"
                : layer.kind === "history"
                  ? "Change history"
                  : undefined
            }
            actionLabel={
              layer.kind === "edit" && canManage ? "Save changes" : undefined
            }
            onBack={() => closeLayers(index)}
          />
        </div>
      );
    }
    if (!found) {
      return (
        <div key={key} {...layerProps}>
          <WorkPage
            id="colour-program-missing"
            width="compact"
            title="Color program"
            onBack={() => closeLayers(index)}
          >
            {listQuery.isError ? (
              <ScreenNotice
                tone="error"
                action={
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void listQuery.refetch()}
                  >
                    Try again
                  </Button>
                }
              >
                {friendlyError(listQuery.error)}
              </ScreenNotice>
            ) : (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <FileQuestionMark aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>Entry not found</EmptyTitle>
                  <EmptyDescription>It may have been deleted.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
          </WorkPage>
        </div>
      );
    }
    if (layer.kind === "edit") {
      if (!canManage || found.sendId) {
        return (
          <div key={key} {...layerProps}>
            <WorkPage
              id="colour-program-access"
              width="compact"
              title="Color program"
              onBack={() => closeLayers(index)}
            >
              <ScreenNotice tone="error">
                Editing this entry is not available with your current access.
              </ScreenNotice>
            </WorkPage>
          </div>
        );
      }
      return (
        <div key={key} {...layerProps}>
          <EditColourProgramEntry
            key={found.id}
            entry={found}
            workerOptions={workerOptions}
            deliveryPartyOptions={deliveryPartyOptions}
            brokerOptions={brokerOptions}
            colorOptions={colorOptions}
            qualityOptions={qualityOptions}
            onAddQuality={
              canAddMasters
                ? async (name) => (await addQuality(name)).name
                : undefined
            }
            onBack={() => closeLayers(index)}
            onReloaded={invalidate}
            onSaved={(updated) => {
              invalidate();
              replaceLayers([{ kind: "detail", id: updated.id }]);
            }}
          />
        </div>
      );
    }
    if (layer.kind === "history") {
      return (
        <div key={key} {...layerProps}>
          <Suspense
            fallback={
              <WorkLayerSkeleton
                width="compact"
                hasDescription
                title="Change history"
                onBack={() => closeLayers(index)}
              />
            }
          >
            <ColourProgramHistoryPage
              entryId={found.id}
              description={`${shadeDisplay(found)} · ${fmtDay(found.date)}`}
              onBack={() => closeLayers(index)}
            />
          </Suspense>
        </div>
      );
    }
    return (
      <div key={key} {...layerProps}>
        <ColourProgramDetails
          key={found.id}
          entry={found}
          canManage={canManage}
          initialDeliver={Boolean(layer.deliver)}
          onBack={() => closeLayers(index)}
          onUpdated={invalidate}
          onEdit={() => appendLayer({ kind: "edit", id: found.id })}
          onHistory={() => appendLayer({ kind: "history", id: found.id })}
          onDeleted={() => {
            recoverRowFocus(found.id);
            invalidate();
            closeLayers(index);
          }}
        />
      </div>
    );
  };

  return (
    <>
      <div
        ref={rootRef}
        hidden={layers.length > 0}
        inert={layers.length > 0}
        className="work-page-host"
      >
        <PageLayout>
          <PageHeader
            title="Job work"
            titleRef={registerTitleRef}
            action={
              /* The action mounts from its first frame: withholding it
                 until a company arrives shifted the wide header. The
                 button waits for the active company instead, and once
                 companies are known with none active the empty state
                 owns the page without an action. */
              canManage && (companyId || !companiesLoaded) ? (
                <PagePrimaryAction
                  disabled={!companyId}
                  icon={<Plus aria-hidden />}
                  label="Plan shade"
                  onClick={() => appendLayer({ kind: "new" })}
                />
              ) : undefined
            }
          />
          <JobWorkTabs active="Color program" />
          {listQuery.error && (
            <ScreenNotice
              tone="error"
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void listQuery.refetch()}
                >
                  Try again
                </Button>
              }
            >
              {friendlyError(listQuery.error)}
            </ScreenNotice>
          )}
          {companiesLoaded && !companyId ? (
            <RegisterCard>
              <Empty className="register-empty">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Building2 aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>Add a company first</EmptyTitle>
                  <EmptyDescription>
                    Color program entries belong to a company.
                  </EmptyDescription>
                </EmptyHeader>
                {canWork(user, "masters.manage") && (
                  <EmptyContent>
                    <Button
                      nativeButton={false}
                      render={<Link to="/masters?list=company" />}
                    >
                      Add company
                    </Button>
                  </EmptyContent>
                )}
              </Empty>
            </RegisterCard>
          ) : (
            <>
              <div aria-busy={refreshing || undefined}>
                <MetricStrip
                  className="register-summary"
                  label="Color program summary"
                  reserveNotes
                  filtered={filtered}
                  pending={refreshing}
                  metrics={summaryMetrics(summary)}
                />
              </div>
              <section ref={registerSectionRef} className="register-section">
                <RegisterToolbar
                  title="Entries"
                  description={REGISTER_SCOPE}
                  loading={!listQuery.data}
                  count={listQuery.data ? items.length : undefined}
                  total={companyTotal}
                  search={search}
                  onSearchChange={setSearch}
                  searchLabel="Search color program"
                  placeholder="Search entries"
                  sort={sort}
                  sortOptions={SORT_OPTIONS}
                  onSortChange={setSort}
                  filters={filters}
                  onClearFilters={() => {
                    setStatusFilter("all");
                    setWorkerFilter("");
                    setDeliveryFilter("");
                    setBrokerFilter("");
                  }}
                  onClearAll={clearAllFilters}
                >
                  <RegisterFilterField
                    label="Status"
                    value={statusFilter}
                    onChange={(value) =>
                      setStatusFilter(value as ColourProgramQuery["status"])
                    }
                    options={STATUS_FILTER_OPTIONS}
                  />
                  <RegisterFilterField
                    label="Delivery party"
                    value={deliveryFilter || "__all"}
                    onChange={(value) =>
                      setDeliveryFilter(value === "__all" ? "" : value)
                    }
                    options={deliveryFilterOptions}
                  />
                  <RegisterFilterField
                    label="Broker"
                    value={brokerFilter || "__all"}
                    onChange={(value) =>
                      setBrokerFilter(value === "__all" ? "" : value)
                    }
                    options={brokerFilterOptions}
                  />
                  <RegisterFilterField
                    label="Worker"
                    value={workerFilter || "__all"}
                    onChange={(value) =>
                      setWorkerFilter(value === "__all" ? "" : value)
                    }
                    options={workerFilterOptions}
                  />
                </RegisterToolbar>
                <RegisterCard aria-busy={refreshing || undefined}>
                  {!listQuery.data ? (
                    showLoading ? (
                      <RegisterRowsSkeleton
                        kind="colorProgram"
                        rows={3}
                        label="Loading color program…"
                      />
                    ) : (
                      // The card keeps its room through the loading delay
                      // instead of collapsing until the skeleton reveals.
                      !listQuery.error && (
                        <div className="register-loading-reserve" aria-hidden />
                      )
                    )
                  ) : !items.length && !filtered ? (
                    <Empty className="register-empty">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <Palette aria-hidden />
                        </EmptyMedia>
                        <EmptyTitle>No color program entries</EmptyTitle>
                        <EmptyDescription>
                          {canManage
                            ? "Planned shade weights and their deliveries appear here."
                            : "Shade quantities planned on job sends appear here."}
                        </EmptyDescription>
                      </EmptyHeader>
                    </Empty>
                  ) : !items.length ? (
                    <RegisterNoMatches onClear={clearAllFilters} />
                  ) : phone ? (
                    <ColourProgramCardList
                      rows={reveal.rows}
                      windowKey={viewKey}
                      canManage={canManage}
                      openDetail={openDetail}
                      actionsFor={actionsFor}
                      footer={revealEnd}
                    />
                  ) : (
                    <ColourProgramTableList
                      rows={reveal.rows}
                      windowKey={viewKey}
                      canManage={canManage}
                      openDetail={openDetail}
                      actionsFor={actionsFor}
                      footer={revealEnd}
                      colSpan={tableColSpan}
                      sort={sort}
                      onSortChange={setSort}
                    />
                  )}
                </RegisterCard>
              </section>
            </>
          )}
        </PageLayout>
      </div>
      {layers.map(renderLayer)}
    </>
  );
}
