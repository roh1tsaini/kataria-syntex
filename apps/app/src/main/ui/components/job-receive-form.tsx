import { useRef, useState } from "react";
import {
  fmtKg,
  pendingJobKg,
  pendingJobCones,
  jobReceiptSchema,
  newMaster,
  type JobSend,
  type MasterRecord,
  type JobSendRow,
} from "@kataria-syntex/shared";
import { friendlyError, toastSuccess } from "@kataria-syntex/app-core";
import { createJobReceipt, saveMasterRecord } from "@/lib/business-api";
import { JobField, JobFormDialog, jobNumber } from "./job-work-fields";
import { PickerField } from "./ui/picker";
import { DateField, todayIso } from "./ui/date-field";
import { Button } from "./ui/button";
import { ScreenNotice } from "./screen-notice";
import { RegisterFilterField } from "./register-controls";

type ReturnDraft = {
  included: boolean;
  full: boolean;
  cones: string;
  covered: string;
  returned: string;
  colorId: string | null;
  lotNo: string;
};
const initialRow = (row: JobSendRow): ReturnDraft => ({
  included: true,
  full: true,
  cones: "",
  covered: "",
  returned: "",
  colorId: row.colorId,
  lotNo: "",
});

export function JobReceiveForm({
  companyId,
  sends,
  initialSend,
  masters,
  onClose,
  onSaved,
  onMaster,
}: {
  companyId: string;
  sends: JobSend[];
  initialSend: JobSend | null;
  masters: MasterRecord[];
  onClose: () => void;
  onSaved: (send: JobSend) => void;
  onMaster: (record: MasterRecord) => void;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [workerId, setWorkerId] = useState<string | null>(
    initialSend?.workerId ?? null,
  );
  const [sendId, setSendId] = useState<string | null>(initialSend?.id ?? null);
  const [date, setDate] = useState(todayIso);
  const [invalidDate, setInvalidDate] = useState(false);
  const [challan, setChallan] = useState("");
  const [unit, setUnit] = useState("kg");
  const [drafts, setDrafts] = useState<Record<string, ReturnDraft>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const send = sends.find(
    (row) => row.id === sendId && row.workerId === workerId,
  );
  const openSends = sends.filter((row) => pendingJobKg(row) > 0);
  const rows =
    send?.rows.filter((row) => row.kg - row.coveredKg >= 0.0005) ?? [];
  const draft = (row: JobSendRow) => drafts[row.id] ?? initialRow(row);
  const update = (row: JobSendRow, value: Partial<ReturnDraft>) =>
    setDrafts((current) => ({
      ...current,
      [row.id]: { ...(current[row.id] ?? initialRow(row)), ...value },
    }));
  const factor = unit === "g" ? 1000 : 1;
  const colorOptions = masters
    .filter((row) => row.kind === "color")
    .map((row) => ({
      id: row.id,
      name:
        row.kind === "color" && row.code ? `${row.name}-${row.code}` : row.name,
    }));
  const submit = async () => {
    if (pending.current) return;
    const fieldErrors: Record<string, string> = {};
    if (!send) fieldErrors.sendId = "Choose an open send-out.";
    if (invalidDate || (send && date < send.date))
      fieldErrors.date = "Choose a valid date on or after the send-out.";
    const selectedRows = rows.filter((row) => draft(row).included);
    if (!selectedRows.length)
      fieldErrors.rows = "Select at least one dye batch to receive.";
    for (const row of selectedRows) {
      const value = draft(row);
      const pendingCones = pendingJobCones(row);
      if (
        !value.full &&
        pendingCones !== null &&
        (!Number.isInteger(Number(value.cones)) ||
          Number(value.cones) <= 0 ||
          Number(value.cones) > pendingCones)
      )
        fieldErrors[row.id] = `Enter between 1 and ${pendingCones} cones.`;
      if (
        !value.full &&
        pendingCones === null &&
        (!value.covered.trim() ||
          !Number.isFinite(Number(value.covered)) ||
          Number(value.covered) / factor < 0.001 ||
          Number(value.covered) / factor > row.kg - row.coveredKg + 0.00001)
      )
        fieldErrors[row.id] =
          `Enter the sent-weight portion covered, up to ${fmtKg(row.kg - row.coveredKg)} kg.`;
    }
    const parsed = jobReceiptSchema.safeParse({
      id: requestId,
      companyId,
      sendId: send?.id ?? "",
      date,
      challanNo: challan.trim() || null,
      rows: selectedRows.map((row) => {
        const value = draft(row);
        return {
          sendRowId: row.id,
          full: value.full,
          cones:
            value.full && row.cones !== null ? null : jobNumber(value.cones),
          coveredKg:
            value.full || row.cones !== null
              ? null
              : jobNumber(value.covered) === null
                ? null
                : Number(value.covered) / factor,
          returnedKg:
            jobNumber(value.returned) === null
              ? null
              : Number(value.returned) / factor,
          colorId: value.colorId,
          lotNo: value.lotNo.trim() || null,
        };
      }),
    });
    if (!parsed.success)
      for (const issue of parsed.error.issues) {
        const index = issue.path[1];
        const row = typeof index === "number" ? selectedRows[index] : undefined;
        fieldErrors[row?.id ?? String(issue.path[0])] = issue.path.includes(
          "returnedKg",
        )
          ? "Enter a positive returned weight, or leave it blank."
          : issue.message;
      }
    setErrors(fieldErrors);
    setError(null);
    if (!parsed.success || Object.keys(fieldErrors).length) return;
    pending.current = true;
    setSaving(true);
    try {
      const result = await createJobReceipt(parsed.data);
      toastSuccess(`Receipt saved for ${result.send.number}.`);
      onSaved(result.send);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  return (
    <JobFormDialog
      title="Receive from job worker"
      description="Choose an open send-out. Receive all remaining yarn or record only the part that came back."
      saving={saving}
      onClose={onClose}
      onSubmit={() => {
        void submit();
      }}
      submitLabel="Save receipt"
    >
      {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
      <div className="job-field-grid">
        <div className="grid gap-2">
          <DateField
            label="Receipt date"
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
            setSendId(null);
            setDrafts({});
          }}
          options={[
            ...new Map(
              openSends.map((row) => [
                row.workerId,
                { id: row.workerId, name: row.workerName },
              ]),
            ).values(),
          ]}
          placeholder="Choose a worker with pending yarn"
        />
      </div>
      <PickerField
        label="Open send-out"
        value={sendId}
        onChange={(id) => {
          setSendId(id);
          setDrafts({});
        }}
        options={openSends
          .filter((row) => row.workerId === workerId)
          .map((row) => ({
            id: row.id,
            name: `${row.number} · ${row.lotNo ?? "No lot"} · ${fmtKg(pendingJobKg(row))} kg pending`,
          }))}
        placeholder={workerId ? "Choose a send-out" : "Choose a worker first"}
        error={errors.sendId}
      />
      {send && (
        <>
          <div className="job-weight-summary">
            <span>
              {send.ownerName}
              <strong>{send.denier ?? "No denier"}</strong>
            </span>
            <span>
              Remaining sent weight
              <strong>{fmtKg(pendingJobKg(send))} kg</strong>
            </span>
          </div>
          <div className="job-field-grid">
            <JobField
              label="Worker challan no (optional)"
              value={challan}
              onChange={setChallan}
              maxLength={60}
            />
            <RegisterFilterField
              label="Weight unit"
              value={unit}
              onChange={(next) => {
                const scale = next === "g" ? 1000 : 0.001;
                setDrafts((current) =>
                  Object.fromEntries(
                    Object.entries(current).map(([id, row]) => [
                      id,
                      {
                        ...row,
                        covered: row.covered
                          ? String(Number(row.covered) * scale)
                          : "",
                        returned: row.returned
                          ? String(Number(row.returned) * scale)
                          : "",
                      },
                    ]),
                  ),
                );
                setUnit(next);
              }}
              options={[
                { value: "kg", label: "Kilograms (kg)" },
                { value: "g", label: "Grams (g)" },
              ]}
            />
          </div>
          <Button
            variant="outline"
            onClick={() =>
              setDrafts(
                Object.fromEntries(
                  rows.map((row) => [
                    row.id,
                    { ...draft(row), included: true, full: true },
                  ]),
                ),
              )
            }
          >
            Received in full
          </Button>
          {send.kgBasis === "unknown" && (
            <ScreenNotice tone="info">
              Weight basis unknown: the worker has not confirmed whether their
              kg includes tubes. Returned weights stay labelled with this basis.
            </ScreenNotice>
          )}
          {send.kgBasis === "includes_tubes" && (
            <ScreenNotice tone="info">
              The worker's kg includes tubes. The copied tube weight is deducted
              where the tube count and tare are known.
            </ScreenNotice>
          )}
          {errors.rows && (
            <ScreenNotice tone="error">{errors.rows}</ScreenNotice>
          )}
          {rows.map((row, index) => {
            const value = draft(row);
            const conesLeft = pendingJobCones(row);
            return (
              <section
                className="job-batch"
                key={row.id}
                aria-label={`Receive batch ${index + 1}`}
              >
                <label className="job-check font-medium">
                  <input
                    type="checkbox"
                    checked={value.included}
                    onChange={(event) =>
                      update(row, { included: event.target.checked })
                    }
                  />
                  Batch {send.rows.indexOf(row) + 1} ·{" "}
                  {row.colorName ?? "Color not planned"}
                </label>
                <p className="text-sm text-muted-foreground">
                  {conesLeft === null
                    ? "Cones not yet known"
                    : `${conesLeft} cones pending`}{" "}
                  · {row.bags} bags sent · {fmtKg(row.kg - row.coveredKg)} kg
                  sent-weight portion pending
                </p>
                {value.included && (
                  <>
                    <label className="job-check">
                      <input
                        type="checkbox"
                        checked={value.full}
                        onChange={(event) =>
                          update(row, { full: event.target.checked })
                        }
                      />
                      All remaining yarn in this batch returned
                    </label>
                    <div className="job-field-grid">
                      {!value.full && conesLeft === null && (
                        <JobField
                          label={`Sent weight covered (${unit})`}
                          value={value.covered}
                          onChange={(covered) => update(row, { covered })}
                          numeric
                          description="The portion of the original send returned this time; actual weight may differ."
                        />
                      )}
                      {(!value.full || conesLeft === null) && (
                        <JobField
                          label={
                            conesLeft === null
                              ? "Returned cones (optional)"
                              : "Returned cones"
                          }
                          value={value.cones}
                          onChange={(cones) => update(row, { cones })}
                          numeric
                        />
                      )}
                      <JobField
                        label={`Returned weight (${unit}, optional)`}
                        value={value.returned}
                        onChange={(returned) => update(row, { returned })}
                        numeric
                        description={
                          value.returned.trim()
                            ? "Enter the worker's weight as supplied."
                            : "Weight not supplied: carry forward the covered sent weight."
                        }
                      />
                      <JobField
                        label="Worker lot no (optional)"
                        value={value.lotNo}
                        onChange={(lotNo) => update(row, { lotNo })}
                        maxLength={40}
                      />
                      <PickerField
                        label={`Batch ${send.rows.indexOf(row) + 1} actual color`}
                        value={value.colorId}
                        onChange={(colorId) => update(row, { colorId })}
                        options={colorOptions}
                        optional
                        placeholder="Choose the returned color"
                        addLabel="Add color"
                        onAdd={async (name) => {
                          const input = newMaster("color");
                          input.name = name;
                          const { record } = await saveMasterRecord(input);
                          onMaster(record);
                          return record.id;
                        }}
                      />
                    </div>
                    {value.colorId !== row.colorId && (
                      <p className="text-sm text-warning">
                        The returned color differs from the plan. This will be
                        recorded.
                      </p>
                    )}
                    {errors[row.id] && (
                      <ScreenNotice tone="error">{errors[row.id]}</ScreenNotice>
                    )}
                  </>
                )}
              </section>
            );
          })}
        </>
      )}
    </JobFormDialog>
  );
}
