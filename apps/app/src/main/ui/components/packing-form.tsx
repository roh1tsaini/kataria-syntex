import { memo, useCallback, useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2, TriangleAlert } from "lucide-react";
import { fmtKg } from "@kataria-syntex/shared";
import { useAuth } from "@kataria-syntex/app-core";
import { registerAccountKey } from "@/lib/query";
import { masterListQuery } from "@/lib/register-queries";
import { useMasters } from "@/store/masters";
import {
  parseNumberField,
  roundKg3,
  useDraftWorkspaces,
  type PackingBoxDraft,
  type PackingDraft,
} from "@/store/draft-workspaces";
import { DisclosureRow } from "@/ui/components/disclosure-row";
import { toast } from "@/ui/components/toast";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import { Checkbox } from "@/ui/components/ui/checkbox";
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
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { Textarea } from "@/ui/components/ui/textarea";
import { UnitSuffixInput } from "@/ui/components/suffix-input";
import { WeightInput } from "@/ui/components/weight-input";
import { WorkPage } from "@/ui/components/work-page";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import "@/ui/styles/job-work.css";
import "@/ui/styles/draft-forms.css";

const NONE_TARE = "__none__";
const NONE_TARE_LABEL = "None (0 g)";

type BoxErrors = {
  boxNo?: string;
  gross?: string;
  cones?: string;
  less?: string;
  net?: string;
};

type BoxMetrics = {
  grossKg: number | null;
  cones: number | null;
  autoLessKg: number;
  lessKg: number | null;
  netKg: number | null;
  negativeNet: boolean;
};

type TareChoice = { id: string; label: string; grams: number };

function createBox(nextIndex: number): PackingBoxDraft {
  return {
    key: crypto.randomUUID(),
    boxNo: `BOX-${nextIndex}`,
    unit: "kg",
    gross: "",
    cones: "",
    manualLess: false,
    less: "",
    isReject: false,
    rejectNote: "",
  };
}

function nextBoxSequence(boxes: readonly PackingBoxDraft[]): number {
  let highest = boxes.length;
  for (const box of boxes) {
    const match = /^BOX-(\d+)$/i.exec(box.boxNo.trim());
    if (match) {
      const value = Number(match[1]);
      if (Number.isInteger(value) && value > highest) highest = value;
    }
  }
  return highest + 1;
}

/** A typed weight in kg, rounded to whole grams; null when blank or invalid. */
function weightKg(raw: string, factor: number): number | null {
  const value = parseNumberField(raw);
  return value === null || Number.isNaN(value)
    ? null
    : roundKg3(value / factor);
}

/**
 * Gross and less are rounded to whole grams before net is worked out, so a
 * box's net, its validation and the totals all use the same numbers.
 */
function computeBoxMetrics(
  box: PackingBoxDraft,
  tubeGrams: number,
  boxGrams: number,
): BoxMetrics {
  const factor = box.unit === "g" ? 1000 : 1;
  const grossKg = weightKg(box.gross, factor);
  const rawCones = parseNumberField(box.cones);
  const cones =
    rawCones === null || !Number.isInteger(rawCones) || rawCones < 0
      ? null
      : rawCones;
  const autoLessKg = roundKg3(((cones ?? 0) * tubeGrams + boxGrams) / 1000);
  const lessKg = box.manualLess ? weightKg(box.less, factor) : autoLessKg;
  const netKg =
    grossKg !== null && lessKg !== null ? roundKg3(grossKg - lessKg) : null;
  return {
    grossKg,
    cones,
    autoLessKg,
    lessKg,
    netKg,
    negativeNet: netKg !== null && netKg < 0,
  };
}

function validateBox(
  box: PackingBoxDraft,
  tubeGrams: number,
  boxGrams: number,
): BoxErrors {
  const issues: BoxErrors = {};
  const metrics = computeBoxMetrics(box, tubeGrams, boxGrams);
  if (!box.boxNo.trim()) issues.boxNo = "Enter a box number.";
  if (metrics.grossKg === null || metrics.grossKg <= 0) {
    issues.gross = "Enter a gross weight of at least 1 g.";
  }
  const rawCones = parseNumberField(box.cones);
  if (rawCones === null || !Number.isInteger(rawCones) || rawCones < 0) {
    issues.cones = "Enter a whole number of cones.";
  }
  if (box.manualLess && (metrics.lessKg === null || metrics.lessKg < 0)) {
    issues.less = "Enter the less weight, or stop entering it by hand.";
  }
  if (metrics.negativeNet) {
    issues.net = "Net weight is below zero. Check the gross and less weight.";
  }
  return issues;
}

function convertBoxUnit(
  box: PackingBoxDraft,
  nextUnit: "kg" | "g",
): Partial<PackingBoxDraft> {
  if (box.unit === nextUnit) return {};
  const scale = nextUnit === "g" ? 1000 : 0.001;
  const convert = (raw: string) => {
    const num = parseNumberField(raw);
    if (num === null || Number.isNaN(num)) return raw;
    return String(Math.round(num * scale * 1000) / 1000);
  };
  // A remembered hand-entered less converts too, so turning it back on never
  // reads grams as kilograms.
  return { unit: nextUnit, gross: convert(box.gross), less: convert(box.less) };
}

/** Shared box fields for both wide inline cards and the phone RowSheetDialog. */
function PackingBoxInputs({
  box,
  tubeGrams,
  boxGrams,
  errors,
  onChange,
  compact = false,
}: {
  box: PackingBoxDraft;
  tubeGrams: number;
  boxGrams: number;
  errors: BoxErrors;
  onChange: (change: Partial<PackingBoxDraft>) => void;
  /** The phone island tucks the optional reject details away. */
  compact?: boolean;
}) {
  const boxNoId = useId();
  const unitLabelId = useId();
  const grossId = useId();
  const conesId = useId();
  const lessId = useId();
  const netErrorId = useId();
  const rejectNoteId = useId();
  const metrics = computeBoxMetrics(box, tubeGrams, boxGrams);
  // A net below zero is fixed in the weight staff can edit.
  const netProblem = Boolean(errors.net);
  const grossInvalid = Boolean(errors.gross) || (netProblem && !box.manualLess);
  const lessInvalid = Boolean(errors.less) || (netProblem && box.manualLess);
  const describe = (...ids: (string | false)[]) =>
    ids.filter(Boolean).join(" ") || undefined;

  const reject = (
    <div className="grid gap-(--space-inline)">
      <label className="job-check">
        <Checkbox
          checked={box.isReject}
          onChange={(event) => onChange({ isReject: event.target.checked })}
        />
        Mark as packing reject
      </label>
      {box.isReject && (
        <Field>
          <FieldLabel htmlFor={rejectNoteId}>Reject note</FieldLabel>
          <Input
            id={rejectNoteId}
            value={box.rejectNote}
            maxLength={160}
            placeholder="Optional reason, such as an oil stain"
            onChange={(event) => onChange({ rejectNote: event.target.value })}
          />
        </Field>
      )}
    </div>
  );

  return (
    <div className="grid gap-(--space-grid)">
      <div className="draft-pair-grid">
        <Field data-invalid={Boolean(errors.boxNo) || undefined}>
          <FieldLabel htmlFor={boxNoId}>Box no</FieldLabel>
          <Input
            id={boxNoId}
            value={box.boxNo}
            maxLength={32}
            placeholder="BOX-1"
            className="font-mono tracking-(--tracking-code)"
            aria-invalid={Boolean(errors.boxNo) || undefined}
            aria-describedby={errors.boxNo ? `${boxNoId}-error` : undefined}
            onChange={(event) => onChange({ boxNo: event.target.value })}
          />
          {errors.boxNo && (
            <FieldError id={`${boxNoId}-error`}>{errors.boxNo}</FieldError>
          )}
        </Field>
        <Field>
          <FieldLabel id={unitLabelId}>Unit</FieldLabel>
          <SlidingChoiceGroup
            role="group"
            aria-labelledby={unitLabelId}
            className="receipt-unit-switch draft-unit-switch"
          >
            {(["kg", "g"] as const).map((unit) => (
              <button
                key={unit}
                type="button"
                data-choice-item=""
                aria-pressed={box.unit === unit}
                className="relative z-10 cursor-pointer"
                onClick={() => onChange(convertBoxUnit(box, unit))}
              >
                <SlidingChoiceIndicator active={box.unit === unit} />
                {unit}
              </button>
            ))}
          </SlidingChoiceGroup>
        </Field>
      </div>

      <div className="draft-pair-grid">
        <Field data-invalid={grossInvalid || undefined}>
          <FieldLabel htmlFor={grossId}>Gross weight</FieldLabel>
          <WeightInput
            id={grossId}
            label="Gross weight"
            unit={box.unit}
            showUnit
            value={box.gross}
            placeholder={box.unit === "kg" ? "0.000" : "0"}
            aria-invalid={grossInvalid || undefined}
            aria-describedby={describe(
              Boolean(errors.gross) && `${grossId}-error`,
              netProblem && !box.manualLess && netErrorId,
            )}
            onChange={(gross) => onChange({ gross })}
          />
          {errors.gross && (
            <FieldError id={`${grossId}-error`}>{errors.gross}</FieldError>
          )}
        </Field>
        <Field data-invalid={Boolean(errors.cones) || undefined}>
          <FieldLabel htmlFor={conesId}>Cones</FieldLabel>
          <UnitSuffixInput
            id={conesId}
            suffix="cones"
            inputMode="numeric"
            value={box.cones}
            placeholder="0"
            aria-invalid={Boolean(errors.cones) || undefined}
            aria-describedby={errors.cones ? `${conesId}-error` : undefined}
            onChange={(cones) => onChange({ cones })}
          />
          {errors.cones && (
            <FieldError id={`${conesId}-error`}>{errors.cones}</FieldError>
          )}
        </Field>
      </div>

      <div className="draft-pair-grid">
        <div className="grid content-start gap-(--space-inline)">
          <Field data-invalid={lessInvalid || undefined}>
            <FieldLabel htmlFor={box.manualLess ? lessId : undefined}>
              Less weight
            </FieldLabel>
            {box.manualLess ? (
              <UnitSuffixInput
                id={lessId}
                suffix={box.unit}
                inputMode="decimal"
                value={box.less}
                placeholder="0"
                aria-invalid={lessInvalid || undefined}
                aria-describedby={describe(
                  Boolean(errors.less) && `${lessId}-error`,
                  netProblem && box.manualLess && netErrorId,
                )}
                onChange={(less) => onChange({ less })}
              />
            ) : (
              <div className="draft-derived-value">
                <span>{fmtKg(metrics.autoLessKg)}</span>
                <span className="draft-derived-unit">kg</span>
              </div>
            )}
            {errors.less ? (
              <FieldError id={`${lessId}-error`}>{errors.less}</FieldError>
            ) : (
              !box.manualLess && (
                <FieldDescription>
                  {metrics.cones ?? 0} cones × {tubeGrams} g + {boxGrams} g box
                </FieldDescription>
              )
            )}
          </Field>
          <label className="job-check">
            <Checkbox
              checked={box.manualLess}
              onChange={(event) =>
                onChange({
                  manualLess: event.target.checked,
                  less:
                    event.target.checked && !box.less.trim()
                      ? String(
                          box.unit === "g"
                            ? Math.round(metrics.autoLessKg * 1000)
                            : metrics.autoLessKg,
                        )
                      : box.less,
                })
              }
            />
            Enter less by hand
          </label>
        </div>

        <Field data-invalid={netProblem || undefined}>
          <FieldLabel>Net weight</FieldLabel>
          <div
            className="draft-derived-value"
            data-invalid={metrics.negativeNet || netProblem ? "" : undefined}
            aria-live="polite"
          >
            <span>{metrics.netKg === null ? "—" : fmtKg(metrics.netKg)}</span>
            <span className="draft-derived-unit">kg</span>
          </div>
          {errors.net && <FieldError id={netErrorId}>{errors.net}</FieldError>}
        </Field>
      </div>

      {compact ? (
        <DisclosureRow
          summary={box.isReject ? "Packing reject: marked" : "Packing reject"}
          defaultOpen={box.isReject}
        >
          {reject}
        </DisclosureRow>
      ) : (
        reject
      )}
    </div>
  );
}

const PackingBoxCard = memo(function PackingBoxCard({
  box,
  index,
  canRemove,
  tubeGrams,
  boxGrams,
  errors,
  onPatch,
  onRemove,
}: {
  box: PackingBoxDraft;
  index: number;
  canRemove: boolean;
  tubeGrams: number;
  boxGrams: number;
  errors: BoxErrors;
  onPatch: (key: string, change: Partial<PackingBoxDraft>) => void;
  onRemove: (key: string) => void;
}) {
  return (
    <section className="job-batch" aria-label={`Box ${index + 1}`}>
      <div className="draft-row-head">
        <div className="draft-row-title">
          <h3 className="form-section-title">Box {index + 1}</h3>
          {box.isReject && (
            <Badge variant="warning" className="status-badge">
              Reject
            </Badge>
          )}
        </div>
        {canRemove && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Remove box ${index + 1}`}
            onClick={() => onRemove(box.key)}
          >
            <Trash2 className="size-4" aria-hidden />
            Remove
          </Button>
        )}
      </div>
      <PackingBoxInputs
        box={box}
        tubeGrams={tubeGrams}
        boxGrams={boxGrams}
        errors={errors}
        onChange={(change) => onPatch(box.key, change)}
      />
    </section>
  );
});

type BoxSheetState = {
  key: string | null;
  draft: PackingBoxDraft;
  errors: BoxErrors;
};

/**
 * The tare a draft uses. A reopened draft keeps its saved tare weight until
 * staff pick again, so a changed or deleted tare master never moves its net.
 */
function useTareChoice(
  choices: readonly TareChoice[],
  saved: TareChoice | null,
  initialId: string,
) {
  const [id, setId] = useState(initialId);
  const [picked, setPicked] = useState(saved === null);
  const keepSaved = !picked && saved !== null;
  const items = useMemo(() => {
    const listed = choices.map((item) => ({
      value: item.id,
      label: keepSaved && item.id === saved.id ? saved.label : item.label,
    }));
    if (
      keepSaved &&
      saved.id !== NONE_TARE &&
      !choices.some((item) => item.id === saved.id)
    )
      listed.push({ value: saved.id, label: saved.label });
    return [{ value: NONE_TARE, label: NONE_TARE_LABEL }, ...listed];
  }, [choices, keepSaved, saved]);
  const effectiveId = items.some((item) => item.value === id) ? id : NONE_TARE;
  const choice: TareChoice =
    keepSaved && saved.id === effectiveId
      ? saved
      : (choices.find((item) => item.id === effectiveId) ?? {
          id: NONE_TARE,
          label: NONE_TARE_LABEL,
          grams: 0,
        });
  const pick = (next: string) => {
    setId(next);
    setPicked(true);
  };
  return { id: effectiveId, choice, items, pick };
}

export function PackingForm({
  companyId,
  initialDraft,
  onBack,
  onSaved,
}: {
  companyId: string;
  initialDraft: PackingDraft | null;
  onBack: () => void;
  onSaved: () => void;
}) {
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const qualities = useMasters((state) => state.qualities);
  const lastBoxTareId = useDraftWorkspaces((state) => state.lastBoxTareId);
  const savePackingDraft = useDraftWorkspaces(
    (state) => state.savePackingDraft,
  );
  const rememberBoxTare = useDraftWorkspaces((state) => state.rememberBoxTare);

  const colorsQuery = useQuery({
    ...masterListQuery(account, "color"),
    enabled: Boolean(account),
  });
  const taresQuery = useQuery({
    ...masterListQuery(account, "tare_item"),
    enabled: Boolean(account),
  });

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

  const qualityOptions = useMemo<PickerOption[]>(
    () => qualities.map(({ name }) => ({ id: name, name })),
    [qualities],
  );

  const { tubeTares, boxTares } = useMemo(() => {
    const records = taresQuery.data?.records ?? [];
    const tubes: TareChoice[] = [];
    const boxes: TareChoice[] = [];
    for (const record of records) {
      if (record.kind !== "tare_item" || !record.active) continue;
      const grams = record.grams ?? 0;
      const label = record.grams
        ? `${record.name} · ${record.grams} g`
        : `${record.name} · weight not set`;
      if (record.type === "tube") tubes.push({ id: record.id, label, grams });
      else if (record.type === "box")
        boxes.push({ id: record.id, label, grams });
    }
    return { tubeTares: tubes, boxTares: boxes };
  }, [taresQuery.data]);

  // A reopened draft keeps its saved tares, including an explicit None.
  const [savedTube] = useState<TareChoice | null>(() =>
    initialDraft
      ? {
          id: initialDraft.tubeTareId ?? NONE_TARE,
          label: initialDraft.tubeTareLabel,
          grams: initialDraft.tubeGrams,
        }
      : null,
  );
  const [savedBox] = useState<TareChoice | null>(() =>
    initialDraft
      ? {
          id: initialDraft.boxTareId ?? NONE_TARE,
          label: initialDraft.boxTareLabel,
          grams: initialDraft.boxGrams,
        }
      : null,
  );
  const tube = useTareChoice(tubeTares, savedTube, savedTube?.id ?? NONE_TARE);
  const boxTare = useTareChoice(
    boxTares,
    savedBox,
    savedBox?.id ?? lastBoxTareId ?? NONE_TARE,
  );

  const [date, setDate] = useState(initialDraft?.date ?? todayIso());
  const [invalidDate, setInvalidDate] = useState(false);
  const [lotNo, setLotNo] = useState(initialDraft?.lotNo ?? "");
  const [colorId, setColorId] = useState<string | null>(
    initialDraft?.colorId ?? null,
  );
  const [denier, setDenier] = useState<string | null>(
    initialDraft?.denier ? initialDraft.denier : null,
  );
  const [remarks, setRemarks] = useState(initialDraft?.remarks ?? "");
  const [boxes, setBoxes] = useState<PackingBoxDraft[]>(() =>
    initialDraft?.boxes.length ? initialDraft.boxes : [createBox(1)],
  );
  const [headerErrors, setHeaderErrors] = useState<{
    date?: string;
    lotNo?: string;
  }>({});
  const [boxErrors, setBoxErrors] = useState<Record<string, BoxErrors>>({});
  const [boxSheet, setBoxSheet] = useState<BoxSheetState | null>(null);

  const snapshot = JSON.stringify([
    date,
    lotNo,
    colorId,
    denier,
    tube.id,
    boxTare.id,
    remarks,
    boxes,
  ]);
  const [baseline] = useState(snapshot);
  const { requestBack, dialog } = useDiscardGuard(
    snapshot !== baseline,
    onBack,
  );

  const phone = useFormFactor();
  const lotId = useId();
  const tubeLabelId = useId();
  const boxLabelId = useId();
  const remarksId = useId();
  const dateRef = useRef<HTMLInputElement>(null);

  const tubeGrams = tube.choice.grams;
  const boxGrams = boxTare.choice.grams;

  const totals = useMemo(() => {
    let totalCones = 0;
    let totalGrossKg = 0;
    let totalLessKg = 0;
    let totalNetKg = 0;
    let rejectBoxes = 0;
    let hasNegativeNet = false;
    for (const box of boxes) {
      const m = computeBoxMetrics(box, tubeGrams, boxGrams);
      totalCones += m.cones ?? 0;
      totalGrossKg += m.grossKg ?? 0;
      totalLessKg += m.lessKg ?? 0;
      totalNetKg += m.netKg ?? 0;
      if (box.isReject) rejectBoxes += 1;
      if (m.negativeNet) hasNegativeNet = true;
    }
    return {
      totalBoxes: boxes.length,
      totalCones,
      totalGrossKg: roundKg3(totalGrossKg),
      totalLessKg: roundKg3(totalLessKg),
      totalNetKg: roundKg3(totalNetKg),
      rejectBoxes,
      hasNegativeNet,
    };
  }, [boxes, tubeGrams, boxGrams]);

  const patchBox = useCallback(
    (key: string, change: Partial<PackingBoxDraft>) => {
      setBoxes((current) =>
        current.map((row) => (row.key === key ? { ...row, ...change } : row)),
      );
      setBoxErrors((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    },
    [],
  );

  const removeBox = useCallback((key: string) => {
    setBoxes((current) => current.filter((row) => row.key !== key));
    setBoxErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }, []);

  const patchSheetDraft = useCallback((change: Partial<PackingBoxDraft>) => {
    setBoxSheet((current) => {
      if (!current) return current;
      const cleared = { ...current.errors };
      if ("boxNo" in change) cleared.boxNo = undefined;
      if ("gross" in change || "unit" in change) {
        cleared.gross = undefined;
        cleared.net = undefined;
      }
      if ("cones" in change) {
        cleared.cones = undefined;
        cleared.net = undefined;
      }
      if ("less" in change || "manualLess" in change) {
        cleared.less = undefined;
        cleared.net = undefined;
      }
      return {
        ...current,
        draft: { ...current.draft, ...change },
        errors: cleared,
      };
    });
  }, []);

  const commitBoxSheet = () => {
    if (!boxSheet) return false;
    const issues = validateBox(boxSheet.draft, tubeGrams, boxGrams);
    if (Object.values(issues).some(Boolean)) {
      setBoxSheet({ ...boxSheet, errors: issues });
      return false;
    }
    const { key, draft } = boxSheet;
    setBoxes((current) =>
      key === null
        ? [...current, draft]
        : current.map((row) => (row.key === key ? draft : row)),
    );
    if (key !== null) {
      setBoxErrors((current) => {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
    return true;
  };

  const handleSubmit = () => {
    const nextHeader: { date?: string; lotNo?: string } = {};
    if (invalidDate || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      nextHeader.date = "Choose a valid packing date.";
    }
    if (!lotNo.trim()) {
      nextHeader.lotNo = "Enter a lot number.";
    }
    const nextBoxes: Record<string, BoxErrors> = {};
    for (const box of boxes) {
      const issues = validateBox(box, tubeGrams, boxGrams);
      if (Object.values(issues).some(Boolean)) nextBoxes[box.key] = issues;
    }
    setHeaderErrors(nextHeader);
    setBoxErrors(nextBoxes);
    if (Object.keys(nextHeader).length || Object.keys(nextBoxes).length) return;

    const chosenBoxId = boxTare.id === NONE_TARE ? null : boxTare.id;
    if (!initialDraft) rememberBoxTare(chosenBoxId);

    const colorLabel = colorId
      ? (colorOptions.find((option) => option.id === colorId)?.name ??
        initialDraft?.colorLabel ??
        "")
      : "";
    savePackingDraft({
      id: initialDraft?.id ?? crypto.randomUUID(),
      companyId,
      date,
      lotNo: lotNo.trim(),
      colorId,
      colorLabel,
      denier: denier ?? "",
      tubeTareId: tube.id === NONE_TARE ? null : tube.id,
      tubeTareLabel: tube.choice.label,
      tubeGrams,
      boxTareId: chosenBoxId,
      boxTareLabel: boxTare.choice.label,
      boxGrams,
      remarks: remarks.trim(),
      boxes,
      totalBoxes: totals.totalBoxes,
      totalCones: totals.totalCones,
      totalGrossKg: totals.totalGrossKg,
      totalLessKg: totals.totalLessKg,
      totalNetKg: totals.totalNetKg,
      rejectBoxes: totals.rejectBoxes,
      updatedAt: new Date().toISOString(),
    });
    toast.success(
      initialDraft ? "Packing draft updated" : "Packing draft saved",
      {
        description: `${lotNo.trim()} · ${totals.totalBoxes} ${totals.totalBoxes === 1 ? "box" : "boxes"} · ${fmtKg(totals.totalNetKg)} kg net`,
      },
    );
    onSaved();
  };

  const sheetIndex = boxSheet
    ? boxSheet.key === null
      ? boxes.length
      : boxes.findIndex((row) => row.key === boxSheet.key)
    : -1;

  return (
    <WorkPage
      id="packing-form"
      width="form"
      title={
        initialDraft ? `Edit packing ${initialDraft.lotNo}` : "New packing"
      }
      description="Enter the lot, tare weights and each packed box. Totals update as you type."
      onBack={requestBack}
    >
      {dialog}
      <form
        id="packing-form-fields"
        className="work-page-form"
        noValidate
        onSubmit={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          handleSubmit();
        }}
      >
        <div className="job-field-grid">
          <DateField
            inputRef={dateRef}
            label="Packing date"
            value={date}
            error={headerErrors.date}
            onInvalidChange={setInvalidDate}
            onChange={(value) => {
              setDate(value);
              setHeaderErrors((current) => ({ ...current, date: undefined }));
            }}
          />
          <Field data-invalid={Boolean(headerErrors.lotNo) || undefined}>
            <FieldLabel htmlFor={lotId}>Lot number</FieldLabel>
            <Input
              id={lotId}
              value={lotNo}
              maxLength={60}
              placeholder="KS-1048"
              className="font-mono tracking-(--tracking-code)"
              aria-invalid={Boolean(headerErrors.lotNo) || undefined}
              aria-describedby={
                headerErrors.lotNo ? `${lotId}-error` : undefined
              }
              onChange={(event) => {
                setLotNo(event.target.value);
                setHeaderErrors((current) => ({
                  ...current,
                  lotNo: undefined,
                }));
              }}
            />
            {headerErrors.lotNo && (
              <FieldError id={`${lotId}-error`}>
                {headerErrors.lotNo}
              </FieldError>
            )}
          </Field>
          <PickerField
            label="Color"
            value={colorId}
            options={colorOptions}
            placeholder="Undyed / Raw"
            optional
            clearLabel="Undyed / Raw"
            onChange={setColorId}
          />
          <PickerField
            label="Denier / quality"
            value={denier}
            options={qualityOptions}
            placeholder="Choose denier"
            optional
            clearLabel="Not specified"
            onChange={setDenier}
          />
          <Field>
            <FieldLabel id={tubeLabelId}>Tube tare</FieldLabel>
            <Select
              items={tube.items}
              value={tube.id}
              onValueChange={(value) => tube.pick(value ?? NONE_TARE)}
              sheetTitle="Tube tare"
            >
              <SelectTrigger aria-labelledby={tubeLabelId} layout="field">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {tube.items.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel id={boxLabelId}>Box tare</FieldLabel>
            <Select
              items={boxTare.items}
              value={boxTare.id}
              onValueChange={(value) => {
                const next = value ?? NONE_TARE;
                boxTare.pick(next);
                rememberBoxTare(next === NONE_TARE ? null : next);
              }}
              sheetTitle="Box tare"
            >
              <SelectTrigger aria-labelledby={boxLabelId} layout="field">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {boxTare.items.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>

        <Field>
          <FieldLabel htmlFor={remarksId}>Remarks</FieldLabel>
          <Textarea
            id={remarksId}
            rows={2}
            maxLength={500}
            value={remarks}
            placeholder="Optional packing notes or dispatch markings"
            onChange={(event) => setRemarks(event.target.value)}
          />
        </Field>

        <div className="job-section">
          <h2 className="job-detail-title">Boxes</h2>
          <div
            className="draft-totals-bar"
            data-invalid={totals.hasNegativeNet ? "" : undefined}
            aria-live="polite"
            aria-label="Packing totals"
          >
            <div className="draft-total-cell">
              <span className="draft-total-label">Boxes</span>
              <span className="draft-total-value">
                {totals.totalBoxes.toLocaleString("en-IN")}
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
            <div className="draft-total-cell" data-total="net">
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
                <TriangleAlert aria-hidden />A box has a net weight below zero.
                Check its gross and less weight.
              </p>
            )}
          </div>

          {phone
            ? boxes.map((box, index) => {
                const metrics = computeBoxMetrics(box, tubeGrams, boxGrams);
                const firstError = Object.values(boxErrors[box.key] ?? {}).find(
                  Boolean,
                );
                const blank = !box.gross.trim() && !box.cones.trim();
                return (
                  <RowSummaryCard
                    key={box.key}
                    title={box.boxNo.trim() || `Box ${index + 1}`}
                    label={`Box ${index + 1}`}
                    status={
                      box.isReject ? (
                        <Badge variant="warning" className="status-badge">
                          Reject
                        </Badge>
                      ) : undefined
                    }
                    quantity={
                      metrics.netKg !== null
                        ? { value: fmtKg(metrics.netKg), unit: "kg net" }
                        : null
                    }
                    facts={
                      blank
                        ? []
                        : [
                            metrics.grossKg !== null &&
                              `Gross ${fmtKg(metrics.grossKg)} kg`,
                            metrics.lessKg !== null &&
                              `Less ${fmtKg(metrics.lessKg)} kg`,
                            metrics.cones !== null && `${metrics.cones} cones`,
                            box.isReject && box.rejectNote.trim(),
                          ]
                    }
                    emptyText="Weight and cones not entered yet"
                    error={firstError}
                    editLabel={`Edit box ${index + 1}`}
                    onEdit={() =>
                      setBoxSheet({
                        key: box.key,
                        draft: box,
                        errors: boxErrors[box.key] ?? {},
                      })
                    }
                    removeLabel={`Remove box ${index + 1}`}
                    onRemove={
                      boxes.length > 1 ? () => removeBox(box.key) : undefined
                    }
                  />
                );
              })
            : boxes.map((box, index) => (
                <PackingBoxCard
                  key={box.key}
                  box={box}
                  index={index}
                  canRemove={boxes.length > 1}
                  tubeGrams={tubeGrams}
                  boxGrams={boxGrams}
                  errors={boxErrors[box.key] ?? {}}
                  onPatch={patchBox}
                  onRemove={removeBox}
                />
              ))}

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => {
              const next = createBox(nextBoxSequence(boxes));
              if (phone) {
                setBoxSheet({ key: null, draft: next, errors: {} });
              } else {
                setBoxes((current) => [...current, next]);
              }
            }}
          >
            <Plus className="size-4" aria-hidden />
            Add box
          </Button>
        </div>

        {phone && (
          <RowSheetDialog
            open={boxSheet !== null}
            onOpenChange={(open) => {
              if (!open) setBoxSheet(null);
            }}
            title={
              boxSheet?.key == null ? "Add box" : `Edit box ${sheetIndex + 1}`
            }
            submitLabel={boxSheet?.key == null ? "Add box" : "Save changes"}
            onSubmit={commitBoxSheet}
          >
            {boxSheet && (
              <PackingBoxInputs
                box={boxSheet.draft}
                tubeGrams={tubeGrams}
                boxGrams={boxGrams}
                errors={boxSheet.errors}
                onChange={patchSheetDraft}
                compact
              />
            )}
          </RowSheetDialog>
        )}
      </form>

      <div className="work-page-actions">
        <Button type="submit" form="packing-form-fields">
          Save packing draft
        </Button>
      </div>
    </WorkPage>
  );
}
