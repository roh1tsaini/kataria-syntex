/**
 * Job Work: one place for everything sent to job workers, what each job worker
 * still holds, marking returns (one tap or counted), assigning advance yarn to
 * an order or color, and combining rejected cones for re-dyeing.
 */
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link, useNavigate } from "react-router-dom";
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
  Tag,
  Trash,
  X,
} from "lucide-react";
import {
  fmtDay,
  fmtInt,
  fmtKg,
  foldSearch,
} from "@kataria-syntex/shared/format";
import { NO_CHALLAN_LABEL } from "@kataria-syntex/shared/flow-core";
import type {
  JobWorkLotStateRecord,
  JobWorkRejectItem,
  JobWorkWorkerSummary,
} from "@kataria-syntex/shared/job-work-flow";
import { reopenJobWorkLot } from "@kataria-syntex/app-core/job-work-flow";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  invalidateFlowQueries,
  jobWorkLotsQuery,
  jobWorkRejectsQuery,
  jobWorkWorkersQuery,
  sameJobWorkLotsList,
} from "@/lib/job-work-flow-queries";
import { keepRowsWhen, registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import { useIdlePreload } from "@/ui/hooks/use-idle-preload";
import {
  JOB_WORKER_NOUN,
  LOT_NOUN,
  OUT_LOT_NOUN,
  REJECTED_LOT_NOUN,
  RETURNED_LOT_NOUN,
} from "@/ui/lib/register-nouns";
import { PageHeader } from "@/ui/components/page-header";
import { PageLayout } from "@/ui/components/page-layout";
import { PagePrimaryAction } from "@/ui/components/page-primary-action";
import { useAccess, useIsManager } from "@/ui/hooks/use-access";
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
  RegisterToolbar,
  type RegisterActiveFilter,
  RegisterVirtualSpacer,
  RegisterWindowRows,
  TABLE_ROW_ESTIMATE,
  useRegisterWindow,
  RegisterNoMatches,
} from "@/ui/components/register-controls";
import { RegisterServerEnd } from "@/ui/components/register-server-end";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { toast } from "@/ui/components/toast";
import { Badge } from "@/ui/components/ui/badge";
import { Button } from "@/ui/components/ui/button";
import { Checkbox } from "@/ui/components/ui/checkbox";
import {
  Empty,
  EmptyContent,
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
import {
  JOB_WORKERS_LIST,
  jobWorkListKey,
  jobWorkSkeletonKind,
  JobWorkersSkeleton,
  RejectRowsSkeleton,
  type JobWorkTab,
} from "@/ui/components/flow-skeletons";
import {
  RegisterColumns,
  RegisterRowsSkeleton,
  registerTableStyle,
  type RegisterKind,
} from "@/ui/components/register-loading";
import { ChipCount } from "@/ui/components/register-chrome";
import { LoadErrorNotice } from "@/ui/components/ui/load-error-notice";
import { rememberLoadedRows } from "@/ui/lib/loaded-shape";
import { useRestartState } from "@/ui/hooks/use-restart-state";
import { useDebouncedValue } from "@/ui/hooks/use-debounced-value";
import { useFormFactor, useWideLayout } from "@/ui/hooks/use-form-factor";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";
import { useLiveSearchParams } from "@/ui/hooks/use-live-search-params";
import {
  WORK_LAYER_PARAM,
  createWorkLayers,
  isWorkLayerId,
  useWorkLayers,
} from "@/ui/lib/work-layers";
import { AssignLotDialog } from "@/ui/components/job-lots/assign-lot-dialog";
import {
  JobWorkDetails,
  JobWorkEditLayer,
  JobWorkForm,
  JobWorkViewLayer,
  type JobWorkEditSeed,
} from "@/ui/components/job-lots/job-work-layers";
import { WorkLayerStack } from "@/ui/components/work-layer-stack";
import { newChallanHref } from "@/ui/lib/challan-handoff";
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

const PAGE_LAYERS = [JobWorkForm, JobWorkDetails];

type JobWorkLayer = { kind: "view" | "edit"; id: string };

const jobWorkLayers = createWorkLayers<JobWorkLayer>(
  (part) => {
    const match = /^(view|edit):(.+)$/.exec(part);
    if (!match || !isWorkLayerId(match[2])) return null;
    return { kind: match[1] === "edit" ? "edit" : "view", id: match[2] };
  },
  (layer) => `${layer.kind}:${layer.id}`,
);

type LotFilter = JobWorkTab;

function JobWorkersListSection({
  workers,
  hasSearch,
  onClearSearch,
  loading,
  error,
  retrying,
  onRetry,
  onSelect,
  phone,
}: {
  workers: readonly JobWorkWorkerSummary[];
  hasSearch: boolean;
  onClearSearch: () => void;
  loading: boolean;
  error: string | null;
  retrying: boolean;
  onRetry: () => void;
  onSelect: (workerId: string) => void;
  phone: boolean;
}) {
  if (error) {
    return (
      <RegisterCard>
        <div className="m-3 md:m-4">
          <LoadErrorNotice message={error} busy={retrying} onRetry={onRetry} />
        </div>
      </RegisterCard>
    );
  }
  if (loading) {
    return phone ? (
      <JobWorkersSkeleton />
    ) : (
      <RegisterCard>
        <JobWorkersSkeleton />
      </RegisterCard>
    );
  }
  if (!workers.length) {
    return (
      <RegisterCard>
        {hasSearch ? (
          <RegisterNoMatches onClear={onClearSearch} />
        ) : (
          <Empty className="register-empty">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Factory aria-hidden />
              </EmptyMedia>
              <EmptyTitle>Nothing with job workers</EmptyTitle>
            </EmptyHeader>
          </Empty>
        )}
      </RegisterCard>
    );
  }

  if (!phone) {
    return (
      <RegisterCard>
        <div className="jw-workers-scroll">
          <table className="jw-workers-table" aria-label="Job workers">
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
                const uncounted = workerUncountedText(worker);
                return (
                  <tr
                    key={worker.jobWorkerId}
                    className="jw-worker-row"
                    onClick={() => onSelect(worker.jobWorkerId)}
                  >
                    <td>
                      <button
                        type="button"
                        className="jw-worker-name-btn"
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelect(worker.jobWorkerId);
                        }}
                      >
                        {worker.jobWorkerName || "Deleted job worker"}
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
      </RegisterCard>
    );
  }

  return (
    <ul className="jw-workers-cards" aria-label="Job workers">
      {workers.map((worker) => {
        const uncounted = workerUncountedText(worker);
        return (
          <li key={worker.jobWorkerId}>
            <button
              type="button"
              className="jw-worker-card"
              onClick={() => onSelect(worker.jobWorkerId)}
            >
              <div className="jw-worker-card-top">
                <span className="jw-worker-card-name">
                  {worker.jobWorkerName || "Deleted job worker"}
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
  );
}

const LotTableList = memo(function LotTableList({
  canEdit,
  lots,
  kind,
  listName,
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
  kind: RegisterKind;
  listName: string;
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
    list: listName,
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
      <table className="data-table" style={registerTableStyle(kind)}>
        <RegisterColumns kind={kind} />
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
  listName,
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
  listName: string;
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
    list: listName,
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
  hasSearch,
  onClearSearch,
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
  hasSearch: boolean;
  onClearSearch: () => void;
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
  if (loading) return <RejectRowsSkeleton canEdit={canEdit} />;
  if (!rejects.length) {
    if (hasSearch) return <RegisterNoMatches onClear={onClearSearch} />;
    return (
      <Empty className="register-empty">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Factory aria-hidden />
          </EmptyMedia>
          <EmptyTitle>No rejected cones</EmptyTitle>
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

export function JobWorkPage() {
  useIdlePreload(PAGE_LAYERS);
  const phone = useFormFactor();
  const wide = useWideLayout();
  const user = useAuth((state) => state.user);
  const account = registerAccountKey(user);
  const companyId = useMasters((state) => state.activeCompanyId);
  const companiesLoaded = useMasters((state) => state.companiesLoaded);
  const noCompany = companiesLoaded && !companyId;
  const manager = useIsManager();
  const canEdit = useAccess("job_work").edit;
  const navigate = useNavigate();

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

  const [filter, setFilter] = useRestartState<LotFilter>(
    "/job-work:filter",
    "out",
  );
  const chipsRef = useSectionChipsScroll(filter);
  const [selectedWorkerId, setSelectedWorkerId] = useRestartState<
    string | null
  >("/job-work:selectedWorkerId", null);
  const [search, setSearch] = useRestartState("/job-work:search", "");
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
  const [editSeed, setEditSeed] = useState<JobWorkEditSeed | null>(null);

  const queryState: "out" | "returned" | "all" =
    filter === "rejected" || filter === "workers" ? "all" : filter;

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
    enabled: Boolean(
      account && companyId && filter !== "rejected" && filter !== "workers",
    ),
    placeholderData: keepRowsWhen((queryKey) =>
      sameJobWorkLotsList(queryKey, account, companyId ?? "", queryState),
    ),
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
  const filteredWorkers = useMemo(() => {
    const words = foldSearch(debouncedSearch.trim())
      .split(/\s+/)
      .filter(Boolean);
    if (!words.length) return workers;
    return workers.filter((worker) => {
      const haystack = foldSearch(worker.jobWorkerName);
      return words.every((word) => haystack.includes(word));
    });
  }, [workers, debouncedSearch]);
  const rejects = useMemo(
    () => rejectsQuery.data?.rejects ?? [],
    [rejectsQuery.data],
  );
  const filteredRejects = useMemo(() => {
    const words = foldSearch(debouncedSearch.trim())
      .split(/\s+/)
      .filter(Boolean);
    if (!words.length) return rejects;
    return rejects.filter((item) => {
      const haystack = foldSearch(
        `${item.lotNo ?? ""} ${item.denier ?? ""} ${item.colorLabel ?? ""} ${item.jobWorkerName ?? ""}`,
      );
      return words.every((word) => haystack.includes(word));
    });
  }, [rejects, debouncedSearch]);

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
    setSelectedRejectIds(new Set());
    navigate(newChallanHref("job_work", { redye: picked }));
  }, [rejects, selectedRejectIds, navigate]);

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

  const heldWorkers = workersQuery.data?.workers.length;
  const heldRejects = rejectsQuery.data?.rejects.length;
  useEffect(() => {
    if (
      summary &&
      !lotsQuery.isPlaceholderData &&
      !debouncedSearch &&
      !selectedWorkerId
    ) {
      rememberLoadedRows(
        jobWorkListKey("out"),
        summary.outCount + summary.partialCount,
      );
      rememberLoadedRows(jobWorkListKey("returned"), summary.returnedCount);
      rememberLoadedRows(jobWorkListKey("all"), summary.total);
    }
    if (heldWorkers !== undefined)
      rememberLoadedRows(JOB_WORKERS_LIST, heldWorkers);
    if (heldRejects !== undefined) rememberLoadedRows("Rejected", heldRejects);
  }, [
    summary,
    lotsQuery.isPlaceholderData,
    debouncedSearch,
    selectedWorkerId,
    heldWorkers,
    heldRejects,
  ]);

  const endFooter = (
    <RegisterServerEnd
      sentinelRef={sentinelRef}
      active={Boolean(
        lotsQuery.hasNextPage &&
        !lotsQuery.isPlaceholderData &&
        lots.length > 0,
      )}
      loading={lotsQuery.isFetchingNextPage}
      error={lotsQuery.isFetchNextPageError ? lotsQuery.error : null}
      load={lotsQuery.fetchNextPage}
      shown={lots.length}
      total={summary?.count ?? lots.length}
    />
  );

  const openCount = (summary?.outCount ?? 0) + (summary?.partialCount ?? 0);
  const returnedCount = summary?.returnedCount ?? 0;
  const totalLots = summary?.total ?? 0;
  // Keep the last known tab counts for the same company and criteria so tab
  // switches never blank the pills while the target tab loads.
  const countsScope = `${account ?? ""}|${companyId ?? ""}|${selectedWorkerId ?? ""}|${debouncedSearch}`;
  const [keptCounts, setKeptCounts] = useState<{
    scope: string;
    open: number;
    returned: number;
    total: number;
  } | null>(null);
  if (
    summary &&
    !lotsQuery.isPlaceholderData &&
    (keptCounts?.scope !== countsScope ||
      keptCounts.open !== openCount ||
      keptCounts.returned !== returnedCount ||
      keptCounts.total !== totalLots)
  ) {
    setKeptCounts({
      scope: countsScope,
      open: openCount,
      returned: returnedCount,
      total: totalLots,
    });
  }
  const chipCounts = summary
    ? { open: openCount, returned: returnedCount, total: totalLots }
    : keptCounts?.scope === countsScope
      ? keptCounts
      : null;
  const lotFilters: RegisterActiveFilter[] = [
    ...(selectedWorkerId
      ? [
          {
            key: "worker",
            label: `Job worker: ${
              workers.find((item) => item.jobWorkerId === selectedWorkerId)
                ?.jobWorkerName || "Deleted job worker"
            }`,
            onRemove: () => {
              setSelectedWorkerId(null);
              clearSelection();
            },
          },
        ]
      : []),
  ];
  const narrowed = lotFilters.length > 0 || debouncedSearch !== "";
  // The chosen chip is a place, not a filter, so clearing keeps it.
  const clearLotFilters = () => {
    setSearch("");
    setSelectedWorkerId(null);
    clearSelection();
  };

  const openLayers = companyId
    ? layers.map((layer, index) => {
        const back = () => closeLayers(index);
        return {
          key: `${layer.kind}-${index}`,
          content:
            layer.kind === "view" ? (
              <JobWorkViewLayer
                companyId={companyId}
                recordId={layer.id}
                onBack={back}
                onEdit={(seed) => {
                  setEditSeed(seed);
                  push({ kind: "edit", id: seed.record.id });
                }}
                onOpenRecord={(id) =>
                  replaceLayers([
                    ...layers.slice(0, index),
                    { kind: "view", id },
                  ])
                }
              />
            ) : (
              <JobWorkEditLayer
                companyId={companyId}
                recordId={layer.id}
                seed={editSeed}
                onBack={back}
              />
            ),
        };
      })
    : [];

  const workersLoading = workersQuery.isPending && !workersQuery.isError;
  const workersError = workersQuery.isError
    ? friendlyError(
        workersQuery.error,
        "Could not load job workers. Check your connection and try again.",
      )
    : null;
  const activeLoading =
    filter === "rejected"
      ? rejectsQuery.isPending && !rejectsQuery.isError
      : filter === "workers"
        ? workersLoading
        : lotsQuery.isPending && !lotsQuery.isError;
  const activeError =
    filter === "rejected"
      ? rejectsQuery.isError
      : filter === "workers"
        ? workersQuery.isError
        : lotsQuery.isError;
  const activeTotal =
    filter === "rejected"
      ? rejectsQuery.data?.rejects.length
      : filter === "workers"
        ? workersQuery.data?.workers.length
        : filter === "out"
          ? summary?.openTotal
          : summary?.total;
  const activeCount =
    filter === "rejected"
      ? rejectsQuery.data
        ? filteredRejects.length
        : undefined
      : filter === "workers"
        ? workersQuery.data
          ? filteredWorkers.length
          : undefined
        : summary?.count;
  const activeFilters =
    filter === "rejected" || filter === "workers" ? [] : lotFilters;
  const searchDisabled =
    !activeError &&
    (activeLoading ||
      (activeTotal === undefined && activeCount === undefined) ||
      ((activeTotal === 0 || (activeError && activeCount === undefined)) &&
        activeFilters.length === 0 &&
        search.length === 0));
  const newChallanAction = canEdit ? (
    <PagePrimaryAction
      type="button"
      icon={<Plus aria-hidden />}
      label="New challan"
      onClick={() => navigate(newChallanHref("job_work"))}
      disabled={!companyId}
    />
  ) : undefined;
  const jobWorkChips = (
    <div
      ref={chipsRef}
      className="section-chips register-section-chips"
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
        <ChipCount value={chipCounts?.open} />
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
        <ChipCount value={chipCounts?.returned} />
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
        <ChipCount value={chipCounts?.total} />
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
        <ChipCount value={rejectsQuery.data?.rejects.length} />
      </button>
      <button
        type="button"
        className="section-chip"
        aria-pressed={filter === "workers"}
        onClick={() => {
          setFilter("workers");
          clearSelection();
        }}
      >
        Job workers
        <ChipCount value={workersQuery.data?.workers.length} />
      </button>
    </div>
  );
  const phoneSearchField = phone ? (
    <InputGroup className="register-search" role="search">
      <InputGroupAddon align="inline-start">
        <Search aria-hidden />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        aria-label="Search lots"
        placeholder="Search lot, denier, color or worker"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        autoComplete="off"
        spellCheck={false}
        disabled={searchDisabled}
      />
      {search.length > 0 && (
        <InputGroupButton
          size="icon-sm"
          shape="circle"
          className="ui-search-clear"
          aria-label="Clear search"
          onClick={() => setSearch("")}
        >
          <X aria-hidden />
        </InputGroupButton>
      )}
    </InputGroup>
  ) : null;

  return (
    <WorkLayerStack layers={openLayers}>
      <PageLayout width="wide">
        <PageHeader
          title="Job work"
          action={wide && companyId ? undefined : newChallanAction}
        />

        {noCompany ? (
          <RegisterCard>
            <Empty className="register-empty">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Building2 aria-hidden />
                </EmptyMedia>
                <EmptyTitle>Add a company first</EmptyTitle>
                {!manager && (
                  <EmptyDescription>
                    An admin needs to add a company.
                  </EmptyDescription>
                )}
              </EmptyHeader>
              {manager && (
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
        ) : !companyId ? (
          <ScreenNotice tone="info">Choose a company first.</ScreenNotice>
        ) : (
          <section className="register-section jw-page">
            <RegisterToolbar
              srOnlyTitle
              title="Job work"
              list={
                filter === "rejected"
                  ? "Rejected"
                  : filter === "workers"
                    ? JOB_WORKERS_LIST
                    : jobWorkListKey(filter)
              }
              loading={activeLoading}
              error={activeError}
              count={activeCount}
              total={activeTotal}
              noun={
                filter === "rejected"
                  ? REJECTED_LOT_NOUN
                  : filter === "workers"
                    ? JOB_WORKER_NOUN
                    : filter === "out"
                      ? OUT_LOT_NOUN
                      : filter === "returned" && !narrowed
                        ? RETURNED_LOT_NOUN
                        : LOT_NOUN
              }
              search={search}
              onSearchChange={setSearch}
              searchLabel="Search lots"
              placeholder="Search lot, denier, color or worker"
              filters={activeFilters}
              onClearFilters={() => {
                setSelectedWorkerId(null);
                clearSelection();
              }}
              onClearAll={
                filter === "rejected" || filter === "workers"
                  ? () => setSearch("")
                  : clearLotFilters
              }
              actions={wide ? newChallanAction : undefined}
              lead={jobWorkChips}
              figures={phone ? phoneSearchField : undefined}
            />

            {filter !== "rejected" &&
              filter !== "workers" &&
              selectedLotIds.size > 0 && (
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

            {filter === "workers" ? (
              <JobWorkersListSection
                workers={filteredWorkers}
                hasSearch={Boolean(debouncedSearch)}
                onClearSearch={() => setSearch("")}
                loading={workersLoading}
                error={workersError}
                retrying={workersQuery.isFetching}
                onRetry={() => void workersQuery.refetch()}
                onSelect={(workerId) => {
                  setSelectedWorkerId(workerId);
                  setSearch("");
                  setFilter("out");
                  clearSelection();
                }}
                phone={phone}
              />
            ) : filter === "rejected" ? (
              <RejectedListSection
                canEdit={canEdit}
                rejects={filteredRejects}
                hasSearch={Boolean(debouncedSearch)}
                onClearSearch={() => setSearch("")}
                loading={rejectsQuery.isPending && !rejectsQuery.isError}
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
                ) : lotsQuery.isPending && !lotsQuery.isError ? (
                  <RegisterRowsSkeleton
                    kind={jobWorkSkeletonKind(filter, canEdit)}
                    list={jobWorkListKey(filter)}
                    label="Loading job work lots…"
                  />
                ) : lots.length === 0 &&
                  (selectedWorkerId || debouncedSearch) ? (
                  <RegisterNoMatches onClear={clearLotFilters} />
                ) : lots.length === 0 ? (
                  <Empty className="register-empty">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <Factory aria-hidden />
                      </EmptyMedia>
                      <EmptyTitle>
                        {filter === "out"
                          ? "Nothing with job workers"
                          : filter === "returned"
                            ? "Nothing returned yet"
                            : "No job work yet"}
                      </EmptyTitle>
                    </EmptyHeader>
                  </Empty>
                ) : !phone ? (
                  <LotTableList
                    canEdit={canEdit}
                    lots={lots}
                    windowKey={windowKey}
                    listName={jobWorkListKey(filter)}
                    kind={jobWorkSkeletonKind(filter, canEdit)}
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
                    listName={jobWorkListKey(filter)}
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
          </section>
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
    </WorkLayerStack>
  );
}
