import { useEffect, useId, useRef, useState } from "react";
import {
  canWork,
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
import { PickerField } from "./ui/picker";
import { DateField, todayIso } from "./ui/date-field";
import { Button } from "./ui/button";
import { FieldError } from "./ui/field";
import { ScreenNotice } from "./screen-notice";
import { RegisterFilterField } from "./register-controls";
import { WorkPage } from "./work-page";
import { LoadingButton } from "./loading-button";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import "@/ui/styles/job-work.css";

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
  const [bags, setBags] = useState("0");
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
  // A pending or uncertain save holds the browser-history trap and blocks in-app navigation.
  usePendingSaveGuard(locked);
  useEffect(
    () => () => {
      controller.current?.dispose();
      controller.current = null;
    },
    [],
  );
  const [error, setError] = useState<string | null>(null);
  // The Back action leaves only when no save is in flight.
  const requestBack = () => {
    if (pending.current || locked) return;
    onBack();
  };
  const [errors, setErrors] = useState<Record<string, string>>({});
  const source = stock.find((row) => row.id === sourceId);
  const worker = masters.find(
    (row) => row.kind === "party" && row.id === workerId,
  );
  const capacity =
    worker?.kind === "party" ? worker.jobWorker?.capacityCones : null;
  const coneCount = material === "soft" ? jobNumber(cones) : null;
  const batchCount =
    coneCount && coneCount > 0 && capacity
      ? Math.ceil(coneCount / capacity)
      : 1;
  const safeBatchCount = Math.min(200, Math.max(1, batchCount));
  const tube = masters.find(
    (row) => row.kind === "tare_item" && row.id === tubeId,
  );
  const bag = masters.find(
    (row) => row.kind === "tare_item" && row.id === bagId,
  );
  const factor = unit === "g" ? 1000 : 1;
  const grossKg = (jobNumber(gross) ?? 0) / factor;
  const autoLess =
    ((coneCount ?? 0) * (tube?.kind === "tare_item" ? (tube.grams ?? 0) : 0) +
      (jobNumber(bags) ?? 0) *
        (bag?.kind === "tare_item" ? (bag.grams ?? 0) : 0)) /
    1000;
  const lessKg = manualLess ? (jobNumber(less) ?? 0) / factor : autoLess;
  const netKg = roundJobKg(grossKg - lessKg);
  const colorOptions = masters
    .filter((row) => row.kind === "color")
    .map((row) => ({
      id: row.id,
      name:
        row.kind === "color" && row.code ? `${row.name}-${row.code}` : row.name,
    }));
  const addMaster = async (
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
  };
  const tareOptions = (type: "tube" | "bag") =>
    masters
      .filter(
        (row) => row.kind === "tare_item" && row.type === type && row.active,
      )
      .map((row) => ({
        id: row.id,
        name:
          row.kind === "tare_item" && row.grams
            ? `${row.name} · ${row.grams} g`
            : `${row.name} · weight needed`,
      }));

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
      bags: jobNumber(bags) ?? 0,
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
      fieldErrors.grossKg =
        "Gross must be greater than less, with at least 0.001 kg net.";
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
      Number(bags) > 0 &&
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
      width="compact"
      title={reviewing ? "Review send-out" : "Send to job worker"}
      description={
        reviewing
          ? "Issuing the challan moves this yarn to the worker. Check the details before saving."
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
                  <dd>{date}</dd>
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
                    {coneCount ?? "Not yet known"} / {bags}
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
              <p>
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
                <div className="grid gap-2">
                  <DateField
                    label="Send date"
                    value={date}
                    onChange={setDate}
                    onInvalidChange={setInvalidDate}
                  />
                  {errors.date && <FieldError>{errors.date}</FieldError>}
                </div>
                <PickerField
                  label="Job worker"
                  value={workerId}
                  onChange={(id) => {
                    setWorkerId(id);
                    setColors([]);
                  }}
                  options={masters
                    .filter(
                      (row) =>
                        row.kind === "party" && row.id !== IN_HOUSE_PARTY_ID,
                    )
                    .map((row) => ({ id: row.id, name: row.name }))}
                  placeholder={
                    canManageMasters
                      ? "Choose or add a worker"
                      : "Choose a worker"
                  }
                  onAdd={
                    canManageMasters
                      ? (name) => addMaster("party", name)
                      : undefined
                  }
                  addLabel="Add job worker"
                  error={errors.workerId}
                />
              </div>
              <PickerField
                label="Source yarn"
                value={sourceId}
                onChange={(id) => {
                  setSourceId(id);
                  setAllMaterialMoved(false);
                  setReviewInput(null);
                  const remembered =
                    useJobWorkPicks.getState().tares[
                      stock.find((row) => row.id === id)?.denier ?? ""
                    ];
                  setTubeId(remembered?.tubeId ?? null);
                  setBagId(remembered?.bagId ?? null);
                }}
                options={stock.map((row) => ({
                  id: row.id,
                  name: `${row.lotNo ?? "No lot"} · ${row.denier ?? "No denier"} · ${row.ownerName} · ${row.availableKg === null ? "Net weight unknown" : `${fmtKg(row.availableKg)} kg`}`,
                }))}
                placeholder="Choose available stock"
                error={errors.sourceBatchId}
                description={
                  source
                    ? `${source.ownerName} · ${source.availableKg === null ? "Net weight unknown" : `${fmtKg(source.availableKg)} kg available`}`
                    : "Only unallocated yarn at your factory is listed."
                }
              />
              {source?.availableKg === null && (
                <div>
                  <label className="job-check">
                    <input
                      type="checkbox"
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
                    className="mt-1 text-sm text-muted-foreground"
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
                  onChange={setMaterial}
                  options={[
                    { value: "raw", label: "Raw yarn · kg only" },
                    { value: "soft", label: "Soft yarn · known cones" },
                  ]}
                />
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
                {material === "soft" && (
                  <JobField
                    label="Soft cones"
                    numeric
                    value={cones}
                    onChange={setCones}
                    error={errors.cones}
                  />
                )}
                <JobField
                  label="Bags"
                  numeric
                  value={bags}
                  onChange={setBags}
                  error={errors.bags}
                />
                <JobField
                  label={`Gross (${unit})`}
                  weight={unit === "g" ? "g" : "kg"}
                  value={gross}
                  onChange={setGross}
                  error={errors.grossKg}
                />
                {material === "soft" && (
                  <PickerField
                    label="Tube tare"
                    value={tubeId}
                    onChange={setTubeId}
                    options={tareOptions("tube")}
                    optional
                    placeholder="Choose tube weight"
                    error={errors.tubeTareId}
                    onAdd={
                      canManageMasters
                        ? (name) => addMaster("tare_item", name, "tube")
                        : undefined
                    }
                    addLabel="Add tube"
                  />
                )}
                <PickerField
                  label="Bag tare"
                  value={bagId}
                  onChange={setBagId}
                  options={tareOptions("bag")}
                  optional
                  placeholder="Choose bag weight"
                  error={errors.bagTareId}
                  onAdd={
                    canManageMasters
                      ? (name) => addMaster("tare_item", name, "bag")
                      : undefined
                  }
                  addLabel="Add bag"
                />
              </div>
              <label className="job-check">
                <input
                  type="checkbox"
                  checked={manualLess}
                  onChange={(event) => setManualLess(event.target.checked)}
                />
                Enter less manually
              </label>
              {manualLess && (
                <JobField
                  label={`Less (${unit})`}
                  weight={unit === "g" ? "g" : "kg"}
                  value={less}
                  onChange={setLess}
                  error={errors.manualLessKg}
                  description="Use zero when the entered gross is already net."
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
              <PickerField
                label="Planned color"
                value={colorId}
                onChange={setColorId}
                options={colorOptions}
                optional={material === "raw"}
                placeholder="Choose or add a color"
                onAdd={
                  canManageMasters
                    ? (name) => addMaster("color", name)
                    : undefined
                }
                addLabel="Add color"
                error={errors.colorIds}
                description="One color applies to every dye batch unless you choose individual colors."
              />
              {material === "soft" && (
                <p className="text-sm text-muted-foreground">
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
                    <input
                      type="checkbox"
                      checked={individual}
                      onChange={(event) => setIndividual(event.target.checked)}
                    />
                    Choose a color per dye batch
                  </label>
                  {individual &&
                    Array.from({ length: safeBatchCount }, (_, index) => (
                      <PickerField
                        key={index}
                        label={`Batch ${index + 1} color`}
                        value={colors[index] ?? colorId}
                        onChange={(id) =>
                          setColors((current) => {
                            const next = [...current];
                            next[index] = id;
                            return next;
                          })
                        }
                        options={colorOptions}
                        onAdd={
                          canManageMasters
                            ? (name) => addMaster("color", name)
                            : undefined
                        }
                        addLabel="Add color"
                      />
                    ))}
                </>
              )}
              <JobField
                label="Remarks (optional)"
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
