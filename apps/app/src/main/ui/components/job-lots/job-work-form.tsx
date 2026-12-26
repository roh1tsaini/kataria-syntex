/**
 * Job Work send form: create, edit, convert drafts, send from ticked order
 * rows (`rows=`, grouped by job worker into "1 of 2" challans), and send
 * rejects for re-dyeing (`redye=`).
 *
 * Keyboard-first while weighing: Enter advances to the next field, pressing
 * Enter on the last field of a lot's last box adds a box copying cones and
 * tare from the last box and focuses gross weight.
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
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
import {
  challanDraftFieldsSchema,
  type ChallanDraftRecord,
} from "@kataria-syntex/shared/challan";
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { randomId } from "@kataria-syntex/app-core/id";
import {
  listJobWorkRejects,
  listOrderRows,
  saveJobWorkRecord,
} from "@kataria-syntex/app-core/job-work-flow";
import { saveChallanDraft } from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  invalidateFlowQueries,
  nextJobWorkNumbersQuery,
  pastConesQuery,
} from "@/lib/job-work-flow-queries";
import {
  invalidateOperations,
  storeChallanDraft,
} from "@/lib/operation-queries";
import { colorPickerOptions, qualityPickerOptions } from "@/lib/master-options";
import { printJobWorkRecord } from "@/lib/operation-print";
import { registerAccountKey } from "@/lib/query";
import { masterListQuery } from "@/lib/register-queries";
import { useMasters } from "@/store/masters";
import {
  BoxRows,
  BoxTable,
  type BoxRowConesRenderProps,
  type BoxRowsHandle,
} from "@/ui/components/box-rows";
import {
  DeliveryAddressField,
  type AddressOption,
} from "@/ui/components/delivery-address-field";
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
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useOperationSave } from "@/ui/hooks/use-operation-save";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";
import "./job-lots.css";

export type RedyeSelection = {
  lotId: string;
  cones: number;
};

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

function makeEmptyBox(copyFrom?: JobWorkBox): JobWorkBox {
  return {
    key: randomId(),
    boxNo: "",
    cones: copyFrom?.cones ?? "",
    grossKg: "",
    tareKg: copyFrom?.tareKg ?? "",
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

async function loadOrderRowsByIds(
  companyId: string,
  ids: readonly string[],
  signal?: AbortSignal,
): Promise<OrderRowItem[]> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return [];
  const found = new Map<string, OrderRowItem>();
  for (let start = 0; start < unique.length; start += 200) {
    const chunk = unique.slice(start, start + 200);
    const result = await listOrderRows(
      { company: companyId, ids: chunk, sort: "date", direction: "desc" },
      undefined,
      signal,
    );
    for (const row of result.rows) {
      found.set(row.id.toLowerCase(), row);
    }
  }
  return ids
    .map((id) => found.get(id.toLowerCase()))
    .filter((row): row is OrderRowItem => Boolean(row));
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
        orderId: row.orderId,
        orderNo: row.orderNo,
        partyName: row.partyName,
        orderLineId: row.id,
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
          {
            key: randomId(),
            boxNo: "",
            cones:
              suggested.totalCones !== null && suggested.totalCones > 0
                ? String(suggested.totalCones)
                : "",
            grossKg: "",
            tareKg: "",
          },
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
      boxes: [
        {
          key: randomId(),
          boxNo: "",
          cones: String(totalCones),
          grossKg: "",
          tareKg: "",
        },
      ],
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
  onBack,
  onSaved,
  onPrintSaved,
}: {
  companyId: string;
  initialRecord?: JobWorkRecord | null;
  lotStates?: readonly JobWorkLotStateRecord[];
  draft?: ChallanDraftRecord | null;
  orderRowIds?: readonly string[];
  redyeSelections?: readonly RedyeSelection[];
  onBack: () => void;
  onSaved: (savedId?: string) => void;
  onPrintSaved?: (recordId: string) => void;
}) {
  const phone = useFormFactor();
  const account = useAuth((state) => registerAccountKey(state.user));
  const parties = useMasters((state) => state.parties);
  const qualities = useMasters((state) => state.qualities);
  const operationSave = useOperationSave("job_work");
  const { save, locked, recovery } = operationSave;
  const [draftSaving, setDraftSaving] = useState(false);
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

  const nextNumbersQuery = useQuery({
    ...nextJobWorkNumbersQuery(account, companyId, date),
    enabled: Boolean(account && companyId),
  });

  const nextLotNum = nextNumbersQuery.data?.lot ?? 1;
  const nextBoxNum = nextNumbersQuery.data?.jobBox ?? 1;
  const nextChallanPreview = nextNumbersQuery.data?.jobChallan ?? "";

  // Compute automatic lot and box number previews across the form.
  const autoNumbers = useMemo(() => {
    let lotCursor = nextLotNum;
    let boxCursor = nextBoxNum;
    const lotPreviews = new Map<string, string>();
    const boxPreviews = new Map<string, string>();
    for (const lot of lots) {
      if (lot.lotNo.trim()) {
        lotPreviews.set(lot.key, lot.lotNo.trim());
      } else {
        lotPreviews.set(lot.key, String(lotCursor));
        lotCursor += 1;
      }
      for (const box of lot.boxes) {
        if (box.boxNo.trim()) {
          boxPreviews.set(box.key, box.boxNo.trim());
        } else {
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
      void loadOrderRowsByIds(companyId, orderRowIds, controller.signal)
        .then((rows) => {
          if (controller.signal.aborted) return;
          if (!rows.length) {
            setPrefillError("No matching order rows were found.");
            setPrefillLoading(false);
            return;
          }
          const builtQueue = buildQueueFromOrderRows(rows);
          setQueue(builtQueue);
          setQueueIndex(0);
          const first = builtQueue[0];
          if (first) {
            setJobWorkerId(first.jobWorkerId);
            if (first.jobWorkerId) {
              pendingDefaultWorkerRef.current = first.jobWorkerId;
            }
            setLots(first.lots);
          }
          prefillBaselineRef.current = true;
          setPrefillLoading(false);
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setPrefillError(friendlyError(error, "Could not load order rows."));
          setPrefillLoading(false);
        });
    } else if (hasRedyePrefill) {
      void listJobWorkRejects(companyId, controller.signal)
        .then((res) => {
          if (controller.signal.aborted) return;
          const built = buildLotCardsFromRedye(redyeSelections, res.rejects);
          setJobWorkerId(built.jobWorkerId);
          if (built.jobWorkerId) {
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

  const snapshot = useMemo(
    () => [
      date,
      jobWorkerId,
      activeLocationId,
      remarks,
      makeChallan,
      lots,
      reason,
    ],
    [date, jobWorkerId, activeLocationId, remarks, makeChallan, lots, reason],
  );
  const [baseline, setBaseline] = useState(snapshot);
  useEffect(() => {
    if (!prefillBaselineRef.current) return;
    prefillBaselineRef.current = false;
    setBaseline(snapshot);
  }, [snapshot]);

  const { requestBack, dialog: discardDialog } = useDiscardGuard(
    !prefillLoading && isSnapshotDirty(baseline, snapshot),
    onBack,
  );

  const updateLot = useCallback((lotKey: string, patch: Partial<LotDraft>) => {
    setLots((current) =>
      current.map((lot) => (lot.key === lotKey ? { ...lot, ...patch } : lot)),
    );
  }, []);

  const removeLot = useCallback((lotKey: string) => {
    setLots((current) => current.filter((lot) => lot.key !== lotKey));
  }, []);

  const addBox = useCallback(
    (lotKey: string, copyFrom?: { cones: string; tareKg: string }) => {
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
                tareKg: last?.tareKg ?? "",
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
          tareKg: box.tareKg.trim(),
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
    lots,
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
    void saveChallanDraft(
      companyId,
      { fields: parsed.data, revision: draft?.revision ?? null },
      draft?.id ?? null,
    )
      .then((saved) => {
        storeChallanDraft(companyId, saved.draft);
        toast.success(draft ? "Draft updated" : "Draft saved", {
          description: "Open it from Drafts in Challans.",
        });
        setBaseline(snapshot);
        void invalidateFlowQueries(companyId);
        onSaved(saved.draft.id);
      })
      .catch((error: unknown) => {
        toast.error("Could not save draft", {
          description: friendlyError(error),
        });
      })
      .finally(() => setDraftSaving(false));
  };

  const handleSubmit = (shouldPrint: boolean) => {
    if (locked || draftSaving) return;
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
        if (draft?.id) {
          void invalidateOperations(companyId).catch(() => undefined);
        }
        setBaseline(snapshot);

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
                toast.error("Saved, but could not print", {
                  description: friendlyError(error),
                });
              });
          }
        }

        // Advance queue when sending rows across multiple job workers.
        if (queue.length > 1 && queueIndex < queue.length - 1) {
          const nextIndex = queueIndex + 1;
          const nextItem = queue[nextIndex];
          toast.success(
            `Saved ${queueIndex + 1} of ${queue.length}. Ready for next job worker.`,
          );
          setQueueIndex(nextIndex);
          setJobWorkerId(nextItem.jobWorkerId);
          if (nextItem.jobWorkerId) {
            pendingDefaultWorkerRef.current = nextItem.jobWorkerId;
          } else {
            setDeliveryLocationId(null);
          }
          setLots(nextItem.lots);
          setRemarks("");
          prefillBaselineRef.current = true;
          return;
        }

        toast.success(
          isEditing
            ? "Job work updated"
            : makeChallan
              ? "Job Work Challan saved"
              : "Job work saved without challan",
        );
        onSaved(savedId);
      },
    );
  };

  const title = isEditing
    ? initialRecord?.challanNo
      ? `Edit ${initialRecord.challanNo}`
      : "Edit job work"
    : isDraft
      ? "Edit job work draft"
      : hasRedyePrefill
        ? "Send for re-dyeing"
        : "New Job Work Challan";

  const remarksId = useId();
  const reasonId = useId();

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
          Save and print
        </LoadingButton>
      )}
      <LoadingButton
        type="button"
        loading={locked}
        disabled={draftSaving || prefillLoading}
        onClick={() => void handleSubmit(false)}
      >
        <Save aria-hidden />
        Save
      </LoadingButton>
    </>
  );

  return (
    <WorkPage
      id="job-work-form"
      width="wide"
      title={title}
      description={
        makeChallan && !isEditing && nextChallanPreview
          ? `Next challan ${nextChallanPreview}`
          : undefined
      }
      onBack={requestBack}
      actions={actions}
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
      ) : prefillLoading ? (
        <ScreenNotice tone="info">Loading selected rows…</ScreenNotice>
      ) : (
        <div className="grid gap-(--space-4)">
          <section className="jw-send-top">
            <div className="jw-send-header">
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
              <DateField
                label="Date"
                value={date}
                onChange={setDate}
                required
              />
              <label className="jw-switch-row">
                <SwitchPrimitive.Root
                  checked={makeChallan}
                  disabled={locked}
                  onCheckedChange={setMakeChallan}
                  className="jw-switch-track"
                  aria-label="Make challan"
                >
                  <SwitchPrimitive.Thumb className="jw-switch-thumb" />
                </SwitchPrimitive.Root>
                <span>Make challan</span>
                {!makeChallan && (
                  <Badge variant="secondary">No challan number</Badge>
                )}
              </label>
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
            {(() => {
              const lotNodes = lots.map((lot, lotIndex) => {
                const totals = computeLotTotals(lot.boxes);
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
                    type="text"
                    maxLength={60}
                    placeholder={autoLot || "Auto"}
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
                      <span
                        key={alloc.orderLineId}
                        className="jw-lot-meta-chip"
                      >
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
                    rows={lot.boxes.map((box) => ({
                      ...box,
                      renderCones: (props) => (
                        <ConesInputWithSuggestions
                          {...props}
                          companyId={companyId}
                          denier={lot.denier}
                          workerId={jobWorkerId}
                        />
                      ),
                    }))}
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
                    lead={
                      <>
                        <td>{lotInput}</td>
                        <td>{denierField}</td>
                        <td>{colorField}</td>
                      </>
                    }
                    groupProps={{
                      className: "jw-lot-rows",
                      "data-jw-lot": lot.key,
                    }}
                    onRemoveGroup={
                      removable ? () => removeLot(lot.key) : undefined
                    }
                    footerStart={
                      phone ? (
                        progress
                      ) : badges || chips || showsTotals ? (
                        <>
                          {badges}
                          {chips}
                          {showsTotals && progress}
                        </>
                      ) : undefined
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
                    <div className="jw-lot-card-fields">
                      {denierField}
                      {colorField}
                      <Field>
                        <FieldLabel>Lot number</FieldLabel>
                        {lotInput}
                      </Field>
                    </div>
                    {chips}
                    {boxRows}
                  </article>
                );
              });
              return phone ? (
                lotNodes
              ) : (
                <BoxTable label="Lots and boxes">{lotNodes}</BoxTable>
              );
            })()}

            <div>
              <Button
                type="button"
                variant="outline"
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

          <Field>
            <FieldLabel htmlFor={remarksId}>Remarks</FieldLabel>
            <Textarea
              id={remarksId}
              rows={1}
              maxLength={1000}
              value={remarks}
              disabled={locked}
              className="jw-remarks-auto"
              onChange={(event) => {
                setRemarks(event.target.value);
                event.currentTarget.style.height = "auto";
                event.currentTarget.style.height = `${event.currentTarget.scrollHeight}px`;
              }}
            />
          </Field>
        </div>
      )}

      {discardDialog}
    </WorkPage>
  );
}
