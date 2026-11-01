import { useRef, useState } from "react";
import {
  fmtKg,
  IN_HOUSE_PARTY_ID,
  jobSendSchema,
  newMaster,
  roundJobKg,
  type JobSend,
  type JobStock,
  type MasterRecord,
} from "@kataria-syntex/shared";
import {
  friendlyError,
  toastSuccess,
  useJobWorkPicks,
} from "@kataria-syntex/app-core";
import { createJobSend, saveMasterRecord } from "@/lib/business-api";
import { useMasters } from "@/store/masters";
import { JobField, JobFormDialog, jobNumber } from "./job-work-fields";
import { PickerField } from "./ui/picker";
import { DateField, todayIso } from "./ui/date-field";
import { Button } from "./ui/button";
import { ScreenNotice } from "./screen-notice";
import { RegisterFilterField } from "./register-controls";

export function JobSendForm({
  companyId,
  stock,
  masters,
  onClose,
  onSaved,
  onMaster,
}: {
  companyId: string;
  stock: JobStock[];
  masters: MasterRecord[];
  onClose: () => void;
  onSaved: (send: JobSend) => void;
  onMaster: (record: MasterRecord) => void;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [sourceId, setSourceId] = useState<string | null>(null);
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
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState<string | null>(null);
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

  const submit = async () => {
    if (pending.current) return;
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
    if (source && netKg > source.availableKg)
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
      setReviewing(true);
      return;
    }
    pending.current = true;
    setSaving(true);
    try {
      const { send } = await createJobSend(input.data);
      useJobWorkPicks
        .getState()
        .remember(source?.denier ?? null, tubeId, bagId);
      toastSuccess(`${send.number} issued. Yarn moved to ${send.workerName}.`);
      onSaved(send);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  return (
    <JobFormDialog
      title={reviewing ? "Review send-out" : "Send to job worker"}
      description={
        reviewing
          ? "Issuing the challan moves this yarn to the worker. Check the details before saving."
          : "Select yarn at your factory. Its owner and denier carry forward."
      }
      saving={saving}
      onClose={onClose}
      onSubmit={() => {
        void submit();
      }}
      submitLabel={reviewing ? "Issue challan and send" : "Review send-out"}
      footer={
        reviewing ? (
          <Button
            variant="ghost"
            disabled={saving}
            onClick={() => setReviewing(false)}
          >
            Back to form
          </Button>
        ) : undefined
      }
    >
      {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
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
              <dd>
                {source?.lotNo ?? "No lot"} · {source?.denier ?? "No denier"}
              </dd>
            </div>
            <div>
              <dt>Owner</dt>
              <dd>{source?.ownerName}</dd>
            </div>
            <div>
              <dt>Gross / less</dt>
              <dd>
                {fmtKg(grossKg)} / {fmtKg(lessKg)} kg
              </dd>
            </div>
            <div>
              <dt>Net sent</dt>
              <dd>{fmtKg(netKg)} kg</dd>
            </div>
            <div>
              <dt>Cones / bags</dt>
              <dd>
                {coneCount ?? "Not yet known"} / {bags}
              </dd>
            </div>
            <div>
              <dt>Factory balance after send</dt>
              <dd>{fmtKg((source?.availableKg ?? 0) - netKg)} kg</dd>
            </div>
          </dl>
          <p>
            {safeBatchCount} dye {safeBatchCount === 1 ? "batch" : "batches"}.{" "}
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
              {errors.date && (
                <p role="alert" className="text-sm text-destructive">
                  {errors.date}
                </p>
              )}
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
                  (row) => row.kind === "party" && row.id !== IN_HOUSE_PARTY_ID,
                )
                .map((row) => ({ id: row.id, name: row.name }))}
              placeholder="Choose or add a worker"
              onAdd={(name) => addMaster("party", name)}
              addLabel="Add job worker"
              error={errors.workerId}
            />
          </div>
          <PickerField
            label="Source yarn"
            value={sourceId}
            onChange={(id) => {
              setSourceId(id);
              const remembered =
                useJobWorkPicks.getState().tares[
                  stock.find((row) => row.id === id)?.denier ?? ""
                ];
              setTubeId(remembered?.tubeId ?? null);
              setBagId(remembered?.bagId ?? null);
            }}
            options={stock.map((row) => ({
              id: row.id,
              name: `${row.lotNo ?? "No lot"} · ${row.denier ?? "No denier"} · ${row.ownerName} · ${fmtKg(row.availableKg)} kg`,
            }))}
            placeholder="Choose available stock"
            error={errors.sourceBatchId}
            description={
              source
                ? `${source.ownerName} · ${fmtKg(source.availableKg)} kg available`
                : "Only unallocated yarn at your factory is listed."
            }
          />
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
              numeric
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
                onAdd={(name) => addMaster("tare_item", name, "tube")}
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
              onAdd={(name) => addMaster("tare_item", name, "bag")}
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
              numeric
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
              <strong>{Number.isFinite(netKg) ? fmtKg(netKg) : "—"} kg</strong>
            </span>
          </div>
          <PickerField
            label="Planned color"
            value={colorId}
            onChange={setColorId}
            options={colorOptions}
            optional={material === "raw"}
            placeholder="Choose or add a color"
            onAdd={(name) => addMaster("color", name)}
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
              The last dye batch is partial. You can send it as entered, or top
              up before sending.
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
                    placeholder="Choose color"
                    onAdd={(name) => addMaster("color", name)}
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
    </JobFormDialog>
  );
}
