import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import { newMaster, type MasterRecord } from "@kataria-syntex/shared/masters";
import { IN_HOUSE_PARTY_ID } from "@kataria-syntex/shared/master-kinds";
import {
  jobSendExpectedReturnKg,
  roundJobKg,
} from "@kataria-syntex/shared/job-work-core";
import {
  isTooPreciseWeight,
  weightPrecisionError,
} from "@kataria-syntex/shared/grams";
import {
  jobSendSchema,
  type JobSend,
  type JobSendColorPlanInput,
  type JobSendInput,
  type JobStock,
} from "@kataria-syntex/shared/job-work";
import { randomId } from "@kataria-syntex/app-core/id";
import {
  JobSendCreateSaveController,
  type JobSendCreateSaveState,
} from "@kataria-syntex/app-core/job-send-create-save";
import { useJobWorkPicks } from "@kataria-syntex/app-core/job-work";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastSuccess } from "@kataria-syntex/app-core/toast";
import { saveMasterRecord } from "@/lib/business-api";
import { colorPickerOption } from "@/lib/master-options";
import { readWorkerSaveContext } from "@/lib/worker-save-context";
import { useMasters } from "@/store/masters";
import { DisclosureGroup, DisclosureRow } from "./disclosure-row";
import { JobField, jobNumber } from "./job-work-fields";
import { PickerField, type PickerOption } from "./ui/picker";
import { focusFirstInvalid } from "./ui/row-sheet";
import { DateField, todayIso } from "./ui/date-field";
import { Button } from "./ui/button";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "./ui/sliding-choice";
import { Field, FieldError, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { ScreenNotice } from "./screen-notice";
import { RegisterFilterField } from "./register-controls";
import { WorkPage } from "./work-page";
import { LoadingButton } from "./loading-button";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { Checkbox } from "@/ui/components/ui/checkbox";
import "@/ui/styles/job-work.css";

const SendPicker = memo(PickerField);

/** Module scope: the field sheet re-maps its options whenever the array
 *  identity changes, so a fresh literal per render rebuilt every row. */
const SEND_MATERIAL_OPTIONS: readonly {
  value: "raw" | "soft";
  label: string;
}[] = [
  { value: "raw", label: "Raw yarn" },
  { value: "soft", label: "Soft yarn (cones)" },
];

type BatchPlanDraft = {
  plannedKg: string;
  deliveryPartyId: string | null;
  brokerId: string | null;
};

const emptyBatchPlan = (): BatchPlanDraft => ({
  plannedKg: "",
  deliveryPartyId: null,
  brokerId: null,
});

const BatchColorPicker = memo(function BatchColorPicker({
  index,
  value,
  plan,
  options,
  deliveryPartyOptions,
  brokerOptions,
  onChange,
  onPlanChange,
  onAdd,
  onAddDeliveryParty,
  onAddBroker,
  planError,
  colorRequired = false,
}: {
  index: number;
  value: string | null;
  plan: BatchPlanDraft;
  options: PickerOption[];
  deliveryPartyOptions: PickerOption[];
  brokerOptions: PickerOption[];
  onChange: (index: number, id: string | null) => void;
  onPlanChange: (index: number, change: Partial<BatchPlanDraft>) => void;
  onAdd?: (name: string) => Promise<string>;
  onAddDeliveryParty?: (name: string) => Promise<string>;
  onAddBroker?: (name: string) => Promise<string>;
  planError?: string;
  colorRequired?: boolean;
}) {
  return (
    <div className="grid gap-3 border-t border-border pt-3">
      <PickerField
        label={`Batch ${index + 1} color`}
        value={value}
        onChange={(id) => onChange(index, id)}
        options={options}
        onAdd={onAdd}
        addLabel="Add color"
        required={colorRequired}
      />
      <div className="job-field-grid">
        <JobField
          label={`Batch ${index + 1} planned kg`}
          weight="kg"
          value={plan.plannedKg}
          onChange={(plannedKg) => onPlanChange(index, { plannedKg })}
          error={planError}
        />
        <SendPicker
          label={`Batch ${index + 1} delivery party`}
          value={plan.deliveryPartyId}
          onChange={(deliveryPartyId) =>
            onPlanChange(index, { deliveryPartyId })
          }
          options={deliveryPartyOptions}
          optional
          placeholder="Choose delivery party"
          onAdd={onAddDeliveryParty}
          addLabel="Add party"
        />
      </div>
      <SendPicker
        label={`Batch ${index + 1} broker`}
        value={plan.brokerId}
        onChange={(brokerId) => onPlanChange(index, { brokerId })}
        options={brokerOptions}
        optional
        placeholder="Choose broker"
        onAdd={onAddBroker}
        addLabel="Add broker"
      />
    </div>
  );
});

export function JobSendForm({
  companyId,
  stock,
  masters,
  initialSourceId,
  suppressSavedToast = false,
  onBack,
  onSaved,
  onMaster,
}: {
  companyId: string;
  stock: JobStock[];
  masters: MasterRecord[];
  initialSourceId?: string;
  suppressSavedToast?: boolean;
  onBack: () => void;
  onSaved: (send: JobSend) => void;
  onMaster: (record: MasterRecord) => void;
}) {
  const user = useAuth((state) => state.user);
  const canManageMasters = canWork(user, "masters.manage");
  const recentWorkers = useJobWorkPicks((state) => state.recentWorkers);
  const bagsId = useId();
  const weightsId = useId();
  const [requestId, setRequestId] = useState(() => randomId());
  const [sourceId, setSourceId] = useState<string | null>(
    initialSourceId ?? null,
  );
  const [allMaterialMoved, setAllMaterialMoved] = useState(false);
  const closureHintId = useId();
  const [workerId, setWorkerId] = useState<string | null>(null);
  const [date, setDate] = useState(todayIso);
  const [invalidDate, setInvalidDate] = useState(false);
  const [material, setMaterial] = useState<"raw" | "soft">("raw");
  const [gross, setGross] = useState("");
  const [cones, setCones] = useState("");
  const [bags, setBags] = useState("");
  const [unit, setUnit] = useState("kg");
  const [manualLess, setManualLess] = useState(false);
  const [less, setLess] = useState("");
  // A send opened from a receipt already knows its yarn, so it starts on the
  // same remembered tube and bag tare as choosing that yarn by hand.
  const [openedTares] = useState(() => {
    if (!initialSourceId) return null;
    const denier =
      stock.find((row) => row.id === initialSourceId)?.denier ?? "";
    return useJobWorkPicks.getState().tares[denier] ?? null;
  });
  const [tubeId, setTubeId] = useState<string | null>(
    openedTares?.tubeId ?? null,
  );
  const [bagId, setBagId] = useState<string | null>(openedTares?.bagId ?? null);
  const [tareOpen, setTareOpen] = useState(() =>
    Boolean(openedTares?.tubeId || openedTares?.bagId),
  );
  const [colorOpen, setColorOpen] = useState(false);
  const [allowance, setAllowance] = useState("");
  const [colorId, setColorId] = useState<string | null>(null);
  const [plannedKg, setPlannedKg] = useState("");
  const [deliveryPartyId, setDeliveryPartyId] = useState<string | null>(null);
  const [brokerId, setBrokerId] = useState<string | null>(null);
  const [individual, setIndividual] = useState(false);
  const [colors, setColors] = useState<(string | null)[]>([]);
  const [batchPlans, setBatchPlans] = useState<BatchPlanDraft[]>([]);
  const [remarks, setRemarks] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [reviewInput, setReviewInput] = useState<JobSendInput | null>(null);
  const [save, setSave] = useState<JobSendCreateSaveState>({ status: "idle" });
  const controller = useRef<JobSendCreateSaveController | null>(null);
  const finished = useRef(false);
  const saving = save.status === "saving" || save.status === "checking";
  const locked =
    saving ||
    save.status === "uncertain" ||
    save.status === "committed" ||
    save.status === "invalidated";
  const pending = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  usePendingSaveGuard(locked);
  useEffect(
    () => () => {
      controller.current?.dispose();
      controller.current = null;
    },
    [],
  );
  const [error, setError] = useState<string | null>(null);
  const snapshot = useMemo(
    () => [
      sourceId,
      allMaterialMoved,
      workerId,
      date,
      material,
      gross,
      cones,
      bags,
      unit,
      manualLess,
      less,
      tubeId,
      bagId,
      allowance,
      colorId,
      plannedKg,
      deliveryPartyId,
      brokerId,
      individual,
      colors,
      batchPlans,
      remarks,
    ],
    [
      sourceId,
      allMaterialMoved,
      workerId,
      date,
      material,
      gross,
      cones,
      bags,
      unit,
      manualLess,
      less,
      tubeId,
      bagId,
      allowance,
      colorId,
      plannedKg,
      deliveryPartyId,
      brokerId,
      individual,
      colors,
      batchPlans,
      remarks,
    ],
  );
  const [baseline] = useState(snapshot);
  const { requestBack: confirmBack, dialog } = useDiscardGuard(
    isSnapshotDirty(baseline, snapshot),
    onBack,
    // Back from Review returns to the editable fields with the draft intact;
    // only Back from the fields themselves asks about discarding.
    () => {
      if (pending.current || locked || !reviewing) return false;
      setReviewing(false);
      setReviewInput(null);
      return true;
    },
  );
  const requestBack = () => {
    if (pending.current || locked) return;
    confirmBack();
  };
  const [errors, setErrors] = useState<Record<string, string>>({});
  const source = useMemo(
    () => stock.find((row) => row.id === sourceId),
    [stock, sourceId],
  );
  const { worker, tube, bag } = useMemo(
    () => ({
      worker: masters.find(
        (row) => row.kind === "party" && row.id === workerId,
      ),
      tube: masters.find(
        (row) => row.kind === "tare_item" && row.id === tubeId,
      ),
      bag: masters.find((row) => row.kind === "tare_item" && row.id === bagId),
    }),
    [masters, workerId, tubeId, bagId],
  );
  const capacity =
    worker?.kind === "party" ? worker.jobWorker?.capacityCones : null;
  const coneCount = material === "soft" ? jobNumber(cones) : null;
  const batchCount =
    coneCount && coneCount > 0 && capacity
      ? Math.ceil(coneCount / capacity)
      : 1;
  const safeBatchCount = Math.min(200, Math.max(1, batchCount));
  const activeUnit = material === "raw" ? "kg" : unit;
  const factor = activeUnit === "g" ? 1000 : 1;
  const grossKg = (jobNumber(gross) ?? 0) / factor;
  const bagCount = jobNumber(bags) ?? 0;
  const autoLess =
    ((coneCount ?? 0) * (tube?.kind === "tare_item" ? (tube.grams ?? 0) : 0) +
      bagCount * (bag?.kind === "tare_item" ? (bag.grams ?? 0) : 0)) /
    1000;
  const lessKg = manualLess ? (jobNumber(less) ?? 0) / factor : autoLess;
  const netKg = roundJobKg(grossKg - lessKg);
  // Nothing is weighed until gross is typed, so the live net stays unknown and
  // reads as a quiet dash instead of a zero that looks measured.
  const netSentKg = gross.trim() ? netKg : null;
  const allowanceKg = allowance.trim() ? jobNumber(allowance) : null;
  const {
    colorOptions,
    workerOptions,
    deliveryPartyOptions,
    brokerOptions,
    tubeOptions,
    bagOptions,
  } = useMemo(() => {
    const colorOptions: PickerOption[] = [];
    const workerOptions: PickerOption[] = [];
    const deliveryPartyOptions: PickerOption[] = [];
    const brokerOptions: PickerOption[] = [];
    const tubeOptions: PickerOption[] = [];
    const bagOptions: PickerOption[] = [];
    const parties: { id: string; name: string; tags: string[] }[] = [];
    for (const row of masters) {
      if (row.kind === "color") {
        colorOptions.push(colorPickerOption(row));
      } else if (row.kind === "party" && row.id !== IN_HOUSE_PARTY_ID) {
        workerOptions.push({ id: row.id, name: row.name });
        parties.push({ id: row.id, name: row.name, tags: row.tags });
      } else if (row.kind === "tare_item" && row.active && row.type !== "box") {
        (row.type === "tube" ? tubeOptions : bagOptions).push({
          id: row.id,
          name: row.grams
            ? `${row.name} · ${row.grams} g`
            : `${row.name} · weight needed`,
        });
      }
    }
    for (const party of [
      ...parties.filter((item) => item.tags.includes("customer")),
      ...parties.filter((item) => !item.tags.includes("customer")),
    ]) {
      deliveryPartyOptions.push({ id: party.id, name: party.name });
    }
    for (const party of [
      ...parties.filter((item) => item.tags.includes("broker")),
      ...parties.filter((item) => !item.tags.includes("broker")),
    ]) {
      brokerOptions.push({ id: party.id, name: party.name });
    }
    return {
      colorOptions,
      workerOptions,
      deliveryPartyOptions,
      brokerOptions,
      tubeOptions,
      bagOptions,
    };
  }, [masters]);
  const stockOptions = useMemo(
    () =>
      stock.map((row) => ({
        id: row.id,
        name: `${row.lotNo ?? "No lot"} · ${row.denier ?? "No denier"} · ${row.ownerName} · ${row.availableKg === null ? "Net weight unknown" : `${fmtKg(row.availableKg)} kg`}`,
      })),
    [stock],
  );
  const recentWorkerIds = useMemo(
    () => recentWorkers[companyId] ?? [],
    [recentWorkers, companyId],
  );
  // Recent workers come first so a busy dye house is one tap away; the rest
  // keep the masters order and nothing is picked in advance.
  const recentWorkerOptions = useMemo(() => {
    if (!recentWorkerIds.length) return workerOptions;
    const byId = new Map(workerOptions.map((option) => [option.id, option]));
    const recent = new Set(recentWorkerIds);
    return [
      ...recentWorkerIds.flatMap((id) => {
        const option = byId.get(id);
        return option ? [option] : [];
      }),
      ...workerOptions.filter((option) => !recent.has(option.id)),
    ];
  }, [workerOptions, recentWorkerIds]);
  const addMaster = useCallback(
    async (
      kind: "party" | "color" | "tare_item",
      name: string,
      option?: "tube" | "bag" | "job worker" | "customer" | "broker",
    ) => {
      const input = newMaster(kind);
      input.name = name;
      if (input.kind === "party")
        input.tags = [
          option === "customer" || option === "broker" ? option : "job worker",
        ];
      if (input.kind === "tare_item" && (option === "tube" || option === "bag"))
        input.type = option;
      const { record } = await saveMasterRecord(input);
      onMaster(record);
      useMasters.getState().acceptRecord(record);
      return record.id;
    },
    [onMaster],
  );
  const addWorker = useCallback(
    (name: string) => addMaster("party", name, "job worker"),
    [addMaster],
  );
  const addDeliveryParty = useCallback(
    (name: string) => addMaster("party", name, "customer"),
    [addMaster],
  );
  const addBroker = useCallback(
    (name: string) => addMaster("party", name, "broker"),
    [addMaster],
  );
  const addColor = useCallback(
    (name: string) => addMaster("color", name),
    [addMaster],
  );
  const addTube = useCallback(
    (name: string) => addMaster("tare_item", name, "tube"),
    [addMaster],
  );
  const addBag = useCallback(
    (name: string) => addMaster("tare_item", name, "bag"),
    [addMaster],
  );
  const changeWorker = useCallback((id: string | null) => {
    setWorkerId(id);
    setColors([]);
    setBatchPlans([]);
  }, []);
  const changeSource = useCallback(
    (id: string | null) => {
      setSourceId(id);
      setAllMaterialMoved(false);
      setReviewInput(null);
      const denier = stock.find((row) => row.id === id)?.denier ?? "";
      const remembered = useJobWorkPicks.getState().tares[denier];
      setTubeId(remembered?.tubeId ?? null);
      setBagId(remembered?.bagId ?? null);
      if (remembered?.tubeId || remembered?.bagId) setTareOpen(true);
    },
    [stock],
  );
  const changeBatchColor = useCallback(
    (index: number, id: string | null) =>
      setColors((current) => {
        const next = [...current];
        next[index] = id;
        return next;
      }),
    [],
  );
  const changeBatchPlan = useCallback(
    (index: number, change: Partial<BatchPlanDraft>) =>
      setBatchPlans((current) => {
        const next = [...current];
        const prev = next[index] ?? emptyBatchPlan();
        next[index] = { ...prev, ...change };
        return next;
      }),
    [],
  );
  const changeMaterial = (next: "raw" | "soft") => {
    if (next === "raw" && unit === "g") {
      if (gross.trim() && Number.isFinite(Number(gross)))
        setGross(String(Number(gross) * 0.001));
      if (less.trim() && Number.isFinite(Number(less)))
        setLess(String(Number(less) * 0.001));
      setUnit("kg");
    }
    if (next === "soft" && material !== "soft") {
      if (!tubeId && !manualLess) setTareOpen(true);
      setColorOpen(true);
    }
    setMaterial(next);
  };

  const runSave = async (
    action: (
      controller: JobSendCreateSaveController,
    ) => Promise<JobSendCreateSaveState>,
  ) => {
    if (pending.current) return;
    pending.current = true;
    const current =
      controller.current ??
      new JobSendCreateSaveController({
        readCurrentContext: readWorkerSaveContext,
      });
    controller.current = current;
    try {
      const task = action(current);
      setSave(current.getState());
      await task;
      if (controller.current !== current) return;
      const result = current.getState();
      setSave(result);
      if (result.status === "committed" && !finished.current) {
        finished.current = true;
        useJobWorkPicks
          .getState()
          .remember(source?.denier ?? null, tubeId, bagId);
        useJobWorkPicks
          .getState()
          .rememberWorker(companyId, result.send.workerId);
        if (!suppressSavedToast) {
          toastSuccess(
            `${result.send.number} issued. Yarn moved to ${result.send.workerName}.`,
          );
        }
        onSaved(result.send);
      } else if (result.status === "rejected") {
        current.dispose();
        controller.current = null;
        setRequestId(randomId());
        setReviewing(false);
        setReviewInput(null);
      }
    } finally {
      pending.current = false;
    }
  };

  const submit = async () => {
    if (pending.current || locked) return;
    if (reviewing && reviewInput) {
      await runSave((controller) => controller.submit(reviewInput));
      return;
    }
    const resolvedColorIds = individual
      ? Array.from(
          { length: safeBatchCount },
          (_, index) => colors[index] ?? colorId,
        )
      : [colorId];
    const resolvedPlans: JobSendColorPlanInput[] = individual
      ? Array.from({ length: safeBatchCount }, (_, index) => {
          const draft = batchPlans[index] ?? emptyBatchPlan();
          const pkg = draft.plannedKg.trim()
            ? jobNumber(draft.plannedKg)
            : null;
          return {
            colorId: resolvedColorIds[index] ?? null,
            plannedKg: pkg !== null && pkg > 0 ? pkg : null,
            deliveryPartyId: draft.deliveryPartyId,
            brokerId: draft.brokerId,
          };
        })
      : [
          {
            colorId,
            plannedKg:
              plannedKg.trim() && (jobNumber(plannedKg) ?? 0) > 0
                ? (jobNumber(plannedKg) ?? 0)
                : null,
            deliveryPartyId,
            brokerId,
          },
        ];
    const hasColorPlanMeta = resolvedPlans.some(
      (plan) =>
        plan.plannedKg !== null ||
        plan.deliveryPartyId !== null ||
        plan.brokerId !== null,
    );
    const input = jobSendSchema.safeParse({
      id: requestId,
      companyId,
      date,
      workerId: workerId ?? "",
      sourceBatchId: sourceId ?? "",
      material,
      grossKg,
      manualLessKg: manualLess ? (jobNumber(less) ?? 0) / factor : null,
      ...(allowance.trim()
        ? {
            allowanceKg:
              allowanceKg !== null && allowanceKg >= 0 ? allowanceKg : -1,
          }
        : {}),
      cones: coneCount,
      bags: bagCount,
      allMaterialMoved: source?.availableKg === null && allMaterialMoved,
      tubeTareId: material === "soft" ? tubeId : null,
      bagTareId: bagId,
      colorIds: resolvedColorIds,
      ...(hasColorPlanMeta ? { colorPlans: resolvedPlans } : {}),
      remarks: remarks.trim() || null,
    });
    const fieldErrors: Record<string, string> = {};
    if (!input.success)
      for (const issue of input.error.issues)
        fieldErrors[String(issue.path[0])] = issue.message;
    if (!source) fieldErrors.sourceBatchId = "Choose available yarn.";
    if (!workerId) fieldErrors.workerId = "Choose a job worker.";
    if (invalidDate || (source && date < source.date))
      fieldErrors.date = "Choose a valid date on or after the receipt.";
    if (netKg < 0.001 || !Number.isFinite(netKg))
      fieldErrors.grossKg =
        "Net weight must be above zero. Check gross and tare.";
    if (source && source.availableKg !== null && netKg > source.availableKg)
      fieldErrors.grossKg = `Only ${fmtKg(source.availableKg)} kg is available.`;
    // Allowance and planned weights reject extra precision like every other
    // weight on the form; rounding them here would save a different amount
    // than the one typed.
    if (allowance.trim() && isTooPreciseWeight(allowance))
      fieldErrors.allowanceKg = weightPrecisionError();
    else if (
      allowance.trim() &&
      (allowanceKg === null || !Number.isFinite(allowanceKg) || allowanceKg < 0)
    )
      fieldErrors.allowanceKg = "Enter a valid allowance kg, zero or more.";
    if (individual) {
      for (let i = 0; i < safeBatchCount; i++) {
        const raw = batchPlans[i]?.plannedKg.trim() ?? "";
        const val = raw ? jobNumber(raw) : null;
        if (raw && isTooPreciseWeight(raw))
          fieldErrors[`plan.${i}.plannedKg`] = weightPrecisionError();
        else if (raw && (val === null || !Number.isFinite(val) || val < 0.001))
          fieldErrors[`plan.${i}.plannedKg`] =
            "Enter a planned weight above zero.";
      }
    } else if (plannedKg.trim()) {
      const val = jobNumber(plannedKg);
      if (isTooPreciseWeight(plannedKg))
        fieldErrors.plannedKg = weightPrecisionError();
      else if (val === null || !Number.isFinite(val) || val < 0.001)
        fieldErrors.plannedKg = "Enter a planned weight above zero.";
    }
    if (
      !manualLess &&
      material === "soft" &&
      (tube?.kind !== "tare_item" || !tube.grams)
    )
      fieldErrors.tubeTareId =
        "Choose a weighed tube, or enter the tare by hand.";
    if (
      !manualLess &&
      bagCount > 0 &&
      (bag?.kind !== "tare_item" || !bag.grams)
    )
      fieldErrors.bagTareId =
        "Choose a weighed bag, or enter the tare by hand.";
    if (batchCount > 200)
      fieldErrors.cones = "Split this send into at most 200 dye batches.";
    if (
      material === "soft" &&
      (individual
        ? Array.from(
            { length: safeBatchCount },
            (_, i) => colors[i] ?? colorId,
          ).some((id) => !id)
        : !colorId)
    )
      fieldErrors.colorIds = "Choose a color for each dye batch.";
    setErrors(fieldErrors);
    setError(null);
    if (!input.success || Object.keys(fieldErrors).length) {
      if (
        fieldErrors.bags ||
        fieldErrors.tubeTareId ||
        fieldErrors.bagTareId ||
        fieldErrors.manualLessKg ||
        fieldErrors.allowanceKg
      )
        setTareOpen(true);
      if (
        fieldErrors.colorIds ||
        fieldErrors.plannedKg ||
        fieldErrors.colorPlans ||
        Object.keys(fieldErrors).some((key) => key.startsWith("plan."))
      )
        setColorOpen(true);
      setReviewing(false);
      // The errors render in the next frame; reveal and focus the first one.
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    if (!reviewing) {
      setReviewInput(input.data);
      setReviewing(true);
      return;
    }
    await runSave((controller) => controller.submit(reviewInput ?? input.data));
  };

  useEnterToNext(formRef);

  return (
    <WorkPage
      id="job-send"
      width="form"
      title={reviewing ? "Review send-out" : "Send to job worker"}
      description={
        reviewing ? "Check the details before issuing the challan." : undefined
      }
      onBack={requestBack}
      backDisabled={locked}
    >
      {dialog}
      <form
        id="job-send-form"
        ref={formRef}
        className="work-page-form"
        noValidate
        onSubmit={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          void submit();
        }}
      >
        <fieldset disabled={locked} className="work-page-form">
          {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
          {save.status === "uncertain" && (
            <ScreenNotice tone="error">
              Save not confirmed. Check its status or retry the original save.{" "}
              {save.error.message}
            </ScreenNotice>
          )}
          {save.status === "rejected" && (
            <ScreenNotice tone="error">{save.error.message}</ScreenNotice>
          )}
          {save.status === "invalidated" && (
            <ScreenNotice tone="error">
              Your session, company or permissions changed. The save cannot be
              shown in this context.
            </ScreenNotice>
          )}
          {initialSourceId && !source && (
            <ScreenNotice tone="error">
              The selected receipt is no longer available. Return to the receipt
              and refresh.
            </ScreenNotice>
          )}
          {reviewing ? (
            <div className="job-review">
              <dl className="job-facts">
                <div>
                  <dt>Worker</dt>
                  <dd>{worker?.name}</dd>
                </div>
                <div>
                  <dt>Date</dt>
                  <dd>{fmtDay(date)}</dd>
                </div>
                <div>
                  <dt>Lot / denier</dt>
                  <dd className="break-words">
                    {source?.lotNo ?? "No lot"} ·{" "}
                    {source?.denier ?? "No denier"}
                  </dd>
                </div>
                <div>
                  <dt>Owner</dt>
                  <dd className="break-words">{source?.ownerName}</dd>
                </div>
                <div>
                  <dt>Gross / tare</dt>
                  <dd className="tabular-nums">
                    {fmtKg(grossKg)} / {fmtKg(lessKg)} kg
                  </dd>
                </div>
                <div>
                  <dt>Net sent</dt>
                  <dd className="tabular-nums font-semibold">
                    {fmtKg(netKg)} kg
                  </dd>
                </div>
                {allowanceKg !== null && allowanceKg > 0 && (
                  <div>
                    <dt>
                      Expected return (with +{fmtKg(allowanceKg)} kg allowance)
                    </dt>
                    <dd className="tabular-nums">
                      {fmtKg(jobSendExpectedReturnKg(netKg, allowanceKg))} kg
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Cones / bags</dt>
                  <dd className="tabular-nums">
                    {coneCount ?? "Not yet known"} / {bagCount}
                  </dd>
                </div>
                <div>
                  <dt>Factory balance after send</dt>
                  <dd className="tabular-nums">
                    {source?.availableKg === null
                      ? allMaterialMoved
                        ? "No material remaining"
                        : "Unknown"
                      : source
                        ? `${fmtKg(source.availableKg - netKg)} kg`
                        : "Unknown"}
                  </dd>
                </div>
                {source?.availableKg === null && (
                  <div>
                    <dt>All material moved</dt>
                    <dd>{allMaterialMoved ? "Yes" : "No"}</dd>
                  </div>
                )}
              </dl>
              <p className="text-(length:--text-body)">
                {safeBatchCount} dye{" "}
                {safeBatchCount === 1 ? "batch" : "batches"}.{" "}
                {individual
                  ? "Individual colors selected."
                  : (colorOptions.find((row) => row.id === colorId)?.name ??
                    "Color not yet planned.")}
              </p>
            </div>
          ) : (
            <>
              <DateField
                label="Send date"
                value={date}
                onChange={setDate}
                error={errors.date}
                onInvalidChange={setInvalidDate}
                required
              />
              <SendPicker
                label="Worker"
                value={workerId}
                onChange={changeWorker}
                options={recentWorkerOptions}
                placeholder={
                  canManageMasters ? "Choose or add worker" : "Choose worker"
                }
                onAdd={canManageMasters ? addWorker : undefined}
                addLabel="Add job worker"
                error={errors.workerId}
                required
              />
              <SendPicker
                label="Yarn source"
                value={sourceId}
                onChange={changeSource}
                options={stockOptions}
                placeholder="Choose available stock"
                error={errors.sourceBatchId}
                required
              />
              <RegisterFilterField
                label="Yarn being sent"
                value={material}
                onChange={changeMaterial}
                options={SEND_MATERIAL_OPTIONS}
              />
              <section
                className="receipt-weights-plain"
                aria-labelledby={weightsId}
              >
                <div className="receipt-weights-head">
                  <h2 id={weightsId} className="job-detail-title">
                    Weight sent
                  </h2>
                  {material === "soft" && (
                    <SlidingChoiceGroup
                      role="group"
                      aria-label="Weight unit"
                      className="receipt-unit-switch"
                    >
                      {(["kg", "g"] as const).map((option) => {
                        const active = unit === option;
                        return (
                          <Button
                            key={option}
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-pressed={active}
                            data-choice-item=""
                            onClick={() => {
                              if (option === unit) return;
                              const scale = option === "g" ? 1000 : 0.001;
                              if (gross.trim())
                                setGross(String(Number(gross) * scale));
                              if (less.trim())
                                setLess(String(Number(less) * scale));
                              setUnit(option);
                            }}
                          >
                            <SlidingChoiceIndicator active={active} />
                            {option}
                          </Button>
                        );
                      })}
                    </SlidingChoiceGroup>
                  )}
                </div>
                <JobField
                  label="Gross weight"
                  weight={activeUnit === "g" ? "g" : "kg"}
                  value={gross}
                  onChange={setGross}
                  error={errors.grossKg}
                  required
                />
                <div className="job-weight-summary" aria-live="polite">
                  <span>
                    Tare{" "}
                    <strong>
                      {Number.isFinite(lessKg) ? fmtKg(lessKg) : "-"} kg
                    </strong>
                  </span>
                  <span>
                    Net sent{" "}
                    <strong data-empty={netSentKg === null ? "" : undefined}>
                      {netSentKg === null ? "-" : `${fmtKg(netSentKg)} kg`}
                    </strong>
                  </span>
                </div>
              </section>
              {source?.availableKg === null && (
                <div>
                  <label className="job-check">
                    <Checkbox
                      aria-describedby={closureHintId}
                      checked={allMaterialMoved}
                      onChange={(event) =>
                        setAllMaterialMoved(event.target.checked)
                      }
                    />
                    All material moved
                  </label>
                  <p
                    id={closureHintId}
                    className="mt-1 text-(length:--text-meta) text-muted-foreground"
                  >
                    Check only for the final send when all remaining material
                    moves.
                  </p>
                </div>
              )}
              <DisclosureGroup>
                {material === "soft" && (
                  <DisclosureRow
                    summary="Soft-cone count"
                    defaultOpen
                    openWhen={Boolean(cones || errors.cones)}
                  >
                    <JobField
                      label="Soft cones"
                      numeric
                      value={cones}
                      onChange={setCones}
                      error={errors.cones}
                      required
                    />
                  </DisclosureRow>
                )}
                <DisclosureRow
                  summary="Packaging tare and bags"
                  open={tareOpen}
                  onOpenChange={setTareOpen}
                >
                  <div className="job-field-grid">
                    <Field data-invalid={Boolean(errors.bags)}>
                      <FieldLabel htmlFor={bagsId}>Bags</FieldLabel>
                      <Input
                        id={bagsId}
                        value={bags}
                        onChange={(event) => setBags(event.target.value)}
                        enterKeyHint="next"
                        inputMode="numeric"
                        className="tabular-nums"
                        aria-invalid={Boolean(errors.bags)}
                        aria-describedby={
                          errors.bags ? `${bagsId}-error` : undefined
                        }
                      />
                      {errors.bags && (
                        <FieldError id={`${bagsId}-error`}>
                          {errors.bags}
                        </FieldError>
                      )}
                    </Field>
                    {material === "soft" && (
                      <SendPicker
                        label="Tube tare"
                        value={tubeId}
                        onChange={setTubeId}
                        options={tubeOptions}
                        optional
                        required={!manualLess && material === "soft"}
                        placeholder="Choose tube weight"
                        error={errors.tubeTareId}
                        onAdd={canManageMasters ? addTube : undefined}
                        addLabel="Add tube"
                      />
                    )}
                  </div>
                  <div className="job-tare-pair">
                    <SendPicker
                      label="Bag tare"
                      value={bagId}
                      onChange={setBagId}
                      options={bagOptions}
                      optional
                      required={!manualLess && bagCount > 0}
                      placeholder="Choose bag weight"
                      error={errors.bagTareId}
                      onAdd={canManageMasters ? addBag : undefined}
                      addLabel="Add bag"
                    />
                    <label className="job-check">
                      <Checkbox
                        checked={manualLess}
                        onChange={(event) =>
                          setManualLess(event.target.checked)
                        }
                      />
                      Enter tare manually
                    </label>
                  </div>
                  {manualLess && (
                    <JobField
                      label="Tare weight"
                      weight={activeUnit === "g" ? "g" : "kg"}
                      value={less}
                      onChange={setLess}
                      error={errors.manualLessKg}
                      description={
                        errors.manualLessKg
                          ? undefined
                          : "Use zero when the entered gross is already net."
                      }
                    />
                  )}
                  <JobField
                    label="Send allowance (expected excess)"
                    weight="kg"
                    value={allowance}
                    onChange={setAllowance}
                    error={errors.allowanceKg}
                    description="Add expected excess, such as 20 kg, so return differences within the allowance are not flagged as errors."
                  />
                </DisclosureRow>
                <DisclosureRow
                  summary="Planned color groups"
                  open={colorOpen}
                  onOpenChange={setColorOpen}
                >
                  <SendPicker
                    label="Planned color"
                    value={colorId}
                    onChange={setColorId}
                    options={colorOptions}
                    optional={material === "raw"}
                    required={material === "soft" && !individual}
                    placeholder="Choose or add a color"
                    onAdd={canManageMasters ? addColor : undefined}
                    addLabel="Add color"
                    error={errors.colorIds}
                    description={
                      !errors.colorIds && safeBatchCount > 1
                        ? "One color applies to every dye batch unless you choose individual colors."
                        : undefined
                    }
                  />
                  {!individual && (
                    <>
                      <div className="job-field-grid">
                        <JobField
                          label="Planned kg (color program)"
                          weight="kg"
                          value={plannedKg}
                          onChange={setPlannedKg}
                          error={errors.plannedKg}
                        />
                        <SendPicker
                          label="Delivery party"
                          value={deliveryPartyId}
                          onChange={setDeliveryPartyId}
                          options={deliveryPartyOptions}
                          optional
                          placeholder="Choose delivery party"
                          onAdd={
                            canManageMasters ? addDeliveryParty : undefined
                          }
                          addLabel="Add party"
                        />
                      </div>
                      <SendPicker
                        label="Broker"
                        value={brokerId}
                        onChange={setBrokerId}
                        options={brokerOptions}
                        optional
                        placeholder="Choose broker"
                        onAdd={canManageMasters ? addBroker : undefined}
                        addLabel="Add broker"
                      />
                    </>
                  )}
                  {material === "soft" && (
                    <p className="text-(length:--text-meta) text-muted-foreground">
                      {capacity
                        ? `${capacity} cones per dye batch · ${batchCount} batches`
                        : "Set the worker's capacity in Masters to split dye batches automatically."}
                    </p>
                  )}
                  {material === "soft" &&
                  capacity &&
                  coneCount &&
                  coneCount % capacity !== 0 ? (
                    <ScreenNotice tone="info">
                      The last dye batch is partial. You can send it as entered,
                      or top up before sending.
                    </ScreenNotice>
                  ) : null}
                  {safeBatchCount > 1 && (
                    <>
                      <label className="job-check">
                        <Checkbox
                          checked={individual}
                          onChange={(event) =>
                            setIndividual(event.target.checked)
                          }
                        />
                        Choose a color per dye batch
                      </label>
                      {individual &&
                        Array.from({ length: safeBatchCount }, (_, index) => (
                          <BatchColorPicker
                            // A dye batch is its slot: the colours and plans
                            // are stored by batch number, and the count only
                            // ever grows at the end or trims from it, so the
                            // position is the batch's stable identity.
                            key={index}
                            index={index}
                            value={colors[index] ?? colorId}
                            plan={batchPlans[index] ?? emptyBatchPlan()}
                            options={colorOptions}
                            deliveryPartyOptions={deliveryPartyOptions}
                            brokerOptions={brokerOptions}
                            onChange={changeBatchColor}
                            onPlanChange={changeBatchPlan}
                            onAdd={canManageMasters ? addColor : undefined}
                            onAddDeliveryParty={
                              canManageMasters ? addDeliveryParty : undefined
                            }
                            onAddBroker={
                              canManageMasters ? addBroker : undefined
                            }
                            planError={errors[`plan.${index}.plannedKg`]}
                            colorRequired={material === "soft" && !colorId}
                          />
                        ))}
                    </>
                  )}
                </DisclosureRow>
              </DisclosureGroup>
              <JobField
                label="Remarks"
                value={remarks}
                onChange={setRemarks}
                maxLength={1000}
              />
            </>
          )}
        </fieldset>
      </form>
      <div className="work-page-actions">
        {save.status === "uncertain" ? (
          <>
            <Button
              variant="outline"
              onClick={() => {
                void runSave((controller) => controller.check());
              }}
            >
              Check save status
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                void runSave((controller) => controller.retry());
              }}
            >
              Retry original save
            </Button>
          </>
        ) : (
          <>
            {reviewing && (
              <Button
                variant="outline"
                disabled={locked}
                onClick={() => {
                  setReviewing(false);
                  setReviewInput(null);
                }}
              >
                Back to form
              </Button>
            )}
            <LoadingButton
              type="submit"
              form="job-send-form"
              loading={saving}
              disabled={locked}
            >
              {reviewing ? "Issue challan and send" : "Review send-out"}
            </LoadingButton>
          </>
        )}
      </div>
    </WorkPage>
  );
}
