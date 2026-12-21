import { useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Plus } from "lucide-react";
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
} from "@kataria-syntex/shared/packing-challan-core";
import { financialYearDisplay } from "@kataria-syntex/shared/print-format";
import { invalidateOperations } from "@/lib/operation-queries";
import { registerAccountKey } from "@/lib/query";
import { LoadingButton } from "./loading-button";
import { Skeleton } from "./motion";
import { factContent } from "./register-chrome";
import { ScreenNotice } from "./screen-notice";
import { toast } from "./toast";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { todayIso } from "./ui/date-field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { SheetTopBar } from "./ui/sheet-top-bar";
import { Textarea } from "./ui/textarea";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";

/** The job-work series offered beside the challan series even before the
 *  server has issued them, so their annual reset is configurable too. */
const JOB_WORK_SERIES_ROWS = [
  { series: JOB_WORK_SERIES.send, label: JOB_WORK_SERIES_LABELS.send },
  { series: JOB_WORK_SERIES.receive, label: JOB_WORK_SERIES_LABELS.receive },
] as const;
const JOB_WORK_SERIES_CODES: readonly string[] = JOB_WORK_SERIES_ROWS.map(
  (row) => row.series,
);
const JOB_WORK_LABEL_BY_CODE: ReadonlyMap<string, string> = new Map(
  JOB_WORK_SERIES_ROWS.map((row) => [row.series, row.label]),
);

/** Built-in series codes that cannot be reused for a custom numbering. */
const RESERVED_SERIES_CODES: ReadonlySet<string> = new Set([
  CHALLAN_SERIES.delivery,
  CHALLAN_SERIES.custom,
  JOB_WORK_SERIES.send,
  JOB_WORK_SERIES.receive,
  "BOX",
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
 * A dialog meta line joins its facts with the register-card clipped-dot
 * pattern: every fact carries its separator dot in a fixed-width box at its
 * inline start, the row shifts left by that width and the clip hides the dot
 * hanging at the start of every line, so a wrapped line begins with a word,
 * never a dot. Unlike a register card the dialog meta keeps every line
 * visible, so it carries no two-line clamp, and no fact takes the nowrap
 * shortcut: the meta column beside the row actions is narrow, and a nowrap
 * fact wider than it would clip away text.
 */
function SeriesMetaFacts({ facts }: { facts: readonly string[] }) {
  return (
    <p className="challan-series-meta mt-0.5 text-(length:--text-meta) text-muted-foreground">
      <span className="receipt-facts-row">
        {facts.map((fact, index) => (
          <span key={index} className="receipt-fact">
            <span aria-hidden className="receipt-fact-dot">
              {"·"}
            </span>
            <span>{factContent(fact)}</span>
          </span>
        ))}
      </span>
    </p>
  );
}

/**
 * Per-company challan series settings: custom numbering series with their own
 * labels, 1 April financial-year resets and printed terms per series.
 */
export function ChallanSeriesDialog({
  companyId,
  onClose,
}: {
  companyId: string;
  onClose: () => void;
}) {
  const phone = useFormFactor();
  const titleRef = useRef<HTMLHeadingElement>(null);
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
  const [expandedTerms, setExpandedTerms] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [pendingSeries, setPendingSeries] = useState<NewSeriesDraft[]>([]);
  const [showAddPanel, setShowAddPanel] = useState(false);
  const [addDraft, setAddDraft] = useState<NewSeriesDraft>(EMPTY_DRAFT);
  const [addError, setAddError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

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

  const resetValue = (series: string, current: boolean) =>
    series in resetOverrides ? resetOverrides[series] : current;
  const termsValue = (series: string, current: string) =>
    series in termsOverrides ? termsOverrides[series] : current;
  const prefixValue = (series: string, current: string) =>
    series in prefixOverrides ? prefixOverrides[series] : current;
  const suffixValue = (series: string, current: string) =>
    series in suffixOverrides ? suffixOverrides[series] : current;

  const toggleTerms = (series: string) =>
    setExpandedTerms((current) => {
      const next = new Set(current);
      if (next.has(series)) next.delete(series);
      else next.add(series);
      return next;
    });

  const existingCodes = useMemo(
    () =>
      new Set([
        ...rows.map((row) => row.series),
        ...pendingSeries.map((draft) => draft.code),
      ]),
    [rows, pendingSeries],
  );

  const addSeries = () => {
    const code = addDraft.code.trim().toUpperCase();
    if (!SERIES_CODE_PATTERN.test(code)) {
      setAddError("Use 1 to 16 uppercase letters, digits, slash or hyphen.");
      return;
    }
    if (RESERVED_SERIES_CODES.has(code)) {
      setAddError("This series code is reserved. Choose a custom code.");
      return;
    }
    if (existingCodes.has(code)) {
      setAddError("This series code is already in the list.");
      return;
    }
    if (!addDraft.label.trim()) {
      setAddError("Enter a name or heading for this series.");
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
    setAddDraft(EMPTY_DRAFT);
    setAddError(null);
    setShowAddPanel(false);
  };

  const removePending = (code: string) =>
    setPendingSeries((current) =>
      current.filter((draft) => draft.code !== code),
    );

  const hasChanges =
    Object.keys(resetOverrides).length > 0 ||
    Object.keys(termsOverrides).length > 0 ||
    Object.keys(prefixOverrides).length > 0 ||
    Object.keys(suffixOverrides).length > 0 ||
    pendingSeries.length > 0;

  const save = async () => {
    if (saving || !rows.length) return;
    // Send only series staff actually changed, so saving one toggle never
    // overwrites a concurrent edit to another series. Built-in series keep
    // their own type and label; a custom series sends its existing label and
    // type back so a terms-only edit never wipes them.
    const changed = rows
      .filter((row) => {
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
      })
      .map((row) => {
        const originalPrefix = row.prefix ?? row.series;
        const prefix = prefixValue(row.series, originalPrefix);
        return {
          series: row.series,
          resetOnFinancialYear: resetValue(
            row.series,
            row.resetOnFinancialYear,
          ),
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
      onClose();
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      await saveChallanSeriesSettings({
        companyId,
        settings: payload,
      });
      await invalidateOperations(companyId);
      toast.success("Series settings saved");
      onClose();
    } catch (error) {
      setSaveError(
        friendlyError(error, "Could not save challan series settings."),
      );
    } finally {
      setSaving(false);
    }
  };

  const description =
    "Continuous numbering is the default; financial year is always stored and printed beside every challan number.";

  const addPanelId = useId();

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !saving) onClose();
      }}
    >
      <DialogContent
        presentation="form"
        className="ui-compact-dialog"
        style={phone ? undefined : { overflowY: "hidden" }}
        showCloseButton={!phone}
        initialFocus={phone ? titleRef : undefined}
      >
        {phone ? (
          <SheetTopBar
            titleRef={titleRef}
            title="Series settings"
            hint={rows[0]?.financialYear}
            back={{ label: "Cancel", onClick: onClose, disabled: saving }}
            action={{
              label: "Save settings",
              onClick: () => void save(),
              loading: saving,
              disabled:
                settingsQuery.isPending || rows.length === 0 || !hasChanges,
            }}
          />
        ) : (
          <DialogHeader>
            <DialogTitle>Series settings</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
        )}
        {phone && (
          <p className="text-(length:--text-body) text-muted-foreground">
            {description}
          </p>
        )}
        <div
          data-slot={phone ? undefined : "dialog-body"}
          className={phone ? "contents" : "ui-dialog-body flex-1"}
        >
          {settingsQuery.isError && (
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
          )}
          {saveError && <ScreenNotice tone="error">{saveError}</ScreenNotice>}
          {settingsQuery.isPending ? (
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
          ) : (
            <div className="flex flex-col gap-(--space-2-5)">
              {rows.map((row) => {
                const checked = resetValue(
                  row.series,
                  row.resetOnFinancialYear,
                );
                const terms = termsValue(row.series, row.terms);
                const termsOpen =
                  expandedTerms.has(row.series) || terms.trim().length > 0;
                const isJobWork = JOB_WORK_SERIES_CODES.includes(row.series);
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
                  <div
                    key={row.series}
                    className="rounded-(--radius-overlay-inner) border border-border bg-card p-(--surface-padding)"
                  >
                    <div className="challan-series-head flex items-start justify-between gap-(--space-3)">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {isJobWork ? (
                            <span className="text-(length:--text-body) font-semibold text-foreground">
                              {displayLabel} ({row.series})
                            </span>
                          ) : (
                            <>
                              <span className="text-(length:--text-body) font-semibold text-foreground tabular-nums">
                                {row.series}
                              </span>
                              <span className="text-(length:--text-body) text-foreground">
                                {displayLabel}
                              </span>
                            </>
                          )}
                          {row.isCustom && (
                            <Badge variant="secondary">Custom</Badge>
                          )}
                        </div>
                        <SeriesMetaFacts
                          facts={
                            checked
                              ? [
                                  `Resets to 1 on 1 April (${financialYearDisplay(row.financialYear)})`,
                                ]
                              : [
                                  "Continuous numbering",
                                  `Next: ${row.nextNumber} (${financialYearDisplay(row.financialYear)})`,
                                ]
                          }
                        />
                      </div>
                      <div className="challan-series-actions flex shrink-0 items-center gap-(--space-3)">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-expanded={termsOpen}
                          onClick={() => toggleTerms(row.series)}
                        >
                          {termsOpen ? "Hide terms" : "Terms"}
                          <ChevronDown
                            aria-hidden
                            className="ui-trigger-chevron"
                          />
                        </Button>
                        {/* A bare checkbox hides its purpose from sighted
                          users; the visible label names it while the
                          aria-label keeps the full sentence for screen
                          readers. */}
                        <label
                          htmlFor={`series-reset-${row.series}`}
                          className="flex cursor-pointer items-center gap-(--space-2)"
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
                          <span className="whitespace-nowrap text-(length:--text-meta) text-muted-foreground">
                            1 Apr reset
                          </span>
                        </label>
                      </div>
                    </div>
                    <div className="mt-(--space-2) grid gap-(--space-1)">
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
                      <p className="text-(length:--text-meta) text-muted-foreground">
                        Preview:{" "}
                        <span className="tabular-nums text-foreground">
                          {preview}
                        </span>
                      </p>
                      <FieldDescription>
                        Blank prefix prints plain numbers.
                      </FieldDescription>
                    </div>
                    {termsOpen && (
                      <div className="mt-(--space-2) grid gap-(--space-1)">
                        <Textarea
                          value={terms}
                          rows={3}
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
                      </div>
                    )}
                  </div>
                );
              })}

              {pendingSeries.map((draft) => (
                <div
                  key={draft.code}
                  className="rounded-(--radius-overlay-inner) border border-border bg-card p-(--surface-padding)"
                >
                  <div className="flex items-start justify-between gap-(--space-3)">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-(length:--text-body) font-semibold text-foreground tabular-nums">
                          {draft.code}
                        </span>
                        <span className="text-(length:--text-body) text-foreground">
                          {draft.label}
                        </span>
                        <Badge variant="secondary">New</Badge>
                        <Badge variant="outline">
                          {CHALLAN_SERIES_LABELS[draft.challanType]}
                        </Badge>
                      </div>
                      <SeriesMetaFacts
                        facts={[
                          draft.resetOnFinancialYear
                            ? "Resets to 1 on 1 April"
                            : "Continuous numbering",
                          `Preview: ${formatOperationNumber(draft.prefix, 1, draft.suffix)}`,
                          ...(draft.terms.trim() ? ["Own terms"] : []),
                        ]}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={saving}
                      onClick={() => removePending(draft.code)}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              ))}

              {showAddPanel ? (
                <div
                  id={addPanelId}
                  className="rounded-(--radius-overlay-inner) border border-border bg-card p-(--surface-padding)"
                >
                  <div className="grid gap-(--space-3)">
                    <div className="grid gap-(--space-3) sm:grid-cols-2">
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
                    <div className="grid gap-(--space-3) sm:grid-cols-2">
                      <Field>
                        <FieldLabel id={`${addPanelId}-type-label`}>
                          Type
                        </FieldLabel>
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
                      <div className="flex items-end">
                        <label
                          htmlFor={`${addPanelId}-reset`}
                          className="flex cursor-pointer items-center gap-(--space-2)"
                        >
                          <Checkbox
                            id={`${addPanelId}-reset`}
                            checked={addDraft.resetOnFinancialYear}
                            onChange={(event) =>
                              setAddDraft((current) => ({
                                ...current,
                                resetOnFinancialYear: event.target.checked,
                              }))
                            }
                          />
                          <span className="text-(length:--text-body)">
                            Reset on 1 April
                          </span>
                        </label>
                      </div>
                    </div>
                    <div className="grid gap-(--space-1)">
                      <div className="draft-pair-grid">
                        <Field>
                          <FieldLabel htmlFor={`${addPanelId}-prefix`}>
                            Prefix
                          </FieldLabel>
                          <Input
                            id={`${addPanelId}-prefix`}
                            value={addDraft.prefix}
                            maxLength={MAX_SERIES_PREFIX_LENGTH}
                            placeholder="e.g. KS/"
                            className="tabular-nums"
                            onChange={(event) =>
                              setAddDraft((current) => ({
                                ...current,
                                prefix: event.target.value,
                              }))
                            }
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor={`${addPanelId}-suffix`}>
                            Suffix
                          </FieldLabel>
                          <Input
                            id={`${addPanelId}-suffix`}
                            value={addDraft.suffix}
                            maxLength={MAX_SERIES_SUFFIX_LENGTH}
                            placeholder="e.g. /26"
                            className="tabular-nums"
                            onChange={(event) =>
                              setAddDraft((current) => ({
                                ...current,
                                suffix: event.target.value,
                              }))
                            }
                          />
                        </Field>
                      </div>
                      <p className="text-(length:--text-meta) text-muted-foreground">
                        Preview:{" "}
                        <span className="tabular-nums text-foreground">
                          {formatOperationNumber(
                            addDraft.prefix,
                            1,
                            addDraft.suffix,
                          )}
                        </span>
                      </p>
                      <FieldDescription>
                        Blank prefix prints plain numbers.
                      </FieldDescription>
                    </div>
                    <Field>
                      <FieldLabel htmlFor={`${addPanelId}-terms`}>
                        Terms
                      </FieldLabel>
                      <Textarea
                        id={`${addPanelId}-terms`}
                        value={addDraft.terms}
                        rows={3}
                        maxLength={4000}
                        onChange={(event) =>
                          setAddDraft((current) => ({
                            ...current,
                            terms: event.target.value,
                          }))
                        }
                      />
                      <FieldDescription>{TERMS_HINT}</FieldDescription>
                    </Field>
                    {addError && <FieldError>{addError}</FieldError>}
                    <div className="flex flex-wrap gap-(--space-2)">
                      <Button type="button" size="sm" onClick={addSeries}>
                        <Plus aria-hidden />
                        Add series
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setShowAddPanel(false);
                          setAddDraft(EMPTY_DRAFT);
                          setAddError(null);
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="self-start"
                  disabled={saving}
                  aria-expanded={showAddPanel}
                  aria-controls={addPanelId}
                  onClick={() => setShowAddPanel(true)}
                >
                  <Plus aria-hidden />
                  Add custom series
                </Button>
              )}
            </div>
          )}
        </div>
        {!phone && (
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
            <LoadingButton
              loading={saving}
              disabled={
                settingsQuery.isPending || rows.length === 0 || !hasChanges
              }
              onClick={() => void save()}
            >
              Save settings
            </LoadingButton>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
