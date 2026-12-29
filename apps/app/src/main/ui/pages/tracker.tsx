/**
 * Tracker: one honest sheet showing where every cone went.
 *
 * - "By order": one line per order row (party, order, denier, color, ordered,
 *   sent, good, rejected open, lost, delivered, left, weight diff).
 * - "By job worker": summary from the workers endpoint, plus yarn sent without
 *   an order clearly labelled.
 * - "No order": advance lots sent to job workers without an order.
 *
 * Cones appear first, kg second and quieter. Unknown values show "Not counted",
 * never zero or a warning. Soft highlights appear only on open rejects and lost
 * cones. Choosing any order row or lot opens its chronological story.
 */
import {
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ChartColumn, ChevronRight, Factory, SearchX } from "lucide-react";
import { fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import { roundKg } from "@kataria-syntex/shared/weight";
import type {
  JobWorkWorkerSummary,
  TrackerEntry,
  TrackerTotals,
} from "@kataria-syntex/shared/job-work-flow";
import { readTracker } from "@kataria-syntex/app-core/job-work-flow";
import { useAccess } from "@/ui/hooks/use-access";
import { jobWorkWorkersQuery, trackerQuery } from "@/lib/job-work-flow-queries";
import { masterListQuery } from "@/lib/masters-api";
import { registerAccountKey } from "@/lib/query";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { useMasters } from "@/store/masters";
import { Skeleton } from "@/ui/components/motion";
import {
  JOB_WORKER_NOUN,
  NO_ORDER_LOT_NOUN,
  ORDER_ROW_NOUN,
} from "@/ui/lib/register-nouns";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import {
  registerPeriodBounds,
  type RegisterPeriod,
  type RegisterSort,
} from "@kataria-syntex/app-core/registers";
import {
  RegisterFilterField,
  RegisterPeriodFilterField,
  RegisterToolbar,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  TABLE_ROW_ESTIMATE,
  registerPeriodLabel,
  useRegisterWindow,
  type RegisterSortOption,
} from "@/ui/components/register-controls";
import { RegisterServerEnd } from "@/ui/components/register-server-end";
import { ScreenNotice } from "@/ui/components/screen-notice";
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
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useCompactDesktopList } from "@/ui/hooks/use-compact-desktop-list";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import {
  NOT_COUNTED_LABEL,
  formatTrackerGood,
  formatTrackerQty,
  formatWeightDiff,
  trackerRowHint,
  trackerRowSubtitle,
  trackerRowTitle,
  workerWeightDiffKg,
} from "@/ui/components/tracker/tracker-format";
import { TrackerStoryDialog } from "@/ui/components/tracker/tracker-story";
import "@/ui/components/tracker/tracker.css";

type TrackerView = "orders" | "workers" | "noOrder";

const TRACKER_SORT_OPTIONS: readonly RegisterSortOption<"date">[] = [
  { label: "Date: newest first", sort: { key: "date", direction: "desc" } },
  { label: "Date: oldest first", sort: { key: "date", direction: "asc" } },
];
const TRACKER_DEFAULT_SORT: RegisterSort<"date"> = TRACKER_SORT_OPTIONS[0].sort;

type TotalItem = {
  label: string;
  primary: string;
  secondary?: string | null;
  muted?: boolean;
  tone?: "reject" | "lost";
};

function TotalsStrip({
  items,
  label,
  loading,
  stale,
}: {
  items: readonly TotalItem[];
  label: string;
  loading: boolean;
  stale: boolean;
}) {
  return (
    <div
      className="tracker-totals"
      data-stale={stale ? "" : undefined}
      aria-busy={loading || stale || undefined}
    >
      <dl className="tracker-totals-grid" aria-label={label}>
        {items.map((item) => (
          <div
            key={item.label}
            className="tracker-total-cell"
            data-tone={item.tone}
          >
            <dt className="tracker-total-label">{item.label}</dt>
            <dd
              className="tracker-total-value"
              data-muted={item.muted ? "true" : undefined}
            >
              {loading ? <Skeleton className="h-[1.2em] w-14" /> : item.primary}
            </dd>
            {loading ? (
              <span className="tracker-total-kg" aria-hidden>
                <Skeleton className="h-[1em] w-10" />
              </span>
            ) : item.secondary ? (
              <span className="tracker-total-kg">{item.secondary}</span>
            ) : null}
          </div>
        ))}
      </dl>
    </div>
  );
}

function buildEntryTotals(
  totals: TrackerTotals,
  tab: "orders" | "noOrder",
): TotalItem[] {
  const diff = formatWeightDiff(totals.weightDiffKg);
  const items: TotalItem[] = [];
  if (tab === "orders") {
    const ordered = formatTrackerQty(totals.orderedCones, totals.orderedKg);
    items.push({
      label: "Ordered",
      primary: ordered.primary,
      secondary: ordered.secondary,
      muted: ordered.muted,
    });
  }
  const sent = formatTrackerQty(totals.sentCones, totals.sentKg);
  const good = formatTrackerQty(totals.goodCones, totals.goodKg);
  const delivered = formatTrackerQty(totals.deliveredCones, totals.deliveredKg);
  items.push(
    {
      label: "Sent",
      primary: sent.primary,
      secondary: sent.secondary,
      muted: sent.muted,
    },
    {
      label: "Good",
      primary: good.primary,
      secondary: good.secondary,
      muted: good.muted,
    },
    {
      label: "Rejected",
      primary: fmtInt(totals.rejectedOpenCones),
      secondary: null,
      tone: totals.rejectedOpenCones > 0 ? "reject" : undefined,
    },
    {
      label: "Lost",
      primary: fmtInt(totals.lostCones),
      secondary: totals.lostKg > 0 ? `${fmtKg(totals.lostKg)} kg` : null,
      tone: totals.lostCones > 0 ? "lost" : undefined,
    },
    {
      label: "Delivered",
      primary: delivered.primary,
      secondary: delivered.secondary,
      muted: delivered.muted,
    },
  );
  if (tab === "orders") {
    const left = formatTrackerQty(totals.leftCones, totals.leftKg);
    items.push({
      label: "Left",
      primary: left.primary,
      secondary: left.secondary,
      muted: left.muted,
    });
  }
  items.push({
    label: "Weight diff",
    primary: diff.text,
    secondary: null,
    muted: diff.muted,
  });
  return items;
}

function buildWorkerTotals(
  workers: readonly JobWorkWorkerSummary[],
): TotalItem[] {
  let sentCones = 0;
  let sentKg = 0;
  let goodCones = 0;
  let goodKg = 0;
  let rejectedCones = 0;
  let lostCones = 0;
  let lostKg = 0;
  let pendingCones = 0;
  let pendingKg = 0;
  let diffSum = 0;
  let allDiffKnown = workers.length > 0;
  for (const worker of workers) {
    sentCones += worker.sentCones;
    sentKg = roundKg(sentKg + worker.sentKg);
    goodCones += worker.goodCones;
    goodKg = roundKg(goodKg + worker.goodKg);
    rejectedCones += worker.rejectedCones;
    lostCones += worker.lostCones;
    lostKg = roundKg(lostKg + worker.lostKg);
    pendingCones += worker.pendingCones;
    pendingKg = roundKg(pendingKg + worker.pendingKg);
    const diff = workerWeightDiffKg(worker);
    if (diff === null) allDiffKnown = false;
    else diffSum = roundKg(diffSum + diff);
  }
  const diff = formatWeightDiff(allDiffKnown ? diffSum : null);
  return [
    {
      label: "Sent",
      primary: fmtInt(sentCones),
      secondary: sentKg > 0 ? `${fmtKg(sentKg)} kg` : null,
    },
    {
      label: "Good",
      primary: fmtInt(goodCones),
      secondary: goodKg > 0 ? `${fmtKg(goodKg)} kg` : null,
    },
    {
      label: "Rejected",
      primary: fmtInt(rejectedCones),
      tone: rejectedCones > 0 ? "reject" : undefined,
    },
    {
      label: "Lost",
      primary: fmtInt(lostCones),
      secondary: lostKg > 0 ? `${fmtKg(lostKg)} kg` : null,
      tone: lostCones > 0 ? "lost" : undefined,
    },
    {
      label: "Still there",
      primary: fmtInt(pendingCones),
      secondary: pendingKg > 0 ? `${fmtKg(pendingKg)} kg` : null,
    },
    {
      label: "Weight diff",
      primary: diff.text,
      muted: diff.muted,
    },
  ];
}

function QtyCell({
  primary,
  secondary,
  muted,
  strong,
  tone,
}: {
  primary: string;
  secondary?: string | null;
  muted?: boolean;
  strong?: boolean;
  tone?: "reject" | "lost";
}) {
  return (
    <td data-tone={tone}>
      <span
        className="tracker-cell-primary"
        data-muted={muted ? "true" : undefined}
        data-strong={strong ? "true" : undefined}
        data-tone={tone}
      >
        {primary}
      </span>
      {secondary && <span className="tracker-cell-kg">{secondary}</span>}
    </td>
  );
}

const TrackerOrdersTable = memo(function TrackerOrdersTable({
  entries,
  tab,
  windowKey,
  selectedId,
  onSelect,
  footer,
}: {
  entries: readonly TrackerEntry[];
  tab: "orders" | "noOrder";
  windowKey: string;
  selectedId: string | null;
  onSelect: (entry: TrackerEntry) => void;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLTableSectionElement | null>(null);
  const tableWindow = useRegisterWindow(entries, listRef, TABLE_ROW_ESTIMATE, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const items = tableWindow.getVirtualItems();
  const bottom = tableWindow.getTotalSize() - (items.at(-1)?.end ?? 0);
  const colSpan = tab === "orders" ? 9 : 7;

  return (
    <div className="tracker-table-frame">
      <div className="tracker-table-scroll">
        <table
          className="tracker-table"
          aria-label={
            tab === "orders"
              ? "Order row tracker"
              : "Yarn sent without an order"
          }
        >
          <thead>
            <tr>
              <th scope="col" className="tracker-col-row">
                {tab === "orders" ? "Party · Order" : "Lot · Job worker"}
              </th>
              {tab === "orders" && (
                <th scope="col" className="tracker-col-num">
                  Ordered
                </th>
              )}
              <th scope="col" className="tracker-col-num">
                Sent
              </th>
              <th scope="col" className="tracker-col-num">
                Good
              </th>
              <th scope="col" className="tracker-col-num">
                Rejected
              </th>
              <th scope="col" className="tracker-col-num">
                Lost
              </th>
              <th scope="col" className="tracker-col-num">
                Delivered
              </th>
              {tab === "orders" && (
                <th scope="col" className="tracker-col-num">
                  Left
                </th>
              )}
              <th scope="col" className="tracker-col-num">
                Weight diff
              </th>
            </tr>
          </thead>
          <tbody ref={listRef}>
            <RegisterWindowRows
              items={items}
              colSpan={colSpan}
              renderRow={(virtualRow) => {
                const entry = entries[virtualRow.index];
                if (!entry) return null;
                const ordered = formatTrackerQty(
                  entry.orderedCones,
                  entry.orderedKg,
                );
                const sent = formatTrackerQty(entry.sentCones, entry.sentKg);
                const good = formatTrackerGood(entry);
                const delivered = formatTrackerQty(
                  entry.deliveredCones,
                  entry.deliveredKg,
                );
                const left = formatTrackerQty(entry.leftCones, entry.leftKg);
                const diff = formatWeightDiff(entry.weightDiffKg);
                const subtitle = trackerRowSubtitle(entry);
                const hint = trackerRowHint(entry);
                const hasReject = entry.rejectedOpenCones > 0;
                const hasLost = entry.lostCones > 0;
                return (
                  <tr
                    key={entry.id}
                    data-index={virtualRow.index}
                    data-selected={selectedId === entry.id ? "true" : undefined}
                    data-cancelled={
                      entry.stage === "cancelled" ? "true" : undefined
                    }
                    ref={tableWindow.measureElement}
                    onClick={() => onSelect(entry)}
                  >
                    <td>
                      <button
                        type="button"
                        className="tracker-row-btn"
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelect(entry);
                        }}
                      >
                        <span className="tracker-row-primary">
                          {trackerRowTitle(entry)}
                        </span>
                        {subtitle && (
                          <span className="tracker-row-secondary">
                            {subtitle}
                          </span>
                        )}
                        {hint && (
                          <span className="tracker-row-note">{hint}</span>
                        )}
                      </button>
                    </td>
                    {tab === "orders" && (
                      <QtyCell
                        primary={ordered.primary}
                        secondary={ordered.secondary}
                        muted={ordered.muted}
                      />
                    )}
                    <QtyCell
                      primary={sent.primary}
                      secondary={sent.secondary}
                      muted={sent.muted}
                    />
                    <QtyCell
                      primary={good.primary}
                      secondary={good.secondary}
                      muted={good.muted}
                    />
                    <QtyCell
                      primary={fmtInt(entry.rejectedOpenCones)}
                      tone={hasReject ? "reject" : undefined}
                    />
                    <QtyCell
                      primary={fmtInt(entry.lostCones)}
                      secondary={
                        entry.lostKg > 0 ? `${fmtKg(entry.lostKg)} kg` : null
                      }
                      tone={hasLost ? "lost" : undefined}
                    />
                    <QtyCell
                      primary={delivered.primary}
                      secondary={delivered.secondary}
                      muted={delivered.muted}
                    />
                    {tab === "orders" && (
                      <QtyCell
                        primary={left.primary}
                        secondary={left.secondary}
                        muted={left.muted}
                        strong={!left.muted}
                      />
                    )}
                    <QtyCell primary={diff.text} muted={diff.muted} />
                  </tr>
                );
              }}
            />
            <RegisterVirtualSpacer height={bottom} colSpan={colSpan} />
          </tbody>
        </table>
      </div>
      {footer}
    </div>
  );
});

const TrackerCardsList = memo(function TrackerCardsList({
  entries,
  tab,
  windowKey,
  selectedId,
  onSelect,
  footer,
}: {
  entries: readonly TrackerEntry[];
  tab: "orders" | "noOrder";
  windowKey: string;
  selectedId: string | null;
  onSelect: (entry: TrackerEntry) => void;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const cardsWindow = useRegisterWindow(entries, listRef, 184, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const items = cardsWindow.getVirtualItems();
  const totalHeight = cardsWindow.getTotalSize();

  return (
    <>
      <ul
        ref={listRef}
        className="tracker-virtual-list"
        style={{ height: totalHeight }}
        aria-label={
          tab === "orders" ? "Order row tracker" : "Yarn sent without an order"
        }
      >
        {items.map((virtualRow) => {
          const entry = entries[virtualRow.index];
          if (!entry) return null;
          const ordered = formatTrackerQty(entry.orderedCones, entry.orderedKg);
          const sent = formatTrackerQty(entry.sentCones, entry.sentKg);
          const good = formatTrackerGood(entry);
          const delivered = formatTrackerQty(
            entry.deliveredCones,
            entry.deliveredKg,
          );
          const left = formatTrackerQty(entry.leftCones, entry.leftKg);
          const diff = formatWeightDiff(entry.weightDiffKg);
          const subtitle = trackerRowSubtitle(entry);
          const hint = trackerRowHint(entry);
          const hasReject = entry.rejectedOpenCones > 0;
          const hasLost = entry.lostCones > 0;
          return (
            <li
              key={entry.id}
              data-index={virtualRow.index}
              data-last={
                virtualRow.index === entries.length - 1 ? "" : undefined
              }
              ref={cardsWindow.measureElement}
              className="tracker-virtual-card"
              style={{ transform: `translateY(${virtualRow.start}px)` }}
            >
              <button
                type="button"
                className="tracker-card"
                data-selected={selectedId === entry.id ? "true" : undefined}
                data-cancelled={
                  entry.stage === "cancelled" ? "true" : undefined
                }
                onClick={() => onSelect(entry)}
              >
                <div className="tracker-card-head">
                  <div className="tracker-card-titles">
                    <span className="tracker-card-title">
                      {trackerRowTitle(entry)}
                    </span>
                    {subtitle && (
                      <span className="tracker-card-sub">{subtitle}</span>
                    )}
                  </div>
                  <ChevronRight
                    className="size-(--icon-size-sm) shrink-0 text-muted-foreground mt-0.5"
                    aria-hidden
                  />
                </div>

                <div className="tracker-card-grid">
                  {tab === "orders" && (
                    <div className="tracker-card-stat">
                      <span className="tracker-card-stat-label">Ordered</span>
                      <span
                        className="tracker-card-stat-value"
                        data-muted={ordered.muted ? "true" : undefined}
                      >
                        {ordered.primary}
                      </span>
                      {ordered.secondary && (
                        <span className="tracker-card-stat-kg">
                          {ordered.secondary}
                        </span>
                      )}
                    </div>
                  )}
                  <div className="tracker-card-stat">
                    <span className="tracker-card-stat-label">Sent</span>
                    <span
                      className="tracker-card-stat-value"
                      data-muted={sent.muted ? "true" : undefined}
                    >
                      {sent.primary}
                    </span>
                    {sent.secondary && (
                      <span className="tracker-card-stat-kg">
                        {sent.secondary}
                      </span>
                    )}
                  </div>
                  <div className="tracker-card-stat">
                    <span className="tracker-card-stat-label">Good</span>
                    <span
                      className="tracker-card-stat-value"
                      data-muted={good.muted ? "true" : undefined}
                    >
                      {good.primary}
                    </span>
                    {good.secondary && (
                      <span className="tracker-card-stat-kg">
                        {good.secondary}
                      </span>
                    )}
                  </div>
                  <div
                    className="tracker-card-stat"
                    data-tone={hasReject ? "reject" : undefined}
                  >
                    <span className="tracker-card-stat-label">Rejected</span>
                    <span className="tracker-card-stat-value">
                      {fmtInt(entry.rejectedOpenCones)}
                    </span>
                  </div>
                  <div
                    className="tracker-card-stat"
                    data-tone={hasLost ? "lost" : undefined}
                  >
                    <span className="tracker-card-stat-label">Lost</span>
                    <span className="tracker-card-stat-value">
                      {fmtInt(entry.lostCones)}
                    </span>
                    {entry.lostKg > 0 && (
                      <span className="tracker-card-stat-kg">
                        {fmtKg(entry.lostKg)} kg
                      </span>
                    )}
                  </div>
                  <div className="tracker-card-stat">
                    <span className="tracker-card-stat-label">Delivered</span>
                    <span
                      className="tracker-card-stat-value"
                      data-muted={delivered.muted ? "true" : undefined}
                    >
                      {delivered.primary}
                    </span>
                    {delivered.secondary && (
                      <span className="tracker-card-stat-kg">
                        {delivered.secondary}
                      </span>
                    )}
                  </div>
                  {tab === "orders" && (
                    <div className="tracker-card-stat">
                      <span className="tracker-card-stat-label">Left</span>
                      <span
                        className="tracker-card-stat-value"
                        data-muted={left.muted ? "true" : undefined}
                      >
                        {left.primary}
                      </span>
                      {left.secondary && (
                        <span className="tracker-card-stat-kg">
                          {left.secondary}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="tracker-card-foot">
                  <span>Weight diff: {diff.text}</span>
                  {hint && <span>{hint}</span>}
                </div>
              </button>
            </li>
          );
        })}
      </ul>
      {footer}
    </>
  );
});

function WorkersView({
  workers,
  cards,
  onPickWorker,
  onOpenNoOrder,
}: {
  workers: readonly JobWorkWorkerSummary[];
  cards: boolean;
  onPickWorker: (workerId: string) => void;
  onOpenNoOrder: () => void;
}) {
  if (!cards) {
    return (
      <div className="tracker-table-frame">
        <div className="tracker-table-scroll">
          <table className="tracker-table" aria-label="Tracker by job worker">
            <thead>
              <tr>
                <th scope="col" className="tracker-col-worker">
                  Job worker
                </th>
                <th scope="col" className="tracker-col-worker-num">
                  Sent
                </th>
                <th scope="col" className="tracker-col-worker-num">
                  Good
                </th>
                <th scope="col" className="tracker-col-worker-num">
                  Rejected
                </th>
                <th scope="col" className="tracker-col-worker-num">
                  Lost
                </th>
                <th scope="col" className="tracker-col-worker-num">
                  Still there
                </th>
                <th scope="col" className="tracker-col-worker-num">
                  Weight diff
                </th>
              </tr>
            </thead>
            <tbody>
              {workers.map((worker) => {
                const diffKg = workerWeightDiffKg(worker);
                const diff = formatWeightDiff(diffKg);
                const goodMuted =
                  worker.uncountedLots > 0 &&
                  worker.goodCones === 0 &&
                  worker.goodKg === 0;
                return (
                  <tr
                    key={worker.jobWorkerId}
                    onClick={() => onPickWorker(worker.jobWorkerId)}
                  >
                    <td>
                      <button
                        type="button"
                        className="tracker-row-btn"
                        onClick={(event) => {
                          event.stopPropagation();
                          onPickWorker(worker.jobWorkerId);
                        }}
                      >
                        <span className="tracker-row-primary">
                          {worker.jobWorkerName}
                        </span>
                        {worker.conesOutNoOrder > 0 && (
                          <span className="tracker-row-secondary">
                            {fmtInt(worker.conesOutNoOrder)} sent without an
                            order
                          </span>
                        )}
                        {worker.uncountedLots > 0 && (
                          <span className="tracker-row-note">
                            {fmtInt(worker.uncountedLots)}{" "}
                            {worker.uncountedLots === 1 ? "lot" : "lots"} not
                            counted
                          </span>
                        )}
                      </button>
                    </td>
                    <QtyCell
                      primary={fmtInt(worker.sentCones)}
                      secondary={
                        worker.sentKg > 0 ? `${fmtKg(worker.sentKg)} kg` : null
                      }
                    />
                    <QtyCell
                      primary={
                        goodMuted ? NOT_COUNTED_LABEL : fmtInt(worker.goodCones)
                      }
                      secondary={
                        !goodMuted && worker.goodKg > 0
                          ? `${fmtKg(worker.goodKg)} kg`
                          : null
                      }
                      muted={goodMuted}
                    />
                    <QtyCell
                      primary={fmtInt(worker.rejectedCones)}
                      secondary={
                        worker.rejectedKg > 0
                          ? `${fmtKg(worker.rejectedKg)} kg`
                          : null
                      }
                      tone={worker.rejectedCones > 0 ? "reject" : undefined}
                    />
                    <QtyCell
                      primary={fmtInt(worker.lostCones)}
                      secondary={
                        worker.lostKg > 0 ? `${fmtKg(worker.lostKg)} kg` : null
                      }
                      tone={worker.lostCones > 0 ? "lost" : undefined}
                    />
                    <QtyCell
                      primary={fmtInt(worker.pendingCones)}
                      secondary={
                        worker.pendingKg > 0
                          ? `${fmtKg(worker.pendingKg)} kg`
                          : null
                      }
                      strong
                    />
                    <QtyCell primary={diff.text} muted={diff.muted} />
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {workers.some((w) => w.conesOutNoOrder > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-(--space-2) px-(--space-3) py-(--space-2-5) border-t border-border">
            <span className="text-(length:--text-meta) text-muted-foreground">
              Advance yarn sent without an order is listed separately.
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onOpenNoOrder}
            >
              View no order
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <ul className="tracker-cards" aria-label="Tracker by job worker">
      {workers.map((worker) => {
        const diffKg = workerWeightDiffKg(worker);
        const diff = formatWeightDiff(diffKg);
        const goodMuted =
          worker.uncountedLots > 0 &&
          worker.goodCones === 0 &&
          worker.goodKg === 0;
        return (
          <li key={worker.jobWorkerId}>
            <button
              type="button"
              className="tracker-card"
              onClick={() => onPickWorker(worker.jobWorkerId)}
            >
              <div className="tracker-card-head">
                <div className="tracker-card-titles">
                  <span className="tracker-card-title">
                    {worker.jobWorkerName}
                  </span>
                  {worker.conesOutNoOrder > 0 && (
                    <span className="tracker-card-sub">
                      {fmtInt(worker.conesOutNoOrder)} sent without an order
                    </span>
                  )}
                </div>
                <ChevronRight
                  className="size-(--icon-size-sm) shrink-0 text-muted-foreground mt-0.5"
                  aria-hidden
                />
              </div>

              <div className="tracker-card-grid">
                <div className="tracker-card-stat">
                  <span className="tracker-card-stat-label">Sent</span>
                  <span className="tracker-card-stat-value">
                    {fmtInt(worker.sentCones)}
                  </span>
                  {worker.sentKg > 0 && (
                    <span className="tracker-card-stat-kg">
                      {fmtKg(worker.sentKg)} kg
                    </span>
                  )}
                </div>
                <div className="tracker-card-stat">
                  <span className="tracker-card-stat-label">Good</span>
                  <span
                    className="tracker-card-stat-value"
                    data-muted={goodMuted ? "true" : undefined}
                  >
                    {goodMuted ? NOT_COUNTED_LABEL : fmtInt(worker.goodCones)}
                  </span>
                  {!goodMuted && worker.goodKg > 0 && (
                    <span className="tracker-card-stat-kg">
                      {fmtKg(worker.goodKg)} kg
                    </span>
                  )}
                </div>
                <div
                  className="tracker-card-stat"
                  data-tone={worker.rejectedCones > 0 ? "reject" : undefined}
                >
                  <span className="tracker-card-stat-label">Rejected</span>
                  <span className="tracker-card-stat-value">
                    {fmtInt(worker.rejectedCones)}
                  </span>
                </div>
                <div
                  className="tracker-card-stat"
                  data-tone={worker.lostCones > 0 ? "lost" : undefined}
                >
                  <span className="tracker-card-stat-label">Lost</span>
                  <span className="tracker-card-stat-value">
                    {fmtInt(worker.lostCones)}
                  </span>
                </div>
                <div className="tracker-card-stat">
                  <span className="tracker-card-stat-label">Still there</span>
                  <span className="tracker-card-stat-value">
                    {fmtInt(worker.pendingCones)}
                  </span>
                  {worker.pendingKg > 0 && (
                    <span className="tracker-card-stat-kg">
                      {fmtKg(worker.pendingKg)} kg
                    </span>
                  )}
                </div>
              </div>

              <div className="tracker-card-foot">
                <span>Weight diff: {diff.text}</span>
                {worker.uncountedLots > 0 && (
                  <span>
                    {fmtInt(worker.uncountedLots)}{" "}
                    {worker.uncountedLots === 1 ? "lot" : "lots"} not counted
                  </span>
                )}
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function TrackerPage() {
  const user = useAuth((state) => state.user);
  const canOpenOrders = useAccess("orders").view;
  const canOpenJobWork = useAccess("job_work").view;
  const account = registerAccountKey(user);
  const companyId = useMasters((state) => state.activeCompanyId) ?? "";
  const parties = useMasters((state) => state.parties);
  const qualities = useMasters((state) => state.qualities);
  const phone = useFormFactor();
  // Nine figure columns need a full-size window; a narrower one reads as cards
  // instead of squeezing words into each other.
  const compactDesktop = useCompactDesktopList();

  const colorQuery = useQuery({
    ...masterListQuery(account, "color"),
    enabled: Boolean(account),
  });
  const colors = useMemo(
    () => colorQuery.data?.records ?? [],
    [colorQuery.data],
  );

  const [view, setView] = useState<TrackerView>("orders");
  const [search, setSearch] = useState("");
  const queryText = useDebouncedValue(search).trim();
  const [party, setParty] = useState("");
  const [worker, setWorker] = useState("");
  const [denier, setDenier] = useState("");
  const [color, setColor] = useState("");
  const [period, setPeriod] = useState<RegisterPeriod>("all");
  const [sort, setSort] = useState<RegisterSort<"date">>(TRACKER_DEFAULT_SORT);
  const [selectedEntry, setSelectedEntry] = useState<TrackerEntry | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const dateBounds = useMemo(() => registerPeriodBounds(period), [period]);

  const trackerTab = view === "noOrder" ? "noOrder" : "orders";
  const criteria = useMemo(
    () => ({
      company: companyId,
      tab: trackerTab as "orders" | "noOrder",
      party: trackerTab === "orders" ? party || undefined : undefined,
      worker: worker || undefined,
      denier: denier || undefined,
      color: color || undefined,
      first: dateBounds?.first || undefined,
      last: dateBounds?.last || undefined,
      q: queryText || undefined,
      direction: sort.direction,
    }),
    [
      companyId,
      trackerTab,
      party,
      worker,
      denier,
      color,
      dateBounds?.first,
      dateBounds?.last,
      queryText,
      sort.direction,
    ],
  );

  const entriesQuery = useInfiniteQuery({
    ...trackerQuery(account, criteria),
    enabled: Boolean(account && companyId && view !== "workers"),
    placeholderData: (previous, nextQuery) =>
      nextQuery?.queryKey[1] === account && nextQuery?.queryKey[2] === companyId
        ? previous
        : undefined,
  });

  // Always fetch the lightweight no-order count so the "No order" tab shows
  // how much advance yarn exists even on a huge order list.
  const noOrderCountQuery = useQuery({
    queryKey: [
      "tracker",
      account,
      companyId,
      "no-order-count",
      worker,
      denier,
      color,
      dateBounds?.first ?? "",
      dateBounds?.last ?? "",
      queryText,
    ],
    enabled: Boolean(account && companyId),
    queryFn: ({ signal }) =>
      readTracker(
        {
          company: companyId,
          tab: "noOrder",
          worker: worker || undefined,
          denier: denier || undefined,
          color: color || undefined,
          first: dateBounds?.first || undefined,
          last: dateBounds?.last || undefined,
          q: queryText || undefined,
          direction: "desc",
        },
        undefined,
        signal,
      ),
  });

  const workersQuery = useQuery({
    ...jobWorkWorkersQuery(account, companyId),
    enabled: Boolean(account && companyId && view === "workers"),
  });

  const filteredWorkers = useMemo(() => {
    const all = workersQuery.data?.workers ?? [];
    const needle = queryText.toLowerCase();
    return all.filter((item) => {
      if (worker && item.jobWorkerId !== worker) return false;
      if (needle && !item.jobWorkerName.toLowerCase().includes(needle)) {
        return false;
      }
      return true;
    });
  }, [workersQuery.data, worker, queryText]);

  const pages = entriesQuery.data?.pages;
  const firstPage = pages?.[0];
  const entries = useMemo(
    () => pages?.flatMap((page) => page.entries) ?? [],
    [pages],
  );

  const partyOptions = useMemo(
    () => [
      { value: "", label: "All parties" },
      ...parties.map(({ id, name }) => ({ value: id, label: name })),
    ],
    [parties],
  );
  const workerOptions = useMemo(
    () => [
      { value: "", label: "All job workers" },
      ...parties.map(({ id, name }) => ({ value: id, label: name })),
    ],
    [parties],
  );
  const denierOptions = useMemo(
    () => [
      { value: "", label: "All deniers" },
      ...qualities.map(({ name }) => ({ value: name, label: name })),
    ],
    [qualities],
  );
  const colorOptions = useMemo(
    () => [
      { value: "", label: "All colors" },
      ...colors.map(({ id, name }) => ({ value: id, label: name })),
    ],
    [colors],
  );

  const clearFilters = useCallback(() => {
    setParty("");
    setWorker("");
    setDenier("");
    setColor("");
    setPeriod("all");
  }, []);

  const clearAll = useCallback(() => {
    setSearch("");
    clearFilters();
  }, [clearFilters]);

  const activeFilters = useMemo(() => {
    const list: { key: string; label: string; onRemove: () => void }[] = [];
    if (view === "orders" && party) {
      list.push({
        key: "party",
        label: `Party: ${parties.find((p) => p.id === party)?.name ?? party}`,
        onRemove: () => setParty(""),
      });
    }
    if (worker) {
      list.push({
        key: "worker",
        label: `Job worker: ${parties.find((p) => p.id === worker)?.name ?? worker}`,
        onRemove: () => setWorker(""),
      });
    }
    if (view !== "workers" && denier) {
      list.push({
        key: "denier",
        label: `Denier: ${denier}`,
        onRemove: () => setDenier(""),
      });
    }
    if (view !== "workers" && color) {
      list.push({
        key: "color",
        label: `Color: ${colors.find((c) => c.id === color)?.name ?? color}`,
        onRemove: () => setColor(""),
      });
    }
    if (view !== "workers" && period !== "all") {
      list.push({
        key: "period",
        label: `Period: ${registerPeriodLabel(period)}`,
        onRemove: () => setPeriod("all"),
      });
    }
    return list;
  }, [view, party, worker, denier, color, period, parties, colors]);

  const hasCriteria = Boolean(queryText) || activeFilters.length > 0;
  const noOrderCount = noOrderCountQuery.data?.count ?? 0;

  const isLoading =
    view === "workers"
      ? workersQuery.isLoading
      : entriesQuery.isLoading && !firstPage;
  const isStale =
    view === "workers"
      ? workersQuery.isFetching && Boolean(workersQuery.data)
      : entriesQuery.isPlaceholderData ||
        (entriesQuery.isFetching && Boolean(firstPage));
  const error = view === "workers" ? workersQuery.error : entriesQuery.error;

  const totalItems = useMemo<TotalItem[]>(() => {
    if (view === "workers") {
      return buildWorkerTotals(filteredWorkers);
    }
    if (firstPage) {
      return buildEntryTotals(firstPage.totals, trackerTab);
    }
    return buildEntryTotals(
      {
        orderedCones: 0,
        orderedKg: 0,
        sentCones: 0,
        sentKg: 0,
        goodCones: 0,
        goodKg: 0,
        rejectedCones: 0,
        rejectedOpenCones: 0,
        lostCones: 0,
        lostKg: 0,
        deliveredCones: 0,
        deliveredKg: 0,
        leftCones: null,
        leftKg: null,
        weightDiffKg: null,
      },
      trackerTab,
    );
  }, [view, filteredWorkers, firstPage, trackerTab]);

  const count =
    view === "workers"
      ? workersQuery.data
        ? filteredWorkers.length
        : undefined
      : firstPage
        ? firstPage.count
        : error
          ? 0
          : undefined;

  // The register answers with the filtered count alone, so the unfiltered one
  // is read separately and only while something narrows the list.
  const totalQuery = useQuery({
    queryKey: ["tracker", account, companyId, "total", trackerTab],
    enabled: Boolean(account && companyId && hasCriteria && view !== "workers"),
    queryFn: ({ signal }) =>
      readTracker(
        { company: companyId, tab: trackerTab, direction: "desc" },
        undefined,
        signal,
      ),
  });
  const total =
    view === "workers"
      ? workersQuery.data?.workers.length
      : hasCriteria
        ? totalQuery.data?.count
        : count;

  const windowKey = JSON.stringify([account, companyId, criteria, sort]);

  const viewControl = (
    <SlidingChoiceGroup
      role="group"
      aria-label="Tracker view"
      className="register-view-choices segmented-choice tracker-mode-switch"
    >
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-pressed={view === "orders"}
        data-choice-item=""
        onClick={() => setView("orders")}
      >
        <SlidingChoiceIndicator active={view === "orders"} />
        By order
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-pressed={view === "workers"}
        data-choice-item=""
        onClick={() => setView("workers")}
      >
        <SlidingChoiceIndicator active={view === "workers"} />
        By job worker
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-pressed={view === "noOrder"}
        data-choice-item=""
        onClick={() => setView("noOrder")}
      >
        <SlidingChoiceIndicator active={view === "noOrder"} />
        No order
        {noOrderCount > 0 && (
          <span className="tracker-tab-count">{fmtInt(noOrderCount)}</span>
        )}
      </Button>
    </SlidingChoiceGroup>
  );

  const footer = (
    <RegisterServerEnd
      sentinelRef={sentinelRef}
      active={entriesQuery.hasNextPage && !entriesQuery.isPlaceholderData}
      loading={entriesQuery.isFetchingNextPage}
      error={entriesQuery.isFetchNextPageError ? entriesQuery.error : null}
      load={entriesQuery.fetchNextPage}
      shown={entries.length}
      total={firstPage?.count ?? 0}
    />
  );

  const handlePickWorker = useCallback((workerId: string) => {
    setWorker(workerId);
    setView("orders");
  }, []);

  return (
    <PageLayout width="wide" className="tracker-page">
      <PageHeader title="Tracker" />

      <TotalsStrip
        items={totalItems}
        label={
          view === "workers"
            ? "Job worker totals"
            : view === "noOrder"
              ? "No order totals"
              : "Filtered totals"
        }
        loading={isLoading}
        stale={isStale}
      />

      <section className="register-section">
        <RegisterToolbar
          loading={isLoading}
          srOnlyTitle
          title="Tracker"
          count={count}
          total={total}
          search={search}
          onSearchChange={setSearch}
          searchLabel="Search tracker"
          placeholder={
            view === "workers"
              ? "Search job worker"
              : view === "noOrder"
                ? "Search lot, worker, denier or color"
                : "Search party, order, denier or color"
          }
          sort={sort}
          sortOptions={TRACKER_SORT_OPTIONS}
          onSortChange={setSort}
          filters={activeFilters}
          onClearFilters={clearFilters}
          onClearAll={clearAll}
          viewControl={phone ? undefined : viewControl}
          noun={
            view === "workers"
              ? JOB_WORKER_NOUN
              : view === "noOrder"
                ? NO_ORDER_LOT_NOUN
                : ORDER_ROW_NOUN
          }
          lead={
            phone && <div className="tracker-switch-row">{viewControl}</div>
          }
        >
          {view === "orders" && (
            <RegisterFilterField
              label="Party"
              value={party}
              options={partyOptions}
              onChange={setParty}
            />
          )}
          <RegisterFilterField
            label="Job worker"
            value={worker}
            options={workerOptions}
            onChange={setWorker}
          />
          {view !== "workers" && (
            <>
              <RegisterFilterField
                label="Denier"
                value={denier}
                options={denierOptions}
                onChange={setDenier}
              />
              <RegisterFilterField
                label="Color"
                value={color}
                options={colorOptions}
                onChange={setColor}
              />
              <RegisterPeriodFilterField
                label="Period"
                value={period}
                onChange={setPeriod}
                showPhoneRange
              />
            </>
          )}
        </RegisterToolbar>

        {error ? (
          <ScreenNotice
            tone="error"
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  void (view === "workers"
                    ? workersQuery.refetch()
                    : entriesQuery.refetch())
                }
              >
                Try again
              </Button>
            }
          >
            Could not load Tracker records.
          </ScreenNotice>
        ) : isLoading ? (
          <div
            className="grid gap-(--space-2) p-(--space-4) border border-border rounded-(--radius-surface) bg-card"
            role="status"
            aria-label="Loading tracker…"
          >
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : view === "workers" ? (
          filteredWorkers.length === 0 ? (
            <Empty className="register-empty">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  {hasCriteria ? (
                    <SearchX aria-hidden />
                  ) : (
                    <Factory aria-hidden />
                  )}
                </EmptyMedia>
                <EmptyTitle>
                  {hasCriteria
                    ? "No matching job workers"
                    : "Nothing sent to job workers yet"}
                </EmptyTitle>
                <EmptyDescription>
                  {hasCriteria
                    ? "Try clearing your filters to see every job worker."
                    : "Once yarn is sent out on a job work challan, each job worker's totals show up here."}
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                {hasCriteria ? (
                  <Button type="button" variant="outline" onClick={clearAll}>
                    Clear all
                  </Button>
                ) : (
                  canOpenJobWork && (
                    <Button
                      nativeButton={false}
                      render={<Link to="/job-work" />}
                      variant="outline"
                    >
                      Open Job work
                    </Button>
                  )
                )}
              </EmptyContent>
            </Empty>
          ) : (
            <WorkersView
              workers={filteredWorkers}
              cards={!compactDesktop}
              onPickWorker={handlePickWorker}
              onOpenNoOrder={() => setView("noOrder")}
            />
          )
        ) : entries.length === 0 ? (
          <Empty className="register-empty">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                {hasCriteria ? (
                  <SearchX aria-hidden />
                ) : (
                  <ChartColumn aria-hidden />
                )}
              </EmptyMedia>
              <EmptyTitle>
                {hasCriteria
                  ? "No matching rows"
                  : view === "noOrder"
                    ? "No yarn sent without an order"
                    : "Nothing to track yet"}
              </EmptyTitle>
              <EmptyDescription>
                {hasCriteria
                  ? "Try clearing your search or filters to see every row."
                  : view === "noOrder"
                    ? "Advance yarn sent to a job worker without an order appears here."
                    : "Add an order or send yarn to job work to compare ordered, sent, returned, rejected, lost and delivered cones here."}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              {hasCriteria ? (
                <Button type="button" variant="outline" onClick={clearAll}>
                  Clear all
                </Button>
              ) : (
                <div className="flex flex-wrap justify-center gap-(--space-2)">
                  {canOpenOrders && (
                    <Button
                      nativeButton={false}
                      render={<Link to="/orders" />}
                      variant="outline"
                    >
                      Open Orders
                    </Button>
                  )}
                  {canOpenJobWork && (
                    <Button
                      nativeButton={false}
                      render={<Link to="/job-work" />}
                      variant="outline"
                    >
                      Open Job work
                    </Button>
                  )}
                </div>
              )}
            </EmptyContent>
          </Empty>
        ) : !compactDesktop ? (
          <TrackerCardsList
            entries={entries}
            tab={trackerTab}
            windowKey={windowKey}
            selectedId={selectedEntry?.id ?? null}
            onSelect={setSelectedEntry}
            footer={footer}
          />
        ) : (
          <TrackerOrdersTable
            entries={entries}
            tab={trackerTab}
            windowKey={windowKey}
            selectedId={selectedEntry?.id ?? null}
            onSelect={setSelectedEntry}
            footer={footer}
          />
        )}
      </section>

      <TrackerStoryDialog
        companyId={companyId}
        entry={selectedEntry}
        onClose={() => setSelectedEntry(null)}
      />
    </PageLayout>
  );
}
