/**
 * Job Work send form: create, edit, convert drafts, send from ticked order
 * rows (`rows=`, grouped by job worker into "1 of 2" challans), and send
 * rejects for re-dyeing (`redye=`).
 *
 * Keyboard-first while weighing: Enter advances to the next field, pressing
 * Enter on the last field of a lot's last box adds a box copying its cones
 * and focuses gross weight.
 */
import { slashTitle } from "@/ui/components/heading-text";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Printer, Save, Trash } from "lucide-react";
import {
  computeLotTotals,
  lotsFromOrderRows,
} from "@kataria-syntex/shared/flow-core";
import {
  jobWorkFieldsSchema,
  type JobWorkAllocation,
  type JobWorkBox,
  type JobWorkFields,
  type JobWorkLotInput,
  type JobWorkLotStateRecord,
  type JobWorkRecord,
  type JobWorkRedyeRef,
  type OrderRowItem,
} from "@kataria-syntex/shared/job-work-flow";
import type { TareItemSnapshot } from "@kataria-syntex/shared/tare-item";
import {
  challanDraftFieldsSchema,
  type ChallanDraftRecord,
} from "@kataria-syntex/shared/challan";
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { randomId } from "@kataria-syntex/app-core/id";
import {
  listJobWorkRejects,
  saveJobWorkRecord,
} from "@kataria-syntex/app-core/job-work-flow";
import { saveChallanDraft } from "@kataria-syntex/app-core/operation-registers";
import { createSaveOnce } from "@kataria-syntex/app-core/save-once";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  invalidateFlowQueries,
  nextJobWorkNumbersQuery,
  pastConesQuery,
  loadOrderRowsByIds,
} from "@/lib/job-work-flow-queries";
import { storeChallanDraft } from "@/lib/operation-queries";
import { colorPickerOptions, qualityPickerOptions } from "@/lib/master-options";
import { printJobWorkRecord } from "@/lib/operation-print";
import {
  rememberChallanType,
  useChallanTypeChoices,
} from "@/lib/challan-types";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { useTareOptions } from "@/lib/tare-options";
import {
  computeBoxMetrics,
  patchTareSkips,
  sumBoxMetrics,
} from "@/ui/lib/weight-field";
import { ChallanFoot } from "@/ui/components/challan-summary";
import { TareBar, boxLabel } from "@/ui/components/tare-controls";
import { masterListQuery } from "@/lib/masters-api";
import { useMasters } from "@/store/masters";
import {
  BoxRows,
  type BoxRowConesRenderProps,
  type BoxRowsHandle,
} from "@/ui/components/box-rows";
import { LotCards, TYPED_LOT_SPANS } from "@/ui/components/box-table-parts";
import {
  DeliveryAddressField,
  type AddressOption,
} from "@/ui/components/delivery-address-field";
import {
  ChallanTypeField,
  NO_CHALLAN,
} from "@/ui/components/challan-type-field";
import { LoadingButton } from "@/ui/components/loading-button";
import { OperationSaveRecovery } from "@/ui/components/operation-save-recovery";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { toast } from "@/ui/components/toast";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import { DateField, todayIso } from "@/ui/components/ui/date-field";
import { Field, FieldLabel } from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import { Textarea } from "@/ui/components/ui/textarea";
import { WorkPage } from "@/ui/components/work-page";
import { FormLayerSkeleton } from "@/ui/components/work-layer-skeleton";
import type { RedyeSelection } from "@/ui/lib/challan-handoff";
import { useChallanNumber } from "@/ui/hooks/use-challan-number";
import { useCleanLeave } from "@/ui/hooks/use-clean-leave";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useOperationSave } from "@/ui/hooks/use-operation-save";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";
import "./job-lots.css";

type LotDraft = {
  key: string;
  id?: string;
  lotNo: string;
  denier: string;
  colorId: string | null;
  colorLabel: string;
  allocations: JobWorkAllocation[];
  redyeOf: JobWorkRedyeRef[];
  boxes: JobWorkBox[];
  targetCones: number | null;
  locked: boolean;
};

type WorkerChallanQueueItem = {
  jobWorkerId: string | null;
  jobWorkerName: string;
  lots: LotDraft[];
};

function makeEmptyBox(cones = ""): JobWorkBox {
  return {
    key: randomId(),
    boxNo: "",
    cones,
    grossKg: "",
    packingTareKg: "",
    skipTareIds: [],
    packType: "box",
  };
}

function makeEmptyLot(denier = ""): LotDraft {
  return {
    key: randomId(),
    lotNo: "",
    denier,
    colorId: null,
    colorLabel: "",
    allocations: [],
    redyeOf: [],
    boxes: [makeEmptyBox()],
    targetCones: null,
    locked: false,
  };
}

function lotTargetCones(
  lot: Pick<LotDraft, "allocations" | "redyeOf">,
): number | null {
  if (lot.redyeOf.length) {
    return lot.redyeOf.reduce((sum, ref) => sum + ref.cones, 0);
  }
  const hasAny = lot.allocations.some((alloc) => alloc.cones !== null);
  if (!hasAny) return null;
  return lot.allocations.reduce((sum, alloc) => sum + (alloc.cones ?? 0), 0);
}

function lotDraftFromRecord(
  lot: JobWorkRecord["lots"][number],
  state?: JobWorkLotStateRecord,
): LotDraft {
  return {
    key: lot.key || randomId(),
    id: lot.id,
    lotNo: lot.lotNo,
    denier: lot.denier,
    colorId: lot.colorId,
    colorLabel: lot.colorLabel,
    allocations: lot.allocations,
    redyeOf: lot.redyeOf,
    boxes: lot.boxes.length
      ? lot.boxes.map((box) => ({ ...box, key: box.key || randomId() }))
      : [makeEmptyBox()],
    targetCones: lotTargetCones(lot),
    locked: Boolean(state && (state.hasReturn || state.redyedFromCones > 0)),
  };
}

function lotDraftFromInput(lot: JobWorkLotInput): LotDraft {
  return {
    key: lot.key || randomId(),
    id: lot.id,
    lotNo: lot.lotNo,
    denier: lot.denier,
    colorId: lot.colorId,
    colorLabel: lot.colorLabel,
    allocations: lot.allocations,
    redyeOf: lot.redyeOf,
    boxes: lot.boxes.length
      ? lot.boxes.map((box) => ({ ...box, key: box.key || randomId() }))
      : [makeEmptyBox()],
    targetCones: lotTargetCones(lot),
    locked: false,
  };
}

function remainingCones(progress: OrderRowItem["progress"]): number | null {
  return progress.toSendCones;
}

function remainingKg(progress: OrderRowItem["progress"]): number | null {
  return progress.toSendKg;
}

function buildQueueFromOrderRows(
  rows: readonly OrderRowItem[],
): WorkerChallanQueueItem[] {
  const byWorker = new Map<
    string,
    { jobWorkerId: string | null; jobWorkerName: string; rows: OrderRowItem[] }
  >();
  for (const row of rows) {
    const key = row.jobWorkerId ?? "__none__";
    const group = byWorker.get(key) ?? {
      jobWorkerId: row.jobWorkerId,
      jobWorkerName: row.jobWorkerName ?? "",
      rows: [],
    };
    group.rows.push(row);
    byWorker.set(key, group);
  }
  return [...byWorker.values()].map((group) => {
    const suggestedLots = lotsFromOrderRows(
      group.rows.map((row) => ({
        orderId: row.id,
        orderNo: row.orderNo,
        partyName: row.partyName,
        denier: row.denier,
        colorId: row.colorId,
        colorLabel: row.colorName ?? "",
        jobWorkerId: group.jobWorkerId,
        targetCones: remainingCones(row.progress),
        targetKg: remainingKg(row.progress),
      })),
    );
    return {
      jobWorkerId: group.jobWorkerId,
      jobWorkerName: group.jobWorkerName,
      lots: suggestedLots.map((suggested) => ({
        key: randomId(),
        lotNo: "",
        denier: suggested.denier,
        colorId: suggested.colorId,
        colorLabel: suggested.colorLabel,
        allocations: suggested.allocations,
        redyeOf: [],
        boxes: [
          makeEmptyBox(
            suggested.totalCones !== null && suggested.totalCones > 0
              ? String(suggested.totalCones)
              : "",
          ),
        ],
        targetCones: suggested.totalCones,
        locked: false,
      })),
    };
  });
}

function buildLotCardsFromRedye(
  selections: readonly RedyeSelection[],
  rejects: Awaited<ReturnType<typeof listJobWorkRejects>>["rejects"],
): {
  jobWorkerId: string | null;
  lots: LotDraft[];
} {
  const byLotId = new Map(
    rejects.map((item) => [item.lotId.toLowerCase(), item]),
  );
  const picked = selections
    .map((sel) => {
      const item = byLotId.get(sel.lotId.toLowerCase());
      if (!item) return null;
      return {
        item,
        cones: Math.max(1, Math.min(sel.cones, item.availableCones)),
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
  if (!picked.length) return { jobWorkerId: null, lots: [makeEmptyLot()] };

  // Group rejects with the same denier and color into one combined lot.
  const grouped = new Map<string, typeof picked>();
  for (const entry of picked) {
    const key = `${entry.item.denier.trim().toLowerCase()}|${entry.item.colorId ?? ""}`;
    const list = grouped.get(key) ?? [];
    list.push(entry);
    grouped.set(key, list);
  }
  const firstWorker = picked[0].item.jobWorkerId;
  const lots: LotDraft[] = [...grouped.values()].map((entries) => {
    const first = entries[0].item;
    const totalCones = entries.reduce((sum, entry) => sum + entry.cones, 0);
    return {
      key: randomId(),
      lotNo: "",
      denier: first.denier,
      colorId: first.colorId,
      colorLabel: first.colorLabel,
      allocations: [],
      redyeOf: entries.map((entry) => ({
        lotId: entry.item.lotId,
        lotNo: entry.item.lotNo,
        cones: entry.cones,
      })),
      boxes: [makeEmptyBox(String(totalCones))],
      targetCones: totalCones,
      locked: false,
    };
  });
  return { jobWorkerId: firstWorker, lots };
}

function ConesInputWithSuggestions({
  value,
  companyId,
  denier,
  workerId,
  disabled,
  ariaLabel,
  ariaInvalid,
  enterKeyHint,
  onChange,
  onKeyDown,
  inputRef,
}: BoxRowConesRenderProps & {
  companyId: string;
  denier: string;
  workerId: string | null;
}) {
  const account = useAuth((state) => registerAccountKey(state.user));
  const listId = useId();
  const query = useQuery({
    ...pastConesQuery(account, companyId, {
      denier: denier.trim() || undefined,
      worker: workerId ?? undefined,
    }),
    enabled: Boolean(account && companyId),
  });
  const suggestions = query.data?.cones ?? [];
  return (
    <>
      <Input
        ref={inputRef}
        list={suggestions.length ? listId : undefined}
        type="text"
        inputMode="numeric"
        enterKeyHint={enterKeyHint}
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-invalid={ariaInvalid || undefined}
        className="br-input-num"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {suggestions.length > 0 && (
        <datalist id={listId}>
          {suggestions.map((count) => (
            <option key={count} value={String(count)} />
          ))}
        </datalist>
      )}
    </>
  );
}

export function JobWorkForm({
  companyId,
  initialRecord = null,
  lotStates = [],
  draft = null,
  orderRowIds = [],
  redyeSelections = [],
  typeId: startTypeId = null,
  onBack,
  onSaved,
  onPrintSaved,
  onSwitchType,
}: {
  companyId: string;
  initialRecord?: JobWorkRecord | null;
  lotStates?: readonly JobWorkLotStateRecord[];
  draft?: ChallanDraftRecord | null;
  orderRowIds?: readonly string[];
  redyeSelections?: readonly RedyeSelection[];
  /** The challan type a new form starts with. */
  typeId?: string | null;
  onBack: () => void;
  onSaved: (savedId?: string, savedTypeId?: string) => void;
  onPrintSaved?: (recordId: string) => void;
  /** Another type can need another form. Without this, only job work types show. */
  onSwitchType?: (typeId: string) => void;
}) {
  const phone = useFormFactor();
  const account = useAuth((state) => registerAccountKey(state.user));
  const parties = useMasters((state) => state.parties);
  const qualities = useMasters((state) => state.qualities);
  const operationSave = useOperationSave("job_work");
  const { save, locked, recovery } = operationSave;
  const [draftSaving, setDraftSaving] = useState(false);
  const [saveDraftOnce] = useState(createSaveOnce);
  usePendingSaveGuard(draftSaving);

  const colorsQuery = useQuery({
    ...masterListQuery(account, "color"),
    enabled: Boolean(account),
  });
  const partyMastersQuery = useQuery({
    ...masterListQuery(account, "party"),
    enabled: Boolean(account),
  });

  const isEditing = Boolean(initialRecord);
  const isDraft = Boolean(draft && !initialRecord);
  const hasOrderRowsPrefill = !isEditing && !isDraft && orderRowIds.length > 0;
  const hasRedyePrefill =
    !isEditing &&
    !isDraft &&
    !hasOrderRowsPrefill &&
    redyeSelections.length > 0;

  const [prefillLoading, setPrefillLoading] = useState(
    hasOrderRowsPrefill || hasRedyePrefill,
  );
  const [prefillError, setPrefillError] = useState<string | null>(null);
  const [queue, setQueue] = useState<WorkerChallanQueueItem[]>([]);
  const [queueIndex, setQueueIndex] = useState(0);

  const [date, setDate] = useState(
    draft?.date || initialRecord?.date || todayIso(),
  );
  const [jobWorkerId, setJobWorkerId] = useState<string | null>(
    draft?.jobWorkerId ?? initialRecord?.jobWorkerId ?? null,
  );
  const [deliveryLocationId, setDeliveryLocationId] = useState<string | null>(
    draft?.deliveryLocationId ?? initialRecord?.deliveryLocationId ?? null,
  );
  const [remarks, setRemarks] = useState(
    draft?.remarks ?? initialRecord?.remarks ?? "",
  );
  const [makeChallan, setMakeChallan] = useState<boolean>(
    draft?.makeChallan ?? initialRecord?.makeChallan ?? true,
  );
  const [typeId, setTypeId] = useState<string | null>(
    draft ? draft.typeId : (initialRecord?.typeId ?? startTypeId),
  );
  const [typeError, setTypeError] = useState<string>();
  const { query: typeChoicesQuery, types: allTypes } = useChallanTypeChoices(
    companyId,
    date,
  );
  const types = useMemo(
    () =>
      onSwitchType
        ? allTypes
        : allTypes.filter((type) => type.challanType === "job_work"),
    [allTypes, onSwitchType],
  );
  const chosenType = types.find((type) => type.id === typeId) ?? null;
  const [reason, setReason] = useState("");
  const [lots, setLots] = useState<LotDraft[]>(() => {
    if (initialRecord) {
      const stateById = new Map(lotStates.map((s) => [s.id, s]));
      return initialRecord.lots.map((lot) =>
        lotDraftFromRecord(lot, stateById.get(lot.id)),
      );
    }
    if (draft?.lots.length) {
      return draft.lots.map(lotDraftFromInput);
    }
    return [makeEmptyLot()];
  });

  const tareOptions = useTareOptions();
  const [tareItems, setTareItems] = useState<TareItemSnapshot[]>(
    () => draft?.tareItems ?? initialRecord?.tareItems ?? [],
  );
  const patchSkips = useCallback(
    (change: Parameters<typeof patchTareSkips>[1]) =>
      setLots((current) =>
        current.map((lot) => ({
          ...lot,
          boxes: patchTareSkips(lot.boxes, change),
        })),
      ),
    [],
  );

  const nextNumbersQuery = useQuery({
    ...nextJobWorkNumbersQuery(account, companyId),
    enabled: Boolean(account && companyId),
  });

  const nextLotNum = nextNumbersQuery.data?.lot;
  const nextBoxNum = nextNumbersQuery.data?.jobBox;

  // Compute automatic lot and box number previews once server numbers arrive.
  const autoNumbers = useMemo(() => {
    const lotPreviews = new Map<string, string>();
    const boxPreviews = new Map<string, string>();
    let lotCursor = nextLotNum;
    let boxCursor = nextBoxNum;
    for (const lot of lots) {
      if (lot.lotNo.trim()) {
        lotPreviews.set(lot.key, lot.lotNo.trim());
      } else if (lotCursor !== undefined) {
        lotPreviews.set(lot.key, String(lotCursor));
        lotCursor += 1;
      }
      for (const box of lot.boxes) {
        if (box.boxNo.trim()) {
          boxPreviews.set(box.key, box.boxNo.trim());
        } else if (boxCursor !== undefined) {
          boxPreviews.set(box.key, String(boxCursor));
          boxCursor += 1;
        }
      }
    }
    return { lotPreviews, boxPreviews };
  }, [lots, nextLotNum, nextBoxNum]);

  const printAfterSaveRef = useRef(false);
  const pendingDefaultWorkerRef = useRef<string | null>(null);
  const boxRowsRefs = useRef(new Map<string, BoxRowsHandle>());
  const pendingFocusBoxRef = useRef<{ lotKey: string; boxKey: string } | null>(
    null,
  );
  const prefillBaselineRef = useRef(false);

  const selectedWorkerRecord = useMemo(
    () =>
      (partyMastersQuery.data?.records ?? []).find(
        (record) => record.kind === "party" && record.id === jobWorkerId,
      ),
    [partyMastersQuery.data, jobWorkerId],
  );

  useEffect(() => {
    const waiting = pendingDefaultWorkerRef.current;
    if (!waiting || waiting !== jobWorkerId) return;
    if (selectedWorkerRecord?.kind !== "party") return;
    pendingDefaultWorkerRef.current = null;
    setDeliveryLocationId(selectedWorkerRecord.locations[0]?.id ?? null);
  }, [jobWorkerId, selectedWorkerRecord]);

  // Focus newly added box's gross weight field automatically.
  useEffect(() => {
    const pending = pendingFocusBoxRef.current;
    if (!pending) return;
    const handle = boxRowsRefs.current.get(pending.lotKey);
    if (!handle) return;
    pendingFocusBoxRef.current = null;
    handle.focusField(pending.boxKey, "grossKg");
  }, [lots]);

  // Load `rows=` or `redye=` prefill once on mount.
  const rowIdsKey = orderRowIds.join(",");
  const redyeKey = redyeSelections
    .map((s) => `${s.lotId}:${s.cones}`)
    .join(",");

  useEffect(() => {
    if (!hasOrderRowsPrefill && !hasRedyePrefill) return;
    if (!account || !companyId) return;
    const controller = new AbortController();
    setPrefillLoading(true);
    setPrefillError(null);

    if (hasOrderRowsPrefill) {
      void Promise.all([
        loadOrderRowsByIds(companyId, orderRowIds, controller.signal),
        appQueryClient
          .ensureQueryData(masterListQuery(account, "party"))
          .catch(() => undefined),
        appQueryClient
          .ensureQueryData(nextJobWorkNumbersQuery(account, companyId))
          .catch(() => undefined),
      ])
        .then(([rows, partyData]) => {
          if (controller.signal.aborted) return;
          if (!rows.length) {
            setPrefillError("No matching orders were found.");
            setPrefillLoading(false);
            return;
          }
          const builtQueue = buildQueueFromOrderRows(rows);
          setQueue(builtQueue);
          setQueueIndex(0);
          const first = builtQueue[0];
          if (first) {
            setJobWorkerId(first.jobWorkerId);
            const workerRecord = first.jobWorkerId
              ? partyData?.records.find(
                  (rec) => rec.kind === "party" && rec.id === first.jobWorkerId,
                )
              : undefined;
            if (workerRecord?.kind === "party") {
              pendingDefaultWorkerRef.current = null;
              setDeliveryLocationId(workerRecord.locations[0]?.id ?? null);
            } else if (first.jobWorkerId) {
              pendingDefaultWorkerRef.current = first.jobWorkerId;
            }
            setLots(first.lots);
          }
          prefillBaselineRef.current = true;
          setPrefillLoading(false);
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setPrefillError(friendlyError(error, "Could not load orders."));
          setPrefillLoading(false);
        });
    } else if (hasRedyePrefill) {
      void Promise.all([
        listJobWorkRejects(companyId, controller.signal),
        appQueryClient
          .ensureQueryData(masterListQuery(account, "party"))
          .catch(() => undefined),
        appQueryClient
          .ensureQueryData(nextJobWorkNumbersQuery(account, companyId))
          .catch(() => undefined),
      ])
        .then(([res, partyData]) => {
          if (controller.signal.aborted) return;
          const built = buildLotCardsFromRedye(redyeSelections, res.rejects);
          setJobWorkerId(built.jobWorkerId);
          const workerRecord = built.jobWorkerId
            ? partyData?.records.find(
                (rec) => rec.kind === "party" && rec.id === built.jobWorkerId,
              )
            : undefined;
          if (workerRecord?.kind === "party") {
            pendingDefaultWorkerRef.current = null;
            setDeliveryLocationId(workerRecord.locations[0]?.id ?? null);
          } else if (built.jobWorkerId) {
            pendingDefaultWorkerRef.current = built.jobWorkerId;
          }
          setLots(built.lots);
          prefillBaselineRef.current = true;
          setPrefillLoading(false);
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setPrefillError(
            friendlyError(error, "Could not load rejected cones."),
          );
          setPrefillLoading(false);
        });
    }

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by serialized ids
  }, [
    account,
    companyId,
    hasOrderRowsPrefill,
    hasRedyePrefill,
    rowIdsKey,
    redyeKey,
  ]);

  const jobWorkerOptions = useMemo<PickerOption[]>(() => {
    const opts = [...parties]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((party) => ({ id: party.id, name: party.name }));
    const savedId = draft?.jobWorkerId ?? initialRecord?.jobWorkerId;
    const savedName = draft?.jobWorkerName ?? initialRecord?.jobWorkerName;
    if (savedId && !opts.some((opt) => opt.id === savedId)) {
      opts.unshift({ id: savedId, name: savedName || "Job worker" });
    }
    return opts;
  }, [parties, draft?.jobWorkerId, draft?.jobWorkerName, initialRecord]);

  const qualityOptions = useMemo<PickerOption[]>(
    () => qualityPickerOptions(qualities),
    [qualities],
  );

  const colorOptions = useMemo<PickerOption[]>(() => {
    const opts = colorPickerOptions(colorsQuery.data?.records);
    for (const lot of lots) {
      if (
        lot.colorId &&
        lot.colorLabel &&
        !opts.some((opt) => opt.id === lot.colorId)
      ) {
        opts.unshift({ id: lot.colorId, name: lot.colorLabel });
      }
    }
    return opts;
  }, [colorsQuery.data, lots]);

  const colorNameById = useMemo(
    () => new Map(colorOptions.map((opt) => [opt.id, opt.name])),
    [colorOptions],
  );

  const workerLocations = useMemo<AddressOption[]>(() => {
    const opts: AddressOption[] =
      selectedWorkerRecord?.kind === "party"
        ? [...selectedWorkerRecord.locations]
        : [];
    const savedLocId =
      draft?.deliveryLocationId ?? initialRecord?.deliveryLocationId;
    const savedLocLabel =
      draft?.deliveryLocationLabel ?? initialRecord?.deliveryLocationLabel;
    const savedWorkerId = draft?.jobWorkerId ?? initialRecord?.jobWorkerId;
    if (
      savedLocId &&
      jobWorkerId === savedWorkerId &&
      savedLocLabel &&
      !opts.some((loc) => loc.id === savedLocId)
    ) {
      opts.unshift({ id: savedLocId, address: savedLocLabel });
    }
    return opts;
  }, [
    selectedWorkerRecord,
    draft?.deliveryLocationId,
    draft?.deliveryLocationLabel,
    draft?.jobWorkerId,
    initialRecord,
    jobWorkerId,
  ]);

  const activeLocationId =
    !partyMastersQuery.isSuccess ||
    (deliveryLocationId !== null &&
      workerLocations.some((loc) => loc.id === deliveryLocationId))
      ? deliveryLocationId
      : null;

  const locationLabel =
    workerLocations.find((loc) => loc.id === activeLocationId)?.address ??
    (activeLocationId !== null &&
    activeLocationId ===
      (draft?.deliveryLocationId ?? initialRecord?.deliveryLocationId)
      ? (draft?.deliveryLocationLabel ??
        initialRecord?.deliveryLocationLabel ??
        "")
      : "");

  const savedNo = initialRecord?.challanNo ?? null;
  const titleLead = savedNo
    ? undefined
    : isEditing
      ? "Edit job work"
      : hasRedyePrefill
        ? "Send for re-dyeing"
        : "New challan";
  const saveLatest = useRef<(print: boolean) => void>(() => {});
  const number = useChallanNumber({
    companyId,
    // A draft has no number until it is saved as a challan.
    type: isDraft || !makeChallan ? null : chosenType,
    typeKey: makeChallan ? typeId : NO_CHALLAN,
    date,
    saved: initialRecord,
    part: savedNo ? "head" : "which",
    disabled: locked || draftSaving,
    onResume: (print) => saveLatest.current(print),
  });

  const snapshot = useMemo(
    () => [
      date,
      jobWorkerId,
      activeLocationId,
      remarks,
      makeChallan,
      typeId,
      lots,
      tareItems,
      reason,
      number.typed,
    ],
    [
      date,
      jobWorkerId,
      activeLocationId,
      remarks,
      makeChallan,
      typeId,
      lots,
      tareItems,
      reason,
      number.typed,
    ],
  );
  const [baseline, setBaseline] = useState(snapshot);
  useEffect(() => {
    if (!prefillBaselineRef.current) return;
    prefillBaselineRef.current = false;
    setBaseline(snapshot);
  }, [snapshot]);

  const dirty = !prefillLoading && isSnapshotDirty(baseline, snapshot);
  const leave = useCleanLeave(
    dirty || draftSaving || locked,
    useCallback(() => setBaseline(snapshot), [snapshot]),
  );
  const {
    requestBack,
    confirmLeave,
    dialog: discardDialog,
  } = useDiscardGuard(dirty, () => leave(onBack));

  const chooseType = (next: string) => {
    if (next === NO_CHALLAN) {
      setMakeChallan(false);
      setTypeError(undefined);
      return;
    }
    const picked = types.find((type) => type.id === next);
    if (picked && picked.challanType !== "job_work") {
      confirmLeave(() => leave(() => onSwitchType?.(next)));
      return;
    }
    setMakeChallan(true);
    setTypeId(next);
    setTypeError(undefined);
  };

  const updateLot = useCallback((lotKey: string, patch: Partial<LotDraft>) => {
    setLots((current) =>
      current.map((lot) => (lot.key === lotKey ? { ...lot, ...patch } : lot)),
    );
  }, []);

  const removeLot = useCallback((lotKey: string) => {
    setLots((current) => current.filter((lot) => lot.key !== lotKey));
  }, []);

  const addBox = useCallback(
    (lotKey: string, copyFrom?: Pick<JobWorkBox, "cones" | "packType">) => {
      const newBoxKey = randomId();
      pendingFocusBoxRef.current = { lotKey, boxKey: newBoxKey };
      setLots((current) =>
        current.map((lot) => {
          if (lot.key !== lotKey) return lot;
          const last = copyFrom ?? lot.boxes.at(-1);
          return {
            ...lot,
            boxes: [
              ...lot.boxes,
              {
                key: newBoxKey,
                boxNo: "",
                cones: last?.cones ?? "",
                grossKg: "",
                packingTareKg: "",
                skipTareIds: [],
                packType: last?.packType ?? "box",
              },
            ],
          };
        }),
      );
    },
    [],
  );

  const updateBox = useCallback(
    (lotKey: string, boxKey: string, patch: Partial<JobWorkBox>) => {
      setLots((current) =>
        current.map((lot) => {
          if (lot.key !== lotKey) return lot;
          return {
            ...lot,
            boxes: lot.boxes.map((box) =>
              box.key === boxKey ? { ...box, ...patch } : box,
            ),
          };
        }),
      );
    },
    [],
  );

  const removeBox = useCallback((lotKey: string, boxKey: string) => {
    setLots((current) =>
      current.map((lot) => {
        if (lot.key !== lotKey) return lot;
        if (lot.boxes.length <= 1) return lot;
        return { ...lot, boxes: lot.boxes.filter((box) => box.key !== boxKey) };
      }),
    );
  }, []);

  const buildFields = useCallback((): JobWorkFields | null => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      notifyFormErrors("Choose a valid date.");
      return null;
    }
    if (makeChallan && !initialRecord?.challanNo && !chosenType) {
      setTypeError("Choose a challan type.");
      notifyFormErrors("Choose a challan type.");
      return null;
    }
    if (!jobWorkerId) {
      notifyFormErrors("Choose a job worker.");
      return null;
    }
    const jobWorkerName =
      parties.find((p) => p.id === jobWorkerId)?.name ??
      draft?.jobWorkerName ??
      initialRecord?.jobWorkerName ??
      "";
    const parsed = jobWorkFieldsSchema.safeParse({
      companyId,
      date,
      jobWorkerId,
      jobWorkerName,
      deliveryLocationId: activeLocationId,
      deliveryLocationLabel: activeLocationId === null ? "" : locationLabel,
      remarks: remarks.trim(),
      makeChallan,
      typeId: makeChallan ? typeId : null,
      tareItems,
      lots: lots.map((lot) => ({
        key: lot.key,
        ...(lot.id ? { id: lot.id } : {}),
        lotNo: lot.lotNo.trim(),
        denier: lot.denier.trim(),
        colorId: lot.colorId,
        colorLabel: lot.colorId
          ? (colorNameById.get(lot.colorId) ?? lot.colorLabel)
          : "",
        allocations: lot.allocations,
        redyeOf: lot.redyeOf,
        boxes: lot.boxes.map((box) => ({
          key: box.key,
          boxNo: box.boxNo.trim(),
          cones: box.cones.trim(),
          grossKg: box.grossKg.trim(),
          packingTareKg: box.packingTareKg.trim(),
          skipTareIds: box.skipTareIds,
          packType: box.packType,
        })),
      })),
    });
    if (!parsed.success) {
      notifyFormErrors(parsed.error.issues.map((issue) => issue.message));
      return null;
    }
    return parsed.data;
  }, [
    date,
    jobWorkerId,
    parties,
    draft?.jobWorkerName,
    initialRecord?.jobWorkerName,
    companyId,
    activeLocationId,
    locationLabel,
    remarks,
    makeChallan,
    typeId,
    chosenType,
    initialRecord?.challanNo,
    lots,
    tareItems,
    colorNameById,
  ]);

  const handleSaveDraft = () => {
    if (locked || draftSaving) return;
    const jobWorkerName =
      parties.find((p) => p.id === jobWorkerId)?.name ??
      draft?.jobWorkerName ??
      initialRecord?.jobWorkerName ??
      "";
    const parsed = challanDraftFieldsSchema.safeParse({
      companyId,
      challanType: "job_work",
      date,
      jobWorkerId,
      jobWorkerName,
      deliveryLocationId: activeLocationId,
      deliveryLocationLabel: activeLocationId === null ? "" : locationLabel,
      remarks: remarks.trim(),
      makeChallan,
      typeId: makeChallan ? typeId : null,
      typeName: makeChallan ? (chosenType?.name ?? "") : "",
      tareItems,
      lots: lots.map((lot) => ({
        key: lot.key,
        lotNo: lot.lotNo.trim(),
        denier: lot.denier.trim(),
        colorId: lot.colorId,
        colorLabel: lot.colorId
          ? (colorNameById.get(lot.colorId) ?? lot.colorLabel)
          : "",
        allocations: lot.allocations,
        redyeOf: lot.redyeOf,
        boxes: lot.boxes,
      })),
      rows: [],
    });
    if (!parsed.success) {
      notifyFormErrors(parsed.error.issues.map((issue) => issue.message));
      return;
    }
    setDraftSaving(true);
    void saveDraftOnce((reference) =>
      saveChallanDraft(
        companyId,
        { fields: parsed.data, revision: draft?.revision ?? null },
        draft?.id ?? null,
        reference,
      ),
    )
      .then((saved) => {
        storeChallanDraft(companyId, saved.draft);
        toast.success("Draft saved", {
          description: "Find it in Challans, under Drafts.",
        });
        void invalidateFlowQueries(companyId);
        leave(() => onSaved(saved.draft.id));
      })
      .catch((error: unknown) => {
        toast.error("Could not save the draft", {
          description: friendlyError(error),
        });
      })
      .finally(() => setDraftSaving(false));
  };

  const handleSubmit = (shouldPrint: boolean) => {
    if (locked || draftSaving) return;
    if (number.holdSave(shouldPrint)) return;
    printAfterSaveRef.current = shouldPrint && makeChallan;
    const fields = buildFields();
    if (!fields) {
      printAfterSaveRef.current = false;
      return;
    }

    const doPrint = printAfterSaveRef.current;
    printAfterSaveRef.current = false;
    const savedIdRef = { current: "" };
    const payload = {
      revision: initialRecord?.revision ?? null,
      reason: reason.trim(),
      ...(number.typed ? { typedNumber: number.typed } : {}),
      ...(draft?.id ? { draftId: draft.id } : {}),
      fields,
    };

    save(
      payload,
      async (body, reference) => {
        const res = await saveJobWorkRecord(
          body,
          initialRecord?.id ?? null,
          reference,
        );
        savedIdRef.current = res.id;
        return res;
      },
      () => {
        const savedId = savedIdRef.current;
        void invalidateFlowQueries(companyId);
        // The Challans list and the next number both changed.
        if (makeChallan && chosenType)
          rememberChallanType(companyId, chosenType);

        if (doPrint && savedId) {
          if (onPrintSaved) {
            onPrintSaved(savedId);
          } else {
            void import("@kataria-syntex/app-core/job-work-flow")
              .then(({ readJobWorkRecord }) =>
                readJobWorkRecord(companyId, savedId),
              )
              .then((detail) => printJobWorkRecord(detail.record))
              .catch((error: unknown) => {
                toast.error("Saved, but not printed", {
                  description: friendlyError(error),
                });
              });
          }
        }

        // Advance queue when sending rows across multiple job workers.
        if (queue.length > 1 && queueIndex < queue.length - 1) {
          const nextIndex = queueIndex + 1;
          const nextItem = queue[nextIndex];
          toast.success(`Saved ${queueIndex + 1} of ${queue.length}`, {
            description: "Now the next job worker.",
          });
          setQueueIndex(nextIndex);
          setJobWorkerId(nextItem.jobWorkerId);
          const nextWorkerRecord = nextItem.jobWorkerId
            ? partyMastersQuery.data?.records.find(
                (rec) =>
                  rec.kind === "party" && rec.id === nextItem.jobWorkerId,
              )
            : undefined;
          if (nextWorkerRecord?.kind === "party") {
            pendingDefaultWorkerRef.current = null;
            setDeliveryLocationId(nextWorkerRecord.locations[0]?.id ?? null);
          } else if (nextItem.jobWorkerId) {
            pendingDefaultWorkerRef.current = nextItem.jobWorkerId;
          } else {
            setDeliveryLocationId(null);
          }
          setLots(nextItem.lots);
          setTareItems([]);
          setRemarks("");
          number.reset();
          prefillBaselineRef.current = true;
          return;
        }

        toast.success(
          isEditing
            ? "Job work updated"
            : makeChallan
              ? "Challan saved"
              : "Job work saved",
          {
            ...(isEditing || makeChallan
              ? {}
              : { description: "No challan was made." }),
          },
        );
        const savedTypeId = makeChallan
          ? (chosenType?.id ?? initialRecord?.typeId ?? undefined)
          : undefined;
        leave(() => onSaved(savedId, savedTypeId));
      },
      number.refused,
    );
  };
  useLayoutEffect(() => {
    saveLatest.current = handleSubmit;
  });

  const weights = sumBoxMetrics(
    lots.flatMap((lot) =>
      lot.boxes.map((box) => computeBoxMetrics(box, tareItems)),
    ),
  );

  const title = isDraft
    ? "Edit job work draft"
    : titleLead === undefined
      ? slashTitle(number.shown ?? savedNo ?? "", "Edit")
      : titleLead === "New challan"
        ? slashTitle(
            titleLead,
            makeChallan ? (number.shown ?? "…") : "No number",
          )
        : slashTitle(titleLead, makeChallan ? number.shown : null);

  const remarksId = useId();
  const reasonId = useId();

  const waitingForDraftType = Boolean(
    isDraft &&
    makeChallan &&
    typeId &&
    !chosenType &&
    typeChoicesQuery.isPending,
  );
  if ((prefillLoading && !prefillError) || waitingForDraftType) {
    return (
      <FormLayerSkeleton
        form="jobWork"
        noChallan={!makeChallan}
        title={title}
        nextNumber={chosenType?.nextChallanNo}
        onBack={requestBack}
      />
    );
  }

  const actions = (
    <>
      {!isEditing && (
        <Button
          type="button"
          variant="outline"
          disabled={locked || draftSaving || prefillLoading}
          onClick={handleSaveDraft}
        >
          Save draft
        </Button>
      )}
      {makeChallan && (
        <LoadingButton
          type="button"
          variant="outline"
          loading={locked}
          disabled={draftSaving || prefillLoading}
          onClick={() => void handleSubmit(true)}
        >
          <Printer aria-hidden />
          Save &amp; print
        </LoadingButton>
      )}
      <LoadingButton
        type="button"
        loading={locked}
        disabled={draftSaving || prefillLoading}
        onClick={() => void handleSubmit(false)}
      >
        {isEditing ? "Save changes" : makeChallan ? "Save challan" : "Save"}
      </LoadingButton>
    </>
  );

  return (
    <WorkPage
      id="job-work-form"
      width="wide"
      title={title}
      titleNumber={number.titleNumber}
      onBack={requestBack}
      actions={actions}
      actionsClassName="form-page-actions"
    >
      {recovery && (
        <div className="flex flex-wrap gap-(--space-2) mb-(--space-3)">
          <OperationSaveRecovery {...operationSave} />
        </div>
      )}

      {queue.length > 1 && (
        <div className="jw-queue-banner" role="status">
          <span>
            <strong>
              {queueIndex + 1} of {queue.length}
            </strong>{" "}
            {queue[queueIndex]?.jobWorkerName
              ? `· ${queue[queueIndex].jobWorkerName}`
              : "· Choose job worker"}
          </span>
          <span className="text-muted-foreground">
            One challan per job worker
          </span>
        </div>
      )}

      {prefillError ? (
        <ScreenNotice tone="error">{prefillError}</ScreenNotice>
      ) : (
        <div className="grid gap-(--space-4)">
          <section className="jw-send-top">
            <div className="jw-send-header">
              <ChallanTypeField
                types={types}
                value={makeChallan ? typeId : NO_CHALLAN}
                saved={
                  initialRecord?.challanNo && initialRecord.typeId
                    ? { id: initialRecord.typeId, name: initialRecord.typeName }
                    : null
                }
                allowNone
                error={typeError}
                disabled={locked}
                onChange={chooseType}
              />
              <DateField
                label="Challan date"
                value={date}
                onChange={setDate}
                required
              />
              <PickerField
                label="Job worker"
                value={jobWorkerId}
                options={jobWorkerOptions}
                placeholder="Choose job worker"
                required
                onChange={(nextId) => {
                  setJobWorkerId(nextId);
                  if (!nextId) {
                    setDeliveryLocationId(null);
                    pendingDefaultWorkerRef.current = null;
                  } else {
                    pendingDefaultWorkerRef.current = nextId;
                  }
                }}
              />
              <DeliveryAddressField
                partyId={jobWorkerId}
                locations={workerLocations}
                value={activeLocationId}
                placeholder="Choose job worker first"
                onChange={setDeliveryLocationId}
              />
            </div>

            {isEditing && (
              <Field>
                <FieldLabel htmlFor={reasonId}>Edit note</FieldLabel>
                <Input
                  id={reasonId}
                  maxLength={1000}
                  value={reason}
                  disabled={locked}
                  onChange={(event) => setReason(event.target.value)}
                />
              </Field>
            )}
          </section>

          <section className="grid gap-(--space-3)" aria-label="Lots">
            <TareBar
              options={tareOptions}
              items={tareItems}
              rows={lots.flatMap((lot) =>
                lot.boxes.map((box) => ({
                  key: box.key,
                  label: boxLabel(
                    box.boxNo,
                    autoNumbers.boxPreviews.get(box.key),
                    lot.denier,
                  ),
                  skipTareIds: box.skipTareIds,
                })),
              )}
              disabled={locked}
              onChangeItems={(next) => {
                setTareItems(next);
                patchSkips({ keep: next });
              }}
              onSkip={(itemId, rowKeys, skip) =>
                patchSkips({ itemId, rowKeys, skip })
              }
            />
            {(() => {
              const lotNodes = lots.map((lot, lotIndex) => {
                const totals = computeLotTotals(lot.boxes, tareItems);
                const autoLot = autoNumbers.lotPreviews.get(lot.key) ?? "";
                const target = lot.targetCones;
                const filledCones = totals.sentCones ?? 0;
                const matched =
                  target !== null && filledCones === target && target > 0;
                const progressText =
                  target !== null
                    ? `${fmtInt(filledCones)} of ${fmtInt(target)} cones`
                    : totals.sentCones !== null
                      ? `${fmtInt(totals.sentCones)} cones`
                      : "";

                const denierField = (
                  <PickerField
                    label="Denier"
                    accessibleLabel={`Denier, lot ${lotIndex + 1}`}
                    value={lot.denier || null}
                    options={qualityOptions}
                    placeholder="Choose denier"
                    required
                    onChange={(denier) =>
                      updateLot(lot.key, { denier: denier ?? "" })
                    }
                  />
                );
                const colorField = (
                  <PickerField
                    label="Color"
                    accessibleLabel={`Color, lot ${lotIndex + 1}`}
                    value={lot.colorId}
                    options={colorOptions}
                    placeholder="Choose color"
                    optional
                    clearLabel="Blank"
                    onChange={(colorId) =>
                      updateLot(lot.key, {
                        colorId,
                        colorLabel: colorId
                          ? (colorNameById.get(colorId) ?? "")
                          : "",
                      })
                    }
                  />
                );
                const lotInput = (
                  <Input
                    id={`${lot.key}-lot`}
                    type="text"
                    maxLength={60}
                    placeholder={autoLot}
                    value={lot.lotNo}
                    disabled={locked}
                    aria-label={`Lot number, lot ${lotIndex + 1}`}
                    className="tabular-nums br-input-auto"
                    onChange={(event) =>
                      updateLot(lot.key, { lotNo: event.target.value })
                    }
                  />
                );
                const badges = (lot.redyeOf.length > 0 || lot.locked) && (
                  <>
                    {lot.redyeOf.length > 0 && (
                      <Badge variant="warning">Re-dye</Badge>
                    )}
                    {lot.locked && (
                      <Badge variant="info">Has returns or re-dye</Badge>
                    )}
                  </>
                );
                const chips = (lot.allocations.length > 0 ||
                  lot.redyeOf.length > 0) && (
                  <div className="jw-lot-meta-list">
                    {lot.allocations.map((alloc) => (
                      <span key={alloc.orderId} className="jw-lot-meta-chip">
                        {alloc.partyName || "Order"} {alloc.orderNo}
                        {alloc.cones !== null
                          ? ` · ${fmtInt(alloc.cones)} cones`
                          : ""}
                      </span>
                    ))}
                    {lot.redyeOf.map((ref) => (
                      <span key={ref.lotId} className="jw-lot-meta-chip">
                        Re-dye from Lot {ref.lotNo} · {fmtInt(ref.cones)} cones
                      </span>
                    ))}
                  </div>
                );
                const lotField = (
                  <Field>
                    <FieldLabel htmlFor={`${lot.key}-lot`}>Lot</FieldLabel>
                    {lotInput}
                  </Field>
                );
                const progress = (
                  <div className="flex flex-wrap items-baseline gap-(--space-2)">
                    {progressText && (
                      <span
                        className={`jw-lot-progress${matched ? " jw-ok-ink" : ""}`}
                        role="status"
                      >
                        {progressText}
                      </span>
                    )}
                    {totals.sentKg !== null && (
                      <span className="jw-lot-progress-sub">
                        {progressText ? "· " : ""}
                        {fmtKg(totals.sentKg)} kg
                      </span>
                    )}
                  </div>
                );
                const removable = lots.length > 1 && !lot.locked;
                // A lone box already shows its own cones and weight in the row.
                const showsTotals = target !== null || lot.boxes.length > 1;
                const boxRows = (
                  <BoxRows
                    key={lot.key}
                    ref={(handle) => {
                      if (handle) boxRowsRefs.current.set(lot.key, handle);
                      else boxRowsRefs.current.delete(lot.key);
                    }}
                    groupId={lot.key}
                    groupLabel={`lot ${lotIndex + 1}`}
                    rows={lot.boxes.map((box) => {
                      const { tare, netKg } = computeBoxMetrics(box, tareItems);
                      return {
                        ...box,
                        tare,
                        netKg,
                        renderCones: (props) => (
                          <ConesInputWithSuggestions
                            {...props}
                            companyId={companyId}
                            denier={lot.denier}
                            workerId={jobWorkerId}
                          />
                        ),
                      };
                    })}
                    hasTareItems={tareItems.length > 0}
                    onSkipTare={(boxKey, itemId, skip) =>
                      patchSkips({ itemId, rowKeys: [boxKey], skip })
                    }
                    boxPreviews={lot.boxes.map(
                      (box) => autoNumbers.boxPreviews.get(box.key) ?? "",
                    )}
                    phone={phone}
                    disabled={locked}
                    onChange={(boxKey, change) =>
                      updateBox(lot.key, boxKey, change)
                    }
                    onAdd={(copyFrom) => addBox(lot.key, copyFrom)}
                    onRemove={(boxKey) => removeBox(lot.key, boxKey)}
                    lotCells={[
                      {
                        key: "lot",
                        span: TYPED_LOT_SPANS.lot,
                        content: lotField,
                      },
                      {
                        key: "denier",
                        span: TYPED_LOT_SPANS.denier,
                        content: denierField,
                      },
                      {
                        key: "color",
                        content: colorField,
                      },
                    ]}
                    lotNote={
                      badges || chips ? (
                        <>
                          {badges}
                          {chips}
                        </>
                      ) : undefined
                    }
                    groupProps={{
                      className: "jw-lot-rows",
                      "data-jw-lot": lot.key,
                    }}
                    onRemoveGroup={
                      removable ? () => removeLot(lot.key) : undefined
                    }
                    footerStart={
                      phone ? progress : showsTotals ? progress : undefined
                    }
                  />
                );
                if (!phone) return boxRows;
                return (
                  <article
                    key={lot.key}
                    data-jw-lot={lot.key}
                    className="jw-lot-card"
                  >
                    {(badges || removable) && (
                      <div className="jw-lot-card-head">
                        <div className="flex flex-wrap items-center gap-(--space-2)">
                          {badges}
                        </div>
                        {removable && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            shape="circle"
                            aria-label={`Remove lot ${lotIndex + 1}`}
                            onClick={() => removeLot(lot.key)}
                          >
                            <Trash aria-hidden />
                          </Button>
                        )}
                      </div>
                    )}
                    <div className="dc-group-fields">
                      {lotField}
                      {denierField}
                      {colorField}
                    </div>
                    {chips}
                    {boxRows}
                  </article>
                );
              });
              return phone ? (
                lotNodes
              ) : (
                <LotCards label="Lots and boxes">{lotNodes}</LotCards>
              );
            })()}

            <div className="dc-groups-toolbar">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={locked}
                onClick={() =>
                  setLots((current) => [...current, makeEmptyLot()])
                }
              >
                <Plus aria-hidden />
                Add lot
              </Button>
            </div>
          </section>

          <ChallanFoot totals={weights}>
            <Field>
              <FieldLabel htmlFor={remarksId}>Remarks</FieldLabel>
              <Textarea
                id={remarksId}
                rows={3}
                maxLength={1000}
                value={remarks}
                disabled={locked}
                onChange={(event) => setRemarks(event.target.value)}
              />
            </Field>
          </ChallanFoot>
        </div>
      )}

      {number.dialog}
      {discardDialog}
    </WorkPage>
  );
}
