import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useScrollEdgeFadeRef } from "@/ui/lib/scroll-edge-fades";
import {
  Building2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileQuestionMark,
  Info,
  Printer,
  Scale,
  Users,
} from "lucide-react";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import {
  currentYearMonth,
  dyerWeightDifferenceKg,
  isYearMonth,
} from "@kataria-syntex/shared/worker-reconciliation-core";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import { roundJobKg } from "@kataria-syntex/shared/job-work-core";
import {
  workerMonthlyStatementCsv,
  type DyerQualityFigure,
  type StatementQualityRow,
  type StatementReturnRow,
  type StatementWorkerSummary,
  type WorkerMonthlyStatement,
  type WorkerMonthlySettlementAction,
  type WorkerMonthlySettlementRecord,
} from "@kataria-syntex/shared/worker-reconciliation";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { fmtDateTime } from "@kataria-syntex/app-core/format-date";
import { randomId } from "@kataria-syntex/app-core/id";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError, toastSuccess } from "@kataria-syntex/app-core/toast";
import {
  WorkerSettlementSaveController,
  type WorkerSettlementSaveState,
} from "@kataria-syntex/app-core/worker-settlement-save";
import { saveDyerStatementComparison } from "@/lib/business-api";
import { printJobReconciliation } from "@/lib/job-reconciliation-html";
import { workerReconciliationQuery } from "@/lib/job-sends-queries";
import { masterListQuery } from "@/lib/masters-api";
import {
  appQueryClient,
  registerAccountKey,
  registerScopeKey,
} from "@/lib/query";
import { readWorkerActionContext } from "@/lib/worker-save-context";
import { useMasters } from "@/store/masters";
import { DisclosureRow } from "@/ui/components/disclosure-row";
import { KgValue, MutedValue } from "@/ui/components/detail-values";
import { JobWorkTabs } from "@/ui/components/job-work-tabs";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";
import { LoadingButton } from "@/ui/components/loading-button";
import { MetricStrip } from "@/ui/components/metric-strip";
import { MoreMenu } from "@/ui/components/more-menu";
import { Skeleton } from "@/ui/components/motion";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import {
  CountPill,
  REGISTER_ACTION,
  RegisterBar,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
  RegisterTable,
} from "@/ui/components/register-card";
import {
  RegisterRevealEnd,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  TABLE_ROW_ESTIMATE,
  useRegisterWindow,
} from "@/ui/components/register-controls";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { UnitSuffixInput } from "@/ui/components/suffix-input";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/ui/components/ui/field";
import { Input } from "@/ui/components/ui/input";
import { MonthField } from "@/ui/components/ui/month-field";
import { PickerField, type PickerOption } from "@/ui/components/ui/picker";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { Textarea } from "@/ui/components/ui/textarea";
import { WorkLayerSkeleton } from "@/ui/components/work-layer-skeleton";
import { WorkPage } from "@/ui/components/work-page";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useLoadingDelay } from "@/ui/hooks/use-loading-delay";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import {
  WORK_LAYER_PARAM,
  createWorkLayers,
  isWorkLayerId,
  useWorkLayerMemory,
  useWorkLayers,
} from "@/ui/lib/work-layers";
import "@/ui/styles/job-work.css";

/** Show up to four quick-pick worker chips; longer lists also show the picker. */
const QUICK_WORKER_LIMIT = 4;

/** Plain-English quality check states, matching the Receives register. */
const QC_LABEL: Record<StatementReturnRow["qcStatus"], string> = {
  good: "QC passed",
  failed: "QC failed, kept separate",
  unchecked: "QC not recorded",
};

const SETTLEMENT_KIND = {
  shortage: {
    label: "Goods shortage",
    effect: "Writes off yarn lost at the worker.",
    workPageId: "job-reconciliation-settle-shortage",
    formId: "job-reconciliation-settle-shortage-form",
    title: "Monthly shortage settlement",
    savedToast: "Monthly shortage settlement saved.",
    notesPlaceholder: "e.g. Monthly shortage voucher for November",
  },
  surplus: {
    label: "Surplus gain",
    effect: "Adjusts extra yarn or gain the worker returned.",
    workPageId: "job-reconciliation-settle-surplus",
    formId: "job-reconciliation-settle-surplus-form",
    title: "Monthly surplus settlement",
    savedToast: "Monthly surplus settlement saved.",
    notesPlaceholder: "e.g. Monthly surplus gain adjustment",
  },
} as const;

type SettlementKind = keyof typeof SETTLEMENT_KIND;

const SETTLEMENT_KINDS: readonly SettlementKind[] = ["shortage", "surplus"];

const LEDGER_FILTERS = [
  { value: "all", label: "All" },
  { value: "sends", label: "Sent to worker" },
  { value: "returns", label: "Returned by worker" },
] as const;

type LedgerFilter = (typeof LEDGER_FILTERS)[number]["value"];

/** The worker's monthly totals, each compared with our own figure. */
const WORKER_TOTAL_FIELDS = [
  {
    id: "dyer-opening-kg",
    key: "dyerOpeningKg",
    total: "openingKg",
    diff: "openingKg",
    label: "Opening balance",
    signed: true,
  },
  {
    id: "dyer-out-kg",
    key: "dyerOutKg",
    total: "outKg",
    diff: "outKg",
    label: "Received by worker",
    signed: false,
  },
  {
    id: "dyer-returned-kg",
    key: "dyerReturnedKg",
    total: "returnedKg",
    diff: "returnedKg",
    label: "Returned to us",
    signed: false,
  },
  {
    id: "dyer-gain-kg",
    key: "dyerGainKg",
    total: "gainKg",
    diff: "gainKg",
    label: "Gain yarn",
    signed: false,
  },
  {
    id: "dyer-shortage-kg",
    key: "dyerShortageKg",
    total: "shortageSettledKg",
    diff: "shortageKg",
    label: "Shortage claimed",
    signed: false,
  },
  {
    id: "dyer-closing-kg",
    key: "dyerClosingKg",
    total: "closingKg",
    diff: "closingKg",
    label: "Closing balance",
    signed: true,
  },
] as const;

type WorkerTotalField = (typeof WORKER_TOTAL_FIELDS)[number];

type StatementLayer =
  | { kind: "settle"; quality?: string }
  | { kind: "reverse"; id: string }
  | { kind: "dyer" };

/** Settling, reversing and entering worker figures open on URL work layers. */
const statementLayers = createWorkLayers<StatementLayer>(
  (part) => {
    if (part === "dyer") return { kind: "dyer" };
    if (part === "settle") return { kind: "settle" };
    if (part.startsWith("settle:")) {
      try {
        const quality = decodeURIComponent(part.slice("settle:".length)).trim();
        return quality.length > 0 && quality.length <= 60
          ? { kind: "settle", quality }
          : null;
      } catch {
        return null;
      }
    }
    const reverse = /^reverse:(.+)$/.exec(part);
    return reverse && isWorkLayerId(reverse[1])
      ? { kind: "reverse", id: reverse[1] }
      : null;
  },
  (layer) => {
    if (layer.kind === "dyer") return "dyer";
    if (layer.kind === "reverse") return `reverse:${layer.id}`;
    return layer.quality
      ? `settle:${encodeURIComponent(layer.quality)}`
      : "settle";
  },
);

function signedFigure(value: number): string {
  if (value === 0) return fmtKg(0);
  return `${value > 0 ? "+" : ""}${fmtKg(value)}`;
}

function signedKgText(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "-";
  return `${signedFigure(value)} kg`;
}

function kgText(value: number): string {
  return `${fmtKg(value)} kg`;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function priorUnweighedNote(count: number): string {
  return `Includes ${plural(count, "earlier unweighed return", "earlier unweighed returns")} from prior months`;
}

/** Gain yarn always has a figure, so a zero prints as 0 in both the body rows
 * and the total row. */
function gainFigure(
  row: Pick<StatementQualityRow, "gainKg">,
  unit = "",
): string {
  return `${fmtKg(row.gainKg)}${unit}`;
}

function settlementFigure(
  row: Pick<StatementQualityRow, "shortageSettledKg" | "surplusSettledKg">,
  unit = "",
): string {
  const parts: string[] = [];
  if (row.shortageSettledKg > 0)
    parts.push(`${fmtKg(row.shortageSettledKg)}${unit}`);
  if (row.surplusSettledKg > 0)
    parts.push(`+${fmtKg(row.surplusSettledKg)}${unit} surplus`);
  return parts.length > 0 ? parts.join(" · ") : `${fmtKg(0)}${unit}`;
}

function ourFigureText(
  field: WorkerTotalField,
  statement: WorkerMonthlyStatement,
) {
  const value = statement.totals[field.total];
  return field.signed ? signedKgText(value) : kgText(value);
}

function shiftYearMonth(month: string, delta: number): string | null {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return null;
  const index = Number(match[1]) * 12 + Number(match[2]) - 1 + delta;
  const next = `${String(Math.floor(index / 12)).padStart(4, "0")}-${String(
    (index % 12) + 1,
  ).padStart(2, "0")}`;
  return isYearMonth(next) ? next : null;
}

function parseOptionalSignedKg(
  raw: string,
  allowNegative: boolean,
): { ok: true; value: number | null } | { ok: false; error: string } {
  const cleaned = raw.trim();
  if (!cleaned) return { ok: true, value: null };
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return { ok: false, error: "Enter a number." };
  if (!allowNegative && parsed < 0)
    return { ok: false, error: "Cannot be negative." };
  const rounded = roundJobKg(parsed);
  if (Math.abs(parsed - rounded) > 1e-9)
    return { ok: false, error: "Use up to 3 decimal places." };
  return { ok: true, value: rounded };
}

function defaultSettlementKgForRow(row: StatementQualityRow | undefined): {
  kind: SettlementKind;
  kg: string;
} {
  if (!row) return { kind: "shortage", kg: "" };
  if (row.closingKg < 0) {
    return {
      kind: "surplus",
      kg: String(roundJobKg(Math.abs(row.closingKg))),
    };
  }
  return {
    kind: "shortage",
    kg: row.closingKg > 0 ? String(roundJobKg(row.closingKg)) : "",
  };
}

/** Pick up to four quick worker chips: recently used and non-zero balances first. */
function selectQuickWorkers(
  workers: readonly StatementWorkerSummary[],
  activeWorkerId: string | null,
  recentWorkerIds: readonly string[],
): StatementWorkerSummary[] {
  if (workers.length <= QUICK_WORKER_LIMIT) return [...workers];
  const byId = new Map(workers.map((worker) => [worker.workerId, worker]));
  const picked: StatementWorkerSummary[] = [];
  const seen = new Set<string>();
  const add = (worker: StatementWorkerSummary | undefined) => {
    if (
      !worker ||
      seen.has(worker.workerId) ||
      picked.length >= QUICK_WORKER_LIMIT
    )
      return;
    seen.add(worker.workerId);
    picked.push(worker);
  };

  for (const id of recentWorkerIds) add(byId.get(id));
  if (activeWorkerId) add(byId.get(activeWorkerId));
  for (const worker of workers) {
    if (worker.closingKg !== 0) add(worker);
  }
  for (const worker of workers) add(worker);
  return picked;
}

type QualityFigureDraft = {
  dyerOutKg: string;
  dyerReturnedKg: string;
  dyerGainKg: string;
  dyerClosingKg: string;
};

const EMPTY_QUALITY_FIGURES: QualityFigureDraft = {
  dyerOutKg: "",
  dyerReturnedKg: "",
  dyerGainKg: "",
  dyerClosingKg: "",
};

/** Per-quality worker figures; ids use the row index so any quality name is safe. */
const QUALITY_FIELDS = [
  { key: "dyerOutKg", prefix: "q-out", label: "Received by worker" },
  { key: "dyerReturnedKg", prefix: "q-ret", label: "Returned to us" },
  { key: "dyerGainKg", prefix: "q-gain", label: "Gain yarn" },
  { key: "dyerClosingKg", prefix: "q-close", label: "Closing" },
] as const;

type WorkerFiguresDraft = {
  dyerReportNo: string;
  dyerInvoiceNos: string;
  dyerOpeningKg: string;
  dyerOutKg: string;
  dyerReturnedKg: string;
  dyerOilKg: string;
  dyerGainKg: string;
  dyerShortageKg: string;
  dyerClosingKg: string;
  notes: string;
  qualityFigures: Record<string, QualityFigureDraft>;
};

function draftFromComparison(
  statement: WorkerMonthlyStatement,
): WorkerFiguresDraft {
  const cmp = statement.dyerComparison;
  const qualityFigures: WorkerFiguresDraft["qualityFigures"] = {};
  for (const row of statement.qualities) {
    const saved = cmp.qualityFigures.find(
      (item) => item.quality === row.quality,
    );
    qualityFigures[row.quality] = {
      dyerOutKg: saved?.dyerOutKg != null ? String(saved.dyerOutKg) : "",
      dyerReturnedKg:
        saved?.dyerReturnedKg != null ? String(saved.dyerReturnedKg) : "",
      dyerGainKg: saved?.dyerGainKg != null ? String(saved.dyerGainKg) : "",
      dyerClosingKg:
        saved?.dyerClosingKg != null ? String(saved.dyerClosingKg) : "",
    };
  }
  return {
    dyerReportNo: cmp.dyerReportNo ?? "",
    dyerInvoiceNos: cmp.dyerInvoiceNos ?? "",
    dyerOpeningKg: cmp.dyerOpeningKg != null ? String(cmp.dyerOpeningKg) : "",
    dyerOutKg: cmp.dyerOutKg != null ? String(cmp.dyerOutKg) : "",
    dyerReturnedKg:
      cmp.dyerReturnedKg != null ? String(cmp.dyerReturnedKg) : "",
    dyerOilKg: cmp.dyerOilKg != null ? String(cmp.dyerOilKg) : "",
    dyerGainKg: cmp.dyerGainKg != null ? String(cmp.dyerGainKg) : "",
    dyerShortageKg:
      cmp.dyerShortageKg != null ? String(cmp.dyerShortageKg) : "",
    dyerClosingKg: cmp.dyerClosingKg != null ? String(cmp.dyerClosingKg) : "",
    notes: cmp.notes ?? "",
    qualityFigures,
  };
}

/** Six monthly reconciliation facts in one strip, leading with Closing. */
function summaryMetrics(statement: WorkerMonthlyStatement | null) {
  const totals = statement?.totals;
  return [
    {
      label: "Closing",
      value: totals ? signedFigure(totals.closingKg) : undefined,
      unit: "kg",
      detail: totals
        ? totals.closingKg > 0
          ? "Still with worker"
          : totals.closingKg < 0
            ? "Over-returned"
            : "Balanced"
        : undefined,
    },
    {
      label: "Out",
      value: totals ? fmtKg(totals.outKg) : undefined,
      unit: "kg",
      detail: totals
        ? plural(totals.sendCount, "challan", "challans")
        : undefined,
    },
    {
      label: "Returned",
      value: totals ? fmtKg(totals.returnedKg) : undefined,
      unit: "kg",
      detail: totals
        ? totals.unweighedReturnCount > 0
          ? `${plural(totals.returnCount, "portion", "portions")} · ${totals.unweighedReturnCount} unweighed`
          : plural(totals.returnCount, "portion", "portions")
        : undefined,
    },
    {
      label: "Opening",
      value: totals ? signedFigure(totals.openingKg) : undefined,
      unit: "kg",
      detail:
        totals && totals.priorUnweighedReturnCount > 0
          ? priorUnweighedNote(totals.priorUnweighedReturnCount)
          : undefined,
    },
    {
      label: "Gain yarn",
      value: totals ? fmtKg(totals.gainKg) : undefined,
      unit: "kg",
    },
    {
      label: "Shortage settled",
      value: totals ? fmtKg(totals.shortageSettledKg) : undefined,
      unit: "kg",
      detail:
        totals && totals.surplusSettledKg > 0
          ? `Surplus settled: ${kgText(totals.surplusSettledKg)}`
          : undefined,
    },
  ];
}

/** A typed paper figure from a worker report or voucher, entered in kg. */
function KgField({
  id,
  label,
  value,
  onChange,
  description,
  error,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  description?: string;
  error?: string;
}) {
  const describedBy =
    [description ? `${id}-description` : "", error ? `${id}-error` : ""]
      .filter(Boolean)
      .join(" ") || undefined;
  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <UnitSuffixInput
        id={id}
        suffix="kg"
        value={value}
        onChange={onChange}
        placeholder="0.000"
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
      />
      {description && (
        <FieldDescription id={`${id}-description`}>
          {description}
        </FieldDescription>
      )}
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </Field>
  );
}

/** The phone balance card's fact labels in the loaded card's own order
 *  (QualityCardFacts), so the loading card holds the real names and only
 *  the fetched figures wait. */
const QUALITY_FACT_LABELS = [
  "Opening",
  "Out",
  "Returned",
  "Gain yarn",
  "Shortage / surplus",
  "Worker closing",
] as const;

/**
 * The statement's loading shape: the same section bar and card the loaded
 * statement opens with, waiting in the quality table's column count on wide
 * layouts or one balance card's facts on phone, so the swap never changes
 * the page's geometry.
 */
function StatementLoading({
  phone,
  canSettle,
}: {
  phone: boolean;
  canSettle: boolean;
}) {
  return (
    <>
      <MetricStrip
        className="register-summary job-reconciliation-summary"
        label="Monthly summary"
        metrics={summaryMetrics(null)}
      />
      <section className="register-section" aria-busy="true">
        {/* The section's own heading is constant copy, so it rides the
         * loading state for real instead of a bar standing in for it. */}
        <RegisterBar
          title={
            <h2 id="job-reconciliation-quality-heading">Quality balance</h2>
          }
        />
        {/* The statement's weights note is constant copy, so the note
            itself rides the loading state: it wraps to the exact lines the
            loaded one does on every viewport, keeping the quality card in
            its place until the statement replaces it. */}
        <div className="register-note" aria-hidden>
          <Info aria-hidden />
          <p>
            Weights only, no prices. Closing tracks opening stock plus yarn sent
            and gain, minus returns and settlements.
          </p>
        </div>
        <RegisterCard>
          <div
            role="status"
            aria-label="Loading reconciliation…"
            className="register-loading"
          >
            <span className="sr-only">Loading reconciliation…</span>
            {phone ? (
              <ul className="receipt-cards" aria-hidden>
                {[0, 1].map((card) => (
                  <li key={card} className="receipt-card">
                    <RegisterCardHeader
                      quantity={
                        <>
                          <Skeleton className="ml-auto h-[1lh] w-20 max-w-full" />
                          <Skeleton className="receipt-weight-stock h-[1lh] w-28 max-w-full" />
                        </>
                      }
                    >
                      <Skeleton className="receipt-title h-[1lh] w-32 max-w-full" />
                    </RegisterCardHeader>
                    <dl className="job-facts job-reconciliation-card-facts">
                      {QUALITY_FACT_LABELS.map((label) => (
                        <div key={label}>
                          <dt>{label}</dt>
                          <dd>
                            <Skeleton className="h-[1lh] w-20 max-w-full" />
                          </dd>
                        </div>
                      ))}
                    </dl>
                    {canSettle && (
                      <RegisterCardActions>
                        <Skeleton
                          shape="pill"
                          className="h-(--touch-min) w-24"
                        />
                      </RegisterCardActions>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="register-table-scroll" aria-hidden>
                <table className="data-table job-table job-reconciliation-table">
                  <thead>
                    <tr>
                      <th scope="col">Quality</th>
                      <th scope="col" className="numeric">
                        Opening kg
                      </th>
                      <th scope="col" className="numeric">
                        Out kg
                      </th>
                      <th scope="col" className="numeric">
                        Returned kg
                      </th>
                      <th scope="col" className="numeric">
                        Gain yarn kg
                      </th>
                      <th scope="col" className="numeric">
                        Shortage / surplus kg
                      </th>
                      <th scope="col" className="numeric">
                        Closing kg
                      </th>
                      <th scope="col" className="numeric">
                        Worker closing kg
                      </th>
                      {canSettle && (
                        <th
                          scope="col"
                          className="register-col-actions text-right"
                        >
                          Actions
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {[0, 1, 2].map((row) => (
                      <tr key={row}>
                        <td>
                          <div className="flex h-[1lh] items-center">
                            <Skeleton className="h-3.5 w-28 max-w-full" />
                          </div>
                        </td>
                        {[0, 1, 2, 3, 4, 5, 6].map((figure) => (
                          <td key={figure} className="numeric">
                            <div className="flex h-[1lh] items-center">
                              <Skeleton className="ml-auto h-3.5 w-20 max-w-full" />
                            </div>
                          </td>
                        ))}
                        {canSettle && (
                          <td className="register-col-actions" data-actions="">
                            <div className="register-row-actions">
                              <Skeleton
                                shape="pill"
                                className="h-(--control-h-sm) min-h-(--touch-min) w-16"
                              />
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </RegisterCard>
      </section>
    </>
  );
}

/** Shared phone facts grid for quality balance cards and the Total card. */
function QualityCardFacts({
  openingKg,
  priorUnweighedReturnCount,
  outKg,
  returnedKg,
  gainKg,
  shortageSettledKg,
  surplusSettledKg,
  workerClosingKg,
  diffClosingKg,
}: {
  openingKg: number;
  priorUnweighedReturnCount: number;
  outKg: number;
  returnedKg: number;
  gainKg: number;
  shortageSettledKg: number;
  surplusSettledKg: number;
  workerClosingKg: number | null;
  diffClosingKg: number | null;
}) {
  return (
    <dl className="job-facts job-reconciliation-card-facts">
      <div>
        <dt>Opening</dt>
        <dd>
          {signedKgText(openingKg)}
          {priorUnweighedReturnCount > 0 && (
            <p className="job-fact-note">
              {priorUnweighedNote(priorUnweighedReturnCount)}
            </p>
          )}
        </dd>
      </div>
      <div>
        <dt>Out</dt>
        <dd>{kgText(outKg)}</dd>
      </div>
      <div>
        <dt>Returned</dt>
        <dd>{kgText(returnedKg)}</dd>
      </div>
      <div>
        <dt>Gain yarn</dt>
        <dd>{gainFigure({ gainKg }, " kg")}</dd>
      </div>
      <div>
        <dt>Shortage / surplus</dt>
        <dd>
          {settlementFigure({ shortageSettledKg, surplusSettledKg }, " kg")}
        </dd>
      </div>
      <div>
        <dt>Worker closing</dt>
        <dd>
          {workerClosingKg === null ? (
            <MutedValue>-</MutedValue>
          ) : (
            signedKgText(workerClosingKg)
          )}
          {diffClosingKg !== null && (
            <p className="job-fact-note">
              Difference {signedKgText(diffClosingKg)}
            </p>
          )}
        </dd>
      </div>
    </dl>
  );
}

function QualityBalanceSection({
  statement,
  phone,
  canSettle,
  refreshing,
  onSettle,
}: {
  statement: WorkerMonthlyStatement;
  phone: boolean;
  canSettle: boolean;
  refreshing: boolean;
  onSettle: (row: StatementQualityRow) => void;
}) {
  const settleButton = (row: StatementQualityRow) => (
    <Button
      type="button"
      {...REGISTER_ACTION}
      disabled={refreshing}
      aria-label={`Settle ${row.quality}`}
      onClick={() => onSettle(row)}
    >
      <Scale aria-hidden />
      Settle
    </Button>
  );
  const comparison = statement.dyerComparison;

  return (
    <section
      className="register-section"
      aria-labelledby="job-reconciliation-quality-heading"
    >
      <RegisterBar
        title={<h2 id="job-reconciliation-quality-heading">Quality balance</h2>}
        count={statement.qualities.length}
      />
      <div className="register-note" role="note">
        <Info aria-hidden />
        <p>
          Weights only, no prices. Closing tracks opening stock plus yarn sent
          and gain, minus returns and settlements.
          {statement.totals.priorUnweighedReturnCount > 0 && (
            <>
              {" "}
              {priorUnweighedNote(statement.totals.priorUnweighedReturnCount)}.
            </>
          )}
        </p>
      </div>
      <RegisterCard>
        {statement.qualities.length === 0 ? (
          <Empty className="m-3 border-0 md:m-4">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Scale aria-hidden />
              </EmptyMedia>
              <EmptyTitle>No movement this month</EmptyTitle>
              <EmptyDescription>
                No sends, returns, openings or settlements recorded for{" "}
                {statement.workerName} in {statement.monthLabel}.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : phone ? (
          <ul className="receipt-cards">
            {statement.qualities.map((row) => (
              <li key={row.quality} className="receipt-card">
                <RegisterCardHeader
                  quantity={
                    <div className="receipt-weight">
                      <span className="receipt-weight-value">
                        <span className="receipt-weight-number">
                          {signedFigure(row.closingKg)}
                        </span>
                        <span className="receipt-weight-unit">kg</span>
                      </span>
                      <p className="receipt-weight-stock">Closing</p>
                    </div>
                  }
                >
                  <span className="receipt-title">{row.quality}</span>
                </RegisterCardHeader>
                <QualityCardFacts
                  openingKg={row.openingKg}
                  priorUnweighedReturnCount={row.priorUnweighedReturnCount}
                  outKg={row.outKg}
                  returnedKg={row.returnedKg}
                  gainKg={row.gainKg}
                  shortageSettledKg={row.shortageSettledKg}
                  surplusSettledKg={row.surplusSettledKg}
                  workerClosingKg={row.dyerClosingKg}
                  diffClosingKg={row.diffClosingKg}
                />
                {canSettle && (
                  <RegisterCardActions>{settleButton(row)}</RegisterCardActions>
                )}
              </li>
            ))}
            <li className="receipt-card">
              <RegisterCardHeader
                quantity={
                  <div className="receipt-weight">
                    <span className="receipt-weight-value">
                      <span className="receipt-weight-number">
                        {signedFigure(statement.totals.closingKg)}
                      </span>
                      <span className="receipt-weight-unit">kg</span>
                    </span>
                    <p className="receipt-weight-stock">Closing</p>
                  </div>
                }
              >
                <span className="receipt-title">Total</span>
              </RegisterCardHeader>
              <QualityCardFacts
                openingKg={statement.totals.openingKg}
                priorUnweighedReturnCount={
                  statement.totals.priorUnweighedReturnCount
                }
                outKg={statement.totals.outKg}
                returnedKg={statement.totals.returnedKg}
                gainKg={statement.totals.gainKg}
                shortageSettledKg={statement.totals.shortageSettledKg}
                surplusSettledKg={statement.totals.surplusSettledKg}
                workerClosingKg={comparison.dyerClosingKg}
                diffClosingKg={comparison.differences.closingKg}
              />
            </li>
          </ul>
        ) : (
          <RegisterTable label="Quality balance">
            <table className="data-table job-table job-reconciliation-table">
              <thead>
                <tr>
                  <th scope="col">Quality</th>
                  <th scope="col" className="numeric">
                    Opening kg
                  </th>
                  <th scope="col" className="numeric">
                    Out kg
                  </th>
                  <th scope="col" className="numeric">
                    Returned kg
                  </th>
                  <th scope="col" className="numeric">
                    Gain yarn kg
                  </th>
                  <th scope="col" className="numeric">
                    Shortage / surplus kg
                  </th>
                  <th scope="col" className="numeric">
                    Closing kg
                  </th>
                  <th scope="col" className="numeric">
                    Worker closing kg
                  </th>
                  {canSettle && (
                    <th scope="col" className="register-col-actions text-right">
                      Actions
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {statement.qualities.map((row) => (
                  <tr key={row.quality}>
                    <td className="font-medium text-foreground">
                      {row.quality}
                    </td>
                    <td className="numeric">
                      {signedFigure(row.openingKg)}
                      {row.priorUnweighedReturnCount > 0 && (
                        <div className="table-secondary">
                          {priorUnweighedNote(row.priorUnweighedReturnCount)}
                        </div>
                      )}
                    </td>
                    <td className="numeric">{fmtKg(row.outKg)}</td>
                    <td className="numeric">{fmtKg(row.returnedKg)}</td>
                    <td className="numeric">{gainFigure(row)}</td>
                    <td className="numeric">{settlementFigure(row)}</td>
                    <td className="numeric font-semibold text-foreground">
                      {signedFigure(row.closingKg)}
                    </td>
                    <td className="numeric">
                      {row.dyerClosingKg === null ? (
                        <MutedValue>-</MutedValue>
                      ) : (
                        signedFigure(row.dyerClosingKg)
                      )}
                      {row.diffClosingKg !== null && (
                        <div className="table-secondary">
                          Difference {signedFigure(row.diffClosingKg)}
                        </div>
                      )}
                    </td>
                    {canSettle && (
                      <td
                        className="register-col-actions text-right"
                        data-actions=""
                      >
                        <div className="register-row-actions">
                          {settleButton(row)}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Total</th>
                  <td className="numeric">
                    {signedFigure(statement.totals.openingKg)}
                    {statement.totals.priorUnweighedReturnCount > 0 && (
                      <div className="table-secondary">
                        {priorUnweighedNote(
                          statement.totals.priorUnweighedReturnCount,
                        )}
                      </div>
                    )}
                  </td>
                  <td className="numeric">{fmtKg(statement.totals.outKg)}</td>
                  <td className="numeric">
                    {fmtKg(statement.totals.returnedKg)}
                  </td>
                  <td className="numeric">{gainFigure(statement.totals)}</td>
                  <td className="numeric">
                    {settlementFigure(statement.totals)}
                  </td>
                  <td className="numeric">
                    {signedFigure(statement.totals.closingKg)}
                  </td>
                  <td className="numeric">
                    {comparison.dyerClosingKg === null ? (
                      <MutedValue>-</MutedValue>
                    ) : (
                      signedFigure(comparison.dyerClosingKg)
                    )}
                    {comparison.differences.closingKg !== null && (
                      <div className="table-secondary">
                        Difference{" "}
                        {signedFigure(comparison.differences.closingKg)}
                      </div>
                    )}
                  </td>
                  {canSettle && <td />}
                </tr>
              </tfoot>
            </table>
          </RegisterTable>
        )}
      </RegisterCard>
    </section>
  );
}

function LedgerSection({
  statement,
  phone,
}: {
  statement: WorkerMonthlyStatement;
  phone: boolean;
}) {
  const [filter, setFilter] = useState<LedgerFilter>("all");

  // Window the sent and returned lists like the registers: a busy
  // worker-month can hold hundreds of rows, but only the rows near the
  // scroll position mount. Each list anchors on its own reveal-end sentinel
  // inside its register card, in the phone and the wide presentation alike.
  const key = statementKey(statement);
  const sendsSentinelRef = useRef<HTMLDivElement>(null);
  const sendsTableWindow = useRegisterWindow(
    statement.sends,
    sendsSentinelRef,
    TABLE_ROW_ESTIMATE,
    {
      enabled: !phone && filter !== "returns" && statement.sends.length > 0,
      windowKey: `${key}|sends`,
    },
  );
  const sendsCardsWindow = useRegisterWindow(
    statement.sends,
    sendsSentinelRef,
    132,
    {
      enabled: phone && filter !== "returns" && statement.sends.length > 0,
      windowKey: `${key}|sends`,
    },
  );
  const sendsTableItems = sendsTableWindow.getVirtualItems();
  const sendsTableBottom =
    sendsTableWindow.getTotalSize() - (sendsTableItems.at(-1)?.end ?? 0);
  const sendsCardsItems = sendsCardsWindow.getVirtualItems();

  const returnRows = useMemo(
    () => statement.returns.map((ret) => ({ id: ret.outputId, row: ret })),
    [statement.returns],
  );
  const returnsSentinelRef = useRef<HTMLDivElement>(null);
  const returnsTableWindow = useRegisterWindow(
    returnRows,
    returnsSentinelRef,
    TABLE_ROW_ESTIMATE,
    {
      enabled: !phone && filter !== "sends" && returnRows.length > 0,
      windowKey: `${key}|returns`,
    },
  );
  const returnsCardsWindow = useRegisterWindow(
    returnRows,
    returnsSentinelRef,
    132,
    {
      enabled: phone && filter !== "sends" && returnRows.length > 0,
      windowKey: `${key}|returns`,
    },
  );
  const returnsTableItems = returnsTableWindow.getVirtualItems();
  const returnsTableBottom =
    returnsTableWindow.getTotalSize() - (returnsTableItems.at(-1)?.end ?? 0);
  const returnsCardsItems = returnsCardsWindow.getVirtualItems();

  const sends = (
    <div className="job-reconciliation-group">
      <div className="register-heading">
        <h3 className="form-section-title">Sent to worker</h3>
        <CountPill>{statement.sends.length}</CountPill>
      </div>
      {statement.sends.length === 0 ? (
        <RegisterCard>
          <p className="job-reconciliation-empty">
            No challans sent in {statement.monthLabel}.
          </p>
        </RegisterCard>
      ) : (
        <RegisterCard>
          {phone ? (
            <>
              <ul
                className="receipt-cards register-virtual-list"
                style={{ height: sendsCardsWindow.getTotalSize() }}
              >
                {sendsCardsItems.map((virtualRow) => {
                  const send = statement.sends[virtualRow.index];
                  return (
                    <li
                      key={send.id}
                      data-index={virtualRow.index}
                      data-last={
                        virtualRow.index === statement.sends.length - 1
                          ? ""
                          : undefined
                      }
                      ref={sendsCardsWindow.measureElement}
                      className="receipt-card"
                      style={{
                        transform: `translateY(${virtualRow.start}px)`,
                      }}
                    >
                      <RegisterCardHeader
                        quantity={
                          <div className="receipt-weight">
                            <span className="receipt-weight-value">
                              <span className="receipt-weight-number">
                                {fmtKg(send.netKg)}
                              </span>{" "}
                              <span className="receipt-weight-unit">
                                kg sent
                              </span>
                            </span>
                            <p className="receipt-weight-stock">
                              {send.closed
                                ? "Closed"
                                : `${kgText(send.pendingKg)} pending`}
                            </p>
                          </div>
                        }
                      >
                        <span className="receipt-title">
                          {send.number} · {send.quality}
                        </span>
                      </RegisterCardHeader>
                      <RegisterCardFacts
                        facts={[
                          fmtDay(send.date),
                          send.lotNo ? `Lot ${send.lotNo}` : null,
                          send.allowanceKg
                            ? `Allowance +${kgText(send.allowanceKg)}`
                            : null,
                        ]}
                      />
                    </li>
                  );
                })}
              </ul>
              <RegisterRevealEnd
                shown={statement.sends.length}
                total={statement.sends.length}
                sentinelRef={sendsSentinelRef}
              />
            </>
          ) : (
            <RegisterTable
              label="Sent to worker"
              criteriaKey={key}
              footer={
                <RegisterRevealEnd
                  shown={statement.sends.length}
                  total={statement.sends.length}
                  sentinelRef={sendsSentinelRef}
                />
              }
            >
              <table className="data-table job-table">
                <thead>
                  <tr>
                    <th scope="col">Challan</th>
                    <th scope="col">Date and lot</th>
                    <th scope="col" className="numeric">
                      Sent kg
                    </th>
                    <th scope="col" className="numeric">
                      Pending kg
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <RegisterWindowRows
                    items={sendsTableItems}
                    colSpan={4}
                    renderRow={(virtualRow) => {
                      const send = statement.sends[virtualRow.index];
                      return (
                        <tr
                          key={send.id}
                          data-index={virtualRow.index}
                          ref={sendsTableWindow.measureElement}
                        >
                          <td>
                            <div className="font-medium text-foreground">
                              {send.number}
                            </div>
                            <div className="table-secondary">
                              {send.quality}
                            </div>
                          </td>
                          <td>
                            <div className="tabular-nums text-muted-foreground">
                              {fmtDay(send.date)}
                            </div>
                            {(send.lotNo || send.allowanceKg) && (
                              <div className="table-secondary">
                                {[
                                  send.lotNo ? `Lot ${send.lotNo}` : null,
                                  send.allowanceKg
                                    ? `Allowance +${kgText(send.allowanceKg)}`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </div>
                            )}
                          </td>
                          <td className="numeric font-medium text-foreground">
                            {fmtKg(send.netKg)}
                          </td>
                          <td className="numeric">
                            {send.closed ? "Closed" : fmtKg(send.pendingKg)}
                          </td>
                        </tr>
                      );
                    }}
                  />
                  <RegisterVirtualSpacer
                    height={sendsTableBottom}
                    colSpan={4}
                  />
                </tbody>
              </table>
            </RegisterTable>
          )}
        </RegisterCard>
      )}
    </div>
  );

  const returns = (
    <div className="job-reconciliation-group">
      <div className="register-heading">
        <h3 className="form-section-title">Returned by worker</h3>
        <CountPill>{statement.returns.length}</CountPill>
      </div>
      {statement.returns.length === 0 ? (
        <RegisterCard>
          <p className="job-reconciliation-empty">
            No returns recorded in {statement.monthLabel}.
          </p>
        </RegisterCard>
      ) : (
        <RegisterCard>
          {phone ? (
            <>
              <ul
                className="receipt-cards register-virtual-list"
                style={{ height: returnsCardsWindow.getTotalSize() }}
              >
                {returnsCardsItems.map((virtualRow) => {
                  const ret = returnRows[virtualRow.index].row;
                  return (
                    <li
                      key={ret.outputId}
                      data-index={virtualRow.index}
                      data-last={
                        virtualRow.index === returnRows.length - 1
                          ? ""
                          : undefined
                      }
                      ref={returnsCardsWindow.measureElement}
                      className="receipt-card"
                      style={{
                        transform: `translateY(${virtualRow.start}px)`,
                      }}
                    >
                      <RegisterCardHeader
                        quantity={
                          <div className="receipt-weight">
                            <span className="receipt-weight-value">
                              {ret.netKg === null ? (
                                <MutedValue>Unknown</MutedValue>
                              ) : (
                                <>
                                  <span className="receipt-weight-number">
                                    {fmtKg(ret.netKg)}
                                  </span>{" "}
                                  <span className="receipt-weight-unit">
                                    kg
                                  </span>
                                </>
                              )}
                            </span>
                            <p className="receipt-weight-stock">
                              {ret.gainKg !== null
                                ? `Gain yarn ${kgText(ret.gainKg)}`
                                : QC_LABEL[ret.qcStatus]}
                            </p>
                          </div>
                        }
                      >
                        <span className="receipt-title">
                          {ret.challanNo || "No challan"} · {ret.quality}
                        </span>
                      </RegisterCardHeader>
                      <RegisterCardFacts
                        facts={[
                          fmtDay(ret.date),
                          ret.shadeLabel,
                          ret.lotNo ? `Lot ${ret.lotNo}` : null,
                          ret.workerInvoiceNo
                            ? `Invoice ${ret.workerInvoiceNo}`
                            : null,
                          ret.sendNumbers.length > 0
                            ? `Against ${ret.sendNumbers.join(", ")}`
                            : "Needs matching",
                        ]}
                      />
                    </li>
                  );
                })}
              </ul>
              <RegisterRevealEnd
                shown={returnRows.length}
                total={returnRows.length}
                sentinelRef={returnsSentinelRef}
              />
            </>
          ) : (
            <RegisterTable
              label="Returned by worker"
              criteriaKey={key}
              footer={
                <RegisterRevealEnd
                  shown={returnRows.length}
                  total={returnRows.length}
                  sentinelRef={returnsSentinelRef}
                />
              }
            >
              <table className="data-table job-table">
                <thead>
                  <tr>
                    <th scope="col">Worker challan</th>
                    <th scope="col">Quality and shade</th>
                    <th scope="col">Date and matching</th>
                    <th scope="col" className="numeric">
                      Net kg
                    </th>
                    <th scope="col">Gain or QC</th>
                  </tr>
                </thead>
                <tbody>
                  <RegisterWindowRows
                    items={returnsTableItems}
                    colSpan={5}
                    renderRow={(virtualRow) => {
                      const ret = returnRows[virtualRow.index].row;
                      return (
                        <tr
                          key={ret.outputId}
                          data-index={virtualRow.index}
                          ref={returnsTableWindow.measureElement}
                        >
                          <td>
                            <div className="font-medium text-foreground">
                              {ret.challanNo || "No challan"}
                            </div>
                            {ret.workerInvoiceNo && (
                              <div className="table-secondary">
                                Invoice {ret.workerInvoiceNo}
                              </div>
                            )}
                          </td>
                          <td>
                            <div className="text-foreground">{ret.quality}</div>
                            {ret.shadeLabel && (
                              <div className="table-secondary">
                                {ret.shadeLabel}
                              </div>
                            )}
                          </td>
                          <td>
                            <div className="tabular-nums text-muted-foreground">
                              {fmtDay(ret.date)}
                            </div>
                            <div className="table-secondary">
                              {[
                                ret.lotNo ? `Lot ${ret.lotNo}` : null,
                                ret.sendNumbers.length > 0
                                  ? `Against ${ret.sendNumbers.join(", ")}`
                                  : "Needs matching",
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                          </td>
                          <td className="numeric font-medium text-foreground">
                            {ret.netKg === null ? (
                              <MutedValue>Unknown</MutedValue>
                            ) : (
                              fmtKg(ret.netKg)
                            )}
                          </td>
                          <td>
                            {ret.gainKg !== null
                              ? `Gain yarn ${kgText(ret.gainKg)}`
                              : QC_LABEL[ret.qcStatus]}
                          </td>
                        </tr>
                      );
                    }}
                  />
                  <RegisterVirtualSpacer
                    height={returnsTableBottom}
                    colSpan={5}
                  />
                </tbody>
              </table>
            </RegisterTable>
          )}
        </RegisterCard>
      )}
    </div>
  );

  return (
    <section
      className="register-section"
      aria-labelledby="job-reconciliation-ledger-heading"
    >
      <RegisterBar
        title={
          <h2 id="job-reconciliation-ledger-heading">Sent and returned</h2>
        }
      >
        <SlidingChoiceGroup
          role="group"
          aria-label="Show ledger entries"
          className="segmented-choice"
        >
          {LEDGER_FILTERS.map((option) => (
            <Button
              key={option.value}
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={filter === option.value}
              data-choice-item=""
              onClick={() => setFilter(option.value)}
            >
              <SlidingChoiceIndicator active={filter === option.value} />
              {option.label}
            </Button>
          ))}
        </SlidingChoiceGroup>
      </RegisterBar>
      <div className="job-reconciliation-groups">
        {filter !== "returns" && sends}
        {filter !== "sends" && returns}
      </div>
    </section>
  );
}

function WorkerComparisonSection({
  statement,
  canEdit,
  refreshing,
  onEdit,
}: {
  statement: WorkerMonthlyStatement;
  canEdit: boolean;
  refreshing: boolean;
  onEdit: () => void;
}) {
  const comparison = statement.dyerComparison;
  const entered = comparison.updatedAt !== null;
  return (
    <section
      className="register-section"
      aria-labelledby="job-reconciliation-worker-comparison-heading"
    >
      <RegisterBar
        title={
          <h2 id="job-reconciliation-worker-comparison-heading">
            Worker report and invoice comparison
          </h2>
        }
      >
        {canEdit && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={onEdit}
          >
            {entered ? "Edit worker figures" : "Enter worker figures"}
          </Button>
        )}
      </RegisterBar>
      {entered ? (
        <div className="ui-surface job-detail-section">
          <dl className="job-facts">
            <div>
              <dt>Report or bill</dt>
              <dd>
                {comparison.dyerReportNo ?? (
                  <MutedValue>Not entered</MutedValue>
                )}
              </dd>
            </div>
            <div>
              <dt>Invoice numbers</dt>
              <dd>
                {comparison.dyerInvoiceNos ?? (
                  <MutedValue>Not entered</MutedValue>
                )}
              </dd>
            </div>
            <div>
              <dt>Oil and chemical</dt>
              <dd>
                {comparison.dyerOilKg === null ? (
                  <MutedValue>Not entered</MutedValue>
                ) : (
                  <KgValue kg={comparison.dyerOilKg} />
                )}
              </dd>
            </div>
            {WORKER_TOTAL_FIELDS.map((field) => {
              const workerValue = comparison[field.key];
              const difference = comparison.differences[field.diff];
              return (
                <div key={field.id}>
                  <dt>{field.label}</dt>
                  <dd>
                    {workerValue === null ? (
                      <MutedValue>Not entered</MutedValue>
                    ) : field.signed ? (
                      signedKgText(workerValue)
                    ) : (
                      kgText(workerValue)
                    )}
                    <p className="job-fact-note">
                      Ours {ourFigureText(field, statement)}
                      {difference !== null
                        ? ` · Difference ${signedKgText(difference)}`
                        : ""}
                    </p>
                  </dd>
                </div>
              );
            })}
          </dl>
          {comparison.notes && (
            <div className="job-remarks">
              <h3 className="job-fact-label">Notes</h3>
              <p>{comparison.notes}</p>
            </div>
          )}
        </div>
      ) : (
        <div className="ui-surface job-detail-section">
          <p className="job-reconciliation-empty">
            No worker figures entered for {statement.monthLabel}. Enter the
            worker&apos;s own report and invoice weights to spot differences.
          </p>
        </div>
      )}
    </section>
  );
}

function SettlementsSection({
  statement,
  phone,
  canSettle,
  refreshing,
  onReverse,
}: {
  statement: WorkerMonthlyStatement;
  phone: boolean;
  canSettle: boolean;
  refreshing: boolean;
  onReverse: (item: WorkerMonthlySettlementRecord) => void;
}) {
  const canReverseItem = (item: WorkerMonthlySettlementRecord) =>
    canSettle && item.status === "active";
  const reverseButton = (item: WorkerMonthlySettlementRecord) =>
    canReverseItem(item) ? (
      <Button
        type="button"
        {...REGISTER_ACTION}
        disabled={refreshing}
        aria-label={`Reverse ${item.quality} settlement`}
        onClick={() => onReverse(item)}
      >
        Reverse
      </Button>
    ) : null;
  const reversedBadge = (item: WorkerMonthlySettlementRecord) =>
    item.status === "reversed" ? (
      <Badge variant="secondary" className="status-badge">
        Reversed
      </Badge>
    ) : null;

  // Window the settlement list like the registers (phone cards and wide
  // table share one reveal-end sentinel inside the register card).
  const settlementsSentinelRef = useRef<HTMLDivElement>(null);
  const settlementsTableWindow = useRegisterWindow(
    statement.settlements,
    settlementsSentinelRef,
    TABLE_ROW_ESTIMATE,
    {
      enabled: !phone && statement.settlements.length > 0,
      windowKey: `${statementKey(statement)}|settlements`,
    },
  );
  const settlementsCardsWindow = useRegisterWindow(
    statement.settlements,
    settlementsSentinelRef,
    132,
    {
      enabled: phone && statement.settlements.length > 0,
      windowKey: `${statementKey(statement)}|settlements`,
    },
  );
  const settlementsTableItems = settlementsTableWindow.getVirtualItems();
  const settlementsTableBottom =
    settlementsTableWindow.getTotalSize() -
    (settlementsTableItems.at(-1)?.end ?? 0);
  const settlementsCardsItems = settlementsCardsWindow.getVirtualItems();

  return (
    <section
      className="register-section"
      aria-labelledby="job-reconciliation-settlements-heading"
    >
      <RegisterBar
        title={
          <h2 id="job-reconciliation-settlements-heading">
            Shortage and surplus settlements
          </h2>
        }
        count={statement.settlements.length}
      />
      <div className="register-note" role="note">
        <Info aria-hidden />
        <p>
          Monthly adjustments recorded by quality. Past sends and returned stock
          weights never change.
        </p>
      </div>
      {statement.settlements.length === 0 ? (
        <RegisterCard>
          <p className="job-reconciliation-empty">
            No shortage or surplus settlements recorded for{" "}
            {statement.monthLabel}.
          </p>
        </RegisterCard>
      ) : (
        <RegisterCard>
          {phone ? (
            <>
              <ul
                className="receipt-cards register-virtual-list"
                style={{ height: settlementsCardsWindow.getTotalSize() }}
              >
                {settlementsCardsItems.map((virtualRow) => {
                  const item = statement.settlements[virtualRow.index];
                  return (
                    <li
                      key={item.id}
                      data-index={virtualRow.index}
                      data-last={
                        virtualRow.index === statement.settlements.length - 1
                          ? ""
                          : undefined
                      }
                      ref={settlementsCardsWindow.measureElement}
                      className="receipt-card"
                      style={{
                        transform: `translateY(${virtualRow.start}px)`,
                      }}
                    >
                      <RegisterCardHeader
                        quantity={
                          <div className="receipt-weight">
                            <span className="receipt-weight-value">
                              <span className="receipt-weight-number">
                                {fmtKg(item.kg)}
                              </span>{" "}
                              <span className="receipt-weight-unit">kg</span>
                            </span>
                          </div>
                        }
                      >
                        <span className="receipt-title">
                          {item.quality}
                          {item.shadeLabel ? ` · ${item.shadeLabel}` : ""}
                        </span>
                      </RegisterCardHeader>
                      <RegisterCardFacts
                        facts={[
                          SETTLEMENT_KIND[item.kind].label,
                          fmtDateTime(item.updatedAt),
                          item.notes,
                        ]}
                      />
                      {(item.status === "reversed" || canReverseItem(item)) && (
                        <RegisterCardActions status={reversedBadge(item)}>
                          {reverseButton(item)}
                        </RegisterCardActions>
                      )}
                    </li>
                  );
                })}
              </ul>
              <RegisterRevealEnd
                shown={statement.settlements.length}
                total={statement.settlements.length}
                sentinelRef={settlementsSentinelRef}
              />
            </>
          ) : (
            <RegisterTable
              label="Shortage and surplus settlements"
              criteriaKey={statementKey(statement)}
              footer={
                <RegisterRevealEnd
                  shown={statement.settlements.length}
                  total={statement.settlements.length}
                  sentinelRef={settlementsSentinelRef}
                />
              }
            >
              <table className="data-table job-table">
                <thead>
                  <tr>
                    <th scope="col">Quality and shade</th>
                    <th scope="col">Type</th>
                    <th scope="col">Recorded</th>
                    <th scope="col" className="numeric">
                      Weight kg
                    </th>
                    {canSettle && (
                      <th
                        scope="col"
                        className="register-col-actions text-right"
                      >
                        Actions
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  <RegisterWindowRows
                    items={settlementsTableItems}
                    colSpan={canSettle ? 5 : 4}
                    renderRow={(virtualRow) => {
                      const item = statement.settlements[virtualRow.index];
                      return (
                        <tr
                          key={item.id}
                          data-index={virtualRow.index}
                          ref={settlementsTableWindow.measureElement}
                        >
                          <td>
                            <div className="font-medium text-foreground">
                              {item.quality}
                            </div>
                            {item.shadeLabel && (
                              <div className="table-secondary">
                                {item.shadeLabel}
                              </div>
                            )}
                          </td>
                          <td>
                            <div className="flex flex-wrap items-center gap-(--space-inline)">
                              <span className="text-foreground">
                                {SETTLEMENT_KIND[item.kind].label}
                              </span>
                              {reversedBadge(item)}
                            </div>
                          </td>
                          <td>
                            <div className="tabular-nums text-muted-foreground">
                              {fmtDateTime(item.updatedAt)}
                            </div>
                            {item.notes && (
                              <div className="table-secondary">
                                {item.notes}
                              </div>
                            )}
                          </td>
                          <td className="numeric font-medium text-foreground">
                            {fmtKg(item.kg)}
                          </td>
                          {canSettle && (
                            <td
                              className="register-col-actions text-right"
                              data-actions=""
                            >
                              <div className="register-row-actions">
                                {reverseButton(item)}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    }}
                  />
                  <RegisterVirtualSpacer
                    height={settlementsTableBottom}
                    colSpan={canSettle ? 5 : 4}
                  />
                </tbody>
              </table>
            </RegisterTable>
          )}
        </RegisterCard>
      )}
      {statement.settlementEvents.length > 0 && (
        <div className="ui-surface job-detail-disclosures">
          <DisclosureRow
            summary={`Settlement history (${statement.settlementEvents.length})`}
          >
            <ul className="job-rows">
              {statement.settlementEvents.map((ev) => (
                <li key={ev.id} className="job-case-item">
                  <div>
                    <p className="job-detail-line font-medium">
                      {ev.kind === "reverse" ? "Reversed" : "Settled"}{" "}
                      {SETTLEMENT_KIND[ev.settlementKind].label.toLowerCase()}
                      {" · "}
                      {ev.quality} · {kgText(ev.kg)}
                    </p>
                    <p className="job-fact-note">
                      {ev.userName} · {fmtDateTime(ev.at)}
                      {ev.notes ? ` · ${ev.notes}` : ""}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </DisclosureRow>
        </div>
      )}
    </section>
  );
}

/** A task page belongs to one company, worker and month. */
function statementKey(statement: WorkerMonthlyStatement): string {
  return `${statement.companyId}:${statement.workerId}:${statement.month}`;
}

type SettleErrors = {
  quality?: string;
  kg?: string;
  reason?: string;
};

function SettlementWorkPage({
  statement,
  companyId,
  reversingTarget,
  initialQuality,
  colorOptions,
  qualityPickerOptions,
  onBack,
  onSaved,
  onReload,
}: {
  statement: WorkerMonthlyStatement;
  companyId: string;
  reversingTarget: WorkerMonthlySettlementRecord | null;
  initialQuality?: string;
  colorOptions: PickerOption[];
  qualityPickerOptions: PickerOption[];
  onBack: () => void;
  onSaved: () => void;
  onReload: () => void;
}) {
  const [initial] = useState(() => {
    const targetRow =
      (initialQuality
        ? statement.qualities.find((row) => row.quality === initialQuality)
        : undefined) ??
      statement.qualities.find((row) => row.closingKg !== 0) ??
      statement.qualities[0];
    const preset = defaultSettlementKgForRow(targetRow);
    return {
      quality: targetRow?.quality ?? "Unspecified",
      colorId: null as string | null,
      kind: preset.kind,
      kg: preset.kg,
      notes: "",
    };
  });
  const [quality, setQuality] = useState(initial.quality);
  const [colorId, setColorId] = useState<string | null>(initial.colorId);
  const [kind, setKind] = useState<SettlementKind>(initial.kind);
  const [kg, setKg] = useState(initial.kg);
  const [notes, setNotes] = useState(initial.notes);
  const [reverseNotes, setReverseNotes] = useState("");
  const [fieldErrors, setFieldErrors] = useState<SettleErrors>({});
  // One stable settlement id per attempt; only replaced after a definitive
  // non-uncertain rejection so retries reuse the original id and reference.
  const [draftId, setDraftId] = useState(() => randomId());
  const [saveState, setSaveState] = useState<WorkerSettlementSaveState>({
    status: "idle",
  });
  const [inRecovery, setInRecovery] = useState(false);
  const [retryBlocked, setRetryBlocked] = useState<
    "conflict" | "expired" | null
  >(null);

  const controllerRef = useRef<WorkerSettlementSaveController | null>(null);
  // A quality pick fills the closing-balance preset only into fields staff
  // have not edited themselves.
  const kindEditedRef = useRef(false);
  const kgEditedRef = useRef(false);
  const actionInFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const committedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      controllerRef.current?.dispose();
      controllerRef.current = null;
    };
  }, []);

  const busy = saveState.status === "saving" || saveState.status === "checking";
  const locked =
    busy ||
    saveState.status === "uncertain" ||
    saveState.status === "committed";
  const stale =
    saveState.status === "invalidated" ||
    (saveState.status === "rejected" && Boolean(saveState.freshInputRequired));
  const alreadyReversed = reversingTarget?.status === "reversed";
  const fieldsDisabled = locked || stale || alreadyReversed;

  usePendingSaveGuard(locked);

  const dirty = reversingTarget
    ? reverseNotes !== ""
    : quality !== initial.quality ||
      colorId !== initial.colorId ||
      kind !== initial.kind ||
      kg !== initial.kg ||
      notes !== initial.notes;
  const { requestBack: confirmBack, dialog } = useDiscardGuard(
    !alreadyReversed && !stale && dirty,
    onBack,
  );
  const requestBack = () => {
    if (locked || actionInFlightRef.current) return;
    confirmBack();
  };

  const kindCopy = SETTLEMENT_KIND[kind];
  const workPageId = reversingTarget
    ? "job-reconciliation-reverse-settlement"
    : kindCopy.workPageId;
  const formId = reversingTarget
    ? "job-reconciliation-reverse-settlement-form"
    : kindCopy.formId;
  const title = reversingTarget ? "Reverse monthly settlement" : kindCopy.title;

  const handleSaveState = (next: WorkerSettlementSaveState) => {
    if (!mountedRef.current) return;
    setSaveState(next);
    if (next.status === "committed") {
      setInRecovery(false);
      setRetryBlocked(null);
      if (committedRef.current) return;
      committedRef.current = true;
      toastSuccess(
        reversingTarget
          ? "Settlement reversed."
          : SETTLEMENT_KIND[next.result.settlement.kind].savedToast,
      );
      onSaved();
      return;
    }
    if (next.status === "uncertain") {
      setInRecovery(true);
      setRetryBlocked(next.retryBlocked ?? null);
      return;
    }
    setInRecovery(false);
    setRetryBlocked(null);
    if (next.status === "rejected" && !next.freshInputRequired) {
      if (!reversingTarget) setDraftId(randomId());
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (fieldsDisabled || actionInFlightRef.current) return;

    let payload: WorkerMonthlySettlementAction;
    if (reversingTarget) {
      const reason = reverseNotes.trim();
      if (reason.length < 2) {
        setFieldErrors({
          reason: "Enter a short reason for reversing this settlement.",
        });
        return;
      }
      payload = {
        kind: "reverse",
        companyId,
        workerId: statement.workerId,
        settlementId: reversingTarget.id,
        expectedRevision: reversingTarget.revision,
        notes: reason,
      };
    } else {
      const errors: SettleErrors = {};
      const parsedKg = Number(kg.trim());
      const rounded = roundJobKg(parsedKg);
      if (!Number.isFinite(parsedKg) || parsedKg < 0.001) {
        errors.kg = "Enter a settlement weight above 0.000 kg.";
      } else if (Math.abs(parsedKg - rounded) > 1e-9) {
        errors.kg = "Use up to 3 decimal places.";
      }
      if (!quality.trim()) errors.quality = "Select a yarn quality.";
      if (errors.kg || errors.quality) {
        setFieldErrors(errors);
        return;
      }
      payload = {
        kind: "settle",
        id: draftId,
        companyId,
        workerId: statement.workerId,
        month: statement.month,
        quality: quality.trim(),
        colorId,
        settlementKind: kind,
        kg: rounded,
        notes: notes.trim() || null,
      };
    }

    const controller =
      controllerRef.current ??
      new WorkerSettlementSaveController({
        readCurrentContext: () => readWorkerActionContext("job_work.settle"),
      });
    controllerRef.current = controller;

    setFieldErrors({});
    actionInFlightRef.current = true;
    setSaveState({ status: "saving" });
    try {
      const next = await controller.submit(payload);
      handleSaveState(next);
    } catch {
      if (mountedRef.current) {
        setInRecovery(true);
        setRetryBlocked(null);
        setSaveState({
          status: "uncertain",
          error: {
            code: "network_error",
            message:
              "The settlement could not be confirmed. Retry the original save before leaving.",
          },
        });
      }
    } finally {
      actionInFlightRef.current = false;
    }
  };

  const handleRecovery = async (mode: "check" | "retry") => {
    const controller = controllerRef.current;
    if (
      !controller ||
      actionInFlightRef.current ||
      saveState.status !== "uncertain"
    )
      return;
    const blocked = saveState.retryBlocked ?? null;
    const checking = mode === "check" || Boolean(blocked);
    actionInFlightRef.current = true;
    setSaveState({ status: checking ? "checking" : "saving" });
    try {
      const next = await (checking ? controller.check() : controller.retry());
      handleSaveState(next);
    } catch {
      if (mountedRef.current) {
        setInRecovery(true);
        setRetryBlocked(blocked);
        setSaveState({
          status: "uncertain",
          error: {
            code: "network_error",
            message: checking
              ? "Could not check the settlement status. Try again."
              : "The settlement could not be confirmed. Retry the original save before leaving.",
          },
          ...(blocked ? { retryBlocked: blocked } : {}),
        });
      }
    } finally {
      actionInFlightRef.current = false;
    }
  };

  const recoveryStatusText =
    retryBlocked === "conflict"
      ? "Another save used the same details. Use Check save status to see whether yours was saved."
      : retryBlocked === "expired"
        ? "The earlier save can no longer be retried. Use Check save status to see whether it was saved."
        : saveState.status === "uncertain"
          ? saveState.error.message
          : saveState.status === "checking"
            ? "Checking the original settlement status…"
            : "Retrying the original settlement…";

  return (
    <WorkPage
      id={workPageId}
      width="form"
      title={title}
      description={`${statement.workerName} · ${statement.monthLabel}`}
      backDisabled={locked}
      onBack={requestBack}
    >
      {dialog}
      <form
        id={formId}
        className="work-page-form"
        noValidate
        onSubmit={(event) => void handleSubmit(event)}
      >
        <fieldset
          disabled={fieldsDisabled}
          data-save-locked={locked || undefined}
          className="work-page-form"
        >
          {alreadyReversed && (
            <ScreenNotice tone="info">
              This settlement has already been reversed.
            </ScreenNotice>
          )}
          {saveState.status === "rejected" && (
            <ScreenNotice tone="error">{saveState.error.message}</ScreenNotice>
          )}
          {saveState.status === "invalidated" && (
            <ScreenNotice tone="error">
              Your session, company or permissions changed. Reload
              reconciliation before continuing.
            </ScreenNotice>
          )}
          {inRecovery && (
            <ScreenNotice tone="error">
              Save not confirmed. Submitted values stay locked so this
              settlement is not recorded twice.
            </ScreenNotice>
          )}
          {reversingTarget ? (
            <>
              <ScreenNotice tone="info">
                Reversing {kgText(reversingTarget.kg)}{" "}
                {SETTLEMENT_KIND[reversingTarget.kind].label.toLowerCase()} on{" "}
                {reversingTarget.quality}. The original settlement stays in the
                settlement history.
              </ScreenNotice>
              <Field data-invalid={Boolean(fieldErrors.reason)}>
                <FieldLabel htmlFor="reverse-reason">
                  Reason for reversal
                </FieldLabel>
                <Textarea
                  id="reverse-reason"
                  rows={3}
                  value={reverseNotes}
                  onChange={(event) => {
                    setReverseNotes(event.target.value);
                    if (fieldErrors.reason)
                      setFieldErrors((prev) => ({
                        ...prev,
                        reason: undefined,
                      }));
                  }}
                  placeholder={
                    reversingTarget.kind === "surplus"
                      ? "e.g. Return weight corrected after surplus adjustment"
                      : "e.g. Later return received against this month's shortage"
                  }
                  aria-invalid={Boolean(fieldErrors.reason)}
                  aria-describedby={
                    fieldErrors.reason ? "reverse-reason-error" : undefined
                  }
                />
                <FieldError id="reverse-reason-error">
                  {fieldErrors.reason}
                </FieldError>
              </Field>
            </>
          ) : (
            <>
              <PickerField
                label="Quality"
                value={quality || null}
                onChange={(value) => {
                  if (!value) return;
                  setQuality(value);
                  if (fieldErrors.quality)
                    setFieldErrors((prev) => ({ ...prev, quality: undefined }));
                  const row = statement.qualities.find(
                    (q) => q.quality === value,
                  );
                  const preset = defaultSettlementKgForRow(row);
                  if (!kindEditedRef.current) setKind(preset.kind);
                  if (!kgEditedRef.current) setKg(preset.kg);
                }}
                options={qualityPickerOptions}
                error={fieldErrors.quality}
              />
              <Field>
                <FieldLabel id="settle-kind-label">Settlement type</FieldLabel>
                <SlidingChoiceGroup
                  role="group"
                  aria-labelledby="settle-kind-label"
                  aria-describedby="settle-kind-effect"
                  className="segmented-choice"
                >
                  {SETTLEMENT_KINDS.map((option) => (
                    <Button
                      key={option}
                      type="button"
                      variant="ghost"
                      aria-pressed={kind === option}
                      data-choice-item=""
                      onClick={() => {
                        kindEditedRef.current = true;
                        setKind(option);
                      }}
                    >
                      <SlidingChoiceIndicator active={kind === option} />
                      {SETTLEMENT_KIND[option].label}
                    </Button>
                  ))}
                </SlidingChoiceGroup>
                <FieldDescription id="settle-kind-effect">
                  {kindCopy.effect}
                </FieldDescription>
              </Field>
              <KgField
                id="settle-kg"
                label="Weight"
                value={kg}
                onChange={(value) => {
                  kgEditedRef.current = true;
                  setKg(value);
                  if (fieldErrors.kg)
                    setFieldErrors((prev) => ({ ...prev, kg: undefined }));
                }}
                error={fieldErrors.kg}
              />
              <PickerField
                label="Shade"
                value={colorId}
                onChange={setColorId}
                options={colorOptions}
                optional
                clearLabel="All shades in quality"
                placeholder="All shades in quality"
              />
              <Field>
                <FieldLabel htmlFor="settle-notes">Notes</FieldLabel>
                <Textarea
                  id="settle-notes"
                  rows={2}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder={kindCopy.notesPlaceholder}
                />
              </Field>
            </>
          )}
        </fieldset>
      </form>
      <div className="work-page-actions">
        {inRecovery ? (
          <div className="receipt-recovery">
            <p
              role="status"
              aria-live="polite"
              aria-atomic="true"
              className="receipt-recovery-status"
            >
              {recoveryStatusText}
            </p>
            <div className="receipt-recovery-actions">
              <LoadingButton
                type="button"
                variant="outline"
                loading={saveState.status === "checking"}
                disabled={busy}
                onClick={() => void handleRecovery("check")}
              >
                Check save status
              </LoadingButton>
              <LoadingButton
                type="button"
                variant="outline"
                loading={saveState.status === "saving"}
                disabled={busy || Boolean(retryBlocked)}
                onClick={() => void handleRecovery("retry")}
              >
                Retry original save
              </LoadingButton>
            </div>
          </div>
        ) : stale ? (
          <Button type="button" onClick={onReload}>
            Reload reconciliation
          </Button>
        ) : !alreadyReversed ? (
          <LoadingButton type="submit" form={formId} loading={busy}>
            {reversingTarget ? "Confirm reversal" : "Save settlement"}
          </LoadingButton>
        ) : null}
      </div>
    </WorkPage>
  );
}

function WorkerFiguresWorkPage({
  statement,
  companyId,
  onBack,
  onSaved,
}: {
  statement: WorkerMonthlyStatement;
  companyId: string;
  onBack: () => void;
  onSaved: () => void;
}) {
  const [initialDraft] = useState(() => draftFromComparison(statement));
  const [draft, setDraft] = useState<WorkerFiguresDraft>(initialDraft);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const baseline = useMemo(() => JSON.stringify(initialDraft), [initialDraft]);
  // Serialized once per change instead of on every keystroke render.
  const dirty = useMemo(
    () => JSON.stringify(draft) !== baseline,
    [draft, baseline],
  );
  const { requestBack: confirmBack, dialog } = useDiscardGuard(dirty, onBack);
  usePendingSaveGuard(saving);

  const requestBack = () => {
    if (saving) return;
    confirmBack();
  };

  const patchDraft = (
    id: string,
    patch: (current: WorkerFiguresDraft) => WorkerFiguresDraft,
  ) => {
    setDraft((prev) => patch(prev));
    setErrors((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  // Open by quality when it already holds a figure or an error.
  const qualityOpen = statement.qualities.some((row, index) => {
    const fig = draft.qualityFigures[row.quality] ?? EMPTY_QUALITY_FIGURES;
    return QUALITY_FIELDS.some(
      (field) =>
        fig[field.key].trim() !== "" || `${field.prefix}-${index}` in errors,
    );
  });

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;

    const nextErrors: Record<string, string> = {};
    const read = (id: string, raw: string, signed: boolean) => {
      const parsed = parseOptionalSignedKg(raw, signed);
      if (parsed.ok) return parsed.value;
      nextErrors[id] = parsed.error;
      return null;
    };
    const totals = new Map<WorkerTotalField["key"], number | null>();
    for (const field of WORKER_TOTAL_FIELDS) {
      totals.set(field.key, read(field.id, draft[field.key], field.signed));
    }
    const dyerOilKg = read("dyer-oil-kg", draft.dyerOilKg, false);

    const qualityFigures: DyerQualityFigure[] = [];
    statement.qualities.forEach((row, index) => {
      const fig = draft.qualityFigures[row.quality];
      if (!fig) return;
      const figure: DyerQualityFigure = {
        quality: row.quality,
        dyerOutKg: read(`q-out-${index}`, fig.dyerOutKg, false),
        dyerReturnedKg: read(`q-ret-${index}`, fig.dyerReturnedKg, false),
        dyerGainKg: read(`q-gain-${index}`, fig.dyerGainKg, false),
        dyerClosingKg: read(`q-close-${index}`, fig.dyerClosingKg, true),
      };
      if (
        figure.dyerOutKg !== null ||
        figure.dyerReturnedKg !== null ||
        figure.dyerGainKg !== null ||
        figure.dyerClosingKg !== null
      ) {
        qualityFigures.push(figure);
      }
    });

    setErrors(nextErrors);
    setFormError(null);
    if (Object.keys(nextErrors).length > 0) return;

    setSaving(true);
    try {
      await saveDyerStatementComparison({
        companyId,
        workerId: statement.workerId,
        month: statement.month,
        dyerReportNo: draft.dyerReportNo.trim() || null,
        dyerInvoiceNos: draft.dyerInvoiceNos.trim() || null,
        dyerOpeningKg: totals.get("dyerOpeningKg") ?? null,
        dyerOutKg: totals.get("dyerOutKg") ?? null,
        dyerReturnedKg: totals.get("dyerReturnedKg") ?? null,
        dyerOilKg,
        dyerGainKg: totals.get("dyerGainKg") ?? null,
        dyerShortageKg: totals.get("dyerShortageKg") ?? null,
        dyerClosingKg: totals.get("dyerClosingKg") ?? null,
        notes: draft.notes.trim() || null,
        qualityFigures,
      });
      toastSuccess("Worker figures saved");
      onSaved();
    } catch (failure) {
      setFormError(
        friendlyError(failure, "Could not save worker comparison figures."),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <WorkPage
      id="job-reconciliation-dyer-figures"
      width="form"
      title="Worker figures"
      description={`${statement.workerName} · ${statement.monthLabel}. Weights only, no prices.`}
      backDisabled={saving}
      onBack={requestBack}
    >
      {dialog}
      <form
        id="job-reconciliation-dyer-form"
        className="work-page-form"
        noValidate
        onSubmit={(event) => void handleSubmit(event)}
      >
        <fieldset
          disabled={saving}
          data-save-locked={saving || undefined}
          className="work-page-form"
        >
          {formError && <ScreenNotice tone="error">{formError}</ScreenNotice>}
          <div className="job-field-grid">
            <Field>
              <FieldLabel htmlFor="dyer-report-no">
                Worker report or bill
              </FieldLabel>
              <Input
                id="dyer-report-no"
                value={draft.dyerReportNo}
                onChange={(event) => {
                  const value = event.target.value;
                  patchDraft("dyer-report-no", (prev) => ({
                    ...prev,
                    dyerReportNo: value,
                  }));
                }}
                placeholder="e.g. RPT-NOV-26"
              />
            </Field>
            <KgField
              id="dyer-oil-kg"
              label="Oil and chemical"
              value={draft.dyerOilKg}
              onChange={(value) =>
                patchDraft("dyer-oil-kg", (prev) => ({
                  ...prev,
                  dyerOilKg: value,
                }))
              }
              error={errors["dyer-oil-kg"]}
            />
          </div>
          <Field>
            <FieldLabel htmlFor="dyer-invoice-nos">
              Worker invoice numbers
            </FieldLabel>
            <Input
              id="dyer-invoice-nos"
              value={draft.dyerInvoiceNos}
              onChange={(event) => {
                const value = event.target.value;
                patchDraft("dyer-invoice-nos", (prev) => ({
                  ...prev,
                  dyerInvoiceNos: value,
                }));
              }}
              placeholder={
                statement.detectedInvoices.join(", ") ||
                "e.g. 25020722, 25020740"
              }
            />
            {statement.detectedInvoices.length > 0 && (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    patchDraft("dyer-invoice-nos", (prev) => ({
                      ...prev,
                      dyerInvoiceNos: statement.detectedInvoices.join(", "),
                    }))
                  }
                >
                  Fill from arrivals ({statement.detectedInvoices.length})
                </Button>
              </div>
            )}
          </Field>

          <section className="job-batch" aria-labelledby="dyer-totals-title">
            <h2 id="dyer-totals-title" className="form-section-title">
              Month totals
            </h2>
            <div className="job-field-grid">
              {WORKER_TOTAL_FIELDS.map((field) => {
                const parsed = parseOptionalSignedKg(
                  draft[field.key],
                  field.signed,
                );
                const difference = dyerWeightDifferenceKg(
                  parsed.ok ? parsed.value : null,
                  statement.totals[field.total],
                );
                return (
                  <KgField
                    key={field.id}
                    id={field.id}
                    label={field.label}
                    value={draft[field.key]}
                    onChange={(value) =>
                      patchDraft(field.id, (prev) => ({
                        ...prev,
                        [field.key]: value,
                      }))
                    }
                    description={`Ours ${ourFigureText(field, statement)}${
                      difference !== null
                        ? ` · Difference ${signedKgText(difference)}`
                        : ""
                    }`}
                    error={errors[field.id]}
                  />
                );
              })}
            </div>
          </section>

          {statement.qualities.length > 0 && (
            <div className="ui-surface job-detail-disclosures">
              <DisclosureRow
                summary="Weights by quality"
                openWhen={qualityOpen}
              >
                {statement.qualities.map((row, index) => {
                  const fig =
                    draft.qualityFigures[row.quality] ?? EMPTY_QUALITY_FIGURES;
                  const closing = parseOptionalSignedKg(
                    fig.dyerClosingKg,
                    true,
                  );
                  const difference =
                    closing.ok && closing.value !== null
                      ? dyerWeightDifferenceKg(closing.value, row.closingKg)
                      : null;
                  return (
                    <section
                      key={row.quality}
                      className="job-batch"
                      aria-labelledby={`q-title-${index}`}
                    >
                      <div className="job-detail-head">
                        <h3
                          id={`q-title-${index}`}
                          className="form-section-title"
                        >
                          {row.quality}
                        </h3>
                        <span className="job-fact-note">
                          Our closing {signedKgText(row.closingKg)}
                          {difference !== null
                            ? ` · Difference ${signedKgText(difference)}`
                            : ""}
                        </span>
                      </div>
                      <div className="job-field-grid">
                        {QUALITY_FIELDS.map((field) => {
                          const id = `${field.prefix}-${index}`;
                          return (
                            <KgField
                              key={field.key}
                              id={id}
                              label={field.label}
                              value={fig[field.key]}
                              onChange={(value) =>
                                patchDraft(id, (prev) => ({
                                  ...prev,
                                  qualityFigures: {
                                    ...prev.qualityFigures,
                                    [row.quality]: {
                                      ...(prev.qualityFigures[row.quality] ??
                                        EMPTY_QUALITY_FIGURES),
                                      [field.key]: value,
                                    },
                                  },
                                }))
                              }
                              error={errors[id]}
                            />
                          );
                        })}
                      </div>
                    </section>
                  );
                })}
              </DisclosureRow>
            </div>
          )}

          <Field>
            <FieldLabel htmlFor="dyer-notes">Reconciliation notes</FieldLabel>
            <Textarea
              id="dyer-notes"
              rows={2}
              value={draft.notes}
              onChange={(event) => {
                const value = event.target.value;
                patchDraft("dyer-notes", (prev) => ({
                  ...prev,
                  notes: value,
                }));
              }}
              placeholder="Note reasons for weight differences, moisture or oil, or bills still awaited"
            />
          </Field>
        </fieldset>
      </form>
      <div className="work-page-actions">
        <LoadingButton
          type="submit"
          form="job-reconciliation-dyer-form"
          loading={saving}
        >
          Save worker figures
        </LoadingButton>
      </div>
    </WorkPage>
  );
}

export default function JobReconciliationPage() {
  const queryClient = useQueryClient();
  const phone = useFormFactor();
  const user = useAuth((state) => state.user);
  const activeCompanyId = useMasters((state) => state.activeCompanyId);
  const companies = useMasters((state) => state.companies);
  const companiesLoaded = useMasters((state) => state.companiesLoaded);
  const activeCompanyName = useMemo(
    () => companies.find((c) => c.id === activeCompanyId)?.name ?? "Company",
    [companies, activeCompanyId],
  );
  const accountKey = registerAccountKey(user);
  const scope = registerScopeKey(accountKey, activeCompanyId);
  const rootRef = useRef<HTMLDivElement>(null);
  const registerTitleRef = useRef<HTMLHeadingElement>(null);

  const [params, setParams] = useLiveSearchParams();
  const layers = useMemo(
    () => statementLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers } = useWorkLayers(
    statementLayers,
    setParams,
  );
  useWorkLayerMemory(rootRef, layers.length);

  // Colours come from the canonical summary query (picker fields only);
  // the company master is read at print time in handlePrintStatement,
  // never as an eager page load for a report that may never print.
  const colorsQuery = useQuery({
    ...masterListQuery(accountKey, "color", { summary: true }),
    enabled: Boolean(accountKey),
  });

  const [month, setMonth] = useState(() => currentYearMonth());
  const [selectedWorkerId, setSelectedWorkerId] = useState<string | undefined>(
    undefined,
  );
  const [recentWorkerIds, setRecentWorkerIds] = useState<string[]>([]);
  const previousMonth = shiftYearMonth(month, -1);
  const nextMonth = shiftYearMonth(month, 1);

  const lastScope = useRef(scope);
  const hadCompanyScope = useRef(Boolean(activeCompanyId));
  useEffect(() => {
    if (lastScope.current !== scope) {
      lastScope.current = scope;
      setSelectedWorkerId(undefined);
      setRecentWorkerIds([]);
      // Account, company or role changed; open task pages do not survive it.
      if (hadCompanyScope.current) closeLayers(0);
    }
    if (activeCompanyId) hadCompanyScope.current = true;
  }, [activeCompanyId, scope, closeLayers]);

  const canCompareEdit =
    canWork(user, "job_work.manage") || canWork(user, "job_work.settle");
  const canSettle = canWork(user, "job_work.settle");

  const reconciliation = useQuery({
    ...workerReconciliationQuery(
      accountKey,
      activeCompanyId,
      month,
      selectedWorkerId,
    ),
    // Keep the shown month while another loads, but never across accounts or
    // companies.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === accountKey &&
      previousQuery?.queryKey[2] === activeCompanyId
        ? previous
        : undefined,
  });
  const refreshing =
    reconciliation.isPlaceholderData && reconciliation.isFetching;
  const showLoading = useLoadingDelay(
    Boolean(accountKey && activeCompanyId) &&
      reconciliation.isPending &&
      !reconciliation.isError,
  );

  const statement = reconciliation.data?.statement ?? null;
  const workers = useMemo(
    () => reconciliation.data?.workers ?? [],
    [reconciliation.data],
  );
  const displayedWorkerId =
    (selectedWorkerId &&
    workers.some((worker) => worker.workerId === selectedWorkerId)
      ? selectedWorkerId
      : null) ??
    statement?.workerId ??
    null;
  const showWorkerPicker = workers.length > QUICK_WORKER_LIMIT;
  const quickWorkers = useMemo(
    () => selectQuickWorkers(workers, displayedWorkerId, recentWorkerIds),
    [workers, displayedWorkerId, recentWorkerIds],
  );
  const hiddenWorkerCount = workers.length - quickWorkers.length;
  const workerChipsRef = useSectionChipsScroll(displayedWorkerId);
  // Both quick-pick rows keep their selected chip in view through that
  // hook, so the fade chains onto the same callback ref.
  const workerChipsFadeRef = useScrollEdgeFadeRef(workerChipsRef);

  const chooseWorker = (workerId: string, fromPicker: boolean) => {
    setSelectedWorkerId(workerId);
    if (!showWorkerPicker) return;
    if (fromPicker || !quickWorkers.some((w) => w.workerId === workerId)) {
      setRecentWorkerIds((prev) =>
        [workerId, ...prev.filter((id) => id !== workerId)].slice(
          0,
          QUICK_WORKER_LIMIT,
        ),
      );
    }
  };

  const colorOptions = useMemo<PickerOption[]>(
    () =>
      (colorsQuery.data?.records ?? [])
        .filter((c) => c.kind === "color")
        .map((c) => ({
          id: c.id,
          name: c.code ? `${c.code} ${c.name}` : c.name,
        })),
    [colorsQuery.data],
  );

  const workerPickerOptions = useMemo<PickerOption[]>(
    () =>
      workers.map((w) => ({
        id: w.workerId,
        name: w.shortCode ? `${w.workerName} (${w.shortCode})` : w.workerName,
      })),
    [workers],
  );

  const qualityPickerOptions = useMemo<PickerOption[]>(
    () =>
      statement && statement.qualities.length > 0
        ? statement.qualities.map((q) => ({
            id: q.quality,
            name: `${q.quality} (Closing ${signedKgText(q.closingKg)})`,
          }))
        : [{ id: "Unspecified", name: "Unspecified" }],
    [statement],
  );

  const invalidateStatement = () => {
    void queryClient.invalidateQueries({ queryKey: ["job-work"] });
  };

  const handlePrintStatement = async () => {
    if (!statement) return;
    try {
      const companyRes = await appQueryClient.fetchQuery(
        masterListQuery(accountKey, "company"),
      );
      const activeCompanyMaster =
        companyRes.records.find((c) => c.id === activeCompanyId) ?? null;
      await printJobReconciliation(
        statement,
        activeCompanyMaster,
        activeCompanyName,
      );
    } catch {
      toastError("Could not prepare the A4 reconciliation report.");
    }
  };

  const handleExportCsv = () => {
    if (!statement) return;
    const csv = workerMonthlyStatementCsv(statement);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const slug = statement.workerName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");
    link.download = `job-work-reconciliation-${slug || "worker"}-${statement.month}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const wideReportActions =
    !phone && statement ? (
      <>
        <Button
          type="button"
          variant="outline"
          disabled={refreshing}
          onClick={handleExportCsv}
        >
          <Download aria-hidden />
          Export CSV
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={refreshing}
          onClick={() => void handlePrintStatement()}
        >
          <Printer aria-hidden />
          Print A4
        </Button>
      </>
    ) : null;

  const primaryAction =
    canSettle && activeCompanyId ? (
      <PagePrimaryAction
        disabled={!statement || refreshing}
        onClick={() => appendLayer({ kind: "settle" })}
        icon={<Scale aria-hidden />}
        label="Record settlement"
      />
    ) : null;

  const headerAction =
    wideReportActions || primaryAction ? (
      <>
        {wideReportActions}
        {primaryAction}
      </>
    ) : undefined;

  const renderLayer = (layer: StatementLayer, index: number) => {
    const top = index === layers.length - 1;
    const key =
      layer.kind === "dyer"
        ? `dyer:${index}`
        : layer.kind === "reverse"
          ? `reverse:${layer.id}:${index}`
          : `settle:${layer.quality ?? ""}:${index}`;
    const layerProps = {
      hidden: !top,
      inert: !top,
      "data-work-layer": index,
      className: "work-page-layer",
    };

    if (layer.kind === "dyer" && !canCompareEdit) {
      return (
        <div key={key} {...layerProps}>
          <WorkPage
            id="job-reconciliation-dyer-figures"
            width="form"
            title="Worker figures"
            onBack={() => closeLayers(index)}
          >
            <ScreenNotice tone="error">
              Editing worker figures is not available with your current access.
            </ScreenNotice>
          </WorkPage>
        </div>
      );
    }

    if (layer.kind !== "dyer" && !canSettle) {
      return (
        <div key={key} {...layerProps}>
          <WorkPage
            id="job-reconciliation-settlement-access"
            width="form"
            title="Monthly settlement"
            onBack={() => closeLayers(index)}
          >
            <ScreenNotice tone="error">
              Recording or reversing settlements is not available with your
              current access.
            </ScreenNotice>
          </WorkPage>
        </div>
      );
    }

    if (
      !statement &&
      activeCompanyId &&
      (reconciliation.isPending || reconciliation.isFetching)
    ) {
      // The layer's static chrome is known before the record lands: each kind
      // opens the same title and the same footer action whether or not the
      // month has loaded. Only the description waits, because it names the
      // worker and the month. The settlement form's own title reads its kind
      // off the statement's row, so that one keeps the placeholder bar.
      return (
        <div key={key} {...layerProps}>
          <WorkLayerSkeleton
            width="form"
            title={
              layer.kind === "dyer"
                ? "Worker figures"
                : layer.kind === "reverse"
                  ? "Reverse monthly settlement"
                  : undefined
            }
            hasDescription
            actionLabel={
              layer.kind === "dyer"
                ? "Save worker figures"
                : layer.kind === "reverse"
                  ? "Confirm reversal"
                  : "Save settlement"
            }
            onBack={() => closeLayers(index)}
          />
        </div>
      );
    }

    if (!statement || !activeCompanyId) {
      return (
        <div key={key} {...layerProps}>
          <WorkPage
            id="job-reconciliation-layer-unavailable"
            width="form"
            title={
              layer.kind === "dyer" ? "Worker figures" : "Monthly settlement"
            }
            onBack={() => closeLayers(index)}
          >
            {reconciliation.isError ? (
              <ScreenNotice
                tone="error"
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void reconciliation.refetch()}
                  >
                    Try again
                  </Button>
                }
              >
                Could not load the reconciliation for this month.
              </ScreenNotice>
            ) : (
              <ScreenNotice tone="info">
                Choose a company and worker before opening this task.
              </ScreenNotice>
            )}
          </WorkPage>
        </div>
      );
    }

    if (layer.kind === "dyer") {
      return (
        <div key={key} {...layerProps}>
          <WorkerFiguresWorkPage
            key={`${statementKey(statement)}:dyer`}
            statement={statement}
            companyId={activeCompanyId}
            onBack={() => closeLayers(index)}
            onSaved={() => {
              invalidateStatement();
              closeLayers(index);
            }}
          />
        </div>
      );
    }

    if (layer.kind === "reverse") {
      const target = statement.settlements.find((item) => item.id === layer.id);
      if (!target) {
        return (
          <div key={key} {...layerProps}>
            <WorkPage
              id="job-reconciliation-reverse-missing"
              width="form"
              title="Reverse monthly settlement"
              description={`${statement.workerName} · ${statement.monthLabel}`}
              onBack={() => closeLayers(index)}
            >
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <FileQuestionMark aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>Settlement not found</EmptyTitle>
                  <EmptyDescription>
                    It may belong to another worker or month.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            </WorkPage>
          </div>
        );
      }
      return (
        <div key={key} {...layerProps}>
          <SettlementWorkPage
            key={`${statementKey(statement)}:reverse:${target.id}`}
            statement={statement}
            companyId={activeCompanyId}
            reversingTarget={target}
            colorOptions={colorOptions}
            qualityPickerOptions={qualityPickerOptions}
            onBack={() => closeLayers(index)}
            onSaved={() => {
              invalidateStatement();
              closeLayers(index);
            }}
            onReload={() => {
              invalidateStatement();
              closeLayers(index);
            }}
          />
        </div>
      );
    }

    return (
      <div key={key} {...layerProps}>
        <SettlementWorkPage
          key={`${statementKey(statement)}:settle:${layer.quality ?? ""}`}
          statement={statement}
          companyId={activeCompanyId}
          reversingTarget={null}
          initialQuality={layer.quality}
          colorOptions={colorOptions}
          qualityPickerOptions={qualityPickerOptions}
          onBack={() => closeLayers(index)}
          onSaved={() => {
            invalidateStatement();
            closeLayers(index);
          }}
          onReload={() => {
            invalidateStatement();
            closeLayers(index);
          }}
        />
      </div>
    );
  };

  return (
    <>
      <div
        ref={rootRef}
        hidden={layers.length > 0}
        inert={layers.length > 0}
        className="work-page-host"
      >
        <PageLayout>
          <PageHeader
            title="Job work"
            titleRef={registerTitleRef}
            action={headerAction}
          />

          <JobWorkTabs active="Reconciliation" />

          {companiesLoaded && !activeCompanyId ? (
            <RegisterCard>
              <Empty className="m-3 border-0 md:m-4">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Building2 aria-hidden />
                  </EmptyMedia>
                  <EmptyTitle>Add a company first</EmptyTitle>
                  <EmptyDescription>
                    Reconciliation belongs to a company.
                  </EmptyDescription>
                </EmptyHeader>
                {canWork(user, "masters.manage") && (
                  <EmptyContent>
                    <Button
                      nativeButton={false}
                      render={<Link to="/masters?list=company" />}
                    >
                      Add company
                    </Button>
                  </EmptyContent>
                )}
              </Empty>
            </RegisterCard>
          ) : (
            activeCompanyId && (
              <>
                <section
                  className="register-section"
                  aria-label="Month and worker"
                >
                  <div className="job-reconciliation-controls">
                    <div className="job-reconciliation-month">
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        shape="circle"
                        aria-label="Previous month"
                        title="Previous month"
                        disabled={!previousMonth}
                        onClick={() => {
                          if (previousMonth) setMonth(previousMonth);
                        }}
                      >
                        <ChevronLeft aria-hidden />
                      </Button>
                      <MonthField
                        label="Month"
                        value={month}
                        onChange={(next) => {
                          if (isYearMonth(next)) setMonth(next);
                        }}
                        className="job-reconciliation-month-field"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        shape="circle"
                        aria-label="Next month"
                        title="Next month"
                        disabled={!nextMonth}
                        onClick={() => {
                          if (nextMonth) setMonth(nextMonth);
                        }}
                      >
                        <ChevronRight aria-hidden />
                      </Button>
                    </div>
                    {showWorkerPicker ? (
                      <PickerField
                        label="Worker"
                        value={displayedWorkerId}
                        onChange={(id) => {
                          if (id) chooseWorker(id, true);
                        }}
                        options={workerPickerOptions}
                        placeholder="Choose worker"
                      />
                    ) : workers.length > 0 ? (
                      <Field>
                        <FieldLabel id="statement-worker-label">
                          Worker
                        </FieldLabel>
                        <div
                          ref={workerChipsFadeRef}
                          className="section-chips job-reconciliation-workers scroll-edge-fade-x"
                          role="group"
                          aria-labelledby="statement-worker-label"
                        >
                          {quickWorkers.map((worker) => (
                            <button
                              key={worker.workerId}
                              type="button"
                              aria-pressed={
                                worker.workerId === displayedWorkerId
                              }
                              className="section-chip"
                              onClick={() =>
                                chooseWorker(worker.workerId, false)
                              }
                            >
                              <span>{worker.workerName}</span>
                              <span className="job-reconciliation-chip-figure">
                                {signedKgText(worker.closingKg)}
                              </span>
                            </button>
                          ))}
                        </div>
                      </Field>
                    ) : null}
                  </div>

                  {showWorkerPicker && (
                    <div
                      ref={workerChipsFadeRef}
                      className="section-chips job-reconciliation-workers scroll-edge-fade-x"
                      role="group"
                      aria-label="Quick pick a worker"
                    >
                      {quickWorkers.map((worker) => (
                        <button
                          key={worker.workerId}
                          type="button"
                          aria-pressed={worker.workerId === displayedWorkerId}
                          className="section-chip"
                          onClick={() => chooseWorker(worker.workerId, false)}
                        >
                          <span>{worker.workerName}</span>
                          <span className="job-reconciliation-chip-figure">
                            {signedKgText(worker.closingKg)}
                          </span>
                        </button>
                      ))}
                      {hiddenWorkerCount > 0 && (
                        <span className="job-reconciliation-more">
                          +{hiddenWorkerCount} more in the picker
                        </span>
                      )}
                    </div>
                  )}
                </section>

                {reconciliation.isError && (
                  <ScreenNotice
                    tone="error"
                    action={
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void reconciliation.refetch()}
                      >
                        Try again
                      </Button>
                    }
                  >
                    Could not load the reconciliation for this month.
                  </ScreenNotice>
                )}

                {statement ? (
                  <div
                    className="job-reconciliation-content"
                    aria-busy={refreshing || undefined}
                  >
                    <section
                      className="register-section"
                      aria-label={
                        phone
                          ? `Summary for ${statement.workerName}, ${statement.monthLabel}`
                          : undefined
                      }
                    >
                      {phone && (
                        <div className="job-reconciliation-report-actions">
                          <MoreMenu
                            label="Report actions"
                            disabled={refreshing}
                            items={[
                              {
                                id: "export-csv",
                                label: "Export CSV",
                                onSelect: handleExportCsv,
                              },
                              {
                                id: "print-a4",
                                label: "Print A4",
                                onSelect: () => {
                                  void handlePrintStatement();
                                },
                              },
                            ]}
                          />
                        </div>
                      )}
                      <MetricStrip
                        className="register-summary job-reconciliation-summary"
                        label={`Monthly summary for ${statement.workerName} (${statement.monthLabel})`}
                        pending={refreshing}
                        metrics={summaryMetrics(statement)}
                      />
                    </section>
                    <QualityBalanceSection
                      statement={statement}
                      phone={phone}
                      canSettle={canSettle}
                      refreshing={refreshing}
                      onSettle={(row) => {
                        if (!refreshing)
                          appendLayer({ kind: "settle", quality: row.quality });
                      }}
                    />
                    <WorkerComparisonSection
                      statement={statement}
                      canEdit={canCompareEdit}
                      refreshing={refreshing}
                      onEdit={() => {
                        if (!refreshing) appendLayer({ kind: "dyer" });
                      }}
                    />
                    <SettlementsSection
                      statement={statement}
                      phone={phone}
                      canSettle={canSettle}
                      refreshing={refreshing}
                      onReverse={(item) => {
                        if (!refreshing)
                          appendLayer({ kind: "reverse", id: item.id });
                      }}
                    />
                    <LedgerSection statement={statement} phone={phone} />
                  </div>
                ) : showLoading ? (
                  <StatementLoading phone={phone} canSettle={canSettle} />
                ) : !reconciliation.data && !reconciliation.isError ? (
                  // The statement's section keeps its room through the
                  // loading delay instead of appearing once the skeleton
                  // reveals.
                  <div className="register-loading-reserve" aria-hidden />
                ) : (
                  reconciliation.data && (
                    <RegisterCard>
                      <Empty className="m-3 border-0 md:m-4">
                        <EmptyHeader>
                          <EmptyMedia variant="icon">
                            <Users aria-hidden />
                          </EmptyMedia>
                          <EmptyTitle>
                            {workers.length === 0
                              ? "No job workers yet"
                              : "Choose a worker"}
                          </EmptyTitle>
                          <EmptyDescription>
                            {workers.length === 0
                              ? "Send yarn to a job worker, or mark a party as Job worker in Masters, to see its monthly reconciliation."
                              : "Pick a worker above to see the month's reconciliation."}
                          </EmptyDescription>
                        </EmptyHeader>
                      </Empty>
                    </RegisterCard>
                  )
                )}
              </>
            )
          )}
        </PageLayout>
      </div>
      {layers.map(renderLayer)}
    </>
  );
}
