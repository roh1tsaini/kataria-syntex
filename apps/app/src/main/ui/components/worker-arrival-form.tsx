import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Plus, Trash } from "lucide-react";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import { IN_HOUSE_PARTY_ID } from "@kataria-syntex/shared/master-kinds";
import {
  workerArrivalCreateSchema,
  workerArrivalUpdateSchema,
  type WorkerArrivalInput,
  type WorkerArrivalRecord,
} from "@kataria-syntex/shared/worker-arrival";
import { workerReturnMeasurementsSchema } from "@kataria-syntex/shared/worker-return";
import type { JobSend } from "@kataria-syntex/shared/job-work";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { randomId } from "@kataria-syntex/app-core/id";
import { useJobWorkPicks } from "@kataria-syntex/app-core/job-work";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastSuccess } from "@kataria-syntex/app-core/toast";
import { WorkerArrivalSaveController } from "@kataria-syntex/app-core/worker-arrival-save";
import { useQuery } from "@tanstack/react-query";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import {
  arrivalSendChoicesQuery,
  workerArrivalSourcesQuery,
} from "@/lib/worker-arrivals-queries";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";
import { removeIndexedErrors } from "@/ui/lib/indexed-errors";
import { invalidateOverviewQueries } from "@/lib/overview-queries";
import { readWorkerSaveContext } from "@/lib/worker-save-context";
import { colorPickerOptions, qualityPickerOptions } from "@/lib/master-options";
import { useMasters } from "@/store/masters";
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
import { nearestScrollContainer, WorkPage } from "./work-page";
import { DisclosureGroup, DisclosureRow } from "./disclosure-row";
import { WeightInput } from "./weight-input";
import { animateRowRemoval } from "@/ui/hooks/use-added-row-motion";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useEnterToNext } from "@/ui/hooks/use-enter-to-next";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { Checkbox } from "@/ui/components/ui/checkbox";
import {
  focusFirstInvalid,
  RowSheetDialog,
  RowSummaryCard,
} from "@/ui/components/ui/row-sheet";
import "@/ui/styles/job-work.css";

type SaveMode = "close" | "addAnother";
type InheritedSendFields = {
  denier: string;
  lot: string;
  colorId: string | null;
};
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
  gainKg: string;
  links: Link[];
  incomplete: boolean;
  qc: "good" | "failed" | "unchecked";
  lot: string;
  denier: string;
  colorId: string | null;
  bags: string;
  cones: string;
  inherited: InheritedSendFields;
};
const NO_INHERITED: InheritedSendFields = {
  denier: "",
  lot: "",
  colorId: null,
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
function singleSendColorId(send: JobSend): string | null {
  const colorIds = new Set(send.rows.map((row) => row.colorId));
  if (colorIds.size !== 1) return null;
  return send.rows[0]?.colorId ?? null;
}
function sendDefaults(send: JobSend | null | undefined): InheritedSendFields {
  if (!send) return NO_INHERITED;
  return {
    denier: send.denier ?? "",
    lot: send.lotNo ?? "",
    colorId: singleSendColorId(send),
  };
}
function applySendDefaults(
  portion: Portion,
  nextSend: JobSend | null,
): Pick<Portion, "denier" | "lot" | "colorId" | "inherited"> {
  const next = sendDefaults(nextSend);
  const prev = portion.inherited;
  const canFillDenier =
    !portion.denier || (prev.denier !== "" && portion.denier === prev.denier);
  const canFillLot =
    !portion.lot || (prev.lot !== "" && portion.lot === prev.lot);
  const canFillColor =
    portion.colorId === null ||
    (prev.colorId !== null && portion.colorId === prev.colorId);
  return {
    denier: canFillDenier ? next.denier : portion.denier,
    lot: canFillLot ? next.lot : portion.lot,
    colorId: canFillColor ? next.colorId : portion.colorId,
    inherited: {
      denier: canFillDenier ? next.denier : "",
      lot: canFillLot ? next.lot : "",
      colorId: canFillColor ? next.colorId : null,
    },
  };
}
function sendOption(send: JobSend): PickerOption {
  return {
    id: send.id,
    name: `${send.number} · ${send.lotNo ?? "No lot"} · ${send.ownerName}`,
  };
}
function buildArrivalSnapshot(values: {
  workerId: string | null;
  date: string;
  challan: string;
  workerInvoiceNo: string;
  notes: string;
  overall: Measurements;
  portions: Portion[];
  reason: string;
}) {
  return [
    values.workerId,
    values.date,
    values.challan,
    values.workerInvoiceNo,
    values.notes,
    values.overall,
    values.portions.map(({ inherited: _inherited, ...rest }) => rest),
    values.reason,
  ];
}
const newPortion = (send: JobSend | null = null): Portion => {
  const defaults = sendDefaults(send);
  return {
    id: randomId(),
    recovered: false,
    measurements: weights(),
    gainKg: "",
    links: send ? [newLink(send.id)] : [],
    incomplete: false,
    qc: "unchecked",
    lot: defaults.lot,
    denier: defaults.denier,
    colorId: defaults.colorId,
    bags: "",
    cones: "",
    inherited: defaults,
  };
};
function portionFromRecord(
  output: WorkerArrivalInput["outputs"][number],
): Portion {
  return {
    id: output.id,
    recovered: output.recovered,
    measurements: weights(output.measurements),
    gainKg: output.gainKg?.toString() ?? "",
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
    inherited: NO_INHERITED,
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
  dataArrivalNet = false,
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
  dataArrivalNet?: boolean;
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
          showUnit
          value={value}
          onChange={onChange}
          maxLength={maxLength}
          readOnly={readOnly}
          // A calculated weight reads as a result, not an editable field.
          data-readonly={readOnly ? "" : undefined}
          data-arrival-net={dataArrivalNet ? "true" : undefined}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
        />
      ) : (
        <Input
          id={id}
          aria-label={accessibleLabel}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          enterKeyHint="next"
          inputMode={integer ? "numeric" : numeric ? "decimal" : undefined}
          maxLength={maxLength}
          readOnly={readOnly}
          data-readonly={readOnly ? "" : undefined}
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

type MeasurementProps = {
  prefix: string;
  value: Measurements;
  setValue: (next: Measurements) => void;
  path: string;
  errors: Record<string, string>;
};

function GrossAndTareFields({
  prefix,
  value,
  setValue,
  path,
  errors,
}: MeasurementProps) {
  return (
    <>
      <ArrivalField
        label="Gross weight"
        accessibleLabel={`${prefix} gross kg`}
        weight
        value={value.gross}
        onChange={(gross) => setValue({ ...value, gross })}
        error={errors[`${path}.grossKg`]}
      />
      <ArrivalField
        label="Tare weight"
        accessibleLabel={`${prefix} tare kg`}
        weight
        value={value.tare}
        onChange={(tare) => setValue({ ...value, tare })}
        error={errors[`${path}.tareKg`]}
      />
    </>
  );
}

function ArrivalNetField({
  prefix,
  value,
  setValue,
  path,
  errors,
  focusOnReset = false,
}: MeasurementProps & { focusOnReset?: boolean }) {
  const derived = Boolean(value.gross.trim() && value.tare.trim());
  return (
    <ArrivalField
      label="Net weight"
      accessibleLabel={`${prefix} net kg`}
      weight
      value={derived ? measuredNet(value) : value.net}
      readOnly={derived}
      dataArrivalNet={focusOnReset}
      onChange={(net) => setValue({ ...value, net })}
      error={errors[`${path}.netKg`]}
      description={
        derived
          ? "Calculated from gross minus tare."
          : "Leave blank if not weighed."
      }
    />
  );
}

function MeasurementFields(props: MeasurementProps) {
  return (
    <div className="receipt-weight-grid">
      <GrossAndTareFields {...props} />
      <ArrivalNetField {...props} />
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
  denierOptions: PickerOption[];
  addDenier?: (name: string) => Promise<string>;
  sendOptions: PickerOption[];
  recoveredSendOptions: PickerOption[];
  sendChoicesMap: ReadonlyMap<string, JobSend>;
  errors: Record<string, string>;
  focusOnReset?: boolean;
  disclosureResetKey?: number;
};

/** A carried denier keeps showing when its master was renamed after the send. */
function withCurrentDenier(options: PickerOption[], current: string) {
  if (!current || options.some((option) => option.id === current))
    return options;
  return [{ id: current, name: current }, ...options];
}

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
    if (
      rest === "cones" ||
      rest === "bags" ||
      rest === "gainKg" ||
      rest === "denier" ||
      rest === "sourceLinks"
    )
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
  denierOptions,
  addDenier,
  sendOptions,
  recoveredSendOptions,
  sendChoicesMap,
  errors,
  focusOnReset = false,
  disclosureResetKey,
  patch,
  patchLink,
}: PortionFieldProps & {
  patch: (change: PortionPatch) => void;
  patchLink: (position: number, change: Partial<Link>) => void;
}) {
  const prefix = `Portion ${index + 1}`;
  const path = `outputs.${index}`;
  // A recovered portion may name its original send after that send closed.
  const pickerSendOptions = portion.recovered
    ? recoveredSendOptions
    : sendOptions;
  const unshown = unshownPortionErrors(portion, index, errors);
  const denierChoices = useMemo(
    () => withCurrentDenier(denierOptions, portion.denier),
    [denierOptions, portion.denier],
  );
  const measurementProps: MeasurementProps = {
    prefix,
    value: portion.measurements,
    setValue: (measurements) => patch({ measurements }),
    path: `${path}.measurements`,
    errors,
  };
  const firstLink = portion.links[0];
  const inheritedDenier = firstLink?.sendId
    ? (sendChoicesMap.get(firstLink.sendId)?.denier ?? "")
    : "";
  const showSendDetails =
    portion.links.length > 1 ||
    portion.incomplete ||
    portion.links.some(
      (link) => link.net || link.cones || link.relation !== "unknown",
    ) ||
    Object.keys(errors).some((key) => key.startsWith(`${path}.sourceLinks`));
  const showYarnDetails =
    Boolean(
      portion.cones ||
      portion.bags ||
      portion.colorId ||
      portion.lot ||
      errors[`${path}.cones`] ||
      errors[`${path}.bags`] ||
      errors[`${path}.denier`] ||
      errors[`${path}.lot`],
    ) || Boolean(portion.denier && portion.denier !== inheritedDenier);
  function setFirstSend(sendId: string | null) {
    const nextSend = sendId ? (sendChoicesMap.get(sendId) ?? null) : null;
    patch((current) => {
      const currentFirst = current.links[0];
      const defaults = applySendDefaults(current, nextSend);
      if (currentFirst) {
        if (sendId) {
          return {
            ...defaults,
            links: current.links.map((link, position) =>
              position === 0 ? { ...link, sendId } : link,
            ),
          };
        }
        return {
          ...defaults,
          links: current.links.slice(1),
          incomplete: current.links.length > 1 && current.incomplete,
        };
      }
      return sendId ? { ...defaults, links: [newLink(sendId)] } : {};
    });
  }

  return (
    <>
      {unshown.length > 0 && (
        <FieldError tabIndex={-1} data-row-invalid="true">
          {unshown.join(" ")}
        </FieldError>
      )}
      <ArrivalNetField {...measurementProps} focusOnReset={focusOnReset} />
      {hasWorker ? (
        <fieldset disabled={!firstLink && linkLimitReached} className="min-w-0">
          <PickerField
            label="Original send"
            optional={portion.links.length <= 1}
            required={portion.links.length > 1}
            clearLabel="Original send not known"
            value={firstLink?.sendId ?? null}
            onChange={setFirstSend}
            options={pickerSendOptions}
            placeholder="Choose original send"
            description={
              firstLink
                ? undefined
                : "This portion stays held until its original send is matched."
            }
            error={errors[`${path}.sourceLinks.0.sendId`]}
          />
        </fieldset>
      ) : (
        // No worker yet, so there is no send list to show: name the next step
        // instead of a disabled field.
        <p className="job-field-hint">Pick a worker first to match a send.</p>
      )}
      <DisclosureGroup key={disclosureResetKey}>
        <DisclosureRow
          summary={`Quality check (QC) · ${QUALITY_OPTIONS.find((item) => item.value === portion.qc)?.label ?? "Not recorded"}`}
          openWhen={portion.qc !== "unchecked"}
        >
          <ArrivalSelectField
            label="QC result"
            accessibleLabel={`${prefix} quality`}
            value={portion.qc}
            onChange={(qc) => patch({ qc })}
            options={QUALITY_OPTIONS}
          />
          {portion.qc === "failed" && (
            <ScreenNotice tone="error">
              Failed portions remain blocked from packing and dispatch until
              redyed or settled.
            </ScreenNotice>
          )}
        </DisclosureRow>
        <DisclosureRow
          summary="Gross and tare"
          openWhen={Boolean(
            portion.measurements.gross ||
            portion.measurements.tare ||
            errors[`${measurementProps.path}.grossKg`] ||
            errors[`${measurementProps.path}.tareKg`],
          )}
        >
          <div className="job-field-grid">
            <GrossAndTareFields {...measurementProps} />
          </div>
        </DisclosureRow>
        <DisclosureRow summary="Yarn details" openWhen={showYarnDetails}>
          <div className="job-field-grid">
            <ArrivalField
              label="Cones"
              accessibleLabel={`${prefix} cones`}
              integer
              value={portion.cones}
              onChange={(cones) => patch({ cones })}
              error={errors[`${path}.cones`]}
            />
            <ArrivalField
              label="Bags"
              accessibleLabel={`${prefix} bags`}
              integer
              value={portion.bags}
              onChange={(bags) => patch({ bags })}
              error={errors[`${path}.bags`]}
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
            <ArrivalField
              label="Lot number"
              accessibleLabel={`${prefix} lot number`}
              value={portion.lot}
              onChange={(lot) => patch({ lot })}
              maxLength={40}
            />
            <PickerField
              label="Denier / quality"
              accessibleLabel={`${prefix} denier`}
              optional
              clearLabel="No denier"
              value={portion.denier || null}
              options={denierChoices}
              onChange={(denier) => patch({ denier: denier ?? "" })}
              placeholder="Choose denier"
              addLabel="Add denier"
              onAdd={addDenier}
              error={errors[`${path}.denier`]}
            />
          </div>
        </DisclosureRow>
        <DisclosureRow
          summary="More sends and recovery"
          openWhen={
            showSendDetails ||
            Boolean(errors[`${path}.gainKg`]) ||
            portion.recovered ||
            Boolean(portion.gainKg.trim())
          }
        >
          {portion.links.map((link, position) => (
            <div className="grid gap-3" key={position}>
              {portion.links.length > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-(length:--text-meta) font-medium text-muted-foreground">
                    Original send {position + 1}
                  </span>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    aria-label={`Remove original send ${position + 1}`}
                    onClick={() =>
                      patch({
                        links: portion.links.filter(
                          (_, target) => target !== position,
                        ),
                      })
                    }
                  >
                    <Trash aria-hidden />
                    Remove
                  </Button>
                </div>
              )}
              {position > 0 && (
                <PickerField
                  label="Original send"
                  value={link.sendId}
                  onChange={(sendId) => patchLink(position, { sendId })}
                  options={pickerSendOptions}
                  placeholder="Choose original send"
                  error={errors[`${path}.sourceLinks.${position}.sendId`]}
                  required
                />
              )}
              {portion.links.length > 1 && (
                <ArrivalField
                  label="Returned share kg"
                  accessibleLabel={`${prefix} send ${position + 1} returned share kg`}
                  numeric
                  value={link.net}
                  onChange={(net) => patchLink(position, { net })}
                  description="Leave blank when mixed and unknown."
                  error={errors[`${path}.sourceLinks.${position}.netKg`]}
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
                  error={errors[`${path}.sourceLinks.${position}.cones`]}
                />
              )}
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            disabled={!firstLink?.sendId || linkLimitReached}
            onClick={() => patch({ links: [...portion.links, newLink()] })}
          >
            <Plus aria-hidden />
            Add original send
          </Button>
          {linkLimitReached && (
            <p className="text-(length:--text-meta) text-muted-foreground">
              A receipt can link to at most 200 original sends across all
              portions.
            </p>
          )}
          {firstLink && (
            <label className="job-check">
              <Checkbox
                checked={portion.incomplete}
                onChange={(event) =>
                  patch({ incomplete: event.target.checked })
                }
              />
              Some original sends are still unknown
            </label>
          )}
          <FieldError>{errors[`${path}.sourceLinks`]}</FieldError>
          <label className="job-check">
            <Checkbox
              checked={portion.recovered}
              onChange={(event) => patch({ recovered: event.target.checked })}
            />
            Portion {index + 1} is recovered missing yarn
          </label>
          {portion.recovered && (
            <p className="text-(length:--text-meta) text-muted-foreground">
              Record the actual yarn and its original send.
            </p>
          )}
          <label className="job-check">
            <Checkbox
              checked={
                Boolean(portion.measurements.net.trim()) &&
                portion.gainKg.trim() === portion.measurements.net.trim()
              }
              onChange={(event) =>
                patch({
                  gainKg: event.target.checked
                    ? portion.measurements.net.trim()
                    : "",
                })
              }
            />
            Whole portion is gain yarn (excess return, quantity only)
          </label>
          <div className="job-field-grid">
            <ArrivalField
              label="Gain yarn"
              accessibleLabel={`${prefix} gain yarn kg`}
              weight
              value={portion.gainKg}
              onChange={(gainKg) => patch({ gainKg })}
              error={errors[`${path}.gainKg`]}
            />
          </div>
        </DisclosureRow>
      </DisclosureGroup>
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
  if (index === 0 && !canRemove) {
    return (
      <PortionInputs
        {...props}
        patch={(change) => patch(index, change)}
        patchLink={(position, change) => patchLink(index, position, change)}
      />
    );
  }
  return (
    <section className="job-batch" aria-label={`Arrival portion ${index + 1}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="form-section-title">Portion {index + 1}</h3>
        {canRemove && (
          <Button
            type="button"
            variant="destructive"
            size="sm"
            aria-label={`Remove portion ${index + 1}`}
            onClick={async (event) => {
              await animateRowRemoval(
                event.currentTarget.closest<HTMLElement>(".job-batch"),
              );
              remove(portion.id);
            }}
          >
            <Trash aria-hidden />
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
    portion.gainKg.trim() ||
    portion.lot.trim() ||
    portion.denier.trim();
  if (!touched) return [];
  return [
    portion.recovered && "Recovered yarn",
    portion.gainKg.trim() && `Gain ${portion.gainKg.trim()} kg`,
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
  onAddAnotherSaved,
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
  onAddAnotherSaved?: (id: string) => void;
  onReload: (id: string) => void;
}) {
  const [id, setId] = useState(() => record?.arrival.id ?? randomId());
  const user = useAuth((state) => state.user);
  const canManageMasters = canWork(user, "masters.manage");
  const recentWorkers = useJobWorkPicks((state) => state.recentWorkers);
  const qualities = useMasters((state) => state.qualities);
  const addQuality = useMasters((state) => state.addQuality);
  const [workerId, setWorkerId] = useState<string | null>(
    record?.arrival.workerId ?? initialSend?.workerId ?? null,
  );
  const [date, setDate] = useState(record?.arrival.date ?? todayIso());
  const [invalidDate, setInvalidDate] = useState(false);
  const [challan, setChallan] = useState(record?.arrival.challanNo ?? "");
  const [workerInvoiceNo, setWorkerInvoiceNo] = useState(
    record?.arrival.workerInvoiceNo ?? "",
  );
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
  const [resetCount, setResetCount] = useState(0);
  const [saveMode, setSaveMode] = useState<SaveMode>("close");
  const saveIntentRef = useRef<SaveMode>("close");
  const pendingFocusRef = useRef(false);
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
  const formRef = useRef<HTMLFormElement>(null);
  const validationSummary = useRef<HTMLDivElement>(null);
  useEffect(
    () => () => {
      controllerRef.current?.dispose();
      controllerRef.current = null;
    },
    [],
  );
  useEffect(() => {
    if (!pendingFocusRef.current) return;
    pendingFocusRef.current = false;
    const form = formRef.current;
    if (!form) return;
    nearestScrollContainer(form)?.scrollTo({ top: 0, behavior: "instant" });
    form
      .querySelector<HTMLElement>('[data-arrival-net="true"]')
      ?.focus({ preventScroll: true });
  }, [resetCount]);
  const fresh = save.status === "rejected" && save.freshInputRequired;
  const locked =
    save.status === "saving" ||
    save.status === "checking" ||
    save.status === "uncertain" ||
    save.status === "committed" ||
    Boolean(fresh);
  usePendingSaveGuard(locked);
  const snapshot = useMemo(
    () =>
      buildArrivalSnapshot({
        workerId,
        date,
        challan,
        workerInvoiceNo,
        notes,
        overall,
        portions,
        reason,
      }),
    [
      workerId,
      date,
      challan,
      workerInvoiceNo,
      notes,
      overall,
      portions,
      reason,
    ],
  );
  const [baseline, setBaseline] = useState(snapshot);
  const { requestBack: confirmBack, dialog } = useDiscardGuard(
    isSnapshotDirty(baseline, snapshot),
    onBack,
  );
  const requestBack = () => {
    if (locked) return;
    confirmBack();
  };
  const workers = useMemo(() => {
    const options = new Map<string, PickerOption>();
    for (const master of masters) {
      if (master.kind === "party" && master.id !== IN_HOUSE_PARTY_ID)
        options.set(master.id, { id: master.id, name: master.name });
    }
    for (const send of sends)
      options.set(send.workerId, { id: send.workerId, name: send.workerName });
    return [...options.values()];
  }, [masters, sends]);
  const recentWorkerIds = useMemo(
    () => recentWorkers[companyId] ?? [],
    [recentWorkers, companyId],
  );
  // Recent workers come first so a busy dye house is one tap away; the rest
  // keep the masters order and nothing is picked in advance.
  const recentWorkerOptions = useMemo(() => {
    if (!recentWorkerIds.length) return workers;
    const byId = new Map(workers.map((option) => [option.id, option]));
    const recent = new Set(recentWorkerIds);
    return [
      ...recentWorkerIds.flatMap((id) => {
        const option = byId.get(id);
        return option ? [option] : [];
      }),
      ...workers.filter((option) => !recent.has(option.id)),
    ];
  }, [workers, recentWorkerIds]);
  const account = registerAccountKey(user);
  const anyRecovered = portions.some((portion) => portion.recovered);
  const pendingSendsQuery = useQuery(
    arrivalSendChoicesQuery(account, companyId, workerId, "pending"),
  );
  const allSendsQuery = useQuery({
    ...arrivalSendChoicesQuery(account, companyId, workerId, "all"),
    enabled: Boolean(workerId) && anyRecovered,
  });
  // The form opens on one send, which may have closed since the list loaded,
  // so its picker keeps naming that send instead of showing an empty field.
  // The worker's own lists lead once loaded; the company-wide first page
  // handed in as `sends` fills in while they are still arriving.
  const sendChoices = useMemo(() => {
    const choices: JobSend[] = [];
    const seen = new Set<string>();
    const pushAll = (list: readonly JobSend[]) => {
      for (const send of list) {
        if (seen.has(send.id)) continue;
        seen.add(send.id);
        choices.push(send);
      }
    };
    pushAll(allSendsQuery.data?.sends ?? []);
    pushAll(pendingSendsQuery.data?.sends ?? []);
    pushAll(sends);
    if (initialSend) pushAll([initialSend]);
    return choices;
  }, [allSendsQuery.data, pendingSendsQuery.data, sends, initialSend]);
  const sendChoicesMap = useMemo(
    () => new Map(sendChoices.map((send) => [send.id, send])),
    [sendChoices],
  );
  const pendingSendChoices = pendingSendsQuery.data?.sends ?? sends;
  const sendOptions = useMemo(
    () =>
      pendingSendChoices
        .filter((send) => send.workerId === workerId)
        .map(sendOption),
    [pendingSendChoices, workerId],
  );
  // Recovered portions may reference their original send after it closed,
  // so their picker reads the worker's sends of every status. While that
  // history is still walking, the record's own linked sends (read directly
  // below) seed the options, so the field always names its value instead
  // of flashing an empty picker.
  const recordLinkedSendIds = useMemo(
    () =>
      record?.arrival.outputs.flatMap((output) =>
        output.sourceLinks.map((link) => link.sendId),
      ) ?? [],
    [record],
  );
  const linkedSendsQuery = useQuery(
    workerArrivalSourcesQuery(account, companyId, recordLinkedSendIds),
  );
  const recoveredSendOptions = useMemo(() => {
    const byId = new Map<string, PickerOption>();
    const add = (send: JobSend) => {
      if (send.workerId === workerId) byId.set(send.id, sendOption(send));
    };
    for (const send of allSendsQuery.data?.sends ?? pendingSendChoices)
      add(send);
    for (const send of linkedSendsQuery.data?.sends ?? []) add(send);
    for (const portion of portions)
      for (const link of portion.links) {
        const send = link.sendId ? sendChoicesMap.get(link.sendId) : undefined;
        if (send) add(send);
      }
    return [...byId.values()];
  }, [
    allSendsQuery.data,
    pendingSendChoices,
    workerId,
    linkedSendsQuery.data,
    portions,
    sendChoicesMap,
  ]);
  // Exactly one open send pre-selects itself once that worker's complete
  // open list has loaded; the picker handler arms this for the worker it
  // just chose, and a portion that already names a send is never replaced.
  const autoPickWorkerRef = useRef<string | null>(record ? null : workerId);
  useEffect(() => {
    // Editing an existing arrival never auto-links a send: a saved
    // needs_matching portion must stay unlinked until staff choose.
    if (record) return;
    const openSends = pendingSendsQuery.data?.sends;
    if (!workerId || !openSends || autoPickWorkerRef.current !== workerId)
      return;
    autoPickWorkerRef.current = null;
    const soleOpenSend = openSends.length === 1 ? openSends[0] : null;
    if (!soleOpenSend) return;
    setPortions((current) =>
      current.map((portion, index) => {
        if (index !== 0 || portion.links.some((link) => link.sendId))
          return portion;
        return {
          ...portion,
          ...applySendDefaults(portion, soleOpenSend),
          links: [newLink(soleOpenSend.id)],
          incomplete: false,
        };
      }),
    );
  }, [pendingSendsQuery.data, workerId, record]);
  const colors = useMemo(() => colorPickerOptions(masters), [masters]);
  const denierOptions = useMemo(
    () => qualityPickerOptions(qualities),
    [qualities],
  );
  const addDenier = useCallback(
    async (name: string) => (await addQuality(name)).name,
    [addQuality],
  );
  const colorNames = useMemo(
    () => new Map(colors.map(({ id, name }) => [id, name])),
    [colors],
  );
  const sendNames = useMemo(
    () => new Map(sendOptions.map(({ id, name }) => [id, name])),
    [sendOptions],
  );
  // Editing one field clears only its own messages, so the errors on fields
  // still waiting stay on screen while the first one is fixed.
  const clearErrors = useCallback((matches: (key: string) => boolean) => {
    setErrors((current) => {
      const keys = Object.keys(current).filter(matches);
      if (!keys.length) return current;
      const next = { ...current };
      for (const key of keys) delete next[key];
      return next;
    });
  }, []);
  const patchOverall = (value: Measurements) => {
    clearErrors((key) => key.startsWith("measurements."));
    setOverall(value);
  };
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
  const patch = useCallback(
    (index: number, change: PortionPatch) => {
      clearErrors(
        (key) =>
          key === `outputs.${index}` || key.startsWith(`outputs.${index}.`),
      );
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
    },
    [clearErrors],
  );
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
  const removePortion = useCallback(
    (id: string) => {
      const index = portions.findIndex((portion) => portion.id === id);
      setError(null);
      // Later portions move up one place, so their messages move with them.
      if (index >= 0)
        setErrors((current) => removeIndexedErrors(current, "outputs", index));
      setPortions((current) => current.filter((portion) => portion.id !== id));
    },
    [portions],
  );
  const finish = (controller: WorkerArrivalSaveController) => {
    if (controllerRef.current !== controller) return;
    const current = controller.getState();
    setSave(current);
    if (current.status === "committed" && !finished.current) {
      finished.current = true;
      useJobWorkPicks
        .getState()
        .rememberWorker(companyId, current.result.record.arrival.workerId);
      const savedId = current.result.record.arrival.id;
      if (!record && saveIntentRef.current === "addAnother") {
        // Dispose the committed controller so the next arrival gets a fresh
        // id and operation reference while keeping arrival date and worker.
        controllerRef.current?.dispose();
        controllerRef.current = null;
        finished.current = false;
        saveIntentRef.current = "close";
        setSaveMode("close");
        setSave({ status: "idle" });
        const freshPortions = [newPortion()];
        const emptyOverall = weights();
        setId(randomId());
        setInvalidDate(false);
        setChallan("");
        setWorkerInvoiceNo("");
        setNotes("");
        setOverall(emptyOverall);
        setPortions(freshPortions);
        setPortionSheet(null);
        setReason("");
        setErrors(NO_ERRORS);
        setError(null);
        setResetCount((count) => count + 1);
        setBaseline(
          buildArrivalSnapshot({
            workerId,
            date,
            challan: "",
            workerInvoiceNo: "",
            notes: "",
            overall: emptyOverall,
            portions: freshPortions,
            reason: "",
          }),
        );
        pendingFocusRef.current = true;
        if (onAddAnotherSaved) {
          onAddAnotherSaved(savedId);
        } else {
          toastSuccess("Arrival saved");
          void invalidateOverviewQueries(registerAccountKey(user), companyId);
          void appQueryClient.invalidateQueries({
            queryKey: ["worker-arrivals"],
          });
        }
        return;
      }
      onSaved(savedId);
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
      workerInvoiceNo: workerInvoiceNo.trim() || null,
      notes: notes.trim() || null,
      measurements: measured(overall),
      outputs: outputs.map((portion) => ({
        id: portion.id,
        recovered: portion.recovered,
        measurements: measured(portion.measurements),
        ...(portion.gainKg.trim() ? { gainKg: jobNumber(portion.gainKg) } : {}),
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
    clearErrors((key) => key === own || key.startsWith(`${own}.`));
    setError(null);
    setPortions(next);
    return true;
  };
  const submit = (mode: SaveMode = "close") => {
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
      // The errors render in the next frame; reveal and focus the first one.
      // Some messages have no field to focus, so they fall back to the summary.
      requestAnimationFrame(() => {
        if (focusFirstInvalid(formRef.current)) return;
        validationSummary.current?.scrollIntoView({
          block: "center",
          inline: "nearest",
          behavior: "instant",
        });
        validationSummary.current?.focus({ preventScroll: true });
      });
      return;
    }
    const effectiveMode = record ? "close" : mode;
    saveIntentRef.current = effectiveMode;
    setSaveMode(effectiveMode);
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
            key === "workerInvoiceNo" ||
            key === "notes"
          )
            return false;
          if (/^measurements\.(grossKg|tareKg|netKg)$/.test(key)) return false;
          if (/^outputs\.\d+\.(cones|bags|gainKg|sourceLinks)$/.test(key))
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
  useEnterToNext(formRef);
  return (
    <WorkPage
      id="worker-arrival"
      width="form"
      title={record ? "Update worker arrival" : "Receive from job worker"}
      onBack={requestBack}
      backDisabled={locked}
    >
      {dialog}
      <form
        id="worker-arrival-form"
        ref={formRef}
        className="work-page-form"
        noValidate
        onSubmit={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          submit();
        }}
      >
        <fieldset disabled={locked} className="min-w-0">
          <div className="work-page-form">
            {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
            {(save.status === "rejected" || save.status === "uncertain") && (
              <ScreenNotice tone="error">{save.error.message}</ScreenNotice>
            )}
            <div className="job-field-grid">
              <DateField
                label="Arrival date"
                value={date}
                onChange={(next) => {
                  clearErrors((key) => key === "date");
                  setError(null);
                  setDate(next);
                }}
                error={errors.date}
                onInvalidChange={setInvalidDate}
                required
              />
              <fieldset disabled={Boolean(record)}>
                <PickerField
                  label="Worker"
                  value={workerId}
                  options={recentWorkerOptions}
                  placeholder="Choose worker"
                  onChange={(worker) => {
                    clearErrors((key) => key === "workerId");
                    setError(null);
                    setWorkerId(worker);
                    autoPickWorkerRef.current = worker;
                    setPortions((current) =>
                      current.map((portion) => {
                        // Keep links to this worker's sends; drop only links
                        // that belonged to the previous worker. A sole open
                        // send is picked by the effect once this worker's
                        // complete open list has loaded.
                        const kept = portion.links.filter(
                          (link) =>
                            Boolean(worker) &&
                            sendChoicesMap.get(link.sendId ?? "")?.workerId ===
                              worker,
                        );
                        if (kept.length > 0)
                          return { ...portion, links: kept, incomplete: false };
                        return {
                          ...portion,
                          ...applySendDefaults(portion, null),
                          links: [],
                          incomplete: false,
                        };
                      }),
                    );
                  }}
                  error={errors.workerId}
                  required
                />
              </fieldset>
            </div>
            {/* The first portion's weights sit under the same heading the
                receipt form uses, so both entry forms read the same way. */}
            <h2 className="job-detail-title">Weights</h2>
            {portions[0] && (
              <ArrivalPortionFields
                key={portions[0].id}
                portion={portions[0]}
                index={0}
                canRemove={!record && portions.length > 1}
                hasWorker={Boolean(workerId)}
                linkLimitReached={totalLinks >= 200}
                colors={colors}
                denierOptions={denierOptions}
                addDenier={canManageMasters ? addDenier : undefined}
                sendOptions={sendOptions}
                recoveredSendOptions={recoveredSendOptions}
                sendChoicesMap={sendChoicesMap}
                errors={errors}
                focusOnReset
                disclosureResetKey={resetCount}
                patch={patch}
                patchLink={patchLink}
                remove={removePortion}
              />
            )}
            {/* Sits between the groups so job-work.css keeps them apart. */}
            <h2 className="form-section-title">This arrival</h2>
            <DisclosureGroup key={resetCount}>
              <DisclosureRow
                summary="Extra portions and combined weight"
                openWhen={
                  showOverall ||
                  Object.keys(errors).some(
                    (key) =>
                      key.startsWith("measurements.") ||
                      /^outputs\.[1-9]/.test(key),
                  )
                }
              >
                {phone
                  ? portions.slice(1).map((portion, position) => {
                      const index = position + 1;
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
                  : portions
                      .slice(1)
                      .map((portion, position) => (
                        <ArrivalPortionFields
                          key={portion.id}
                          portion={portion}
                          index={position + 1}
                          canRemove={!record && portions.length > 1}
                          hasWorker={Boolean(workerId)}
                          linkLimitReached={totalLinks >= 200}
                          colors={colors}
                          denierOptions={denierOptions}
                          addDenier={canManageMasters ? addDenier : undefined}
                          sendOptions={sendOptions}
                          recoveredSendOptions={recoveredSendOptions}
                          sendChoicesMap={sendChoicesMap}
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
                      const inheritedSend =
                        totalLinks < 200
                          ? (sendChoicesMap.get(
                              portions[0]?.links[0]?.sendId ?? "",
                            ) ?? null)
                          : null;
                      const nextPortion = newPortion(inheritedSend);
                      if (phone) {
                        setPortionSheet({
                          id: null,
                          draft: nextPortion,
                          errors: NO_ERRORS,
                        });
                        return;
                      }
                      setPortions((current) => [...current, nextPortion]);
                    }}
                  >
                    <Plus aria-hidden />
                    Add separate portion
                  </Button>
                )}
                <section className="job-batch">
                  <h3 className="form-section-title">
                    Combined arrival weight
                  </h3>
                  <MeasurementFields
                    prefix="Combined arrival"
                    value={overall}
                    setValue={patchOverall}
                    path="measurements"
                    errors={errors}
                  />
                </section>
              </DisclosureRow>
              <DisclosureRow
                summary="Challan and notes"
                openWhen={Boolean(
                  challan ||
                  workerInvoiceNo ||
                  notes ||
                  errors.challanNo ||
                  errors.workerInvoiceNo ||
                  errors.notes,
                )}
              >
                <div className="job-field-grid">
                  <ArrivalField
                    label="Worker challan no"
                    accessibleLabel="Worker challan no"
                    value={challan}
                    onChange={(value) => {
                      clearErrors((key) => key === "challanNo");
                      setChallan(value);
                    }}
                    maxLength={60}
                    error={errors.challanNo}
                  />
                  <ArrivalField
                    label="Worker invoice no"
                    accessibleLabel="Worker invoice no"
                    value={workerInvoiceNo}
                    onChange={(value) => {
                      clearErrors((key) => key === "workerInvoiceNo");
                      setWorkerInvoiceNo(value);
                    }}
                    maxLength={60}
                    error={errors.workerInvoiceNo}
                  />
                </div>
                <ArrivalField
                  label="Notes"
                  accessibleLabel="Notes"
                  value={notes}
                  onChange={(value) => {
                    clearErrors((key) => key === "notes");
                    setNotes(value);
                  }}
                  maxLength={1000}
                  error={errors.notes}
                />
              </DisclosureRow>
            </DisclosureGroup>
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
                    denierOptions={denierOptions}
                    addDenier={canManageMasters ? addDenier : undefined}
                    sendOptions={sendOptions}
                    recoveredSendOptions={recoveredSendOptions}
                    sendChoicesMap={sendChoicesMap}
                    errors={portionSheet.errors}
                    patch={patchDraft}
                    patchLink={patchDraftLink}
                  />
                )}
              </RowSheetDialog>
            )}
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
        <div ref={validationSummary} tabIndex={-1}>
          <ScreenNotice tone="error">
            <span className="font-medium">
              Check the following before saving:
            </span>
            <ul className="mt-(--space-1) ps-(--space-4) text-(length:--text-meta) list-disc">
              {unmappedErrors.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </ScreenNotice>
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
              Retry original save
            </Button>
          </>
        )}
        {fresh && (
          <Button onClick={() => onReload(id)}>Reload current arrival</Button>
        )}
        {!recovery && (
          <>
            {!record && (
              <LoadingButton
                type="button"
                variant="outline"
                loading={save.status === "saving" && saveMode === "addAnother"}
                disabled={locked}
                onClick={() => submit("addAnother")}
              >
                Save &amp; add another
              </LoadingButton>
            )}
            <LoadingButton
              type="submit"
              form="worker-arrival-form"
              loading={save.status === "saving" && saveMode === "close"}
              disabled={locked}
            >
              {record ? "Save changes" : "Save arrival"}
            </LoadingButton>
          </>
        )}
      </div>
    </WorkPage>
  );
}
