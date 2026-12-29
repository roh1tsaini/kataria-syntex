/**
 * Job Work: one place for everything sent to job workers, what each job worker
 * still holds, marking returns (one tap or counted), assigning advance yarn to
 * an order or color, and combining rejected cones for re-dyeing.
 */
import {
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  Building2,
  Check,
  Eye,
  PencilLine,
  Plus,
  Factory,
  RotateCcw,
  Search,
  Settings,
  Tag,
  Trash,
  X,
} from "lucide-react";
import { fmtDay, fmtInt, fmtKg } from "@kataria-syntex/shared/format";
import { NO_CHALLAN_LABEL } from "@kataria-syntex/shared/flow-core";
import type {
  JobWorkLotStateRecord,
  JobWorkRecord,
  JobWorkRejectItem,
  JobWorkWorkerSummary,
} from "@kataria-syntex/shared/job-work-flow";
import { reopenJobWorkLot } from "@kataria-syntex/app-core/job-work-flow";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  invalidateFlowQueries,
  jobWorkLotsQuery,
  jobWorkRecordDetailQuery,
  jobWorkRejectsQuery,
  jobWorkWorkersQuery,
} from "@/lib/job-work-flow-queries";
import { lazyRoute } from "@/lib/lazy-route";
import { registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import { MoreMenu } from "@/ui/components/more-menu";
import { useIdlePreload } from "@/ui/hooks/use-idle-preload";
import {
  LOT_NOUN,
  OUT_LOT_NOUN,
  REJECTED_LOT_NOUN,
} from "@/ui/lib/register-nouns";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import { useAccess } from "@/ui/hooks/use-access";
import {
  RegisterActions,
  RegisterCard,
  RegisterCardActions,
  RegisterCardFacts,
  RegisterCardHeader,
  RegisterTable,
  type RegisterAction,
} from "@/ui/components/register-card";
import {
  RegisterStatusLine,
  type RegisterActiveFilter,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  TABLE_ROW_ESTIMATE,
  useRegisterWindow,
} from "@/ui/components/register-controls";
import { RegisterServerEnd } from "@/ui/components/register-server-end";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { toast } from "@/ui/components/toast";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import { Checkbox } from "@/ui/components/ui/checkbox";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import { Skeleton } from "@/ui/components/motion";
import {
  ChallanSeriesWindowSkeleton,
  WorkLayerSkeleton,
} from "@/ui/components/work-layer-skeleton";
import { WorkPage } from "@/ui/components/work-page";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import {
  WORK_LAYER_PARAM,
  createWorkLayers,
  isWorkLayerId,
  useWorkLayerMemory,
  useWorkLayers,
} from "@/ui/lib/work-layers";
import { AssignLotDialog } from "@/ui/components/job-lots/assign-lot-dialog";
import type { RedyeSelection } from "@/ui/components/job-lots/job-work-form";
import {
  formatQtyPair,
  formatReturnedQty,
  formatSentQty,
  lotLabel,
  lotOrderSummary,
  lotStateBadge,
  lotTitleText,
  workerUncountedText,
} from "@/ui/components/job-lots/job-work-format";
import { LotContextMenu } from "@/ui/components/job-lots/lot-context-menu";
import { RemoveRejectsDialog } from "@/ui/components/job-lots/remove-rejects-dialog";
import {
  ReturnSheet,
  useMarkReturned,
} from "@/ui/components/job-lots/return-sheet";
import "@/ui/components/job-lots/job-lots.css";

const JobWorkForm = lazyRoute(() =>
  import("@/ui/components/job-lots/job-work-form").then((module) => ({
    default: module.JobWorkForm,
  })),
);
const JobWorkDetails = lazyRoute(() =>
  import("@/ui/components/job-lots/job-work-details").then((module) => ({
    default: module.JobWorkDetails,
  })),
);
const ChallanSeriesPage = lazyRoute(() =>
  import("@/ui/components/challan-series-page").then((module) => ({
    default: module.ChallanSeriesPage,
  })),
);
const PAGE_LAYERS = [JobWorkForm, JobWorkDetails];

type JobWorkLayer =
  { kind: "new" } | { kind: "series" } | { kind: "view" | "edit"; id: string };

const jobWorkLayers = createWorkLayers<JobWorkLayer>(
  (part) => {
    if (part === "new") return { kind: "new" };
    if (part === "series") return { kind: "series" };
    const match = /^(view|edit):(.+)$/.exec(part);
    if (!match || !isWorkLayerId(match[2])) return null;
    const [, kind, id] = match;
    if (kind !== "view" && kind !== "edit") return null;
    return { kind, id };
  },
  (layer) =>
    layer.kind === "new" || layer.kind === "series"
      ? layer.kind
      : `${layer.kind}:${layer.id}`,
);

type LotFilter = "out" | "returned" | "all" | "rejected";

function parseRedyeParam(raw: string | null): RedyeSelection[] {
  if (!raw) return [];
  const items: RedyeSelection[] = [];
  for (const part of raw.split(",")) {
    const [lotId, conesRaw] = part.trim().split(":");
    const cones = Number(conesRaw);
    if (lotId && Number.isInteger(cones) && cones > 0) {
      items.push({ lotId, cones });
    }
  }
  return items;
}

function parseRowsParam(raw: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

function WorkerSummarySection({
  workers,
  loading,
  selectedWorkerId,
  onSelect,
  phone,
}: {
  workers: readonly JobWorkWorkerSummary[];
  loading: boolean;
  selectedWorkerId: string | null;
  onSelect: (workerId: string | null) => void;
  phone: boolean;
}) {
  if (loading) {
    return (
      <section className="jw-workers-section" aria-label="At job workers">
        <Skeleton className="h-24 w-full rounded-(--radius-surface)" />
      </section>
    );
  }
  if (!workers.length) return null;

  return (
    <section className="jw-workers-section" aria-label="At job workers">
      <div className="jw-workers-head">
        <h2 className="jw-section-heading">At job workers</h2>
        {selectedWorkerId && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onSelect(null)}
          >
            <X aria-hidden />
            Show all job workers
          </Button>
        )}
      </div>

      {!phone ? (
        <div className="jw-workers-scroll">
          <table className="jw-workers-table">
            <thead>
              <tr>
                <th scope="col">Job worker</th>
                <th scope="col">Sent</th>
                <th scope="col">Good</th>
                <th scope="col">Rejected</th>
                <th scope="col">Lost</th>
                <th scope="col">Still there</th>
              </tr>
            </thead>
            <tbody>
              {workers.map((worker) => {
                const active = selectedWorkerId === worker.jobWorkerId;
                const uncounted = workerUncountedText(worker);
                return (
                  <tr
                    key={worker.jobWorkerId}
                    className="jw-worker-row"
                    data-active={active ? "true" : undefined}
                    onClick={() => onSelect(active ? null : worker.jobWorkerId)}
                  >
                    <td>
                      <button
                        type="button"
                        className="jw-worker-name-btn"
                        aria-pressed={active}
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelect(active ? null : worker.jobWorkerId);
                        }}
                      >
                        {worker.jobWorkerName}
                      </button>
                      {worker.conesOutNoOrder > 0 && (
                        <div className="jw-worker-sub">
                          {fmtInt(worker.conesOutNoOrder)} sent in advance, no
                          order
                        </div>
                      )}
                    </td>
                    <td>
                      {formatQtyPair(worker.sentCones, worker.sentKg) ?? "-"}
                    </td>
                    <td>
                      <div>
                        {formatQtyPair(worker.goodCones, worker.goodKg) ?? "-"}
                      </div>
                      {uncounted && (
                        <div className="jw-worker-sub">{uncounted}</div>
                      )}
                    </td>
                    <td
                      className={
                        worker.rejectedCones > 0 ? "jw-bad-ink" : undefined
                      }
                    >
                      {worker.rejectedCones > 0
                        ? fmtInt(worker.rejectedCones)
                        : "0"}
                    </td>
                    <td>
                      {worker.lostCones > 0 ? fmtInt(worker.lostCones) : "0"}
                    </td>
                    <td className="font-semibold">
                      {worker.pendingCones > 0 || worker.pendingKg > 0
                        ? (formatQtyPair(
                            worker.pendingCones,
                            worker.pendingKg > 0 ? worker.pendingKg : null,
                          ) ?? "0")
                        : "0"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="jw-workers-cards">
          {workers.map((worker) => {
            const active = selectedWorkerId === worker.jobWorkerId;
            const uncounted = workerUncountedText(worker);
            return (
              <li key={worker.jobWorkerId}>
                <button
                  type="button"
                  className="jw-worker-card"
                  data-active={active ? "true" : undefined}
                  aria-pressed={active}
                  onClick={() => onSelect(active ? null : worker.jobWorkerId)}
                >
                  <div className="jw-worker-card-top">
                    <span className="jw-worker-card-name">
                      {worker.jobWorkerName}
                    </span>
                    <span className="jw-worker-card-pending">
                      {fmtInt(worker.pendingCones)} cones
                    </span>
                  </div>
                  <div className="jw-worker-card-stats">
                    <span>Sent {fmtInt(worker.sentCones)}</span>
                    <span>Good {fmtInt(worker.goodCones)}</span>
                    {uncounted && <span>{uncounted}</span>}
                    {worker.rejectedCones > 0 && (
                      <span className="jw-bad-ink">
                        Rejected {fmtInt(worker.rejectedCones)}
                      </span>
                    )}
                    {worker.lostCones > 0 && (
                      <span>Lost {fmtInt(worker.lostCones)}</span>
                    )}
                    {worker.pendingKg > 0 && (
                      <span>{fmtKg(worker.pendingKg)} kg</span>
                    )}
                  </div>
                  {worker.conesOutNoOrder > 0 && (
                    <div className="jw-worker-sub">
                      {fmtInt(worker.conesOutNoOrder)} sent in advance, no order
                    </div>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const LotTableList = memo(function LotTableList({
  canEdit,
  lots,
  windowKey,
  showStateBadge,
  selectedIds,
  onToggleSelect,
  onToggleAll,
  actionsFor,
  onOpenRecord,
  onMarkReturned,
  onAssign,
  footer,
}: {
  /** Without Edit a lot can only be looked at. */
  canEdit: boolean;
  lots: readonly JobWorkLotStateRecord[];
  windowKey: string;
  showStateBadge: boolean;
  selectedIds: ReadonlySet<string>;
  onToggleSelect: (id: string) => void;
  onToggleAll: () => void;
  actionsFor: (lot: JobWorkLotStateRecord) => readonly RegisterAction[];
  onOpenRecord: (recordId: string) => void;
  onMarkReturned: (lot: JobWorkLotStateRecord) => void;
  onAssign: (lot: JobWorkLotStateRecord) => void;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLTableSectionElement | null>(null);
  const tableWindow = useRegisterWindow(lots, listRef, TABLE_ROW_ESTIMATE, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const tableItems = tableWindow.getVirtualItems();
  const tableBottom =
    tableWindow.getTotalSize() - (tableItems.at(-1)?.end ?? 0);
  const openLotIds = canEdit
    ? lots.filter((lot) => lot.state !== "returned").map((lot) => lot.id)
    : [];
  const allOpenSelected =
    openLotIds.length > 0 && openLotIds.every((id) => selectedIds.has(id));
  const colSpan = (showStateBadge ? 7 : 6) + (canEdit ? 1 : 0);

  return (
    <RegisterTable
      label="Job work lots"
      criteriaKey={windowKey}
      footer={footer}
    >
      <table className="data-table">
        <thead>
          <tr>
            {canEdit && (
              <th scope="col" className="w-10">
                {openLotIds.length > 0 && (
                  <Checkbox
                    aria-label="Select all open lots"
                    checked={allOpenSelected}
                    onChange={onToggleAll}
                  />
                )}
              </th>
            )}
            <th scope="col">Lot / Yarn</th>
            <th scope="col">Job worker</th>
            <th scope="col">Party / Order</th>
            <th scope="col">Sent vs back</th>
            {showStateBadge && <th scope="col">State</th>}
            <th scope="col" className="register-col-date">
              Date
            </th>
            <th scope="col" className="register-col-actions text-right">
              Actions
            </th>
          </tr>
        </thead>
        <tbody ref={listRef}>
          <RegisterWindowRows
            items={tableItems}
            colSpan={colSpan}
            renderRow={(virtualRow) => {
              const lot = lots[virtualRow.index];
              if (!lot) return null;
              const badge = lotStateBadge(lot);
              const actions = actionsFor(lot);
              const isOpen = lot.state !== "returned";
              const isUnassigned = lot.allocations.length === 0;
              return (
                <LotContextMenu key={lot.id} actions={actions}>
                  <tr
                    data-index={virtualRow.index}
                    data-opens-record=""
                    data-last={
                      virtualRow.index === lots.length - 1 ? "" : undefined
                    }
                    ref={tableWindow.measureElement}
                  >
                    {canEdit && (
                      <td>
                        {isOpen && (
                          <Checkbox
                            aria-label={`Select ${lotLabel(lot.lotNo)}`}
                            checked={selectedIds.has(lot.id)}
                            onChange={() => onToggleSelect(lot.id)}
                          />
                        )}
                      </td>
                    )}
                    <td>
                      <button
                        type="button"
                        className="record-link"
                        onClick={() => onOpenRecord(lot.recordId)}
                      >
                        <span className="record-id">
                          {lotTitleText(lot.lotNo, lot.colorLabel)}
                        </span>
                      </button>
                      <div className="table-secondary">
                        {[
                          lot.denier,
                          lot.makeChallan && lot.challanNo
                            ? lot.challanNo
                            : NO_CHALLAN_LABEL,
                          lot.isRedye ? "Re-dye" : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </td>
                    <td>{lot.jobWorkerName}</td>
                    <td>
                      <div className="text-(length:--text-dense)">
                        {lot.allocations.length === 0
                          ? "No order"
                          : lot.allocations.map((alloc, index) => (
                              <span
                                key={alloc.orderLineId}
                                className="jw-table-order"
                              >
                                {index > 0 ? ", " : null}
                                {alloc.partyName || "Order"}
                                {alloc.orderNo ? (
                                  <>
                                    {" "}
                                    <span className="jw-table-order-no">
                                      {alloc.orderNo}
                                    </span>
                                  </>
                                ) : null}
                                {alloc.cones !== null &&
                                alloc.cones !== undefined
                                  ? ` (${fmtInt(alloc.cones)})`
                                  : null}
                              </span>
                            ))}
                      </div>
                    </td>
                    <td className="tabular-nums">
                      <div>Sent {formatSentQty(lot)}</div>
                      <div className="table-secondary">
                        Back {formatReturnedQty(lot)}
                        {lot.rejectedCones > 0 ? (
                          <span className="jw-bad-ink">
                            {" "}
                            · {fmtInt(lot.rejectedCones)} rejected
                          </span>
                        ) : null}
                      </div>
                    </td>
                    {showStateBadge && (
                      <td>
                        <Badge variant={badge.variant}>{badge.label}</Badge>
                      </td>
                    )}
                    <td className="whitespace-nowrap tabular-nums text-muted-foreground">
                      {fmtDay(lot.date)}
                    </td>
                    <td className="register-col-actions" data-actions="">
                      <div className="register-row-actions jw-row-actions-group">
                        {!canEdit ? null : isOpen ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            className="whitespace-nowrap shrink-0"
                            onClick={(event) => {
                              event.stopPropagation();
                              onMarkReturned(lot);
                            }}
                          >
                            <Check aria-hidden />
                            Mark returned
                          </Button>
                        ) : isUnassigned ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            className="whitespace-nowrap shrink-0"
                            onClick={(event) => {
                              event.stopPropagation();
                              onAssign(lot);
                            }}
                          >
                            <Tag aria-hidden />
                            Assign to order
                          </Button>
                        ) : null}
                        <RegisterActions
                          record={lotLabel(lot.lotNo)}
                          actions={actions}
                        />
                      </div>
                    </td>
                  </tr>
                </LotContextMenu>
              );
            }}
          />
          <RegisterVirtualSpacer height={tableBottom} colSpan={colSpan} />
        </tbody>
      </table>
    </RegisterTable>
  );
});

const LotCardList = memo(function LotCardList({
  canEdit,
  lots,
  windowKey,
  showStateBadge,
  selectedIds,
  onToggleSelect,
  actionsFor,
  onOpenRecord,
  onMarkReturned,
  onAssign,
  footer,
}: {
  canEdit: boolean;
  lots: readonly JobWorkLotStateRecord[];
  windowKey: string;
  showStateBadge: boolean;
  selectedIds: ReadonlySet<string>;
  onToggleSelect: (id: string) => void;
  actionsFor: (lot: JobWorkLotStateRecord) => readonly RegisterAction[];
  onOpenRecord: (recordId: string) => void;
  onMarkReturned: (lot: JobWorkLotStateRecord) => void;
  onAssign: (lot: JobWorkLotStateRecord) => void;
  footer: ReactNode;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const cardsWindow = useRegisterWindow(lots, listRef, 148, {
    enabled: true,
    anchorIsList: true,
    windowKey,
  });
  const cardsItems = cardsWindow.getVirtualItems();
  const cardsHeight = cardsWindow.getTotalSize();

  return (
    <>
      <ul
        ref={listRef}
        className="receipt-cards register-virtual-list"
        style={{ height: cardsHeight }}
      >
        {cardsItems.map((virtualRow) => {
          const lot = lots[virtualRow.index];
          if (!lot) return null;
          const badge = lotStateBadge(lot);
          const isOpen = lot.state !== "returned";
          const isUnassigned = lot.allocations.length === 0;
          return (
            <li
              key={lot.id}
              data-index={virtualRow.index}
              data-last={virtualRow.index === lots.length - 1 ? "" : undefined}
              ref={cardsWindow.measureElement}
              className="receipt-card"
              style={{ transform: `translateY(${virtualRow.start}px)` }}
            >
              <RegisterCardHeader
                quantity={
                  <div className="receipt-weight">
                    {lot.sentCones !== null ? (
                      <>
                        <span className="receipt-weight-value">
                          {fmtInt(lot.sentCones)}
                          <span className="receipt-weight-unit">cones</span>
                        </span>
                        {lot.sentKg !== null && (
                          <p className="receipt-weight-stock">
                            {fmtKg(lot.sentKg)} kg
                          </p>
                        )}
                      </>
                    ) : lot.sentKg !== null ? (
                      <span className="receipt-weight-value">
                        {fmtKg(lot.sentKg)}
                        <span className="receipt-weight-unit">kg</span>
                      </span>
                    ) : (
                      <span className="receipt-weight-value">-</span>
                    )}
                  </div>
                }
              >
                <div className="flex items-start gap-(--space-2)">
                  {canEdit && isOpen && (
                    <Checkbox
                      aria-label={`Select ${lotLabel(lot.lotNo)}`}
                      checked={selectedIds.has(lot.id)}
                      onChange={() => onToggleSelect(lot.id)}
                    />
                  )}
                  <button
                    type="button"
                    className="receipt-title text-left"
                    onClick={() => onOpenRecord(lot.recordId)}
                  >
                    <span className="record-id">
                      {lotTitleText(lot.lotNo, lot.colorLabel, lot.denier)}
                    </span>
                  </button>
                </div>
              </RegisterCardHeader>
              <RegisterCardFacts
                facts={[
                  lot.jobWorkerName,
                  fmtDay(lot.date),
                  lot.makeChallan && lot.challanNo
                    ? lot.challanNo
                    : NO_CHALLAN_LABEL,
                  lotOrderSummary(lot.allocations),
                  lot.hasReturn ? `Back ${formatReturnedQty(lot)}` : null,
                  lot.rejectedCones > 0
                    ? `${fmtInt(lot.rejectedCones)} rejected`
                    : null,
                ]}
              />
              <RegisterCardActions
                status={
                  showStateBadge || lot.state === "partial" ? (
                    <Badge variant={badge.variant}>{badge.label}</Badge>
                  ) : (
                    <span aria-hidden />
                  )
                }
              >
                {!canEdit ? null : isOpen ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onMarkReturned(lot)}
                  >
                    Mark returned
                  </Button>
                ) : isUnassigned ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onAssign(lot)}
                  >
                    Assign to order
                  </Button>
                ) : null}
                <RegisterActions
                  record={lotLabel(lot.lotNo)}
                  actions={actionsFor(lot)}
                />
              </RegisterCardActions>
            </li>
          );
        })}
      </ul>
      {footer}
    </>
  );
});

function RejectedListSection({
  canEdit,
  rejects,
  loading,
  error,
  onRetry,
  selectedIds,
  onToggle,
  onSendRedye,
  onRemove,
}: {
  canEdit: boolean;
  rejects: readonly JobWorkRejectItem[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  selectedIds: ReadonlySet<string>;
  onToggle: (lotId: string) => void;
  onSendRedye: () => void;
  onRemove: (item: JobWorkRejectItem) => void;
}) {
  const selectedTotal = useMemo(
    () =>
      rejects
        .filter((item) => selectedIds.has(item.lotId))
        .reduce((sum, item) => sum + item.availableCones, 0),
    [rejects, selectedIds],
  );

  if (error) {
    return (
      <ScreenNotice
        tone="error"
        action={
          <Button variant="outline" size="sm" onClick={onRetry}>
            Try again
          </Button>
        }
      >
        {error}
      </ScreenNotice>
    );
  }
  if (loading) {
    return <Skeleton className="h-28 w-full rounded-(--radius-surface)" />;
  }
  if (!rejects.length) {
    return (
      <Empty className="register-empty">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Factory aria-hidden />
          </EmptyMedia>
          <EmptyTitle>No rejected cones</EmptyTitle>
          <EmptyDescription>
            Cones marked rejected on a return show up here ready to combine and
            send for re-dyeing.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="grid gap-(--space-3)">
      {selectedIds.size > 0 && (
        <div className="jw-bulk-bar" role="status">
          <span className="jw-bulk-count">
            {fmtInt(selectedTotal)} cones selected
          </span>
          <div className="jw-bulk-actions">
            <Button type="button" size="sm" onClick={onSendRedye}>
              <Factory aria-hidden />
              Send for re-dyeing
            </Button>
          </div>
        </div>
      )}

      <ul className="jw-reject-list" aria-label="Rejected cones">
        {rejects.map((item) => {
          const checked = selectedIds.has(item.lotId);
          const info = (
            <div className="jw-reject-info">
              <div className="jw-reject-title">
                {lotTitleText(item.lotNo, item.colorLabel, item.denier)}
              </div>
              <div className="jw-reject-meta">
                {item.jobWorkerName} · {fmtDay(item.date)}
                {item.allocations.length
                  ? ` · ${lotOrderSummary(item.allocations)}`
                  : " · No order"}
              </div>
            </div>
          );
          return (
            <li
              key={item.lotId}
              className="jw-reject-row"
              data-selected={checked ? "true" : undefined}
            >
              {canEdit ? (
                <label className="jw-reject-check">
                  <Checkbox
                    checked={checked}
                    onChange={() => onToggle(item.lotId)}
                  />
                  {info}
                </label>
              ) : (
                <div className="jw-reject-check">{info}</div>
              )}
              <div className="jw-reject-end">
                <span className="jw-reject-count">
                  {fmtInt(item.availableCones)} rejected
                </span>
                {canEdit && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onRemove(item)}
                  >
                    <Trash aria-hidden />
                    Remove
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function JobWorkEditLayer({
  companyId,
  recordId,
  onBack,
  onSaved,
}: {
  companyId: string;
  recordId: string;
  onBack: () => void;
  onSaved: () => void;
}) {
  const account = useAuth((state) => registerAccountKey(state.user));
  const detailQuery = useQuery({
    ...jobWorkRecordDetailQuery(account, companyId, recordId),
    enabled: Boolean(account && companyId && recordId),
  });
  if (detailQuery.isPending) {
    return (
      <WorkLayerSkeleton width="wide" title="Edit job work" onBack={onBack} />
    );
  }
  if (detailQuery.isError || !detailQuery.data) {
    return (
      <WorkPage
        id="job-work-edit-error"
        width="compact"
        title="Edit job work"
        onBack={onBack}
      >
        <ScreenNotice tone="error">
          {friendlyError(
            detailQuery.error,
            "This job work record could not be loaded.",
          )}
        </ScreenNotice>
      </WorkPage>
    );
  }
  return (
    <JobWorkForm
      companyId={companyId}
      initialRecord={detailQuery.data.record}
      lotStates={detailQuery.data.lotStates}
      onBack={onBack}
      onSaved={onSaved}
    />
  );
}

export function JobWorkPage() {
  useIdlePreload(PAGE_LAYERS);
  const phone = useFormFactor();
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const companyId = useMasters((state) => state.activeCompanyId);
  const companiesLoaded = useMasters((state) => state.companiesLoaded);
  const canEdit = useAccess("job_work").edit;
  // Series settings are saved with Challans access.
  const canEditSeries = useAccess("challans").edit;

  const [params, setParams] = useLiveSearchParams();
  const layers = useMemo(
    () => jobWorkLayers.parse(params.get(WORK_LAYER_PARAM)),
    [params],
  );
  const { appendLayer, closeLayers, replaceLayers } = useWorkLayers(
    jobWorkLayers,
    setParams,
  );
  const push = appendLayer;
  const pop = useCallback(
    () => closeLayers(Math.max(0, layers.length - 1)),
    [closeLayers, layers.length],
  );
  const replace = useCallback(
    (next: JobWorkLayer) => replaceLayers([next]),
    [replaceLayers],
  );
  const rootRef = useRef<HTMLDivElement>(null);
  useWorkLayerMemory(rootRef, layers.length);

  // Capture handoff query params (`rows=` and `redye=`) before cleaning URL.
  const [handoffRows, setHandoffRows] = useState<string[]>([]);
  const [handoffRedye, setHandoffRedye] = useState<RedyeSelection[]>([]);

  useEffect(() => {
    const rawRows = params.get("rows");
    const rawRedye = params.get("redye");
    if (!rawRows && !rawRedye) return;
    if (rawRows) setHandoffRows(parseRowsParam(rawRows));
    if (rawRedye) setHandoffRedye(parseRedyeParam(rawRedye));
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("rows");
        next.delete("redye");
        if (!next.get(WORK_LAYER_PARAM)) {
          next.set(WORK_LAYER_PARAM, "new");
        }
        return next;
      },
      { replace: true },
    );
  }, [params, setParams]);

  const [filter, setFilter] = useState<LotFilter>("out");
  const [selectedWorkerId, setSelectedWorkerId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search).trim();
  const [selectedLotIds, setSelectedLotIds] = useState<Set<string>>(new Set());
  const [selectedRejectIds, setSelectedRejectIds] = useState<Set<string>>(
    new Set(),
  );
  const [returnSheetLotIds, setReturnSheetLotIds] = useState<string[] | null>(
    null,
  );
  const [assignLot, setAssignLot] = useState<JobWorkLotStateRecord | null>(
    null,
  );
  const [removeRejectItem, setRemoveRejectItem] =
    useState<JobWorkRejectItem | null>(null);
  const oneTapReturn = useMarkReturned(companyId ?? "");
  const [editSeed, setEditSeed] = useState<{
    record: JobWorkRecord;
    lotStates: JobWorkLotStateRecord[];
  } | null>(null);

  const queryState: "out" | "returned" | "all" =
    filter === "rejected" ? "all" : filter;

  const workersQuery = useQuery({
    ...jobWorkWorkersQuery(account, companyId ?? ""),
    enabled: Boolean(account && companyId),
  });

  const rejectsQuery = useQuery({
    ...jobWorkRejectsQuery(account, companyId ?? ""),
    enabled: Boolean(account && companyId),
  });

  const lotsCriteria = useMemo(
    () => ({
      company: companyId ?? "",
      worker: selectedWorkerId ?? undefined,
      state: queryState,
      unassigned: false,
      q: debouncedSearch || undefined,
    }),
    [companyId, selectedWorkerId, queryState, debouncedSearch],
  );

  const lotsQuery = useInfiniteQuery({
    ...jobWorkLotsQuery(account, lotsCriteria),
    enabled: Boolean(account && companyId && filter !== "rejected"),
  });

  const lots = useMemo(
    () => lotsQuery.data?.pages.flatMap((page) => page.lots) ?? [],
    [lotsQuery.data],
  );
  const summary = lotsQuery.data?.pages.at(-1)?.summary;
  const workers = useMemo(
    () => workersQuery.data?.workers ?? [],
    [workersQuery.data],
  );
  const rejects = useMemo(
    () => rejectsQuery.data?.rejects ?? [],
    [rejectsQuery.data],
  );

  const clearSelection = useCallback(() => {
    setSelectedLotIds(new Set());
  }, []);

  const toggleLotSelection = useCallback((id: string) => {
    setSelectedLotIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleAllOpenLots = useCallback(() => {
    const openIds = lots
      .filter((lot) => lot.state !== "returned")
      .map((lot) => lot.id);
    setSelectedLotIds((prev) => {
      if (openIds.length > 0 && openIds.every((id) => prev.has(id))) {
        return new Set();
      }
      return new Set(openIds);
    });
  }, [lots]);

  const toggleRejectSelection = useCallback((lotId: string) => {
    setSelectedRejectIds((prev) => {
      const next = new Set(prev);
      if (next.has(lotId)) next.delete(lotId);
      else next.add(lotId);
      return next;
    });
  }, []);

  const handleSendRedye = useCallback(() => {
    const picked = rejects
      .filter((item) => selectedRejectIds.has(item.lotId))
      .map((item) => ({ lotId: item.lotId, cones: item.availableCones }));
    if (!picked.length) return;
    setHandoffRows([]);
    setHandoffRedye(picked);
    setSelectedRejectIds(new Set());
    push({ kind: "new" });
  }, [rejects, selectedRejectIds, push]);

  const handleReopenLot = useCallback(
    async (lot: JobWorkLotStateRecord) => {
      if (!companyId) return;
      try {
        await reopenJobWorkLot(companyId, lot.id);
        await invalidateFlowQueries(companyId);
        toast.success(`${lotLabel(lot.lotNo)} reopened`);
      } catch (error) {
        toast.error("Could not reopen lot", {
          description: friendlyError(error),
        });
      }
    },
    [companyId],
  );

  const actionsFor = useCallback(
    (lot: JobWorkLotStateRecord): readonly RegisterAction[] => {
      const items: RegisterAction[] = [
        {
          label: "View record",
          name: `View ${lotLabel(lot.lotNo)}`,
          icon: Eye,
          onSelect: () => push({ kind: "view", id: lot.recordId }),
        },
        {
          label: "Edit record",
          name: `Edit ${lotLabel(lot.lotNo)}`,
          icon: PencilLine,
          onSelect: () => {
            setEditSeed(null);
            push({ kind: "edit", id: lot.recordId });
          },
        },
      ];
      // Everything below changes the lot.
      if (!canEdit) return items.slice(0, 1);
      if (lot.state !== "returned") {
        items.push({
          label: "Mark returned",
          name: `Mark ${lotLabel(lot.lotNo)} returned`,
          icon: Check,
          onSelect: () => {
            void oneTapReturn.markReturned([lot.id], {
              label: lotLabel(lot.lotNo),
            });
          },
        });
        items.push({
          label: "Return with count",
          name: `Return ${lotLabel(lot.lotNo)} with count`,
          icon: PencilLine,
          onSelect: () => setReturnSheetLotIds([lot.id]),
        });
      } else {
        items.push({
          label: "Reopen",
          name: `Reopen ${lotLabel(lot.lotNo)}`,
          icon: RotateCcw,
          onSelect: () => void handleReopenLot(lot),
        });
      }
      items.push({
        label: lot.allocations.length
          ? "Edit color / order"
          : "Assign to order",
        name: `Assign ${lotLabel(lot.lotNo)}`,
        icon: Tag,
        onSelect: () => setAssignLot(lot),
      });
      return items;
    },
    [push, handleReopenLot, oneTapReturn, canEdit],
  );

  const openNewForm = useCallback(() => {
    setHandoffRows([]);
    setHandoffRedye([]);
    push({ kind: "new" });
  }, [push]);

  const sentinelRef = useRef<HTMLDivElement>(null);
  const windowKey = useMemo(
    () =>
      JSON.stringify([
        companyId,
        selectedWorkerId,
        queryState,
        debouncedSearch,
      ]),
    [companyId, selectedWorkerId, queryState, debouncedSearch],
  );

  const activeLayer = layers.at(-1) ?? null;

  // Render active work layer (new send, view record, edit record, series).
  if (activeLayer && companyId) {
    if (activeLayer.kind === "new") {
      return (
        <LazyLoadBoundary
          fallback={
            <WorkPage
              id="job-work-new-err"
              width="wide"
              title="New Job Work Challan"
              onBack={pop}
            >
              <ScreenNotice tone="error">
                This form could not load. Close it and try again.
              </ScreenNotice>
            </WorkPage>
          }
        >
          <Suspense
            fallback={
              <WorkLayerSkeleton
                width="wide"
                title="New Job Work Challan"
                onBack={pop}
              />
            }
          >
            <JobWorkForm
              companyId={companyId}
              orderRowIds={handoffRows}
              redyeSelections={handoffRedye}
              onBack={() => {
                setHandoffRows([]);
                setHandoffRedye([]);
                pop();
              }}
              onSaved={() => {
                setHandoffRows([]);
                setHandoffRedye([]);
                pop();
              }}
            />
          </Suspense>
        </LazyLoadBoundary>
      );
    }
    if (activeLayer.kind === "series") {
      return (
        <LazyLoadBoundary
          fallback={
            <WorkPage
              id="series-err"
              width="wide"
              title="Challan series"
              onBack={pop}
            >
              <ScreenNotice tone="error">
                Could not load challan series.
              </ScreenNotice>
            </WorkPage>
          }
        >
          <Suspense fallback={<ChallanSeriesWindowSkeleton />}>
            <ChallanSeriesPage
              companyId={companyId}
              onBack={pop}
              onSaved={pop}
            />
          </Suspense>
        </LazyLoadBoundary>
      );
    }
    if (activeLayer.kind === "view") {
      return (
        <LazyLoadBoundary
          fallback={
            <WorkPage
              id="job-work-view-err"
              width="compact"
              title="Job work"
              onBack={pop}
            >
              <ScreenNotice tone="error">
                This record could not load.
              </ScreenNotice>
            </WorkPage>
          }
        >
          <Suspense
            fallback={
              <WorkLayerSkeleton
                width="compact"
                hasDescription
                title="Job work"
                onBack={pop}
              />
            }
          >
            <JobWorkDetails
              companyId={companyId}
              recordId={activeLayer.id}
              onBack={pop}
              onEdit={(record, lotStates) => {
                setEditSeed({ record, lotStates });
                push({ kind: "edit", id: record.id });
              }}
              onOpenRecord={(targetId) =>
                replace({ kind: "view", id: targetId })
              }
              onDeleted={pop}
            />
          </Suspense>
        </LazyLoadBoundary>
      );
    }
    if (activeLayer.kind === "edit") {
      const seeded = editSeed?.record.id === activeLayer.id ? editSeed : null;
      return (
        <LazyLoadBoundary
          fallback={
            <WorkPage
              id="job-work-edit-err"
              width="wide"
              title="Edit job work"
              onBack={pop}
            >
              <ScreenNotice tone="error">
                This form could not load.
              </ScreenNotice>
            </WorkPage>
          }
        >
          <Suspense
            fallback={
              <WorkLayerSkeleton
                width="wide"
                title="Edit job work"
                onBack={pop}
              />
            }
          >
            {seeded ? (
              <JobWorkForm
                companyId={companyId}
                initialRecord={seeded.record}
                lotStates={seeded.lotStates}
                onBack={pop}
                onSaved={pop}
              />
            ) : (
              <JobWorkEditLayer
                companyId={companyId}
                recordId={activeLayer.id}
                onBack={pop}
                onSaved={pop}
              />
            )}
          </Suspense>
        </LazyLoadBoundary>
      );
    }
  }

  const endFooter = (
    <RegisterServerEnd
      sentinelRef={sentinelRef}
      active={Boolean(lotsQuery.hasNextPage && lots.length > 0)}
      loading={lotsQuery.isFetchingNextPage}
      error={lotsQuery.isFetchNextPageError ? lotsQuery.error : null}
      load={lotsQuery.fetchNextPage}
      shown={lots.length}
      total={summary?.count ?? lots.length}
    />
  );

  const openCount = (summary?.outCount ?? 0) + (summary?.partialCount ?? 0);
  const returnedCount = summary?.returnedCount ?? 0;
  const lotFilters: RegisterActiveFilter[] = [
    ...(filter === "returned"
      ? [
          {
            key: "state",
            label: "Returned",
            onRemove: () => {
              setFilter("all");
              clearSelection();
            },
          },
        ]
      : []),
    ...(selectedWorkerId
      ? [
          {
            key: "worker",
            label: `Job worker: ${
              workers.find((item) => item.jobWorkerId === selectedWorkerId)
                ?.jobWorkerName ?? "Selected"
            }`,
            onRemove: () => {
              setSelectedWorkerId(null);
              clearSelection();
            },
          },
        ]
      : []),
  ];
  const clearLotFilters = () => {
    setSearch("");
    setSelectedWorkerId(null);
    if (filter === "returned") setFilter("all");
    clearSelection();
  };
  const totalLots = summary?.total ?? 0;

  return (
    <div ref={rootRef}>
      <PageLayout width="wide">
        <PageHeader
          title="Job work"
          action={
            canEdit && (
              <div className="flex flex-wrap items-center justify-end gap-2">
                <MoreMenu
                  label="More job work actions"
                  items={
                    canEditSeries
                      ? [
                          {
                            id: "series",
                            label: "Challan series",
                            icon: Settings,
                            onSelect: () => push({ kind: "series" }),
                          },
                        ]
                      : []
                  }
                />
                <PagePrimaryAction
                  type="button"
                  icon={<Plus aria-hidden />}
                  label={phone ? "New challan" : "New Job Work Challan"}
                  onClick={openNewForm}
                  disabled={!companyId}
                />
              </div>
            )
          }
        />

        {!companyId ? (
          companiesLoaded ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Building2 aria-hidden />
                </EmptyMedia>
                <EmptyTitle>Choose a company</EmptyTitle>
                <EmptyDescription>
                  Select a firm to see its job work.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : null
        ) : (
          <div className="jw-page">
            <WorkerSummarySection
              workers={workers}
              loading={workersQuery.isPending}
              selectedWorkerId={selectedWorkerId}
              onSelect={(id) => {
                setSelectedWorkerId(id);
                clearSelection();
              }}
              phone={phone}
            />

            <div className="jw-section-bar">
              <div
                className="section-chips"
                role="group"
                aria-label="Filter job work"
              >
                <button
                  type="button"
                  className="section-chip"
                  aria-pressed={filter === "out"}
                  onClick={() => {
                    setFilter("out");
                    clearSelection();
                  }}
                >
                  With job worker
                  {openCount > 0 && (
                    <span className="section-chip-count tabular-nums">
                      {fmtInt(openCount)}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className="section-chip"
                  aria-pressed={filter === "returned"}
                  onClick={() => {
                    setFilter("returned");
                    clearSelection();
                  }}
                >
                  Returned
                  {returnedCount > 0 && (
                    <span className="section-chip-count tabular-nums">
                      {fmtInt(returnedCount)}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className="section-chip"
                  aria-pressed={filter === "all"}
                  onClick={() => {
                    setFilter("all");
                    clearSelection();
                  }}
                >
                  All
                  {totalLots > 0 && (
                    <span className="section-chip-count tabular-nums">
                      {fmtInt(totalLots)}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className="section-chip"
                  aria-pressed={filter === "rejected"}
                  onClick={() => {
                    setFilter("rejected");
                    clearSelection();
                  }}
                >
                  Rejected
                  {rejects.length > 0 && (
                    <span className="section-chip-count tabular-nums">
                      {fmtInt(rejects.length)}
                    </span>
                  )}
                </button>
              </div>

              {filter !== "rejected" && (
                <InputGroup className="jw-search" role="search">
                  <InputGroupAddon align="inline-start">
                    <Search aria-hidden />
                  </InputGroupAddon>
                  <InputGroupInput
                    type="search"
                    aria-label="Search lots"
                    placeholder="Search lot, denier, color or worker"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                  {search && (
                    <InputGroupAddon align="inline-end">
                      <InputGroupButton
                        size="icon-xs"
                        aria-label="Clear search"
                        onClick={() => setSearch("")}
                      >
                        <X aria-hidden />
                      </InputGroupButton>
                    </InputGroupAddon>
                  )}
                </InputGroup>
              )}
            </div>

            {filter !== "rejected" && selectedLotIds.size > 0 && (
              <div className="jw-bulk-bar" role="status">
                <span className="jw-bulk-count">
                  {fmtInt(selectedLotIds.size)}{" "}
                  {selectedLotIds.size === 1 ? "lot" : "lots"} selected
                </span>
                <div className="jw-bulk-actions">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={clearSelection}
                  >
                    Clear
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={oneTapReturn.isPending}
                    onClick={() => {
                      const ids = [...selectedLotIds];
                      void oneTapReturn.markReturned(ids, {
                        onReturned: clearSelection,
                      });
                    }}
                  >
                    <Check aria-hidden />
                    Mark returned
                  </Button>
                </div>
              </div>
            )}

            <RegisterStatusLine
              {...(filter === "rejected"
                ? {
                    noun: REJECTED_LOT_NOUN,
                    count: rejectsQuery.data?.rejects.length,
                    loading: rejectsQuery.isPending,
                    filters: [],
                  }
                : {
                    noun: filter === "out" ? OUT_LOT_NOUN : LOT_NOUN,
                    count: summary?.count,
                    total:
                      filter === "out" ? summary?.openTotal : summary?.total,
                    loading: lotsQuery.isPending,
                    search: debouncedSearch,
                    onSearchChange: setSearch,
                    filters: lotFilters,
                  })}
              onClearAll={clearLotFilters}
            />

            {filter === "rejected" ? (
              <RejectedListSection
                canEdit={canEdit}
                rejects={rejects}
                loading={rejectsQuery.isPending}
                error={
                  rejectsQuery.isError
                    ? friendlyError(rejectsQuery.error)
                    : null
                }
                onRetry={() => void rejectsQuery.refetch()}
                selectedIds={selectedRejectIds}
                onToggle={toggleRejectSelection}
                onSendRedye={handleSendRedye}
                onRemove={setRemoveRejectItem}
              />
            ) : (
              <RegisterCard>
                {lotsQuery.isError ? (
                  <div className="m-3 md:m-4">
                    <ScreenNotice
                      tone="error"
                      action={
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void lotsQuery.refetch()}
                        >
                          Try again
                        </Button>
                      }
                    >
                      {friendlyError(lotsQuery.error)}
                    </ScreenNotice>
                  </div>
                ) : lotsQuery.isPending ? (
                  <div
                    className="p-4 grid gap-(--space-2)"
                    role="status"
                    aria-label="Loading job work lots…"
                  >
                    <Skeleton className="h-12 w-full" />
                    <Skeleton className="h-12 w-full" />
                    <Skeleton className="h-12 w-full" />
                  </div>
                ) : lots.length === 0 ? (
                  <Empty className="register-empty">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <Factory aria-hidden />
                      </EmptyMedia>
                      <EmptyTitle>
                        {selectedWorkerId || debouncedSearch
                          ? "No matching lots"
                          : filter === "out"
                            ? "Nothing with job workers"
                            : "No job work yet"}
                      </EmptyTitle>
                      <EmptyDescription>
                        {selectedWorkerId || debouncedSearch
                          ? "Clear your filters to see all lots."
                          : canEdit
                            ? "Send yarn to a job worker to track cones, returns and rejects here."
                            : "Yarn sent to job workers shows here."}
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : !phone ? (
                  <LotTableList
                    canEdit={canEdit}
                    lots={lots}
                    windowKey={windowKey}
                    showStateBadge={filter !== "out"}
                    selectedIds={selectedLotIds}
                    onToggleSelect={toggleLotSelection}
                    onToggleAll={toggleAllOpenLots}
                    actionsFor={actionsFor}
                    onOpenRecord={(recordId) =>
                      push({ kind: "view", id: recordId })
                    }
                    onMarkReturned={(lot) => {
                      void oneTapReturn.markReturned([lot.id], {
                        label: lotLabel(lot.lotNo),
                      });
                    }}
                    onAssign={setAssignLot}
                    footer={endFooter}
                  />
                ) : (
                  <LotCardList
                    canEdit={canEdit}
                    lots={lots}
                    windowKey={windowKey}
                    showStateBadge={filter !== "out"}
                    selectedIds={selectedLotIds}
                    onToggleSelect={toggleLotSelection}
                    actionsFor={actionsFor}
                    onOpenRecord={(recordId) =>
                      push({ kind: "view", id: recordId })
                    }
                    onMarkReturned={(lot) => {
                      void oneTapReturn.markReturned([lot.id], {
                        label: lotLabel(lot.lotNo),
                      });
                    }}
                    onAssign={setAssignLot}
                    footer={endFooter}
                  />
                )}
              </RegisterCard>
            )}
          </div>
        )}

        {oneTapReturn.sheet}
        {companyId && returnSheetLotIds && (
          <ReturnSheet
            companyId={companyId}
            lotIds={returnSheetLotIds}
            onClose={() => setReturnSheetLotIds(null)}
            onReturned={clearSelection}
          />
        )}
        {companyId && assignLot && (
          <AssignLotDialog
            companyId={companyId}
            lot={assignLot}
            onClose={() => setAssignLot(null)}
          />
        )}
        {companyId && removeRejectItem && (
          <RemoveRejectsDialog
            companyId={companyId}
            item={removeRejectItem}
            onClose={() => setRemoveRejectItem(null)}
          />
        )}
      </PageLayout>
    </div>
  );
}
