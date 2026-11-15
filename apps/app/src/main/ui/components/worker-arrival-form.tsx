import { useEffect, useRef, useState } from "react";
import {
  workerArrivalCreateSchema,
  workerArrivalUpdateSchema,
  workerReturnMeasurementsSchema,
  type WorkerArrivalInput,
  type WorkerArrivalRecord,
  type JobSend,
  type MasterRecord,
} from "@kataria-syntex/shared";
import {
  WorkerArrivalSaveController,
  friendlyError,
} from "@kataria-syntex/app-core";
import { readWorkerSaveContext } from "@/lib/worker-save-context";
import { JobField, jobNumber } from "./job-work-fields";
import { PickerField } from "./ui/picker";
import { DateField, todayIso } from "./ui/date-field";
import { RegisterFilterField } from "./register-controls";
import { Button } from "./ui/button";
import { ScreenNotice } from "./screen-notice";
import { LoadingButton } from "./loading-button";
import { WorkPage } from "./work-page";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";

type Measurements = { gross: string; tare: string; net: string };
type Link = {
  sendId: string | null;
  net: string;
  cones: string;
  relation: "same" | "changed" | "unknown";
};
type Portion = {
  id: string;
  recovered: boolean;
  measurements: Measurements;
  links: Link[];
  incomplete: boolean;
  qc: "good" | "failed" | "unchecked";
  lot: string;
  denier: string;
  colorId: string | null;
  bags: string;
  cones: string;
};
const weights = (value?: WorkerArrivalInput["measurements"]): Measurements => ({
  gross: value?.grossKg?.toString() ?? "",
  tare: value?.tareKg?.toString() ?? "",
  net: value?.netKg?.toString() ?? "",
});
const newLink = (sendId: string | null = null): Link => ({
  sendId,
  net: "",
  cones: "",
  relation: "unknown",
});
const newPortion = (send: JobSend | null = null): Portion => ({
  id: crypto.randomUUID(),
  recovered: false,
  measurements: weights(),
  links: send ? [newLink(send.id)] : [],
  incomplete: false,
  qc: "unchecked",
  lot: "",
  denier: send?.denier ?? "",
  colorId: null,
  bags: "",
  cones: "",
});
function portionFromRecord(
  output: WorkerArrivalInput["outputs"][number],
): Portion {
  return {
    id: output.id,
    recovered: output.recovered,
    measurements: weights(output.measurements),
    incomplete: output.matchingStatus === "needs_matching",
    qc: output.qcStatus,
    lot: output.lotNo ?? "",
    denier: output.denier ?? "",
    colorId: output.colorId,
    bags: output.bags?.toString() ?? "",
    cones: output.cones?.toString() ?? "",
    links: output.sourceLinks.map((link) => ({
      sendId: link.sendId,
      net: link.netKg?.toString() ?? "",
      cones: link.cones?.toString() ?? "",
      relation: link.coneRelation,
    })),
  };
}
function measured(value: Measurements) {
  return {
    grossKg: jobNumber(value.gross),
    tareKg: jobNumber(value.tare),
    netKg:
      value.gross.trim() && value.tare.trim() ? null : jobNumber(value.net),
  };
}

/** One real arrival with independent physical portions; saved proofs always trigger a fresh read. */
export function WorkerArrivalForm({
  companyId,
  sends,
  masters,
  initialSend = null,
  initialRecovered = false,
  record = null,
  onBack,
  onSaved,
  onReload,
}: {
  companyId: string;
  sends: JobSend[];
  masters: MasterRecord[];
  initialSend?: JobSend | null;
  initialRecovered?: boolean;
  record?: WorkerArrivalRecord | null;
  onBack: () => void;
  onSaved: (id: string) => void;
  onReload: (id: string) => void;
}) {
  const [id] = useState(() => record?.arrival.id ?? crypto.randomUUID());
  const [workerId, setWorkerId] = useState<string | null>(
    record?.arrival.workerId ?? initialSend?.workerId ?? null,
  );
  const [date, setDate] = useState(record?.arrival.date ?? todayIso());
  const [invalidDate, setInvalidDate] = useState(false);
  const [challan, setChallan] = useState(record?.arrival.challanNo ?? "");
  const [notes, setNotes] = useState(record?.arrival.notes ?? "");
  const [overall, setOverall] = useState(() =>
    weights(record?.arrival.measurements),
  );
  const [portions, setPortions] = useState<Portion[]>(() =>
    record
      ? record.arrival.outputs.map(portionFromRecord)
      : [{ ...newPortion(initialSend), recovered: initialRecovered }],
  );
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const controllerRef = useRef<WorkerArrivalSaveController | null>(null);
  const getController = () => {
    if (!controllerRef.current)
      controllerRef.current = new WorkerArrivalSaveController({
        readCurrentContext: readWorkerSaveContext,
      });
    return controllerRef.current;
  };
  const [save, setSave] = useState<
    ReturnType<WorkerArrivalSaveController["getState"]>
  >({ status: "idle" });
  const finished = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(
    () => () => {
      controllerRef.current?.dispose();
      controllerRef.current = null;
    },
    [],
  );
  const fresh = save.status === "rejected" && save.freshInputRequired;
  const locked =
    save.status === "saving" ||
    save.status === "checking" ||
    save.status === "uncertain" ||
    save.status === "committed" ||
    Boolean(fresh);
  // A pending or uncertain save holds the browser-history trap and blocks in-app navigation.
  usePendingSaveGuard(locked);
  // The Back action leaves only when the save flow is not unresolved.
  const requestBack = () => {
    if (locked) return;
    onBack();
  };
  const workers = [
    ...new Map([
      ...masters
        .filter((master) => master.kind === "party")
        .map(
          (master) =>
            [master.id, { id: master.id, name: master.name }] as const,
        ),
      ...sends.map(
        (send) =>
          [
            send.workerId,
            { id: send.workerId, name: send.workerName },
          ] as const,
      ),
    ]).values(),
  ];
  const availableSends = sends.filter((send) => send.workerId === workerId);
  const colors = masters
    .filter((master) => master.kind === "color")
    .map((master) => ({ id: master.id, name: master.name }));
  const patch = (index: number, change: Partial<Portion>) =>
    setPortions((current) =>
      current.map((portion, position) =>
        position === index ? { ...portion, ...change } : portion,
      ),
    );
  const patchLink = (
    index: number,
    position: number,
    change: Partial<Link>,
  ) => {
    const portion = portions[index];
    if (!portion) return;
    patch(index, {
      links: portion.links.map((link, target) =>
        target === position ? { ...link, ...change } : link,
      ),
    });
  };
  const finish = (controller: WorkerArrivalSaveController) => {
    if (controllerRef.current !== controller) return;
    const current = controller.getState();
    setSave(current);
    if (current.status === "committed" && !finished.current) {
      finished.current = true;
      onSaved(current.result.record.arrival.id);
    }
  };
  const run = async (
    action: (controller: WorkerArrivalSaveController) => Promise<unknown>,
  ) => {
    const controller = getController();
    try {
      const promise = action(controller);
      setSave(controller.getState());
      await promise;
      finish(controller);
    } catch (failure) {
      if (controllerRef.current !== controller) return;
      setError(friendlyError(failure));
      finish(controller);
    }
  };
  const submit = () => {
    if (locked) return;
    const parsed = workerArrivalCreateSchema.safeParse({
      id,
      companyId,
      workerId: workerId ?? "",
      date,
      challanNo: challan.trim() || null,
      notes: notes.trim() || null,
      measurements: measured(overall),
      outputs: portions.map((portion) => ({
        id: portion.id,
        recovered: portion.recovered,
        measurements: measured(portion.measurements),
        matchingStatus:
          portion.incomplete || !portion.links.length
            ? "needs_matching"
            : "matched",
        qcStatus: portion.qc,
        lotNo: portion.lot.trim() || null,
        denier: portion.denier.trim() || null,
        colorId: portion.colorId,
        bags: jobNumber(portion.bags),
        cones: jobNumber(portion.cones),
        sourceLinks: portion.links.map((link) => ({
          sendId: link.sendId ?? "",
          netKg: jobNumber(link.net),
          coneRelation: link.relation,
          cones: jobNumber(link.cones),
        })),
      })),
    });
    const nextErrors: Record<string, string> = {};
    if (!parsed.success)
      for (const issue of parsed.error.issues) {
        const field = issue.path.at(-1);
        const message =
          field === "bags" || field === "cones"
            ? "Enter a valid whole count, zero or more."
            : field === "workerId"
              ? "Choose a job worker."
              : field === "sendId"
                ? "Choose an original send."
                : field === "date"
                  ? "Choose a valid arrival date."
                  : issue.code !== "custom" &&
                      (field === "grossKg" ||
                        field === "tareKg" ||
                        field === "netKg")
                    ? "Enter a valid weight in kg, with up to three decimal places."
                    : issue.message;
        nextErrors[issue.path.join(".")] = message;
      }
    if (invalidDate) nextErrors.date = "Choose a valid arrival date.";
    setErrors(nextErrors);
    setError(null);
    if (!parsed.success || Object.keys(nextErrors).length) {
      requestAnimationFrame(() =>
        root.current
          ?.querySelector<HTMLElement>('[aria-invalid="true"]')
          ?.focus(),
      );
      return;
    }
    if (record) {
      const updated = workerArrivalUpdateSchema.safeParse({
        arrival: parsed.data,
        expectedRevision: record.revision,
        reason: reason.trim() || null,
      });
      if (!updated.success) {
        setError("Check the correction reason.");
        return;
      }
      void run((controller) => controller.submit("update", updated.data));
    } else void run((controller) => controller.submit("create", parsed.data));
  };
  const measurementFields = (
    label: string,
    value: Measurements,
    setValue: (next: Measurements) => void,
    path: string,
  ) => {
    const both = Boolean(value.gross.trim() && value.tare.trim());
    const parsed = workerReturnMeasurementsSchema.safeParse(measured(value));
    const net =
      both && parsed.success
        ? (parsed.data.netKg?.toString() ?? "")
        : both
          ? ""
          : value.net;
    return (
      <div className="job-field-grid">
        <JobField
          label={`${label} gross kg (optional)`}
          numeric
          value={value.gross}
          onChange={(gross) => setValue({ ...value, gross })}
          error={errors[`${path}.grossKg`]}
        />
        <JobField
          label={`${label} tare kg (optional)`}
          numeric
          value={value.tare}
          onChange={(tare) => setValue({ ...value, tare })}
          error={errors[`${path}.tareKg`]}
        />
        <JobField
          label={`${label} net kg (optional)`}
          numeric
          value={net}
          readOnly={both}
          onChange={(net) => setValue({ ...value, net })}
          error={errors[`${path}.netKg`]}
          description={
            both
              ? "Calculated from gross minus tare."
              : "Leave blank if unknown. No weight is estimated."
          }
        />
      </div>
    );
  };
  const uncertain = save.status === "uncertain";
  const committed = save.status === "committed";
  const recovery =
    locked && (uncertain || committed || fresh || save.status === "checking");
  return (
    <WorkPage
      id="worker-arrival"
      width="compact"
      title={record ? "Update worker arrival" : "Receive from job worker"}
      description="Record what actually arrived. Match each portion to its original sends when known."
      onBack={requestBack}
      backDisabled={locked}
    >
      <form
        id="worker-arrival-form"
        className="work-page-form"
        noValidate
        onSubmit={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          submit();
        }}
      >
        <fieldset disabled={locked} className="work-page-form">
          <div ref={root} className="grid gap-4">
            {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
            {(save.status === "rejected" || save.status === "uncertain") && (
              <ScreenNotice tone="error">{save.error.message}</ScreenNotice>
            )}
            <div className="job-field-grid">
              <div className="grid gap-2">
                <DateField
                  label="Arrival date"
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
              <fieldset disabled={Boolean(record)}>
                <PickerField
                  label="Job worker"
                  value={workerId}
                  options={workers}
                  placeholder="Choose the worker"
                  onChange={(worker) => {
                    setWorkerId(worker);
                    setPortions((current) =>
                      current.map((portion) => ({
                        ...portion,
                        links: [],
                        incomplete: false,
                      })),
                    );
                  }}
                  error={errors.workerId}
                />
              </fieldset>
              <JobField
                label="Worker challan no (optional)"
                value={challan}
                onChange={setChallan}
                maxLength={60}
                error={errors.challanNo}
              />
            </div>
            {portions.map((portion, index) => (
              <section
                key={portion.id}
                className="job-batch"
                aria-label={`Arrival portion ${index + 1}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-medium">Portion {index + 1}</h3>
                  {!record && portions.length > 1 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setPortions((current) =>
                          current.filter((item) => item.id !== portion.id),
                        )
                      }
                    >
                      Remove portion {index + 1}
                    </Button>
                  )}
                </div>
                {measurementFields(
                  `Portion ${index + 1}`,
                  portion.measurements,
                  (measurements) => patch(index, { measurements }),
                  `outputs.${index}.measurements`,
                )}
                <label className="job-check">
                  <input
                    type="checkbox"
                    checked={portion.recovered}
                    onChange={(event) =>
                      patch(index, { recovered: event.target.checked })
                    }
                  />
                  Portion {index + 1} is recovered missing yarn
                </label>
                {portion.recovered && (
                  <p className="text-sm text-muted-foreground">
                    Record the actual yarn and original send. Missing-case
                    allocation waits for a manager; it does not hold otherwise
                    cleared stock.
                  </p>
                )}
                <div className="job-field-grid">
                  <JobField
                    label={`Portion ${index + 1} cones (optional)`}
                    numeric
                    value={portion.cones}
                    onChange={(cones) => patch(index, { cones })}
                    error={errors[`outputs.${index}.cones`]}
                  />
                  <JobField
                    label={`Portion ${index + 1} bags (optional)`}
                    numeric
                    value={portion.bags}
                    onChange={(bags) => patch(index, { bags })}
                    error={errors[`outputs.${index}.bags`]}
                  />
                  <RegisterFilterField
                    label={`Portion ${index + 1} quality`}
                    value={portion.qc}
                    onChange={(qc) => patch(index, { qc })}
                    options={[
                      { value: "unchecked", label: "Not recorded" },
                      { value: "good", label: "Good" },
                      { value: "failed", label: "Failed / keep separate" },
                    ]}
                  />
                  <PickerField
                    label={`Portion ${index + 1} color (optional)`}
                    optional
                    clearLabel="Color not recorded"
                    value={portion.colorId}
                    options={colors}
                    onChange={(colorId) => patch(index, { colorId })}
                    placeholder="Color not recorded"
                  />
                </div>
                {portion.links.map((link, position) => (
                  <div className="grid gap-3" key={`${portion.id}-${position}`}>
                    <PickerField
                      label={`Portion ${index + 1} original send ${position + 1}`}
                      value={link.sendId}
                      onChange={(sendId) =>
                        patchLink(index, position, { sendId })
                      }
                      options={availableSends.map((send) => ({
                        id: send.id,
                        name: `${send.number} · ${send.lotNo ?? "No lot"} · ${send.ownerName}`,
                      }))}
                      placeholder="Choose an original send"
                      error={
                        errors[
                          `outputs.${index}.sourceLinks.${position}.sendId`
                        ]
                      }
                    />
                    {portion.links.length > 1 && (
                      <JobField
                        label={`Portion ${index + 1} send ${position + 1} returned share kg (optional)`}
                        numeric
                        value={link.net}
                        onChange={(net) => patchLink(index, position, { net })}
                        description="Only an actually known returned share. Leave blank when mixed and unknown."
                        error={
                          errors[
                            `outputs.${index}.sourceLinks.${position}.netKg`
                          ]
                        }
                      />
                    )}
                    <RegisterFilterField
                      label={`Portion ${index + 1} send ${position + 1} cone tracking`}
                      value={link.relation}
                      onChange={(relation) =>
                        patchLink(index, position, { relation })
                      }
                      options={[
                        { value: "unknown", label: "Not recorded" },
                        { value: "same", label: "Same physical cones" },
                        {
                          value: "changed",
                          label: "Rewound / different cones",
                        },
                      ]}
                    />
                    {portion.links.length > 1 && link.relation === "same" && (
                      <JobField
                        label={`Portion ${index + 1} send ${position + 1} cones (optional)`}
                        numeric
                        value={link.cones}
                        onChange={(cones) =>
                          patchLink(index, position, { cones })
                        }
                      />
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        patch(index, {
                          links: portion.links.filter(
                            (_item, target) => target !== position,
                          ),
                        })
                      }
                    >
                      Remove original send {position + 1}
                    </Button>
                  </div>
                ))}
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!workerId || portion.links.length >= 200}
                    onClick={() =>
                      patch(index, { links: [...portion.links, newLink()] })
                    }
                  >
                    Add original send
                  </Button>
                </div>
                {portion.links.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Needs matching. This portion stays held until its original
                    sends are identified.
                  </p>
                ) : (
                  <label className="job-check">
                    <input
                      type="checkbox"
                      checked={portion.incomplete}
                      onChange={(event) =>
                        patch(index, { incomplete: event.target.checked })
                      }
                    />
                    Some original sends are still unknown
                  </label>
                )}
                {errors[`outputs.${index}.sourceLinks`] && (
                  <p role="alert" className="text-sm text-destructive">
                    {errors[`outputs.${index}.sourceLinks`]}
                  </p>
                )}
                <details>
                  <summary className="cursor-pointer text-sm font-medium">
                    Lot and yarn details (optional)
                  </summary>
                  <div className="job-field-grid mt-3">
                    <JobField
                      label={`Portion ${index + 1} lot no`}
                      value={portion.lot}
                      onChange={(lot) => patch(index, { lot })}
                      maxLength={40}
                    />
                    <JobField
                      label={`Portion ${index + 1} denier`}
                      value={portion.denier}
                      onChange={(denier) => patch(index, { denier })}
                      maxLength={60}
                    />
                  </div>
                </details>
              </section>
            ))}
            {!record && (
              <Button
                variant="outline"
                disabled={portions.length >= 200}
                onClick={() =>
                  setPortions((current) => [...current, newPortion()])
                }
              >
                Add separate portion
              </Button>
            )}
            {(portions.length > 1 || Object.values(overall).some(Boolean)) && (
              <section className="job-batch">
                <h3 className="font-medium">
                  Combined arrival weight (optional)
                </h3>
                <p className="text-sm text-muted-foreground">
                  Use a combined weighing without guessing each portion's share.
                </p>
                {measurementFields(
                  "Combined arrival",
                  overall,
                  setOverall,
                  "measurements",
                )}
              </section>
            )}
            <JobField
              label="Notes (optional)"
              value={notes}
              onChange={setNotes}
              maxLength={1000}
              error={errors.notes}
            />
            {record && (
              <JobField
                label="Correction reason (when changing recorded details)"
                value={reason}
                onChange={setReason}
                maxLength={1000}
                description="First matching or adding a previously unknown weight needs no correction reason."
              />
            )}
            {errors.outputs && (
              <p role="alert" className="text-sm text-destructive">
                {errors.outputs}
              </p>
            )}
          </div>
        </fieldset>
      </form>
      <div className="work-page-actions">
        {uncertain && (
          <>
            <Button
              variant="outline"
              onClick={() => {
                void run((controller) => controller.check());
              }}
            >
              Check save status
            </Button>
            <Button
              variant="outline"
              disabled={Boolean(save.retryBlocked)}
              onClick={() => {
                void run((controller) => controller.retry());
              }}
            >
              Retry same save
            </Button>
          </>
        )}
        {fresh && (
          <Button onClick={() => onReload(id)}>Reload current arrival</Button>
        )}
        {!recovery && (
          <LoadingButton
            type="submit"
            form="worker-arrival-form"
            loading={save.status === "saving"}
          >
            {record ? "Save changes" : "Save arrival"}
          </LoadingButton>
        )}
      </div>
    </WorkPage>
  );
}
