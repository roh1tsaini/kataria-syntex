import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import {
  listChallanSeriesSettings,
  saveChallanSeriesSettings,
} from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  CHALLAN_SERIES,
  CHALLAN_SERIES_LABELS,
  JOB_WORK_SERIES,
  JOB_WORK_SERIES_LABELS,
  MAX_SERIES_PREFIX_LENGTH,
  MAX_SERIES_SUFFIX_LENGTH,
  formatOperationNumber,
  type ChallanSeriesSetting,
  type ChallanType,
} from "@kataria-syntex/shared/challan-core";
import { financialYearDisplay } from "@kataria-syntex/shared/print-format";
import { invalidateOperations } from "@/lib/operation-queries";
import { registerAccountKey } from "@/lib/query";
import { CloseButton } from "./icon-button";
import { LoadingButton } from "./loading-button";
import { Skeleton } from "./motion";
import { ScreenNotice } from "./screen-notice";
import { toast } from "./toast";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "./ui/dialog";
import { todayIso } from "./ui/date-field";
import { Field, FieldDescription, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { Textarea } from "./ui/textarea";
import { WorkPage } from "./work-page";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { notifyFormErrors } from "@/ui/lib/form-errors";
import "./challan-series-page.css";

/** The job-work series offered beside the challan series even before the
 *  server has issued them, so their annual reset is configurable too. */
const JOB_WORK_SERIES_ROWS = [
  { series: JOB_WORK_SERIES.send, label: JOB_WORK_SERIES_LABELS.send },
  { series: JOB_WORK_SERIES.receive, label: JOB_WORK_SERIES_LABELS.receive },
] as const;
const JOB_WORK_LABEL_BY_CODE: ReadonlyMap<string, string> = new Map(
  JOB_WORK_SERIES_ROWS.map((row) => [row.series, row.label]),
);

/** Built-in series codes that cannot be reused for a custom numbering. */
const RESERVED_SERIES_CODES: ReadonlySet<string> = new Set([
  CHALLAN_SERIES.delivery,
  CHALLAN_SERIES.custom,
  JOB_WORK_SERIES.send,
  JOB_WORK_SERIES.receive,
  "RT1",
]);

/** Series code shape: 1 to 16 uppercase letters, digits, slash or hyphen. */
const SERIES_CODE_PATTERN = /^[A-Z0-9/-]{1,16}$/;

const TERMS_HINT =
  "Printed on challans using this numbering. Leave blank to print no terms on this series.";

const TYPE_OPTIONS: { value: ChallanType; label: string }[] = [
  { value: "delivery", label: "Delivery" },
  { value: "custom", label: "Custom" },
];

/** A new custom series draft before it is added to the list. */
type NewSeriesDraft = {
  code: string;
  label: string;
  challanType: ChallanType;
  resetOnFinancialYear: boolean;
  terms: string;
  prefix: string;
  suffix: string;
};

const EMPTY_DRAFT: NewSeriesDraft = {
  code: "",
  label: "",
  challanType: "custom",
  resetOnFinancialYear: false,
  terms: "",
  prefix: "",
  suffix: "",
};

/**
 * Reads the running number out of a server-formatted next number so the live
 * preview keeps the same sequence while staff edit the prefix and suffix.
 */
function sequenceFromNextNumber(
  nextNumber: string,
  prefix: string,
  suffix: string,
  series: string,
): number {
  let middle = nextNumber.trim();
  const head = (prefix ?? series).trim();
  if (head) {
    const separator = /[-/]$/.test(head) ? "" : "-";
    const leading = `${head}${separator}`;
    if (middle.startsWith(leading)) middle = middle.slice(leading.length);
  }
  const tail = suffix.trim();
  if (tail && middle.endsWith(tail)) middle = middle.slice(0, -tail.length);
  const sequence = Number(middle);
  return Number.isInteger(sequence) && sequence > 0 ? sequence : 1;
}

/**
 * Per-company challan series settings: custom numbering series with their own
 * labels, 1 April financial-year resets and printed terms per series. Wide
 * opens a Settings-style window with the series rail beside the editor and a
 * pinned action footer; a phone keeps the work page with the series picker
 * above the editor and Save in the bottom action bar.
 */
export function ChallanSeriesPage({
  companyId,
  onBack,
  onSaved,
}: {
  companyId: string;
  onBack: () => void;
  onSaved: () => void;
}) {
  const wide = useWideLayout();
  const account = useAuth((state) => registerAccountKey(state.user));
  const today = useMemo(() => todayIso(), []);
  const settingsQuery = useQuery({
    queryKey: [
      "operations",
      account,
      companyId,
      "challan",
      "series-settings",
      today,
    ],
    enabled: Boolean(account && companyId),
    queryFn: ({ signal }) =>
      listChallanSeriesSettings(companyId, today, signal),
  });
  const [resetOverrides, setResetOverrides] = useState<Record<string, boolean>>(
    {},
  );
  const [termsOverrides, setTermsOverrides] = useState<Record<string, string>>(
    {},
  );
  const [prefixOverrides, setPrefixOverrides] = useState<
    Record<string, string>
  >({});
  const [suffixOverrides, setSuffixOverrides] = useState<
    Record<string, string>
  >({});
  const [pendingSeries, setPendingSeries] = useState<NewSeriesDraft[]>([]);
  const [selectedCode, setSelectedCode] = useState<string | null>(
    CHALLAN_SERIES.delivery,
  );
  const [adding, setAdding] = useState(false);
  const [addDraft, setAddDraft] = useState<NewSeriesDraft>(EMPTY_DRAFT);
  const [addError, setAddError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const rows = useMemo<ChallanSeriesSetting[]>(() => {
    const settings = [...(settingsQuery.data?.settings ?? [])];
    // Job work keeps its own JW1 and JWR series; offer them here even when
    // the server has not issued them yet, so their annual reset is
    // configurable beside the challan series.
    for (const jobWork of JOB_WORK_SERIES_ROWS) {
      if (!settings.some((row) => row.series === jobWork.series)) {
        settings.push({
          series: jobWork.series,
          challanType: "custom",
          label: jobWork.label,
          terms: "",
          prefix: jobWork.series,
          suffix: "",
          isCustom: false,
          resetOnFinancialYear: false,
          financialYear: settings[0]?.financialYear ?? "",
          nextNumber: `${jobWork.series}-1`,
        });
      }
    }
    return settings;
  }, [settingsQuery.data]);

  useEffect(() => {
    if (adding || settingsQuery.isPending || rows.length === 0) return;
    const exists =
      rows.some((row) => row.series === selectedCode) ||
      pendingSeries.some((draft) => draft.code === selectedCode);
    if (!selectedCode || !exists) {
      setSelectedCode(rows[0]?.series ?? null);
    }
  }, [adding, pendingSeries, rows, selectedCode, settingsQuery.isPending]);

  const seriesChoices = useMemo(
    () => [
      ...rows.map((row) => ({
        value: row.series,
        label: `${row.series} ${JOB_WORK_LABEL_BY_CODE.get(row.series) ?? row.label}`,
      })),
      ...pendingSeries.map((draft) => ({
        value: draft.code,
        label: `${draft.code} ${draft.label}`,
      })),
    ],
    [rows, pendingSeries],
  );

  const resetValue = (series: string, current: boolean) =>
    series in resetOverrides ? resetOverrides[series] : current;
  const termsValue = (series: string, current: string) =>
    series in termsOverrides ? termsOverrides[series] : current;
  const prefixValue = (series: string, current: string) =>
    series in prefixOverrides ? prefixOverrides[series] : current;
  const suffixValue = (series: string, current: string) =>
    series in suffixOverrides ? suffixOverrides[series] : current;

  const existingCodes = useMemo(
    () =>
      new Set([
        ...rows.map((row) => row.series),
        ...pendingSeries.map((draft) => draft.code),
      ]),
    [rows, pendingSeries],
  );

  const selectedRow = adding
    ? null
    : (rows.find((row) => row.series === selectedCode) ?? rows[0]);
  const selectedPending = adding
    ? null
    : pendingSeries.find((draft) => draft.code === selectedCode);

  const beginAdd = () => {
    setAddDraft(EMPTY_DRAFT);
    setAddError(null);
    setAdding(true);
  };

  const cancelAdd = () => {
    setAddDraft(EMPTY_DRAFT);
    setAddError(null);
    setAdding(false);
  };

  const failAdd = (message: string) => {
    setAddError(message);
    notifyFormErrors(message);
  };

  const addSeries = () => {
    const code = addDraft.code.trim().toUpperCase();
    if (!SERIES_CODE_PATTERN.test(code)) {
      failAdd("Use 1 to 16 uppercase letters, digits, slash or hyphen.");
      return;
    }
    if (RESERVED_SERIES_CODES.has(code)) {
      failAdd("This series code is reserved. Choose a custom code.");
      return;
    }
    if (existingCodes.has(code)) {
      failAdd("This series code is already in the list.");
      return;
    }
    if (!addDraft.label.trim()) {
      failAdd("Enter a name or heading for this series.");
      return;
    }
    setPendingSeries((current) => [
      ...current,
      {
        ...addDraft,
        code,
        label: addDraft.label.trim(),
        prefix: addDraft.prefix.trim(),
        suffix: addDraft.suffix.trim(),
      },
    ]);
    setSelectedCode(code);
    setAddDraft(EMPTY_DRAFT);
    setAddError(null);
    setAdding(false);
  };

  const removePending = (code: string) => {
    setPendingSeries((current) =>
      current.filter((draft) => draft.code !== code),
    );
    if (selectedCode === code) setSelectedCode(rows[0]?.series ?? null);
  };

  const updatePending = (code: string, patch: Partial<NewSeriesDraft>) => {
    setPendingSeries((current) =>
      current.map((draft) =>
        draft.code === code ? { ...draft, ...patch } : draft,
      ),
    );
  };

  const changedRows = rows.filter((row) => {
    const resetChanged =
      resetValue(row.series, row.resetOnFinancialYear) !==
      row.resetOnFinancialYear;
    const termsChanged = termsValue(row.series, row.terms) !== row.terms;
    const prefixChanged =
      prefixValue(row.series, row.prefix ?? row.series) !==
      (row.prefix ?? row.series);
    const suffixChanged =
      suffixValue(row.series, row.suffix ?? "") !== (row.suffix ?? "");
    return resetChanged || termsChanged || prefixChanged || suffixChanged;
  });
  const hasChanges = changedRows.length > 0 || pendingSeries.length > 0;
  // A half-filled new series panel is a draft too: leaving asks before it is
  // thrown away, exactly like the saved series edits above it.
  const addDraftDirty =
    adding &&
    (addDraft.code.trim() !== "" ||
      addDraft.label.trim() !== "" ||
      addDraft.prefix.trim() !== "" ||
      addDraft.suffix.trim() !== "" ||
      addDraft.terms.trim() !== "");

  const { requestBack, dialog } = useDiscardGuard(
    hasChanges || addDraftDirty,
    onBack,
  );
  usePendingSaveGuard(saving);

  const save = async () => {
    if (saving || !companyId || !hasChanges) return;
    // Send only series staff actually changed, so saving one toggle never
    // overwrites a concurrent edit to another series. Built-in series keep
    // their own type and label; a custom series sends its existing label and
    // type back so a terms-only edit never wipes them.
    const changed = changedRows.map((row) => {
      const originalPrefix = row.prefix ?? row.series;
      const prefix = prefixValue(row.series, originalPrefix);
      return {
        series: row.series,
        resetOnFinancialYear: resetValue(row.series, row.resetOnFinancialYear),
        // Built-in series keep their own label, so the label goes as blank;
        // a custom series keeps the label and type it already has.
        label: row.isCustom ? row.label : "",
        ...(row.isCustom && row.challanType
          ? { challanType: row.challanType }
          : {}),
        terms: termsValue(row.series, row.terms),
        // Leave an untouched default null so it keeps following the series
        // code; a typed value, including blank, is sent as the new prefix.
        ...(prefix !== originalPrefix ? { prefix: prefix.trim() } : {}),
        suffix: suffixValue(row.series, row.suffix ?? "").trim(),
      };
    });
    const added = pendingSeries.map((draft) => ({
      series: draft.code,
      resetOnFinancialYear: draft.resetOnFinancialYear,
      label: draft.label,
      challanType: draft.challanType,
      terms: draft.terms,
      prefix: draft.prefix.trim(),
      suffix: draft.suffix.trim(),
    }));
    const payload = [...changed, ...added];
    if (!payload.length) {
      toast.info("No changes to save");
      onSaved();
      return;
    }
    setSaving(true);
    try {
      await saveChallanSeriesSettings({
        companyId,
        settings: payload,
      });
      await invalidateOperations(companyId);
      toast.success("Challan series saved");
      onSaved();
    } catch (error) {
      notifyFormErrors(
        friendlyError(error, "Could not save challan series settings."),
      );
    } finally {
      setSaving(false);
    }
  };

  const description =
    "Choose a series to edit its numbering, prefix, suffix, terms and reset rule.";
  const addPanelId = useId();
  const descriptionId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const dialogTitleRef = useRef<HTMLHeadingElement>(null);

  const restoreFocus = () => {
    const trigger = document.querySelector<HTMLElement>(
      '[aria-label="More challan actions"], [aria-label="More job work actions"]',
    );
    if (trigger?.isConnected && trigger.getClientRects().length > 0)
      return trigger;
    return document.getElementById("main-content") ?? false;
  };

  const selectedExistingForm = selectedRow
    ? (() => {
        const row = selectedRow;
        const checked = resetValue(row.series, row.resetOnFinancialYear);
        const terms = termsValue(row.series, row.terms);
        const displayLabel =
          JOB_WORK_LABEL_BY_CODE.get(row.series) ?? row.label;
        const currentPrefix = row.prefix ?? row.series;
        const currentSuffix = row.suffix ?? "";
        const prefix = prefixValue(row.series, currentPrefix);
        const suffix = suffixValue(row.series, currentSuffix);
        const sequence = sequenceFromNextNumber(
          row.nextNumber,
          currentPrefix,
          currentSuffix,
          row.series,
        );
        const preview = formatOperationNumber(prefix, sequence, suffix);
        return (
          <section
            className="challan-series-selected"
            aria-label={`${displayLabel} settings`}
          >
            <div className="challan-series-summary">
              <div className="challan-series-summary-head">
                {!wide && (
                  <h2 className="challan-series-title">{displayLabel}</h2>
                )}
                <div className="challan-series-badges">
                  <span className="challan-series-code tabular-nums">
                    {row.series}
                  </span>
                  {row.isCustom && <Badge variant="secondary">Custom</Badge>}
                </div>
              </div>
              <dl className="challan-series-facts">
                <div className="challan-series-fact">
                  <dt className="challan-series-fact-label">Numbering mode</dt>
                  <dd className="challan-series-fact-value">
                    {checked ? "Resets on 1 April" : "Continuous"}
                  </dd>
                </div>
                <div className="challan-series-fact">
                  <dt className="challan-series-fact-label">Next number</dt>
                  <dd className="challan-series-fact-value tabular-nums">
                    {row.nextNumber}
                  </dd>
                </div>
                <div className="challan-series-fact">
                  <dt className="challan-series-fact-label">Financial year</dt>
                  <dd className="challan-series-fact-value tabular-nums">
                    {financialYearDisplay(row.financialYear)}
                  </dd>
                </div>
              </dl>
            </div>
            <section className="challan-series-section">
              <h3 className="challan-series-section-title">Numbering</h3>
              <div className="challan-series-fields">
                <div className="draft-pair-grid">
                  <Field>
                    <FieldLabel htmlFor={`series-prefix-${row.series}`}>
                      Prefix
                    </FieldLabel>
                    <Input
                      id={`series-prefix-${row.series}`}
                      value={prefix}
                      maxLength={MAX_SERIES_PREFIX_LENGTH}
                      disabled={saving}
                      aria-label={`Prefix for ${row.series}`}
                      placeholder="e.g. KS/"
                      className="tabular-nums"
                      onChange={(event) =>
                        setPrefixOverrides((current) => ({
                          ...current,
                          [row.series]: event.target.value,
                        }))
                      }
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`series-suffix-${row.series}`}>
                      Suffix
                    </FieldLabel>
                    <Input
                      id={`series-suffix-${row.series}`}
                      value={suffix}
                      maxLength={MAX_SERIES_SUFFIX_LENGTH}
                      disabled={saving}
                      aria-label={`Suffix for ${row.series}`}
                      placeholder="e.g. /26"
                      className="tabular-nums"
                      onChange={(event) =>
                        setSuffixOverrides((current) => ({
                          ...current,
                          [row.series]: event.target.value,
                        }))
                      }
                    />
                  </Field>
                </div>
                <div
                  className="challan-series-preview"
                  role="status"
                  aria-live="polite"
                >
                  <span className="challan-series-preview-label">
                    Next number preview
                  </span>
                  <span className="challan-series-preview-value tabular-nums">
                    {preview}
                  </span>
                </div>
                <FieldDescription>
                  Blank prefix prints plain numbers.
                </FieldDescription>
                <label
                  htmlFor={`series-reset-${row.series}`}
                  className="challan-series-reset"
                >
                  <Checkbox
                    id={`series-reset-${row.series}`}
                    checked={checked}
                    disabled={saving}
                    aria-label={`Reset ${row.series} every 1 April`}
                    onChange={(event) =>
                      setResetOverrides((current) => ({
                        ...current,
                        [row.series]: event.target.checked,
                      }))
                    }
                  />
                  <span className="challan-series-reset-copy">
                    <span>Reset on 1 April</span>
                    <span className="challan-series-reset-hint">
                      Restarts numbering at 1 each financial year.
                    </span>
                  </span>
                </label>
              </div>
            </section>
            <section className="challan-series-section">
              <h3 className="challan-series-section-title">Terms</h3>
              <div className="challan-series-fields">
                <Field>
                  <Textarea
                    id={`series-terms-${row.series}`}
                    value={terms}
                    rows={4}
                    maxLength={4000}
                    disabled={saving}
                    aria-label={`Terms for ${row.series}`}
                    onChange={(event) =>
                      setTermsOverrides((current) => ({
                        ...current,
                        [row.series]: event.target.value,
                      }))
                    }
                  />
                  <FieldDescription>{TERMS_HINT}</FieldDescription>
                </Field>
              </div>
            </section>
          </section>
        );
      })()
    : null;

  const selectedPendingForm = selectedPending ? (
    <section
      className="challan-series-selected"
      aria-label={`${selectedPending.label} settings`}
    >
      <div className="challan-series-summary">
        <div className="challan-series-summary-head">
          {!wide && (
            <h2 className="challan-series-title">{selectedPending.label}</h2>
          )}
          <div className="challan-series-badges">
            <span className="challan-series-code tabular-nums">
              {selectedPending.code}
            </span>
            <Badge variant="secondary">New</Badge>
            <Badge variant="outline">
              {CHALLAN_SERIES_LABELS[selectedPending.challanType]}
            </Badge>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="challan-series-remove"
            disabled={saving}
            onClick={() => removePending(selectedPending.code)}
          >
            Remove
          </Button>
        </div>
        <dl className="challan-series-facts">
          <div className="challan-series-fact">
            <dt className="challan-series-fact-label">Numbering mode</dt>
            <dd className="challan-series-fact-value">
              {selectedPending.resetOnFinancialYear
                ? "Resets on 1 April"
                : "Continuous"}
            </dd>
          </div>
          <div className="challan-series-fact">
            <dt className="challan-series-fact-label">Next number</dt>
            <dd className="challan-series-fact-value tabular-nums">
              {formatOperationNumber(
                selectedPending.prefix,
                1,
                selectedPending.suffix,
              )}
            </dd>
          </div>
        </dl>
      </div>
      <section className="challan-series-section">
        <h3 className="challan-series-section-title">Numbering</h3>
        <div className="challan-series-fields">
          <div className="draft-pair-grid">
            <Field>
              <FieldLabel htmlFor={`series-prefix-${selectedPending.code}`}>
                Prefix
              </FieldLabel>
              <Input
                id={`series-prefix-${selectedPending.code}`}
                value={selectedPending.prefix}
                maxLength={MAX_SERIES_PREFIX_LENGTH}
                disabled={saving}
                aria-label={`Prefix for ${selectedPending.code}`}
                placeholder="e.g. KS/"
                className="tabular-nums"
                onChange={(event) =>
                  updatePending(selectedPending.code, {
                    prefix: event.target.value,
                  })
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`series-suffix-${selectedPending.code}`}>
                Suffix
              </FieldLabel>
              <Input
                id={`series-suffix-${selectedPending.code}`}
                value={selectedPending.suffix}
                maxLength={MAX_SERIES_SUFFIX_LENGTH}
                disabled={saving}
                aria-label={`Suffix for ${selectedPending.code}`}
                placeholder="e.g. /26"
                className="tabular-nums"
                onChange={(event) =>
                  updatePending(selectedPending.code, {
                    suffix: event.target.value,
                  })
                }
              />
            </Field>
          </div>
          <div
            className="challan-series-preview"
            role="status"
            aria-live="polite"
          >
            <span className="challan-series-preview-label">
              Next number preview
            </span>
            <span className="challan-series-preview-value tabular-nums">
              {formatOperationNumber(
                selectedPending.prefix,
                1,
                selectedPending.suffix,
              )}
            </span>
          </div>
          <FieldDescription>
            Blank prefix prints plain numbers.
          </FieldDescription>
          <label
            htmlFor={`series-reset-${selectedPending.code}`}
            className="challan-series-reset"
          >
            <Checkbox
              id={`series-reset-${selectedPending.code}`}
              checked={selectedPending.resetOnFinancialYear}
              disabled={saving}
              aria-label={`Reset ${selectedPending.code} every 1 April`}
              onChange={(event) =>
                updatePending(selectedPending.code, {
                  resetOnFinancialYear: event.target.checked,
                })
              }
            />
            <span className="challan-series-reset-copy">
              <span>Reset on 1 April</span>
              <span className="challan-series-reset-hint">
                Restarts numbering at 1 each financial year.
              </span>
            </span>
          </label>
        </div>
      </section>
      <section className="challan-series-section">
        <h3 className="challan-series-section-title">Terms</h3>
        <div className="challan-series-fields">
          <Field>
            <Textarea
              id={`series-terms-${selectedPending.code}`}
              value={selectedPending.terms}
              rows={4}
              maxLength={4000}
              disabled={saving}
              aria-label={`Terms for ${selectedPending.code}`}
              onChange={(event) =>
                updatePending(selectedPending.code, {
                  terms: event.target.value,
                })
              }
            />
            <FieldDescription>{TERMS_HINT}</FieldDescription>
          </Field>
        </div>
      </section>
    </section>
  ) : null;

  const addForm = (
    <section className="challan-series-selected" aria-label="Add custom series">
      {!wide && (
        <div className="challan-series-summary">
          <div className="challan-series-summary-head">
            <h2 className="challan-series-title">Add custom series</h2>
          </div>
        </div>
      )}
      <section className="challan-series-section">
        <h3 className="challan-series-section-title">Series details</h3>
        <div className="challan-series-fields">
          <div className="grid gap-(--space-3) md:grid-cols-2">
            <Field data-invalid={Boolean(addError) || undefined}>
              <FieldLabel htmlFor={`${addPanelId}-code`} required>
                Series code
              </FieldLabel>
              <Input
                id={`${addPanelId}-code`}
                value={addDraft.code}
                maxLength={16}
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="e.g. EXP"
                className="tabular-nums"
                disabled={saving}
                aria-invalid={Boolean(addError) || undefined}
                onChange={(event) => {
                  setAddDraft((current) => ({
                    ...current,
                    code: event.target.value.toUpperCase(),
                  }));
                  setAddError(null);
                }}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${addPanelId}-label`} required>
                Name / heading
              </FieldLabel>
              <Input
                id={`${addPanelId}-label`}
                value={addDraft.label}
                maxLength={80}
                placeholder="e.g. Export challan"
                disabled={saving}
                onChange={(event) => {
                  setAddDraft((current) => ({
                    ...current,
                    label: event.target.value,
                  }));
                  setAddError(null);
                }}
              />
            </Field>
          </div>
          <div className="grid gap-(--space-3) md:grid-cols-2">
            <Field>
              <FieldLabel id={`${addPanelId}-type-label`}>Type</FieldLabel>
              <Select
                items={TYPE_OPTIONS}
                value={addDraft.challanType}
                onValueChange={(value) => {
                  if (value === "delivery" || value === "custom") {
                    setAddDraft((current) => ({
                      ...current,
                      challanType: value,
                    }));
                  }
                }}
                sheetTitle="Series type"
              >
                <SelectTrigger
                  aria-labelledby={`${addPanelId}-type-label`}
                  layout="field"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TYPE_OPTIONS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <label
              htmlFor={`${addPanelId}-reset`}
              className="challan-series-reset"
            >
              <Checkbox
                id={`${addPanelId}-reset`}
                checked={addDraft.resetOnFinancialYear}
                disabled={saving}
                onChange={(event) =>
                  setAddDraft((current) => ({
                    ...current,
                    resetOnFinancialYear: event.target.checked,
                  }))
                }
              />
              <span className="challan-series-reset-copy">
                <span>Reset on 1 April</span>
                <span className="challan-series-reset-hint">
                  Restarts numbering at 1 each financial year.
                </span>
              </span>
            </label>
          </div>
        </div>
      </section>
      <section className="challan-series-section">
        <h3 className="challan-series-section-title">Numbering</h3>
        <div className="challan-series-fields">
          <div className="draft-pair-grid">
            <Field>
              <FieldLabel htmlFor={`${addPanelId}-prefix`}>Prefix</FieldLabel>
              <Input
                id={`${addPanelId}-prefix`}
                value={addDraft.prefix}
                maxLength={MAX_SERIES_PREFIX_LENGTH}
                placeholder="e.g. KS/"
                className="tabular-nums"
                disabled={saving}
                onChange={(event) =>
                  setAddDraft((current) => ({
                    ...current,
                    prefix: event.target.value,
                  }))
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${addPanelId}-suffix`}>Suffix</FieldLabel>
              <Input
                id={`${addPanelId}-suffix`}
                value={addDraft.suffix}
                maxLength={MAX_SERIES_SUFFIX_LENGTH}
                placeholder="e.g. /26"
                className="tabular-nums"
                disabled={saving}
                onChange={(event) =>
                  setAddDraft((current) => ({
                    ...current,
                    suffix: event.target.value,
                  }))
                }
              />
            </Field>
          </div>
          <div
            className="challan-series-preview"
            role="status"
            aria-live="polite"
          >
            <span className="challan-series-preview-label">
              Next number preview
            </span>
            <span className="challan-series-preview-value tabular-nums">
              {formatOperationNumber(addDraft.prefix, 1, addDraft.suffix)}
            </span>
          </div>
          <FieldDescription>
            Blank prefix prints plain numbers.
          </FieldDescription>
        </div>
      </section>
      <section className="challan-series-section">
        <h3 className="challan-series-section-title">Terms</h3>
        <div className="challan-series-fields">
          <Field>
            <Textarea
              id={`${addPanelId}-terms`}
              value={addDraft.terms}
              rows={4}
              maxLength={4000}
              disabled={saving}
              aria-label="Terms"
              onChange={(event) =>
                setAddDraft((current) => ({
                  ...current,
                  terms: event.target.value,
                }))
              }
            />
            <FieldDescription>{TERMS_HINT}</FieldDescription>
          </Field>
        </div>
      </section>
      <div className="challan-series-add-actions">
        <Button type="button" size="sm" disabled={saving} onClick={addSeries}>
          <Plus aria-hidden />
          Add series
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={saving}
          onClick={cancelAdd}
        >
          Cancel
        </Button>
      </div>
    </section>
  );

  const seriesPicker = (
    <div className="challan-series-picker">
      <Field>
        <FieldLabel id={`${addPanelId}-series-label`}>
          Challan series
        </FieldLabel>
        <Select
          items={seriesChoices}
          value={adding ? "" : (selectedCode ?? "")}
          onValueChange={(value) => {
            setAdding(false);
            setSelectedCode(value);
          }}
          sheetTitle="Challan series"
        >
          <SelectTrigger
            aria-labelledby={`${addPanelId}-series-label`}
            layout="field"
          >
            <SelectValue placeholder="Choose a series" />
          </SelectTrigger>
          <SelectContent>
            {seriesChoices.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Button
        type="button"
        variant="outline"
        className="challan-series-add"
        disabled={saving || adding}
        aria-expanded={adding}
        aria-controls={addPanelId}
        onClick={beginAdd}
      >
        <Plus aria-hidden />
        Add custom series
      </Button>
    </div>
  );

  const loadingSkeleton = (
    <DelayedSkeleton>
      <div
        role="status"
        aria-label="Loading series…"
        className="flex flex-col gap-(--space-2-5)"
      >
        {Array.from({ length: 3 }, (_, row) => (
          <div
            key={row}
            aria-hidden
            className="flex items-start justify-between gap-(--space-3) rounded-(--radius-overlay-inner) border border-border bg-card p-(--surface-padding)"
          >
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-4 w-40 max-w-full" />
              <Skeleton className="h-3 w-56 max-w-full" />
            </div>
            <Skeleton className="size-5 rounded-(--shape-sm)" />
          </div>
        ))}
      </div>
    </DelayedSkeleton>
  );

  const actions = (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={saving}
        onClick={requestBack}
      >
        Cancel
      </Button>
      <LoadingButton
        type="button"
        loading={saving}
        disabled={
          !companyId ||
          settingsQuery.isPending ||
          rows.length === 0 ||
          !hasChanges
        }
        onClick={() => void save()}
      >
        Save changes
      </LoadingButton>
    </>
  );

  const editor = adding
    ? addForm
    : (selectedPendingForm ?? selectedExistingForm);

  const paneContent = (() => {
    if (!companyId) {
      return (
        <ScreenNotice>Pick a company to manage challan numbering.</ScreenNotice>
      );
    }
    if (settingsQuery.isError) {
      return (
        <ScreenNotice
          tone="error"
          action={
            <Button
              size="sm"
              variant="outline"
              disabled={settingsQuery.isFetching}
              onClick={() => void settingsQuery.refetch()}
            >
              Try again
            </Button>
          }
        >
          Could not load series settings. Check your connection.
        </ScreenNotice>
      );
    }
    if (settingsQuery.isPending) return loadingSkeleton;
    return editor;
  })();

  const selectedLabel = adding
    ? "Add custom series"
    : selectedPending
      ? selectedPending.label
      : selectedRow
        ? (JOB_WORK_LABEL_BY_CODE.get(selectedRow.series) ?? selectedRow.label)
        : null;

  const rail = (
    <>
      <div className="settings-nav-group">
        <p className="settings-nav-category">Challan types</p>
        <div className="settings-nav-list">
          {rows.map((row) => {
            const displayLabel =
              JOB_WORK_LABEL_BY_CODE.get(row.series) ?? row.label;
            const active = !adding && selectedRow?.series === row.series;
            return (
              <Button
                key={row.series}
                type="button"
                variant="ghost"
                className="settings-nav-item challan-series-nav-item"
                aria-current={active ? "page" : undefined}
                onClick={() => {
                  setAdding(false);
                  setSelectedCode(row.series);
                }}
              >
                <span className="challan-series-nav-copy">
                  <span className="challan-series-nav-code">{row.series}</span>
                  <span className="challan-series-nav-label">
                    {displayLabel}
                  </span>
                </span>
                {row.isCustom && <Badge variant="secondary">Custom</Badge>}
              </Button>
            );
          })}
          {pendingSeries.map((draft) => {
            const active = !adding && selectedPending?.code === draft.code;
            return (
              <Button
                key={draft.code}
                type="button"
                variant="ghost"
                className="settings-nav-item challan-series-nav-item"
                aria-current={active ? "page" : undefined}
                onClick={() => {
                  setAdding(false);
                  setSelectedCode(draft.code);
                }}
              >
                <span className="challan-series-nav-copy">
                  <span className="challan-series-nav-code">{draft.code}</span>
                  <span className="challan-series-nav-label">
                    {draft.label}
                  </span>
                </span>
                <Badge variant="secondary">New</Badge>
              </Button>
            );
          })}
        </div>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="challan-series-add"
        disabled={saving || adding}
        aria-expanded={adding}
        aria-controls={addPanelId}
        onClick={beginAdd}
      >
        <Plus aria-hidden />
        Add custom series
      </Button>
    </>
  );

  if (wide) {
    return (
      <Dialog
        open
        onOpenChange={(next) => {
          if (!next) requestBack();
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="settings-dialog challan-series-dialog"
          data-work-page="challan-series"
          aria-describedby={descriptionId}
          initialFocus={() => titleRef.current ?? dialogTitleRef.current}
          finalFocus={restoreFocus}
        >
          <header className="settings-dialog-header">
            <DialogTitle
              ref={dialogTitleRef}
              className={
                selectedLabel
                  ? "settings-dialog-title"
                  : "settings-dialog-title challan-series-dialog-title"
              }
            >
              Challan series
            </DialogTitle>
            {selectedLabel && (
              <>
                <span className="settings-dialog-separator" aria-hidden="true">
                  /
                </span>
                <h1
                  ref={titleRef}
                  tabIndex={-1}
                  className="settings-dialog-section-title"
                >
                  {selectedLabel}
                </h1>
              </>
            )}
            <DialogClose
              render={
                <CloseButton
                  label="Close challan series"
                  className="settings-dialog-close"
                />
              }
            />
          </header>
          <div className="settings-dialog-body">
            <nav
              className="settings-dialog-navigation challan-series-navigation"
              aria-label="Challan series"
            >
              {rail}
            </nav>
            <div className="settings-dialog-main challan-series-main">
              <section
                className="settings-dialog-pane challan-series-pane"
                id={addPanelId}
                aria-label="Selected series"
              >
                <p id={descriptionId} className="challan-series-intro">
                  {description}
                </p>
                {paneContent}
              </section>
              <footer className="challan-series-footer">{actions}</footer>
            </div>
          </div>
          {dialog}
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <WorkPage
      id="challan-series"
      width="compact"
      title="Challan series"
      description={description}
      onBack={requestBack}
      backDisabled={saving}
      actions={actions}
    >
      {dialog}
      {!companyId ? (
        <ScreenNotice>Pick a company to manage challan numbering.</ScreenNotice>
      ) : settingsQuery.isError ? (
        <ScreenNotice
          tone="error"
          action={
            <Button
              size="sm"
              variant="outline"
              disabled={settingsQuery.isFetching}
              onClick={() => void settingsQuery.refetch()}
            >
              Try again
            </Button>
          }
        >
          Could not load series settings. Check your connection.
        </ScreenNotice>
      ) : settingsQuery.isPending ? (
        loadingSkeleton
      ) : (
        <div className="challan-series-phone" id={addPanelId}>
          {!adding && seriesPicker}
          {editor}
        </div>
      )}
    </WorkPage>
  );
}
