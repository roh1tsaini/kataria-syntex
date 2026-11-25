import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  canWork,
  fmtDay,
  fmtKg,
  IN_HOUSE_PARTY_ID,
  jobSendSchema,
  newMaster,
  roundJobKg,
  type JobSend,
  type JobSendInput,
  type JobStock,
  type MasterRecord,
} from "@kataria-syntex/shared";
import {
  JobSendCreateSaveController,
  toastSuccess,
  useJobWorkPicks,
  useAuth,
  type JobSendCreateSaveState,
} from "@kataria-syntex/app-core";
import { saveMasterRecord } from "@/lib/business-api";
import { readWorkerSaveContext } from "@/lib/worker-save-context";
import { useMasters } from "@/store/masters";
import { JobField, jobNumber } from "./job-work-fields";
import { PickerField, type PickerOption } from "./ui/picker";
import { DateField, todayIso } from "./ui/date-field";
import { Button } from "./ui/button";
import { Field, FieldError, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { ScreenNotice } from "./screen-notice";
import { RegisterFilterField } from "./register-controls";
import { WorkPage } from "./work-page";
import { LoadingButton } from "./loading-button";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { Checkbox } from "@/ui/components/ui/checkbox";
import "@/ui/styles/job-work.css";

const SendPicker = memo(PickerField);

const BatchColorPicker = memo(function BatchColorPicker({
  index,
  value,
  options,
  onChange,
  onAdd,
}: {
  index: number;
  value: string | null;
  options: PickerOption[];
  onChange: (index: number, id: string | null) => void;
  onAdd?: (name: string) => Promise<string>;
}) {
  return (
    <PickerField
      label={`Batch ${index + 1} color`}
      value={value}
      onChange={(id) => onChange(index, id)}
      options={options}
      onAdd={onAdd}
      addLabel="Add color"
    />
  );
});

export function JobSendForm({
  companyId,
  stock,
  masters,
  initialSourceId,
  onBack,
  onSaved,
  onMaster,
}: {
  companyId: string;
  stock: JobStock[];
  masters: MasterRecord[];
  initialSourceId?: string;
  onBack: () => void;
  onSaved: (send: JobSend) => void;
  onMaster: (record: MasterRecord) => void;
}) {
  const user = useAuth((state) => state.user);
  const canManageMasters = canWork(user, "masters.manage");
  const bagsId = useId();
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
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
  const [tubeId, setTubeId] = useState<string | null>(null);
  const [bagId, setBagId] = useState<string | null>(null);
  const [colorId, setColorId] = useState<string | null>(null);
  const [individual, setIndividual] = useState(false);
  const [colors, setColors] = useState<(string | null)[]>([]);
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
  usePendingSaveGuard(locked);
  useEffect(
    () => () => {
      controller.current?.dispose();
      controller.current = null;
    },
    [],
  );
  const [error, setError] = useState<string | null>(null);
  const requestBack = () => {
    if (pending.current || locked) return;
    onBack();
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
  const { colorOptions, workerOptions, tubeOptions, bagOptions } =
    useMemo(() => {
      const colorOptions: PickerOption[] = [];
      const workerOptions: PickerOption[] = [];
      const tubeOptions: PickerOption[] = [];
      const bagOptions: PickerOption[] = [];
      for (const row of masters) {
        if (row.kind === "color") {
          colorOptions.push({
            id: row.id,
            name: row.code ? `${row.name}-${row.code}` : row.name,
          });
        } else if (row.kind === "party" && row.id !== IN_HOUSE_PARTY_ID) {
          workerOptions.push({ id: row.id, name: row.name });
        } else if (
          row.kind === "tare_item" &&
          row.active &&
          row.type !== "box"
        ) {
          (row.type === "tube" ? tubeOptions : bagOptions).push({
            id: row.id,
            name: row.grams
              ? `${row.name} · ${row.grams} g`
              : `${row.name} · weight needed`,
          });
        }
      }
      return { colorOptions, workerOptions, tubeOptions, bagOptions };
    }, [masters]);
  const stockOptions = useMemo(
    () =>
      stock.map((row) => ({
        id: row.id,
        name: `${row.lotNo ?? "No lot"} · ${row.denier ?? "No denier"} · ${row.ownerName} · ${row.availableKg === null ? "Net weight unknown" : `${fmtKg(row.availableKg)} kg`}`,
      })),
    [stock],
  );
  const addMaster = useCallback(
    async (
      kind: "party" | "color" | "tare_item",
      name: string,
      type?: "tube" | "bag",
    ) => {
      const input = newMaster(kind);
      input.name = name;
      if (input.kind === "party") input.tags = ["job worker"];
      if (input.kind === "tare_item" && type) input.type = type;
      const { record } = await saveMasterRecord(input);
      onMaster(record);
      useMasters.getState().acceptRecord(record);
      return record.id;
    },
    [onMaster],
  );
  const addWorker = useCallback(
    (name: string) => addMaster("party", name),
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
  const changeMaterial = (next: "raw" | "soft") => {
    if (next === "raw" && unit === "g") {
      if (gross.trim() && Number.isFinite(Number(gross)))
        setGross(String(Number(gross) * 0.001));
      if (less.trim() && Number.isFinite(Number(less)))
        setLess(String(Number(less) * 0.001));
      setUnit("kg");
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
        toastSuccess(
          `${result.send.number} issued. Yarn moved to ${result.send.workerName}.`,
        );
        onSaved(result.send);
      } else if (result.status === "rejected") {
        current.dispose();
        controller.current = null;
        setRequestId(crypto.randomUUID());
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
    const input = jobSendSchema.safeParse({
      id: requestId,
      companyId,
      date,
      workerId: workerId ?? "",
      sourceBatchId: sourceId ?? "",
      material,
      grossKg,
      manualLessKg: manualLess ? (jobNumber(less) ?? 0) / factor : null,
      cones: coneCount,
      bags: bagCount,
      allMaterialMoved: source?.availableKg === null && allMaterialMoved,
      tubeTareId: material === "soft" ? tubeId : null,
      bagTareId: bagId,
      colorIds: individual
        ? Array.from(
            { length: safeBatchCount },
            (_, index) => colors[index] ?? colorId,
          )
        : [colorId],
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
      fieldErrors.grossKg = "Gross must be more than bag weight.";
    if (source && source.availableKg !== null && netKg > source.availableKg)
      fieldErrors.grossKg = `Only ${fmtKg(source.availableKg)} kg is available.`;
    if (
      !manualLess &&
      material === "soft" &&
      (tube?.kind !== "tare_item" || !tube.grams)
    )
      fieldErrors.tubeTareId = "Choose a weighed tube, or enter manual less.";
    if (
      !manualLess &&
      bagCount > 0 &&
      (bag?.kind !== "tare_item" || !bag.grams)
    )
      fieldErrors.bagTareId = "Choose a weighed bag, or enter manual less.";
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
      setReviewing(false);
      return;
    }
    if (!reviewing) {
      setReviewInput(input.data);
      setReviewing(true);
      return;
    }
    await runSave((controller) => controller.submit(reviewInput ?? input.data));
  };

  return (
    <WorkPage
      id="job-send"
      width="form"
      title={reviewing ? "Review send-out" : "Send to job worker"}
      description={
        reviewing
          ? "Check the details before issuing the challan."
          : "Select yarn at your factory. Its owner and denier carry forward."
      }
      onBack={requestBack}
      backDisabled={locked}
    >
      <form
        id="job-send-form"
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
                  <dt>Gross / less</dt>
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
              <div className="job-field-grid">
                <DateField
                  label="Send date"
                  value={date}
                  onChange={setDate}
                  error={errors.date}
                  onInvalidChange={setInvalidDate}
                />
                <SendPicker
                  label="Job worker"
                  value={workerId}
                  onChange={changeWorker}
                  options={workerOptions}
                  placeholder={
                    canManageMasters
                      ? "Choose or add a worker"
                      : "Choose a worker"
                  }
                  onAdd={canManageMasters ? addWorker : undefined}
                  addLabel="Add job worker"
                  error={errors.workerId}
                />
              </div>
              <SendPicker
                label="Source yarn"
                value={sourceId}
                onChange={changeSource}
                options={stockOptions}
                placeholder="Choose available stock"
                error={errors.sourceBatchId}
                description={
                  !source && !errors.sourceBatchId
                    ? "Only unallocated yarn at your factory is listed."
                    : undefined
                }
              />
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
              <div className="job-field-grid">
                <RegisterFilterField
                  label="Yarn being sent"
                  value={material}
                  onChange={changeMaterial}
                  options={[
                    { value: "raw", label: "Raw yarn · kg only" },
                    { value: "soft", label: "Soft yarn · known cones" },
                  ]}
                />
                {material === "soft" && (
                  <RegisterFilterField
                    label="Weight unit"
                    value={unit}
                    onChange={(next) => {
                      const scale = next === "g" ? 1000 : 0.001;
                      if (gross.trim()) setGross(String(Number(gross) * scale));
                      if (less.trim()) setLess(String(Number(less) * scale));
                      setUnit(next);
                    }}
                    options={[
                      { value: "kg", label: "Kilograms (kg)" },
                      { value: "g", label: "Grams (g)" },
                    ]}
                  />
                )}
                {material === "soft" && (
                  <JobField
                    label="Soft cones"
                    numeric
                    value={cones}
                    onChange={setCones}
                    error={errors.cones}
                  />
                )}
                <Field data-invalid={Boolean(errors.bags)}>
                  <FieldLabel htmlFor={bagsId}>Bags</FieldLabel>
                  <Input
                    id={bagsId}
                    value={bags}
                    onChange={(event) => setBags(event.target.value)}
                    inputMode="numeric"
                    placeholder="0"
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
                <JobField
                  label={`Gross (${activeUnit})`}
                  weight={activeUnit === "g" ? "g" : "kg"}
                  value={gross}
                  onChange={setGross}
                  error={errors.grossKg}
                />
                {material === "soft" && (
                  <SendPicker
                    label="Tube tare"
                    value={tubeId}
                    onChange={setTubeId}
                    options={tubeOptions}
                    optional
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
                  placeholder="Choose bag weight"
                  error={errors.bagTareId}
                  onAdd={canManageMasters ? addBag : undefined}
                  addLabel="Add bag"
                />
                <label className="job-check">
                  <Checkbox
                    checked={manualLess}
                    onChange={(event) => setManualLess(event.target.checked)}
                  />
                  Enter less manually
                </label>
              </div>
              {manualLess && (
                <JobField
                  label={`Less (${activeUnit})`}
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
              <div className="job-weight-summary" aria-live="polite">
                <span>
                  Less{" "}
                  <strong>
                    {Number.isFinite(lessKg) ? fmtKg(lessKg) : "—"} kg
                  </strong>
                </span>
                <span>
                  Net sent{" "}
                  <strong>
                    {Number.isFinite(netKg) ? fmtKg(netKg) : "—"} kg
                  </strong>
                </span>
              </div>
              <SendPicker
                label="Planned color"
                value={colorId}
                onChange={setColorId}
                options={colorOptions}
                optional={material === "raw"}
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
                  The last dye batch is partial. You can send it as entered, or
                  top up before sending.
                </ScreenNotice>
              ) : null}
              {safeBatchCount > 1 && (
                <>
                  <label className="job-check">
                    <Checkbox
                      checked={individual}
                      onChange={(event) => setIndividual(event.target.checked)}
                    />
                    Choose a color per dye batch
                  </label>
                  {individual &&
                    Array.from({ length: safeBatchCount }, (_, index) => (
                      <BatchColorPicker
                        key={index}
                        index={index}
                        value={colors[index] ?? colorId}
                        onChange={changeBatchColor}
                        options={colorOptions}
                        onAdd={canManageMasters ? addColor : undefined}
                      />
                    ))}
                </>
              )}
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
