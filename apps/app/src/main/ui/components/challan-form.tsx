import { memo, useCallback, useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2, TriangleAlert } from "lucide-react";
import { fmtKg } from "@kataria-syntex/shared";
import { useAuth } from "@kataria-syntex/app-core";
import { registerAccountKey } from "@/lib/query";
import { masterListQuery } from "@/lib/register-queries";
import { useMasters } from "@/store/masters";
import {
  nextChallanNumberPreview,
  parseNumberField,
  roundKg3,
  useDraftWorkspaces,
  type ChallanDraft,
  type ChallanItemDraft,
  type ChallanType,
} from "@/store/draft-workspaces";
import { toast } from "@/ui/components/toast";
import { Button } from "@/ui/components/ui/button";
import { DateField, todayIso } from "@/ui/components/ui/date-field";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import { RowSheetDialog, RowSummaryCard } from "@/ui/components/ui/row-sheet";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/components/ui/select";
import { Textarea } from "@/ui/components/ui/textarea";
import { UnitSuffixInput } from "@/ui/components/suffix-input";
import { WeightInput } from "@/ui/components/weight-input";
import { WorkPage } from "@/ui/components/work-page";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";

const NONE_LOCATION = "__none__";
/** Use the chosen party's default delivery location once parties load. */
const DEFAULT_LOCATION = "__default__";
const SERIES_PATTERN = /^[A-Za-z0-9/-]{1,16}$/;

export const CHALLAN_TYPE_ITEMS: {
  value: ChallanType;
  label: string;
  series: string;
}[] = [
  { value: "delivery", label: "Delivery challan (DC1)", series: "DC1" },
  { value: "job_send", label: "Job-worker send-out (JW1)", series: "JW1" },
  { value: "return", label: "Return challan (RT1)", series: "RT1" },
  { value: "custom", label: "Custom challan", series: "CH1" },
];

type RowErrors = {
  lotNo?: string;
  denier?: string;
  bags?: string;
  cones?: string;
  grossKg?: string;
  lessKg?: string;
  netKg?: string;
};

type RowMetrics = {
  bags: number;
  cones: number;
  grossKg: number | null;
  lessKg: number;
  netKg: number | null;
  negativeNet: boolean;
};

function createItemRow(): ChallanItemDraft {
  return {
    key: crypto.randomUUID(),
    boxNo: "",
    lotNo: "",
    denier: "",
    colorId: null,
    colorLabel: "",
    bags: "",
    cones: "",
    grossKg: "",
    lessKg: "",
  };
}

function computeRowMetrics(row: ChallanItemDraft): RowMetrics {
  const rawBags = parseNumberField(row.bags);
  const bags =
    rawBags !== null && Number.isInteger(rawBags) && rawBags >= 0 ? rawBags : 0;
  const rawCones = parseNumberField(row.cones);
  const cones =
    rawCones !== null && Number.isInteger(rawCones) && rawCones >= 0
      ? rawCones
      : 0;
  const rawGross = parseNumberField(row.grossKg);
  const grossKg =
    rawGross === null || Number.isNaN(rawGross) ? null : roundKg3(rawGross);
  const rawLess = parseNumberField(row.lessKg);
  const lessKg =
    rawLess === null || Number.isNaN(rawLess) ? 0 : roundKg3(rawLess);
  const netKg = grossKg !== null ? roundKg3(grossKg - lessKg) : null;
  return {
    bags,
    cones,
    grossKg,
    lessKg,
    netKg,
    negativeNet: netKg !== null && netKg < 0,
  };
}

function validateChallanRow(row: ChallanItemDraft): RowErrors {
  const issues: RowErrors = {};
  const metrics = computeRowMetrics(row);
  if (!row.lotNo.trim() && !row.boxNo.trim()) {
    issues.lotNo = "Enter a lot number or box number.";
  }
  if (!row.denier.trim()) {
    issues.denier = "Choose a denier or quality.";
  }
  const rawBags = parseNumberField(row.bags);
  if (rawBags !== null && (!Number.isInteger(rawBags) || rawBags < 0)) {
    issues.bags = "Enter a whole number of bags.";
  }
  const rawCones = parseNumberField(row.cones);
  if (rawCones !== null && (!Number.isInteger(rawCones) || rawCones < 0)) {
    issues.cones = "Enter a whole number of cones.";
  }
  if (metrics.grossKg === null || metrics.grossKg <= 0) {
    issues.grossKg = "Enter a gross weight of at least 0.001 kg.";
  }
  const rawLess = parseNumberField(row.lessKg);
  if (rawLess !== null && (Number.isNaN(rawLess) || rawLess < 0)) {
    issues.lessKg = "Enter zero or a valid less weight.";
  }
  // Uses the same whole-gram weights as the net shown beside it.
  if (metrics.negativeNet) {
    issues.netKg = "Less weight is more than the gross weight.";
  }
  return issues;
}

/** Shared challan row fields for both wide inline cards and phone RowSheetDialog. */
function ChallanRowInputs({
  row,
  qualityOptions,
  colorOptions,
  errors,
  onChange,
}: {
  row: ChallanItemDraft;
  qualityOptions: PickerOption[];
  colorOptions: PickerOption[];
  errors: RowErrors;
  onChange: (change: Partial<ChallanItemDraft>) => void;
}) {
  const boxNoId = useId();
  const lotNoId = useId();
  const bagsId = useId();
  const conesId = useId();
  const grossId = useId();
  const lessId = useId();
  const netErrorId = useId();
  const metrics = computeRowMetrics(row);
  // A negative net is fixed in the less weight.
  const lessInvalid = Boolean(errors.lessKg) || Boolean(errors.netKg);
  const lessDescribedBy =
    [errors.lessKg && `${lessId}-error`, errors.netKg && netErrorId]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <div className="grid gap-(--space-grid)">
      <div className="job-field-grid">
        <Field>
          <FieldLabel htmlFor={boxNoId}>Box no</FieldLabel>
          <Input
            id={boxNoId}
            value={row.boxNo}
            maxLength={32}
            placeholder="Blank for loose lot"
            className="font-mono tracking-(--tracking-code)"
            onChange={(event) => onChange({ boxNo: event.target.value })}
          />
        </Field>
        <Field data-invalid={Boolean(errors.lotNo) || undefined}>
          <FieldLabel htmlFor={lotNoId}>Lot no</FieldLabel>
          <Input
            id={lotNoId}
            value={row.lotNo}
            maxLength={60}
            placeholder="KS-1048"
            className="font-mono tracking-(--tracking-code)"
            aria-invalid={Boolean(errors.lotNo) || undefined}
            aria-describedby={errors.lotNo ? `${lotNoId}-error` : undefined}
            onChange={(event) => onChange({ lotNo: event.target.value })}
          />
          {errors.lotNo && (
            <FieldError id={`${lotNoId}-error`}>{errors.lotNo}</FieldError>
          )}
        </Field>
        <PickerField
          label="Denier / quality"
          value={row.denier || null}
          options={qualityOptions}
          placeholder="Choose denier"
          error={errors.denier}
          onChange={(denier) => onChange({ denier: denier ?? "" })}
        />
        <PickerField
          label="Color"
          value={row.colorId}
          options={colorOptions}
          placeholder="Undyed / Raw"
          optional
          clearLabel="Undyed / Raw"
          onChange={(colorId) =>
            onChange({
              colorId,
              colorLabel: colorId
                ? (colorOptions.find((option) => option.id === colorId)?.name ??
                  "")
                : "",
            })
          }
        />
        <Field data-invalid={Boolean(errors.bags) || undefined}>
          <FieldLabel htmlFor={bagsId}>Bags</FieldLabel>
          <UnitSuffixInput
            id={bagsId}
            suffix="bags"
            inputMode="numeric"
            value={row.bags}
            placeholder="Optional"
            aria-invalid={Boolean(errors.bags) || undefined}
            aria-describedby={errors.bags ? `${bagsId}-error` : undefined}
            onChange={(bags) => onChange({ bags })}
          />
          {errors.bags && (
            <FieldError id={`${bagsId}-error`}>{errors.bags}</FieldError>
          )}
        </Field>
        <Field data-invalid={Boolean(errors.cones) || undefined}>
          <FieldLabel htmlFor={conesId}>Cones</FieldLabel>
          <UnitSuffixInput
            id={conesId}
            suffix="cones"
            inputMode="numeric"
            value={row.cones}
            placeholder="Optional"
            aria-invalid={Boolean(errors.cones) || undefined}
            aria-describedby={errors.cones ? `${conesId}-error` : undefined}
            onChange={(cones) => onChange({ cones })}
          />
          {errors.cones && (
            <FieldError id={`${conesId}-error`}>{errors.cones}</FieldError>
          )}
        </Field>
      </div>

      <div className="draft-field-grid-3">
        <Field data-invalid={Boolean(errors.grossKg) || undefined}>
          <FieldLabel htmlFor={grossId}>Gross weight</FieldLabel>
          <WeightInput
            id={grossId}
            label="Gross weight"
            unit="kg"
            showUnit
            value={row.grossKg}
            placeholder="0.000"
            aria-invalid={Boolean(errors.grossKg) || undefined}
            aria-describedby={errors.grossKg ? `${grossId}-error` : undefined}
            onChange={(grossKg) => onChange({ grossKg })}
          />
          {errors.grossKg && (
            <FieldError id={`${grossId}-error`}>{errors.grossKg}</FieldError>
          )}
        </Field>
        <Field data-invalid={lessInvalid || undefined}>
          <FieldLabel htmlFor={lessId}>Less weight</FieldLabel>
          <UnitSuffixInput
            id={lessId}
            suffix="kg"
            inputMode="decimal"
            value={row.lessKg}
            placeholder="0.000"
            aria-invalid={lessInvalid || undefined}
            aria-describedby={lessDescribedBy}
            onChange={(lessKg) => onChange({ lessKg })}
          />
          {errors.lessKg && (
            <FieldError id={`${lessId}-error`}>{errors.lessKg}</FieldError>
          )}
        </Field>
        <Field data-invalid={Boolean(errors.netKg) || undefined}>
          <FieldLabel>Net weight</FieldLabel>
          <div
            className="draft-derived-value"
            data-invalid={metrics.negativeNet || errors.netKg ? "" : undefined}
            aria-live="polite"
          >
            <span>{metrics.netKg === null ? "—" : fmtKg(metrics.netKg)}</span>
            <span className="draft-derived-unit">kg</span>
          </div>
          {errors.netKg && (
            <FieldError id={netErrorId}>{errors.netKg}</FieldError>
          )}
        </Field>
      </div>
    </div>
  );
}

const ChallanRowCard = memo(function ChallanRowCard({
  row,
  index,
  canRemove,
  qualityOptions,
  colorOptions,
  errors,
  onPatch,
  onRemove,
}: {
  row: ChallanItemDraft;
  index: number;
  canRemove: boolean;
  qualityOptions: PickerOption[];
  colorOptions: PickerOption[];
  errors: RowErrors;
  onPatch: (key: string, change: Partial<ChallanItemDraft>) => void;
  onRemove: (key: string) => void;
}) {
  return (
    <section className="job-batch" aria-label={`Row ${index + 1}`}>
      <div className="draft-row-head">
        <h3 className="form-section-title">Row {index + 1}</h3>
        {canRemove && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Remove row ${index + 1}`}
            onClick={() => onRemove(row.key)}
          >
            <Trash2 className="size-4" aria-hidden />
            Remove
          </Button>
        )}
      </div>
      <ChallanRowInputs
        row={row}
        qualityOptions={qualityOptions}
        colorOptions={colorOptions}
        errors={errors}
        onChange={(change) => onPatch(row.key, change)}
      />
    </section>
  );
});

type RowSheetState = {
  key: string | null;
  draft: ChallanItemDraft;
  errors: RowErrors;
};

export function ChallanForm({
  companyId,
  initialDraft,
  onBack,
  onSaved,
}: {
  companyId: string;
  initialDraft: ChallanDraft | null;
  onBack: () => void;
  onSaved: () => void;
}) {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const parties = useMasters((state) => state.parties);
  const qualities = useMasters((state) => state.qualities);
  const allChallanDrafts = useDraftWorkspaces((state) => state.challanDrafts);
  // Each company numbers its own challans.
  const challanDrafts = useMemo(
    () => allChallanDrafts.filter((draft) => draft.companyId === companyId),
    [allChallanDrafts, companyId],
  );
  const saveChallanDraft = useDraftWorkspaces(
    (state) => state.saveChallanDraft,
  );

  const partyMastersQuery = useQuery({
    ...masterListQuery(account, "party"),
    enabled: Boolean(account),
  });
  const colorsQuery = useQuery({
    ...masterListQuery(account, "color"),
    enabled: Boolean(account),
  });

  const partyOptions = useMemo<PickerOption[]>(
    () =>
      [...parties]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((item) => ({
          id: item.id,
          name: item.name,
          tags: item.tags.length
            ? item.tags.map((tag) => tag.charAt(0).toUpperCase() + tag.slice(1))
            : undefined,
        })),
    [parties],
  );
  const qualityOptions = useMemo<PickerOption[]>(
    () => qualities.map(({ name }) => ({ id: name, name })),
    [qualities],
  );
  const colorOptions = useMemo<PickerOption[]>(
    () =>
      (colorsQuery.data?.records ?? [])
        .filter((record) => record.kind === "color")
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((color) => ({
          id: color.id,
          name: color.code ? `${color.name} · ${color.code}` : color.name,
        })),
    [colorsQuery.data],
  );
  const colorNameById = useMemo(
    () => new Map(colorOptions.map((option) => [option.id, option.name])),
    [colorOptions],
  );

  const [challanType, setChallanType] = useState<ChallanType>(
    initialDraft?.challanType ?? "delivery",
  );
  const [customHeading, setCustomHeading] = useState(
    initialDraft?.customHeading ?? "",
  );
  const [customSeries, setCustomSeries] = useState(
    initialDraft?.challanType === "custom" ? initialDraft.seriesCode : "CH1",
  );
  const [date, setDate] = useState(initialDraft?.date ?? todayIso());
  const [invalidDate, setInvalidDate] = useState(false);
  const [partyId, setPartyId] = useState<string | null>(
    initialDraft?.partyId ?? null,
  );
  const [deliveryLocationId, setDeliveryLocationId] = useState<string>(
    initialDraft
      ? (initialDraft.deliveryLocationId ?? NONE_LOCATION)
      : DEFAULT_LOCATION,
  );
  const [vehicleNo, setVehicleNo] = useState(initialDraft?.vehicleNo ?? "");
  const [driver, setDriver] = useState(initialDraft?.driver ?? "");
  const [ewayBillNo, setEwayBillNo] = useState(initialDraft?.ewayBillNo ?? "");
  const [hsnCode, setHsnCode] = useState(initialDraft?.hsnCode ?? "");
  const [remarks, setRemarks] = useState(initialDraft?.remarks ?? "");
  const [rows, setRows] = useState<ChallanItemDraft[]>(() =>
    initialDraft?.rows.length ? initialDraft.rows : [createItemRow()],
  );
  const [headerErrors, setHeaderErrors] = useState<{
    date?: string;
    partyId?: string;
    customHeading?: string;
    customSeries?: string;
  }>({});
  const [rowErrors, setRowErrors] = useState<Record<string, RowErrors>>({});
  const [rowSheet, setRowSheet] = useState<RowSheetState | null>(null);

  const snapshot = JSON.stringify([
    challanType,
    customHeading,
    customSeries,
    date,
    partyId,
    deliveryLocationId,
    vehicleNo,
    driver,
    ewayBillNo,
    hsnCode,
    remarks,
    rows,
  ]);
  const [baseline] = useState(snapshot);
  const { requestBack, dialog } = useDiscardGuard(
    snapshot !== baseline,
    onBack,
  );

  const phone = useFormFactor();
  const typeLabelId = useId();
  const headingId = useId();
  const seriesId = useId();
  const locationLabelId = useId();
  const vehicleId = useId();
  const driverId = useId();
  const ewayId = useId();
  const hsnId = useId();
  const remarksId = useId();
  const dateRef = useRef<HTMLInputElement>(null);

  const selectedPartyRecord = useMemo(
    () =>
      (partyMastersQuery.data?.records ?? []).find(
        (record) => record.kind === "party" && record.id === partyId,
      ),
    [partyMastersQuery.data, partyId],
  );
  const partyLocations = useMemo(
    () =>
      selectedPartyRecord?.kind === "party"
        ? selectedPartyRecord.locations
        : [],
    [selectedPartyRecord],
  );
  const locationSelectItems = useMemo(
    () => [
      { value: NONE_LOCATION, label: "Not specified" },
      ...partyLocations.map((location) => ({
        value: location.id,
        label: location.name,
      })),
    ],
    [partyLocations],
  );
  // While parties load, a reopened draft keeps its saved location; a new
  // party takes its default location as soon as its details arrive.
  const wantedLocationId =
    deliveryLocationId === DEFAULT_LOCATION
      ? (partyLocations.find((loc) => loc.isDefault)?.id ?? NONE_LOCATION)
      : deliveryLocationId;
  const activeLocationId =
    !partyMastersQuery.isSuccess ||
    partyLocations.some((loc) => loc.id === wantedLocationId)
      ? wantedLocationId
      : NONE_LOCATION;
  const selectedLocation =
    partyLocations.find((loc) => loc.id === activeLocationId) ?? null;
  const locationLabel =
    selectedLocation?.name ??
    (activeLocationId === initialDraft?.deliveryLocationId
      ? initialDraft.deliveryLocationLabel
      : "");

  const seriesCode =
    challanType === "custom"
      ? customSeries.trim().toUpperCase() || "CH1"
      : (CHALLAN_TYPE_ITEMS.find((item) => item.value === challanType)
          ?.series ?? "DC1");
  const challanNoPreview = useMemo(() => {
    if (
      initialDraft &&
      initialDraft.seriesCode.toUpperCase() === seriesCode.toUpperCase()
    ) {
      return initialDraft.challanNo;
    }
    return nextChallanNumberPreview(
      challanDrafts,
      seriesCode,
      initialDraft?.id,
    );
  }, [challanDrafts, initialDraft, seriesCode]);

  const totals = useMemo(() => {
    let totalBags = 0;
    let totalCones = 0;
    let totalGrossKg = 0;
    let totalLessKg = 0;
    let totalNetKg = 0;
    let hasNegativeNet = false;
    for (const row of rows) {
      const m = computeRowMetrics(row);
      totalBags += m.bags;
      totalCones += m.cones;
      totalGrossKg += m.grossKg ?? 0;
      totalLessKg += m.lessKg;
      totalNetKg += m.netKg ?? 0;
      if (m.negativeNet) hasNegativeNet = true;
    }
    return {
      totalRows: rows.length,
      totalBags,
      totalCones,
      totalGrossKg: roundKg3(totalGrossKg),
      totalLessKg: roundKg3(totalLessKg),
      totalNetKg: roundKg3(totalNetKg),
      hasNegativeNet,
    };
  }, [rows]);

  const patchRow = useCallback(
    (key: string, change: Partial<ChallanItemDraft>) => {
      setRows((current) =>
        current.map((row) => (row.key === key ? { ...row, ...change } : row)),
      );
      setRowErrors((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    },
    [],
  );

  const removeRow = useCallback((key: string) => {
    setRows((current) => current.filter((row) => row.key !== key));
    setRowErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }, []);

  const patchSheetDraft = useCallback((change: Partial<ChallanItemDraft>) => {
    setRowSheet((current) => {
      if (!current) return current;
      const cleared = { ...current.errors };
      if ("lotNo" in change || "boxNo" in change) cleared.lotNo = undefined;
      if ("denier" in change) cleared.denier = undefined;
      if ("bags" in change) cleared.bags = undefined;
      if ("cones" in change) cleared.cones = undefined;
      if ("grossKg" in change) {
        cleared.grossKg = undefined;
        cleared.netKg = undefined;
      }
      if ("lessKg" in change) {
        cleared.lessKg = undefined;
        cleared.netKg = undefined;
      }
      return {
        ...current,
        draft: { ...current.draft, ...change },
        errors: cleared,
      };
    });
  }, []);

  const commitRowSheet = () => {
    if (!rowSheet) return false;
    const issues = validateChallanRow(rowSheet.draft);
    if (Object.values(issues).some(Boolean)) {
      setRowSheet({ ...rowSheet, errors: issues });
      return false;
    }
    const { key, draft } = rowSheet;
    setRows((current) =>
      key === null
        ? [...current, draft]
        : current.map((row) => (row.key === key ? draft : row)),
    );
    if (key !== null) {
      setRowErrors((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
    return true;
  };

  const handleSubmit = () => {
    const nextHeader: {
      date?: string;
      partyId?: string;
      customHeading?: string;
      customSeries?: string;
    } = {};
    if (invalidDate || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      nextHeader.date = "Choose a valid challan date.";
    }
    if (!partyId) {
      nextHeader.partyId = "Choose a party.";
    }
    if (challanType === "custom") {
      if (!customHeading.trim()) {
        nextHeader.customHeading = "Enter a custom challan heading.";
      }
      if (!SERIES_PATTERN.test(customSeries.trim())) {
        nextHeader.customSeries =
          "Use 1 to 16 letters, digits, slash or hyphen.";
      }
    }
    const nextRows: Record<string, RowErrors> = {};
    for (const row of rows) {
      const issues = validateChallanRow(row);
      if (Object.values(issues).some(Boolean)) nextRows[row.key] = issues;
    }
    setHeaderErrors(nextHeader);
    setRowErrors(nextRows);
    if (Object.keys(nextHeader).length || Object.keys(nextRows).length) return;

    const partyName =
      parties.find((item) => item.id === partyId)?.name ?? "Party";
    saveChallanDraft({
      id: initialDraft?.id ?? crypto.randomUUID(),
      companyId,
      challanType,
      customHeading: challanType === "custom" ? customHeading.trim() : "",
      seriesCode,
      challanNo: challanNoPreview,
      date,
      partyId,
      partyName,
      deliveryLocationId:
        activeLocationId === NONE_LOCATION ? null : activeLocationId,
      deliveryLocationLabel:
        activeLocationId === NONE_LOCATION ? "" : locationLabel,
      vehicleNo: vehicleNo.trim().toUpperCase(),
      driver: driver.trim(),
      ewayBillNo: ewayBillNo.trim(),
      hsnCode: hsnCode.trim(),
      remarks: remarks.trim(),
      rows: rows.map((row) => ({
        ...row,
        colorLabel: row.colorId
          ? (colorNameById.get(row.colorId) ?? row.colorLabel)
          : "",
      })),
      totalRows: totals.totalRows,
      totalBags: totals.totalBags,
      totalCones: totals.totalCones,
      totalGrossKg: totals.totalGrossKg,
      totalLessKg: totals.totalLessKg,
      totalNetKg: totals.totalNetKg,
      updatedAt: new Date().toISOString(),
    });
    toast.success(
      initialDraft ? "Challan draft updated" : "Challan draft saved",
      {
        description: `${challanNoPreview} · ${partyName} · ${fmtKg(totals.totalNetKg)} kg net`,
      },
    );
    onSaved();
  };

  return (
    <WorkPage
      id="challan-form"
      width="form"
      title={
        initialDraft ? `Edit challan ${initialDraft.challanNo}` : "New challan"
      }
      description="Fill in the challan details and item rows. Totals add up as you type."
      onBack={requestBack}
    >
      {dialog}
      <form
        id="challan-form-fields"
        className="work-page-form"
        noValidate
        onSubmit={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          handleSubmit();
        }}
      >
        <div className="job-field-grid">
          <Field>
            <FieldLabel id={typeLabelId}>Challan type</FieldLabel>
            <Select
              items={CHALLAN_TYPE_ITEMS}
              value={challanType}
              onValueChange={(value) => {
                if (
                  value === "delivery" ||
                  value === "job_send" ||
                  value === "return" ||
                  value === "custom"
                ) {
                  setChallanType(value);
                  setHeaderErrors((current) => ({
                    ...current,
                    customHeading: undefined,
                    customSeries: undefined,
                  }));
                }
              }}
              sheetTitle="Challan type"
            >
              <SelectTrigger aria-labelledby={typeLabelId} layout="field">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CHALLAN_TYPE_ITEMS.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field>
            <FieldLabel>Challan no</FieldLabel>
            <div
              className="draft-derived-value"
              data-code=""
              aria-live="polite"
            >
              <span>{challanNoPreview}</span>
              <span className="draft-derived-unit">Next number</span>
            </div>
          </Field>

          {challanType === "custom" && (
            <>
              <Field
                data-invalid={Boolean(headerErrors.customHeading) || undefined}
              >
                <FieldLabel htmlFor={headingId}>Custom heading</FieldLabel>
                <Input
                  id={headingId}
                  value={customHeading}
                  maxLength={80}
                  placeholder="Sample dispatch challan"
                  aria-invalid={
                    Boolean(headerErrors.customHeading) || undefined
                  }
                  aria-describedby={
                    headerErrors.customHeading
                      ? `${headingId}-error`
                      : undefined
                  }
                  onChange={(event) => {
                    setCustomHeading(event.target.value);
                    setHeaderErrors((current) => ({
                      ...current,
                      customHeading: undefined,
                    }));
                  }}
                />
                {headerErrors.customHeading && (
                  <FieldError id={`${headingId}-error`}>
                    {headerErrors.customHeading}
                  </FieldError>
                )}
              </Field>
              <Field
                data-invalid={Boolean(headerErrors.customSeries) || undefined}
              >
                <FieldLabel htmlFor={seriesId}>Series code</FieldLabel>
                <Input
                  id={seriesId}
                  value={customSeries}
                  maxLength={16}
                  placeholder="SMP/26"
                  className="font-mono tracking-(--tracking-code)"
                  aria-invalid={Boolean(headerErrors.customSeries) || undefined}
                  aria-describedby={
                    headerErrors.customSeries ? `${seriesId}-error` : undefined
                  }
                  onChange={(event) => {
                    setCustomSeries(event.target.value.toUpperCase());
                    setHeaderErrors((current) => ({
                      ...current,
                      customSeries: undefined,
                    }));
                  }}
                />
                {headerErrors.customSeries ? (
                  <FieldError id={`${seriesId}-error`}>
                    {headerErrors.customSeries}
                  </FieldError>
                ) : (
                  <FieldDescription>
                    Up to 16 letters, digits, slash or hyphen.
                  </FieldDescription>
                )}
              </Field>
            </>
          )}

          <DateField
            inputRef={dateRef}
            label="Challan date"
            value={date}
            error={headerErrors.date}
            onInvalidChange={setInvalidDate}
            onChange={(value) => {
              setDate(value);
              setHeaderErrors((current) => ({ ...current, date: undefined }));
            }}
          />

          <PickerField
            label="Party"
            value={partyId}
            options={partyOptions}
            placeholder="Choose party"
            error={headerErrors.partyId}
            onChange={(id) => {
              setPartyId(id);
              setHeaderErrors((current) => ({
                ...current,
                partyId: undefined,
              }));
              if (id !== partyId) setDeliveryLocationId(DEFAULT_LOCATION);
            }}
          />
        </div>

        {partyLocations.length > 0 && (
          <Field>
            <FieldLabel id={locationLabelId}>Deliver at</FieldLabel>
            <Select
              items={locationSelectItems}
              value={activeLocationId}
              onValueChange={(value) =>
                setDeliveryLocationId(value ?? NONE_LOCATION)
              }
              sheetTitle="Delivery location"
            >
              <SelectTrigger aria-labelledby={locationLabelId} layout="field">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {locationSelectItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selectedLocation && (
              <FieldDescription>{selectedLocation.address}</FieldDescription>
            )}
          </Field>
        )}

        <div className="job-section">
          <h2 className="job-detail-title">Challan items</h2>
          <div
            className="draft-totals-bar"
            data-invalid={totals.hasNegativeNet ? "" : undefined}
            aria-live="polite"
            aria-label="Challan totals"
          >
            <div className="draft-total-cell">
              <span className="draft-total-label">Items</span>
              <span className="draft-total-value">
                {totals.totalRows.toLocaleString("en-IN")}
              </span>
            </div>
            <div className="draft-total-cell">
              <span className="draft-total-label">Bags</span>
              <span className="draft-total-value">
                {totals.totalBags.toLocaleString("en-IN")}
              </span>
            </div>
            <div className="draft-total-cell">
              <span className="draft-total-label">Cones</span>
              <span className="draft-total-value">
                {totals.totalCones.toLocaleString("en-IN")}
              </span>
            </div>
            <div className="draft-total-cell">
              <span className="draft-total-label">Gross</span>
              <span className="draft-total-value">
                {fmtKg(totals.totalGrossKg)}{" "}
                <span className="draft-total-unit">kg</span>
              </span>
            </div>
            <div className="draft-total-cell">
              <span className="draft-total-label">Less</span>
              <span className="draft-total-value">
                {fmtKg(totals.totalLessKg)}{" "}
                <span className="draft-total-unit">kg</span>
              </span>
            </div>
            <div className="draft-total-cell">
              <span className="draft-total-label">Total net</span>
              <span
                className="draft-total-value"
                data-invalid={totals.hasNegativeNet ? "" : undefined}
              >
                {fmtKg(totals.totalNetKg)}{" "}
                <span className="draft-total-unit">kg</span>
              </span>
            </div>
            {totals.hasNegativeNet && (
              <p className="draft-totals-warning">
                <TriangleAlert aria-hidden />A row has more less weight than
                gross weight. Check its weights.
              </p>
            )}
          </div>

          {phone
            ? rows.map((row, index) => {
                const metrics = computeRowMetrics(row);
                const firstError = Object.values(rowErrors[row.key] ?? {}).find(
                  Boolean,
                );
                const colorText = row.colorId
                  ? (colorNameById.get(row.colorId) ?? row.colorLabel)
                  : "Undyed / Raw";
                const blank =
                  !row.boxNo.trim() &&
                  !row.lotNo.trim() &&
                  !row.denier &&
                  !row.grossKg.trim();
                return (
                  <RowSummaryCard
                    key={row.key}
                    title={`Row ${index + 1}`}
                    label={`Row ${index + 1}`}
                    quantity={
                      metrics.netKg !== null
                        ? { value: fmtKg(metrics.netKg), unit: "kg net" }
                        : null
                    }
                    facts={
                      blank
                        ? []
                        : [
                            row.boxNo.trim() && `Box ${row.boxNo.trim()}`,
                            row.lotNo.trim() && `Lot ${row.lotNo.trim()}`,
                            row.denier || "No denier",
                            colorText,
                            metrics.bags > 0 && `${metrics.bags} bags`,
                            metrics.cones > 0 && `${metrics.cones} cones`,
                          ]
                    }
                    emptyText="Lot, denier and weight not entered yet"
                    error={firstError}
                    editLabel={`Edit row ${index + 1}`}
                    onEdit={() =>
                      setRowSheet({
                        key: row.key,
                        draft: row,
                        errors: rowErrors[row.key] ?? {},
                      })
                    }
                    removeLabel={`Remove row ${index + 1}`}
                    onRemove={
                      rows.length > 1 ? () => removeRow(row.key) : undefined
                    }
                  />
                );
              })
            : rows.map((row, index) => (
                <ChallanRowCard
                  key={row.key}
                  row={row}
                  index={index}
                  canRemove={rows.length > 1}
                  qualityOptions={qualityOptions}
                  colorOptions={colorOptions}
                  errors={rowErrors[row.key] ?? {}}
                  onPatch={patchRow}
                  onRemove={removeRow}
                />
              ))}

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => {
              const next = createItemRow();
              if (phone) {
                setRowSheet({ key: null, draft: next, errors: {} });
              } else {
                setRows((current) => [...current, next]);
              }
            }}
          >
            <Plus className="size-4" aria-hidden />
            Add row
          </Button>
        </div>

        <div className="job-section">
          <h2 className="job-detail-title">Transport and tax details</h2>
          <div className="job-field-grid">
            <Field>
              <FieldLabel htmlFor={vehicleId}>Vehicle no</FieldLabel>
              <Input
                id={vehicleId}
                value={vehicleNo}
                maxLength={24}
                placeholder="GJ-05-AB-1234"
                className="font-mono tracking-(--tracking-code)"
                onChange={(event) =>
                  setVehicleNo(event.target.value.toUpperCase())
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={driverId}>Driver</FieldLabel>
              <Input
                id={driverId}
                value={driver}
                maxLength={80}
                placeholder="Driver name or contact"
                onChange={(event) => setDriver(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={ewayId}>E-way bill no</FieldLabel>
              <Input
                id={ewayId}
                value={ewayBillNo}
                maxLength={32}
                placeholder="Optional"
                className="font-mono tracking-(--tracking-code)"
                inputMode="numeric"
                onChange={(event) => setEwayBillNo(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={hsnId}>HSN code</FieldLabel>
              <Input
                id={hsnId}
                value={hsnCode}
                maxLength={16}
                placeholder="5402"
                className="font-mono tracking-(--tracking-code)"
                onChange={(event) => setHsnCode(event.target.value)}
              />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor={remarksId}>Remarks</FieldLabel>
            <Textarea
              id={remarksId}
              rows={2}
              maxLength={500}
              value={remarks}
              placeholder="Optional delivery instructions or notes"
              onChange={(event) => setRemarks(event.target.value)}
            />
          </Field>
        </div>

        {phone && (
          <RowSheetDialog
            open={rowSheet !== null}
            onOpenChange={(open) => {
              if (!open) setRowSheet(null);
            }}
            title={
              rowSheet?.key == null
                ? "Add row"
                : `Edit row ${rows.findIndex((row) => row.key === rowSheet.key) + 1}`
            }
            submitLabel={rowSheet?.key == null ? "Add row" : "Save changes"}
            onSubmit={commitRowSheet}
          >
            {rowSheet && (
              <ChallanRowInputs
                row={rowSheet.draft}
                qualityOptions={qualityOptions}
                colorOptions={colorOptions}
                errors={rowSheet.errors}
                onChange={patchSheetDraft}
              />
            )}
          </RowSheetDialog>
        )}
      </form>

      <div className="work-page-actions">
        <Button type="submit" form="challan-form-fields">
          Save challan draft
        </Button>
      </div>
    </WorkPage>
  );
}
