import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Plus, Trash2 } from "lucide-react";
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
import { jobNumber } from "./job-work-fields";
import { PickerField, type PickerOption } from "./ui/picker";
import { DateField, todayIso } from "./ui/date-field";
import { Button } from "./ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { ScreenNotice } from "./screen-notice";
import { LoadingButton } from "./loading-button";
import { WorkPage } from "./work-page";
import { DisclosureRow } from "./disclosure-row";
import { WeightInput } from "./weight-input";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { Checkbox } from "@/ui/components/ui/checkbox";
import {
  INVALID_CONTROL,
  RowSheetDialog,
  RowSummaryCard,
} from "@/ui/components/ui/row-sheet";
import "@/ui/styles/job-work.css";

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
const QUALITY_OPTIONS = [
  { value: "unchecked", label: "Not recorded" },
  { value: "good", label: "Good" },
  { value: "failed", label: "Failed / keep separate" },
] as const;
const CONE_TRACKING_OPTIONS = [
  { value: "unknown", label: "Not recorded" },
  { value: "same", label: "Same physical cones" },
  { value: "changed", label: "Rewound / different cones" },
] as const;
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
function arrivalIssueMessage(issue: {
  code: string;
  path: PropertyKey[];
  message: string;
}) {
  const field = issue.path.at(-1);
  return field === "bags" || field === "cones"
    ? "Enter a valid whole count, zero or more."
    : field === "workerId"
      ? "Choose a job worker."
      : field === "sendId"
        ? "Choose an original send."
        : field === "date"
          ? "Choose a valid arrival date."
          : issue.code !== "custom" &&
              (field === "grossKg" || field === "tareKg" || field === "netKg")
            ? "Enter a valid weight in kg, with up to three decimal places."
            : issue.message;
}
/** The net kg a portion card shows: entered, or derived from gross and tare. */
function measuredNet(value: Measurements) {
  const parsed = workerReturnMeasurementsSchema.safeParse(measured(value));
  return parsed.success ? (parsed.data.netKg?.toString() ?? "") : "";
}
function measured(value: Measurements) {
  return {
    grossKg: jobNumber(value.gross),
    tareKg: jobNumber(value.tare),
    netKg:
      value.gross.trim() && value.tare.trim() ? null : jobNumber(value.net),
  };
}

function ArrivalField({
  label,
  accessibleLabel,
  value,
  onChange,
  numeric = false,
  integer = false,
  weight = false,
  error,
  description,
  maxLength,
  readOnly = false,
}: {
  label: string;
  accessibleLabel: string;
  value: string;
  onChange: (value: string) => void;
  numeric?: boolean;
  integer?: boolean;
  weight?: boolean;
  error?: string;
  description?: string;
  maxLength?: number;
  readOnly?: boolean;
}) {
  const id = useId();
  const visibleDescription = !error ? description : undefined;
  const describedBy = error
    ? `${id}-error`
    : visibleDescription
      ? `${id}-description`
      : undefined;
  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {weight ? (
        <WeightInput
          id={id}
          label={accessibleLabel}
          aria-label={accessibleLabel}
          unit="kg"
          value={value}
          onChange={onChange}
          maxLength={maxLength}
          readOnly={readOnly}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
        />
      ) : (
        <Input
          id={id}
          aria-label={accessibleLabel}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          inputMode={integer ? "numeric" : numeric ? "decimal" : undefined}
          maxLength={maxLength}
          readOnly={readOnly}
          className={numeric || integer ? "tabular-nums" : undefined}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
        />
      )}
      {visibleDescription && (
        <FieldDescription id={`${id}-description`}>
          {visibleDescription}
        </FieldDescription>
      )}
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </Field>
  );
}

function ArrivalSelectField<Value extends string>({
  label,
  accessibleLabel,
  value,
  options,
  onChange,
}: {
  label: string;
  accessibleLabel: string;
  value: Value;
  options: readonly { value: Value; label: string }[];
  onChange: (value: Value) => void;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel id={id}>{label}</FieldLabel>
      <Select
        value={value}
        items={options}
        onValueChange={(next) => {
          if (next !== null) onChange(next);
        }}
        sheetTitle={label}
      >
        <SelectTrigger aria-label={accessibleLabel} layout="field">
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

function MeasurementFields({
  prefix,
  value,
  setValue,
  path,
  errors,
}: {
  prefix: string;
  value: Measurements;
  setValue: (next: Measurements) => void;
  path: string;
  errors: Record<string, string>;
}) {
  const both = Boolean(value.gross.trim() && value.tare.trim());
  const parsed = workerReturnMeasurementsSchema.safeParse(measured(value));
  const net =
    both && parsed.success
      ? (parsed.data.netKg?.toString() ?? "")
      : both
        ? ""
        : value.net;
  return (
    <div className="receipt-weight-grid">
      <ArrivalField
        label="Gross kg"
        accessibleLabel={`${prefix} gross kg`}
        weight
        value={value.gross}
        onChange={(gross) => setValue({ ...value, gross })}
        error={errors[`${path}.grossKg`]}
      />
      <ArrivalField
        label="Tare kg"
        accessibleLabel={`${prefix} tare kg`}
        weight
        value={value.tare}
        onChange={(tare) => setValue({ ...value, tare })}
        error={errors[`${path}.tareKg`]}
      />
      <ArrivalField
        label="Net kg"
        accessibleLabel={`${prefix} net kg`}
        weight
        value={net}
        readOnly={both}
        onChange={(nextNet) => setValue({ ...value, net: nextNet })}
        error={errors[`${path}.netKg`]}
        description={
          both
            ? "Calculated from gross minus tare."
            : "Leave blank if not weighed."
        }
      />
    </div>
  );
}

type PortionPatch = Partial<Portion> | ((portion: Portion) => Partial<Portion>);
const NO_ERRORS: Record<string, string> = {};

type PortionFieldProps = {
  portion: Portion;
  index: number;
  hasWorker: boolean;
  linkLimitReached: boolean;
  colors: PickerOption[];
  sendOptions: PickerOption[];
  errors: Record<string, string>;
};

/**
 * Messages for this portion that no visible field shows, such as a cone count
 * on a link whose field is hidden. They show at the top of the portion so it
 * never refuses to save without saying why.
 */
function unshownPortionErrors(
  portion: Portion,
  index: number,
  errors: Record<string, string>,
): string[] {
  const own = `outputs.${index}`;
  const shown = (rest: string) => {
    if (rest === "cones" || rest === "bags" || rest === "sourceLinks")
      return true;
    if (/^measurements\.(grossKg|tareKg|netKg)$/.test(rest)) return true;
    const link = /^sourceLinks\.(\d+)\.(sendId|netKg|cones)$/.exec(rest);
    const row = link ? portion.links[Number(link[1])] : undefined;
    if (!link || !row) return false;
    if (link[2] === "sendId") return true;
    if (portion.links.length < 2) return false;
    return link[2] === "netKg" || row.relation === "same";
  };
  return [
    ...new Set(
      Object.entries(errors)
        .filter(
          ([key]) =>
            key === own ||
            (key.startsWith(`${own}.`) && !shown(key.slice(own.length + 1))),
        )
        .map(([, message]) => message),
    ),
  ];
}

/**
 * One portion's fields, including its original-send links. The same set
 * fills a wide card and the phone island, so links never need a second sheet.
 */
function PortionInputs({
  portion,
  index,
  hasWorker,
  linkLimitReached,
  colors,
  sendOptions,
  errors,
  patch,
  patchLink,
}: PortionFieldProps & {
  patch: (change: PortionPatch) => void;
  patchLink: (position: number, change: Partial<Link>) => void;
}) {
  const prefix = `Portion ${index + 1}`;
  const unshown = unshownPortionErrors(portion, index, errors);
  return (
    <>
      {unshown.length > 0 && (
        // Focus lands here when no field can show the problem.
        <FieldError tabIndex={-1} data-row-invalid="true">
          {unshown.join(" ")}
        </FieldError>
      )}
      <MeasurementFields
        prefix={prefix}
        value={portion.measurements}
        setValue={(measurements) => patch({ measurements })}
        path={`outputs.${index}.measurements`}
        errors={errors}
      />
      <label className="job-check">
        <Checkbox
          checked={portion.recovered}
          onChange={(event) => patch({ recovered: event.target.checked })}
        />
        Portion {index + 1} is recovered missing yarn
      </label>
      {portion.recovered && (
        <p className="text-(length:--text-meta) text-muted-foreground">
          Record the actual yarn and original send. Missing-case allocation
          waits for a manager; it does not hold otherwise cleared stock.
        </p>
      )}
      <div className="job-field-grid">
        <ArrivalField
          label="Cones"
          accessibleLabel={`${prefix} cones`}
          integer
          value={portion.cones}
          onChange={(cones) => patch({ cones })}
          error={errors[`outputs.${index}.cones`]}
        />
        <ArrivalField
          label="Bags"
          accessibleLabel={`${prefix} bags`}
          integer
          value={portion.bags}
          onChange={(bags) => patch({ bags })}
          error={errors[`outputs.${index}.bags`]}
        />
        <ArrivalSelectField
          label="Quality"
          accessibleLabel={`${prefix} quality`}
          value={portion.qc}
          onChange={(qc) => patch({ qc })}
          options={QUALITY_OPTIONS}
        />
        <PickerField
          label="Color"
          optional
          clearLabel="Color not recorded"
          value={portion.colorId}
          options={colors}
          onChange={(colorId) => patch({ colorId })}
          placeholder="Color not recorded"
        />
      </div>
      {portion.links.map((link, position) => (
        <div
          className="grid gap-3 border-t border-border pt-3"
          key={`${portion.id}-${position}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-(length:--text-meta) font-medium text-muted-foreground">
              Original send {position + 1}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Remove original send ${position + 1}`}
              onClick={() =>
                patch({
                  links: portion.links.filter(
                    (_item, target) => target !== position,
                  ),
                })
              }
            >
              <Trash2 className="size-4" aria-hidden />
              Remove
            </Button>
          </div>
          <PickerField
            label="Original send"
            value={link.sendId}
            onChange={(sendId) => patchLink(position, { sendId })}
            options={sendOptions}
            placeholder="Choose original send"
            error={errors[`outputs.${index}.sourceLinks.${position}.sendId`]}
          />
          {portion.links.length > 1 && (
            <ArrivalField
              label="Returned share kg"
              accessibleLabel={`${prefix} send ${position + 1} returned share kg`}
              numeric
              value={link.net}
              onChange={(net) => patchLink(position, { net })}
              description="Leave blank when mixed and unknown."
              error={errors[`outputs.${index}.sourceLinks.${position}.netKg`]}
            />
          )}
          <ArrivalSelectField
            label="Cone tracking"
            accessibleLabel={`${prefix} send ${position + 1} cone tracking`}
            value={link.relation}
            onChange={(relation) => patchLink(position, { relation })}
            options={CONE_TRACKING_OPTIONS}
          />
          {portion.links.length > 1 && link.relation === "same" && (
            <ArrivalField
              label="Cones"
              accessibleLabel={`${prefix} send ${position + 1} cones`}
              integer
              value={link.cones}
              onChange={(cones) => patchLink(position, { cones })}
              error={errors[`outputs.${index}.sourceLinks.${position}.cones`]}
            />
          )}
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!hasWorker || linkLimitReached}
        onClick={() => patch({ links: [...portion.links, newLink()] })}
      >
        <Plus className="size-4" aria-hidden />
        Add original send
      </Button>
      {linkLimitReached && (
        <p className="text-(length:--text-meta) text-muted-foreground">
          A receipt can link to at most 200 original sends across all portions.
        </p>
      )}
      {portion.links.length === 0 ? (
        <p className="text-(length:--text-meta) text-muted-foreground">
          Needs matching. This portion stays held until its original sends are
          identified.
        </p>
      ) : (
        <label className="job-check">
          <Checkbox
            checked={portion.incomplete}
            onChange={(event) => patch({ incomplete: event.target.checked })}
          />
          Some original sends are still unknown
        </label>
      )}
      <FieldError>{errors[`outputs.${index}.sourceLinks`]}</FieldError>
      <DisclosureRow summary="Lot and yarn details">
        <div className="job-field-grid">
          <ArrivalField
            label="Lot no"
            accessibleLabel={`${prefix} lot no`}
            value={portion.lot}
            onChange={(lot) => patch({ lot })}
            maxLength={40}
          />
          <ArrivalField
            label="Denier"
            accessibleLabel={`${prefix} denier`}
            value={portion.denier}
            onChange={(denier) => patch({ denier })}
            maxLength={60}
          />
        </div>
      </DisclosureRow>
    </>
  );
}

const ArrivalPortionFields = memo(function ArrivalPortionFields({
  canRemove,
  patch,
  patchLink,
  remove,
  ...props
}: PortionFieldProps & {
  canRemove: boolean;
  patch: (index: number, change: PortionPatch) => void;
  patchLink: (index: number, position: number, change: Partial<Link>) => void;
  remove: (id: string) => void;
}) {
  const { portion, index } = props;
  return (
    <section className="job-batch" aria-label={`Arrival portion ${index + 1}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2">
          <h3 className="form-section-title">Portion {index + 1}</h3>
          <span className="text-(length:--text-meta) text-muted-foreground">
            All optional
          </span>
        </div>
        {canRemove && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Remove portion ${index + 1}`}
            onClick={() => remove(portion.id)}
          >
            <Trash2 className="size-4" aria-hidden />
            Remove
          </Button>
        )}
      </div>
      <PortionInputs
        {...props}
        patch={(change) => patch(index, change)}
        patchLink={(position, change) => patchLink(index, position, change)}
      />
    </section>
  );
});

const QUALITY_LABELS = new Map<string, string>(
  QUALITY_OPTIONS.map((option) => [option.value, option.label]),
);

/** Scannable facts for a phone portion card. */
function portionFacts(
  portion: Portion,
  colorNames: Map<string, string>,
  sendNames: Map<string, string>,
) {
  const linked = portion.links
    .map((link) => (link.sendId ? sendNames.get(link.sendId) : null))
    .filter(Boolean);
  const touched =
    Object.values(portion.measurements).some((value) => value.trim()) ||
    portion.cones.trim() ||
    portion.bags.trim() ||
    portion.qc !== "unchecked" ||
    portion.colorId ||
    portion.links.length > 0 ||
    portion.recovered ||
    portion.lot.trim() ||
    portion.denier.trim();
  if (!touched) return [];
  return [
    portion.recovered && "Recovered yarn",
    portion.cones.trim() && `${portion.cones.trim()} cones`,
    portion.bags.trim() && `${portion.bags.trim()} bags`,
    portion.qc !== "unchecked" && QUALITY_LABELS.get(portion.qc),
    portion.colorId && colorNames.get(portion.colorId),
    portion.links.length === 0
      ? "Needs matching"
      : linked.length === 1
        ? `From ${linked[0]?.split(" · ")[0]}`
        : `From ${portion.links.length} sends`,
    portion.lot.trim() && `Lot ${portion.lot.trim()}`,
    portion.denier.trim(),
  ];
}

/** Draft for the phone portion island; `id` is null while adding. */
type PortionSheet = {
  id: string | null;
  draft: Portion;
  errors: Record<string, string>;
};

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
  const totalLinks = portions.reduce(
    (total, portion) => total + portion.links.length,
    0,
  );
  const phone = useFormFactor();
  const [portionSheet, setPortionSheet] = useState<PortionSheet | null>(null);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState(NO_ERRORS);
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
  const validationSummary = useRef<HTMLDivElement>(null);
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
  usePendingSaveGuard(locked);
  const requestBack = () => {
    if (locked) return;
    onBack();
  };
  const workers = useMemo(() => {
    const options = new Map<string, PickerOption>();
    for (const master of masters) {
      if (master.kind === "party")
        options.set(master.id, { id: master.id, name: master.name });
    }
    for (const send of sends)
      options.set(send.workerId, { id: send.workerId, name: send.workerName });
    return [...options.values()];
  }, [masters, sends]);
  const sendOptions = useMemo(
    () =>
      sends
        .filter((send) => send.workerId === workerId)
        .map((send) => ({
          id: send.id,
          name: `${send.number} · ${send.lotNo ?? "No lot"} · ${send.ownerName}`,
        })),
    [sends, workerId],
  );
  const colors = useMemo(
    () =>
      masters
        .filter((master) => master.kind === "color")
        .map((master) => ({ id: master.id, name: master.name })),
    [masters],
  );
  const colorNames = useMemo(
    () => new Map(colors.map(({ id, name }) => [id, name])),
    [colors],
  );
  const sendNames = useMemo(
    () => new Map(sendOptions.map(({ id, name }) => [id, name])),
    [sendOptions],
  );
  const patchDraft = useCallback(
    (change: PortionPatch) =>
      setPortionSheet((current) =>
        current
          ? {
              ...current,
              errors: NO_ERRORS,
              draft: {
                ...current.draft,
                ...(typeof change === "function"
                  ? change(current.draft)
                  : change),
              },
            }
          : current,
      ),
    [],
  );
  const patchDraftLink = useCallback(
    (position: number, change: Partial<Link>) =>
      patchDraft((portion) => ({
        links: portion.links.map((link, target) =>
          target === position ? { ...link, ...change } : link,
        ),
      })),
    [patchDraft],
  );
  const patch = useCallback((index: number, change: PortionPatch) => {
    setErrors(NO_ERRORS);
    setError(null);
    setPortions((current) =>
      current.map((portion, position) =>
        position === index
          ? {
              ...portion,
              ...(typeof change === "function" ? change(portion) : change),
            }
          : portion,
      ),
    );
  }, []);
  const patchLink = useCallback(
    (index: number, position: number, change: Partial<Link>) => {
      patch(index, (portion) => ({
        links: portion.links.map((link, target) =>
          target === position ? { ...link, ...change } : link,
        ),
      }));
    },
    [patch],
  );
  const removePortion = useCallback((id: string) => {
    setErrors(NO_ERRORS);
    setError(null);
    setPortions((current) => current.filter((portion) => portion.id !== id));
  }, []);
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
  const parseArrival = (outputs: Portion[]) =>
    workerArrivalCreateSchema.safeParse({
      id,
      companyId,
      workerId: workerId ?? "",
      date,
      challanNo: challan.trim() || null,
      notes: notes.trim() || null,
      measurements: measured(overall),
      outputs: outputs.map((portion) => ({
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
  const commitPortionSheet = () => {
    if (!portionSheet) return false;
    const { id: target, draft } = portionSheet;
    const index =
      target === null
        ? portions.length
        : portions.findIndex((portion) => portion.id === target);
    const next =
      target === null
        ? [...portions, draft]
        : portions.map((portion) => (portion.id === target ? draft : portion));
    const parsed = parseArrival(next);
    const own = `outputs.${index}`;
    const rowErrors: Record<string, string> = {};
    if (!parsed.success)
      for (const issue of parsed.error.issues) {
        const key = issue.path.join(".");
        if (key === own || key.startsWith(`${own}.`))
          rowErrors[key] = arrivalIssueMessage(issue);
      }
    if (Object.keys(rowErrors).length) {
      setPortionSheet({ ...portionSheet, errors: rowErrors });
      return false;
    }
    setErrors(NO_ERRORS);
    setError(null);
    setPortions(next);
    return true;
  };
  const submit = () => {
    if (locked) return;
    const parsed = parseArrival(portions);
    const nextErrors: Record<string, string> = {};
    if (!parsed.success)
      for (const issue of parsed.error.issues)
        nextErrors[issue.path.join(".")] = arrivalIssueMessage(issue);
    if (invalidDate) nextErrors.date = "Choose a valid arrival date.";
    setErrors(nextErrors);
    setError(null);
    if (!parsed.success || Object.keys(nextErrors).length) {
      // WorkPage.onSubmitCapture centers and focuses the first active invalid
      // field; fall back to the summary banner only when no field carries it.
      requestAnimationFrame(() => {
        const hasInvalid = Array.from(
          root.current?.querySelectorAll<HTMLElement>(INVALID_CONTROL) ?? [],
        ).some(
          (field) =>
            field.getClientRects().length > 0 &&
            !field.matches(":disabled, [aria-disabled=true]"),
        );
        if (!hasInvalid) {
          validationSummary.current?.scrollIntoView({
            block: "center",
            inline: "nearest",
            behavior: "instant",
          });
          validationSummary.current?.focus({ preventScroll: true });
        }
      });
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
  const showOverall =
    portions.length > 1 || Object.values(overall).some(Boolean);
  const unmappedErrors = [
    ...new Set(
      Object.entries(errors)
        .filter(([key]) => {
          if (
            key === "date" ||
            key === "workerId" ||
            key === "challanNo" ||
            key === "notes"
          )
            return false;
          if (showOverall && /^measurements\.(grossKg|tareKg|netKg)$/.test(key))
            return false;
          if (/^outputs\.\d+\.(cones|bags|sourceLinks)$/.test(key))
            return false;
          if (/^outputs\.\d+\.measurements\.(grossKg|tareKg|netKg)$/.test(key))
            return false;
          const linkMatch =
            /^outputs\.(\d+)\.sourceLinks\.(\d+)\.(sendId|netKg)$/.exec(key);
          if (linkMatch) {
            const portion = portions[Number(linkMatch[1])];
            if (linkMatch[3] === "sendId") return false;
            if (portion && portion.links.length > 1) return false;
          }
          return true;
        })
        .map(([, message]) => message),
    ),
  ];
  const uncertain = save.status === "uncertain";
  const committed = save.status === "committed";
  const recovery =
    locked && (uncertain || committed || fresh || save.status === "checking");
  return (
    <WorkPage
      id="worker-arrival"
      width="form"
      title={record ? "Update worker arrival" : "Receive from job worker"}
      description="Match each portion to its original sends when known."
      onBack={requestBack}
      backDisabled={locked}
    >
      <form
        id="worker-arrival-form"
        className="work-page-form"
        noValidate
        onChangeCapture={() => {
          setErrors(NO_ERRORS);
          setError(null);
        }}
        onSubmit={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          submit();
        }}
      >
        <fieldset disabled={locked} className="min-w-0">
          <div ref={root} className="work-page-form">
            {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
            {(save.status === "rejected" || save.status === "uncertain") && (
              <ScreenNotice tone="error">{save.error.message}</ScreenNotice>
            )}
            <div className="job-field-grid">
              <DateField
                label="Arrival date"
                value={date}
                onChange={(next) => {
                  setErrors(NO_ERRORS);
                  setError(null);
                  setDate(next);
                }}
                error={errors.date}
                onInvalidChange={setInvalidDate}
              />
              <fieldset disabled={Boolean(record)}>
                <PickerField
                  label="Job worker"
                  value={workerId}
                  options={workers}
                  placeholder="Choose a worker"
                  onChange={(worker) => {
                    setErrors(NO_ERRORS);
                    setError(null);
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
              <ArrivalField
                label="Worker challan no"
                accessibleLabel="Worker challan no"
                value={challan}
                onChange={setChallan}
                maxLength={60}
                error={errors.challanNo}
              />
            </div>
            {phone
              ? portions.map((portion, index) => {
                  const own = `outputs.${index}`;
                  const portionError = Object.entries(errors).find(
                    ([key]) => key === own || key.startsWith(`${own}.`),
                  )?.[1];
                  const net = measuredNet(portion.measurements);
                  return (
                    <RowSummaryCard
                      key={portion.id}
                      title={`Portion ${index + 1}`}
                      label={`Arrival portion ${index + 1}`}
                      quantity={net ? { value: net, unit: "kg" } : null}
                      facts={portionFacts(portion, colorNames, sendNames)}
                      emptyText="All details optional"
                      error={portionError}
                      editLabel={`Edit portion ${index + 1}`}
                      onEdit={() =>
                        setPortionSheet({
                          id: portion.id,
                          draft: portion,
                          errors: Object.fromEntries(
                            Object.entries(errors).filter(
                              ([key]) =>
                                key === own || key.startsWith(`${own}.`),
                            ),
                          ),
                        })
                      }
                      removeLabel={`Remove portion ${index + 1}`}
                      onRemove={
                        !record && portions.length > 1
                          ? () => removePortion(portion.id)
                          : undefined
                      }
                    />
                  );
                })
              : portions.map((portion, index) => (
                  <ArrivalPortionFields
                    key={portion.id}
                    portion={portion}
                    index={index}
                    canRemove={!record && portions.length > 1}
                    hasWorker={Boolean(workerId)}
                    linkLimitReached={totalLinks >= 200}
                    colors={colors}
                    sendOptions={sendOptions}
                    errors={errors}
                    patch={patch}
                    patchLink={patchLink}
                    remove={removePortion}
                  />
                ))}
            {!record && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start"
                disabled={portions.length >= 200}
                onClick={() => {
                  if (phone) {
                    setPortionSheet({
                      id: null,
                      draft: newPortion(),
                      errors: NO_ERRORS,
                    });
                    return;
                  }
                  setErrors(NO_ERRORS);
                  setError(null);
                  setPortions((current) => [...current, newPortion()]);
                }}
              >
                <Plus className="size-4" aria-hidden />
                Add separate portion
              </Button>
            )}
            {phone && (
              <RowSheetDialog
                open={portionSheet !== null}
                onOpenChange={(open) => {
                  if (!open) setPortionSheet(null);
                }}
                title={
                  portionSheet?.id == null
                    ? "Add separate portion"
                    : `Edit portion ${portions.findIndex((portion) => portion.id === portionSheet.id) + 1}`
                }
                description="All details are optional."
                submitLabel={
                  portionSheet?.id == null ? "Add portion" : "Save changes"
                }
                onSubmit={commitPortionSheet}
              >
                {portionSheet && (
                  <PortionInputs
                    portion={portionSheet.draft}
                    index={
                      portionSheet.id === null
                        ? portions.length
                        : portions.findIndex(
                            (portion) => portion.id === portionSheet.id,
                          )
                    }
                    hasWorker={Boolean(workerId)}
                    linkLimitReached={
                      totalLinks -
                        (portions.find(
                          (portion) => portion.id === portionSheet.id,
                        )?.links.length ?? 0) +
                        portionSheet.draft.links.length >=
                      200
                    }
                    colors={colors}
                    sendOptions={sendOptions}
                    errors={portionSheet.errors}
                    patch={patchDraft}
                    patchLink={patchDraftLink}
                  />
                )}
              </RowSheetDialog>
            )}
            {showOverall && (
              <section className="job-batch">
                <h3 className="form-section-title">Combined arrival weight</h3>
                <MeasurementFields
                  prefix="Combined arrival"
                  value={overall}
                  setValue={setOverall}
                  path="measurements"
                  errors={errors}
                />
              </section>
            )}
            <ArrivalField
              label="Notes"
              accessibleLabel="Notes"
              value={notes}
              onChange={setNotes}
              maxLength={1000}
              error={errors.notes}
            />
            {record && (
              <ArrivalField
                label="Correction reason"
                accessibleLabel="Correction reason (when changing recorded details)"
                value={reason}
                onChange={setReason}
                maxLength={1000}
                description="First matching or adding a previously unknown weight needs no correction reason."
              />
            )}
          </div>
        </fieldset>
      </form>
      {unmappedErrors.length > 0 && (
        <div role="alert" tabIndex={-1} ref={validationSummary}>
          <p className="text-(length:--text-body) font-medium text-destructive">
            Check the following before saving:
          </p>
          <ul className="text-(length:--text-meta) text-destructive">
            {unmappedErrors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      )}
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
