/**
 * Home board: three columns of order rows that need work now (Not sent, With
 * job worker, Ready to deliver). On PC (>= 1100px) all three columns fill the
 * remaining window height and scroll independently with sticky headers and
 * scroll fades. Below 1100px (including phone), the three names sit in the
 * shared chip row and one column shows at a time while the page scrolls.
 */
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { Link } from "react-router-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Factory, Check, Plus, Send, Truck } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { fmtInt } from "@kataria-syntex/shared/format";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import { newChallanHref } from "@/ui/lib/challan-handoff";
import { rememberLoadedRows, rememberRowHeights } from "@/ui/lib/loaded-shape";
import { todayIso } from "@/ui/lib/date-iso";
import {
  boardColumnQty,
  orderRowHeadline,
  orderRowIsOverdue,
  orderRowMetaFacts,
} from "./order-board/order-row-helpers";
import type { OrderRowAllowed } from "./order-board/order-row-menu";
import { OrderRowContextMenu } from "./order-board/order-row-context-menu";
import { BoardSelectionBar } from "./order-board/board-selection-bar";
import {
  HomeLaneLoading,
  HomeLanesSkeleton,
  homeLaneKey,
  type HomeLaneId,
} from "./flow-skeletons";
import {
  RegisterActions,
  RegisterCard,
  type RegisterAction,
} from "./register-card";
import { RegisterNoMatches, useRegisterWindow } from "./register-controls";
import { RegisterServerEnd } from "./register-server-end";
import { ScreenNotice } from "./screen-notice";
import { Badge } from "./ui/badge";
import { Button, buttonClass } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "./ui/empty";
import { Spinner } from "./ui/spinner";
import "./process-overview.css";

const LONG_PRESS_MS = 450;
const LONG_PRESS_MOVE_PX = 8;

export type HomeLaneData = {
  id: HomeLaneId;
  title: string;
  count: number;
  rows: readonly OrderRowItem[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  /** Whether the column's one action (send, return or deliver) is allowed. */
  canAct: boolean;
  emptyText: string;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPageError: Error | null;
  onLoadMore: () => void;
};

/** What the first-run state offers, already narrowed to what is allowed. */
export type HomeStart = {
  addParty: boolean;
  addDenier: boolean;
  makeOrder: boolean;
};

type BoardCardProps = {
  laneId: HomeLaneId;
  row: OrderRowItem;
  index: number;
  today: string;
  canAct: boolean;
  selectable: boolean;
  selected: boolean;
  selectionActive: boolean;
  phone: boolean;
  returningRowId: string | null;
  actions: readonly RegisterAction[];
  onMarkReturned: (row: OrderRowItem) => void;
  onToggleSelect: (
    laneId: HomeLaneId,
    row: OrderRowItem,
    index: number,
    shiftKey: boolean,
  ) => void;
  onLongPressSelect: (
    laneId: HomeLaneId,
    row: OrderRowItem,
    index: number,
  ) => void;
  onContextMenu: (event: MouseEvent<HTMLElement>, row: OrderRowItem) => void;
};

const BoardCard = memo(function BoardCard({
  laneId,
  row,
  index,
  today,
  canAct,
  selectable,
  selected,
  selectionActive,
  phone,
  returningRowId,
  actions,
  onMarkReturned,
  onToggleSelect,
  onLongPressSelect,
  onContextMenu,
}: BoardCardProps) {
  const pressTimer = useRef<number | null>(null);
  const pressStart = useRef<{ x: number; y: number } | null>(null);
  const longPressed = useRef(false);

  const clearPress = () => {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
    pressStart.current = null;
  };

  const handlePointerDown = (event: PointerEvent<HTMLElement>) => {
    if (!selectable || !phone || event.pointerType === "mouse") return;
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest("button, a, input, label, [role='checkbox']")
    ) {
      return;
    }
    longPressed.current = false;
    clearPress();
    pressStart.current = { x: event.clientX, y: event.clientY };
    pressTimer.current = window.setTimeout(() => {
      pressTimer.current = null;
      longPressed.current = true;
      onLongPressSelect(laneId, row, index);
    }, LONG_PRESS_MS);
  };

  const handlePointerMove = (event: PointerEvent<HTMLElement>) => {
    if (!pressStart.current) return;
    const dx = Math.abs(event.clientX - pressStart.current.x);
    const dy = Math.abs(event.clientY - pressStart.current.y);
    if (dx > LONG_PRESS_MOVE_PX || dy > LONG_PRESS_MOVE_PX) clearPress();
  };

  const headline = orderRowHeadline(row);
  const meta = orderRowMetaFacts(row);
  const qty = boardColumnQty(laneId, row.progress);
  const overdue = orderRowIsOverdue(row, today);
  const detailTo = `/orders?task=detail:${encodeURIComponent(row.orderId)}`;
  const isReturning = returningRowId === row.id;
  const rowLabel = `${headline}, ${meta.orderAndParty}`;
  const showCheckbox = selectable && (!phone || selectionActive || selected);

  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- Pointer and long-press shortcut for the focusable checkbox and order link.
    <article
      className="board-card"
      data-row-id={row.id}
      data-lane={laneId}
      data-selected={selected ? "true" : "false"}
      data-selection-active={selectionActive ? "true" : "false"}
      aria-label={rowLabel}
      onContextMenu={(event) => {
        if (phone) return;
        onContextMenu(event, row);
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={clearPress}
      onPointerCancel={clearPress}
      onClick={() => {
        if (longPressed.current) {
          longPressed.current = false;
          return;
        }
        if (phone && selectionActive) {
          onToggleSelect(laneId, row, index, false);
        }
      }}
    >
      <div className="board-card-top">
        {showCheckbox && (
          <span className="board-card-check">
            <Checkbox
              checked={selected}
              aria-label={`Select ${rowLabel}`}
              onClick={(event) => {
                event.stopPropagation();
                if (event.shiftKey) {
                  event.preventDefault();
                  onToggleSelect(laneId, row, index, true);
                }
              }}
              onChange={() => onToggleSelect(laneId, row, index, false)}
            />
          </span>
        )}
        <div className="board-card-main">
          <div className="board-card-title-row">
            <Link
              to={detailTo}
              className="board-card-title"
              data-opens-order={row.orderId}
              onClick={(event) => {
                if (phone && selectionActive) {
                  event.preventDefault();
                  event.stopPropagation();
                  onToggleSelect(laneId, row, index, false);
                }
              }}
            >
              {headline}
            </Link>
            {overdue && <Badge variant="destructive">Overdue</Badge>}
          </div>
          <div className="board-card-meta">
            <span>
              {row.partyName} ·{" "}
              <span className="board-card-order">{row.orderNo}</span>
            </span>
            {meta.workerLabel && (
              <span className="board-card-worker">
                <Factory aria-hidden />
                <span className="sr-only">Job worker </span>
                {meta.workerLabel}
              </span>
            )}
            {meta.dueLabel && (
              <span
                className="board-card-due"
                data-overdue={overdue ? "true" : undefined}
              >
                Due {meta.dueLabel}
                {overdue && <span className="sr-only"> (Overdue)</span>}
              </span>
            )}
            {qty.rejected && (
              <span className="board-card-rejected">{qty.rejected}</span>
            )}
          </div>
        </div>
      </div>

      <div className="board-card-foot">
        <div className="board-card-qty" aria-label={qty.accessible}>
          <span
            className="board-card-qty-primary"
            data-muted={qty.muted ? "true" : undefined}
            data-tone={qty.tone === "warning" ? "warning" : undefined}
          >
            {qty.primary}
          </span>
          {qty.secondary && (
            <span className="board-card-qty-secondary">{qty.secondary}</span>
          )}
        </div>

        <div
          className="board-card-actions"
          data-dimmed={selectionActive ? "true" : undefined}
        >
          {!canAct ? null : laneId === "to_send" ? (
            <Link
              to={newChallanHref("job_work", { rowIds: [row.id] })}
              className={buttonClass({ variant: "outline", size: "sm" })}
              onClick={(event) => event.stopPropagation()}
            >
              <Send aria-hidden />
              Send
            </Link>
          ) : laneId === "at_worker" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={Boolean(returningRowId)}
              onClick={(event) => {
                event.stopPropagation();
                onMarkReturned(row);
              }}
            >
              <Check aria-hidden />
              {isReturning ? "Saving…" : "Mark returned"}
            </Button>
          ) : (
            <Link
              to={newChallanHref("delivery", { rowIds: [row.id] })}
              className={buttonClass({ variant: "outline", size: "sm" })}
              onClick={(event) => event.stopPropagation()}
            >
              <Truck aria-hidden />
              Deliver
            </Link>
          )}
          <RegisterActions record={rowLabel} actions={actions} />
        </div>
      </div>
    </article>
  );
});

/** Independent scrolling column with virtualization for PC (>= 1100px). */
function HomeColumnScroller({
  lane,
  today,
  selectable,
  selectedIds,
  selectionActive,
  phone,
  returningRowId,
  actionsFor,
  onMarkReturned,
  onToggleSelect,
  onLongPressSelect,
  onContextMenu,
}: {
  lane: HomeLaneData;
  today: string;
  selectable: boolean;
  selectedIds: ReadonlySet<string>;
  selectionActive: boolean;
  phone: boolean;
  returningRowId: string | null;
  actionsFor: (row: OrderRowItem) => readonly RegisterAction[];
  onMarkReturned: (row: OrderRowItem) => void;
  onToggleSelect: (
    laneId: HomeLaneId,
    row: OrderRowItem,
    index: number,
    shiftKey: boolean,
  ) => void;
  onLongPressSelect: (
    laneId: HomeLaneId,
    row: OrderRowItem,
    index: number,
  ) => void;
  onContextMenu: (event: MouseEvent<HTMLElement>, row: OrderRowItem) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const rows = lane.rows;

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 112,
    overscan: 8,
    useFlushSync: false,
    useAnimationFrameWithResizeObserver: true,
    getItemKey: (index) => rows[index]?.id ?? index,
  });

  const loadMoreRef = useRef(lane.onLoadMore);
  loadMoreRef.current = lane.onLoadMore;

  useEffect(() => {
    const root = scrollRef.current;
    const node = sentinelRef.current;
    if (
      !root ||
      !node ||
      !lane.hasNextPage ||
      lane.isFetchingNextPage ||
      lane.fetchNextPageError
    ) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.unobserve(node);
          loadMoreRef.current();
        }
      },
      { root, rootMargin: "0px 0px 400px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [
    lane.hasNextPage,
    lane.isFetchingNextPage,
    lane.fetchNextPageError,
    rows.length,
  ]);

  const items = virtualizer.getVirtualItems();
  const totalHeight = virtualizer.getTotalSize();
  // The cards mount one pass after the list has found its scroller.
  const drawn = items.length > 0;

  // Remember the first rendered card heights for the next loading frame.
  useLayoutEffect(() => {
    if (lane.loading || lane.error) return;
    rememberLoadedRows(homeLaneKey(lane.id), rows.length);
    const list = scrollRef.current?.querySelector(".home-lane-virtual-list");
    if (list) rememberRowHeights(homeLaneKey(lane.id), phone, list.children);
  }, [lane.id, lane.loading, lane.error, rows, phone, drawn]);

  return (
    <div
      ref={scrollRef}
      className="home-lane-scroll"
      data-lane-scroll={lane.id}
    >
      {lane.error ? (
        <div className="p-3">
          <ScreenNotice
            tone="error"
            action={
              <Button variant="outline" size="sm" onClick={lane.onRetry}>
                Try again
              </Button>
            }
          >
            {lane.error}
          </ScreenNotice>
        </div>
      ) : lane.loading ? (
        <HomeLaneLoading
          id={lane.id}
          canAct={lane.canAct}
          selectable={selectable}
        />
      ) : rows.length === 0 ? (
        <p className="home-lane-empty">{lane.emptyText}</p>
      ) : (
        <>
          <ul
            className="home-lane-virtual-list"
            style={{ height: totalHeight }}
            data-lane={lane.id}
            aria-label={lane.title}
          >
            {items.map((virtualRow) => {
              const row = rows[virtualRow.index];
              if (!row) return null;
              return (
                <li
                  key={row.id}
                  className="home-lane-virtual-item"
                  data-index={virtualRow.index}
                  data-last={
                    virtualRow.index === rows.length - 1 ? "" : undefined
                  }
                  ref={virtualizer.measureElement}
                  style={{ transform: `translateY(${virtualRow.start}px)` }}
                >
                  <BoardCard
                    laneId={lane.id}
                    row={row}
                    index={virtualRow.index}
                    today={today}
                    canAct={lane.canAct}
                    selectable={selectable}
                    selected={selectedIds.has(row.id)}
                    selectionActive={selectionActive}
                    phone={phone}
                    returningRowId={returningRowId}
                    actions={actionsFor(row)}
                    onMarkReturned={onMarkReturned}
                    onToggleSelect={onToggleSelect}
                    onLongPressSelect={onLongPressSelect}
                    onContextMenu={onContextMenu}
                  />
                </li>
              );
            })}
          </ul>
          <div className="register-server-end">
            <div
              ref={sentinelRef}
              className="register-edge-sentinel"
              aria-hidden="true"
            />
            {(lane.isFetchingNextPage || lane.fetchNextPageError) && (
              <div className="register-reveal-end">
                <p
                  role="status"
                  data-state={lane.isFetchingNextPage ? "loading" : "error"}
                >
                  {lane.isFetchingNextPage && <Spinner aria-hidden />}
                  {lane.isFetchingNextPage
                    ? "Loading more rows…"
                    : friendlyError(
                        lane.fetchNextPageError,
                        "Could not load more rows.",
                      )}
                </p>
                {lane.fetchNextPageError && (
                  <Button variant="outline" size="sm" onClick={lane.onLoadMore}>
                    Try again
                  </Button>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** Single-column page-scrolling list for narrow PC (768-1099px) and phone. */
function HomeColumnPageList({
  lane,
  windowKey,
  today,
  selectable,
  selectedIds,
  selectionActive,
  phone,
  returningRowId,
  actionsFor,
  onMarkReturned,
  onToggleSelect,
  onLongPressSelect,
  onContextMenu,
}: {
  lane: HomeLaneData;
  windowKey: string;
  today: string;
  selectable: boolean;
  selectedIds: ReadonlySet<string>;
  selectionActive: boolean;
  phone: boolean;
  returningRowId: string | null;
  actionsFor: (row: OrderRowItem) => readonly RegisterAction[];
  onMarkReturned: (row: OrderRowItem) => void;
  onToggleSelect: (
    laneId: HomeLaneId,
    row: OrderRowItem,
    index: number,
    shiftKey: boolean,
  ) => void;
  onLongPressSelect: (
    laneId: HomeLaneId,
    row: OrderRowItem,
    index: number,
  ) => void;
  onContextMenu: (event: MouseEvent<HTMLElement>, row: OrderRowItem) => void;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const rows = lane.rows;
  const listWindow = useRegisterWindow(rows, listRef, phone ? 124 : 112, {
    enabled: !lane.loading && !lane.error && rows.length > 0,
    anchorIsList: true,
    windowKey,
    list: homeLaneKey(lane.id),
  });

  useLayoutEffect(() => {
    if (lane.loading || lane.error) return;
    rememberLoadedRows(homeLaneKey(lane.id), rows.length);
  }, [lane.id, lane.loading, lane.error, rows.length]);

  const loadPromise = useCallback(() => {
    lane.onLoadMore();
    return Promise.resolve();
  }, [lane]);

  if (lane.error) {
    return (
      <div className="p-3">
        <ScreenNotice
          tone="error"
          action={
            <Button variant="outline" size="sm" onClick={lane.onRetry}>
              Try again
            </Button>
          }
        >
          {lane.error}
        </ScreenNotice>
      </div>
    );
  }
  if (lane.loading) {
    return (
      <HomeLaneLoading
        id={lane.id}
        canAct={lane.canAct}
        selectable={selectable}
      />
    );
  }
  if (rows.length === 0) {
    return <p className="home-lane-empty">{lane.emptyText}</p>;
  }

  const items = listWindow.getVirtualItems();
  const totalHeight = listWindow.getTotalSize();

  return (
    <>
      <ul
        ref={listRef}
        className="home-lane-virtual-list"
        style={{ height: totalHeight }}
        data-lane={lane.id}
        aria-label={lane.title}
      >
        {items.map((virtualRow) => {
          const row = rows[virtualRow.index];
          if (!row) return null;
          return (
            <li
              key={row.id}
              className="home-lane-virtual-item"
              data-index={virtualRow.index}
              data-last={virtualRow.index === rows.length - 1 ? "" : undefined}
              ref={listWindow.measureElement}
              style={{ transform: `translateY(${virtualRow.start}px)` }}
            >
              <BoardCard
                laneId={lane.id}
                row={row}
                index={virtualRow.index}
                today={today}
                canAct={lane.canAct}
                selectable={selectable}
                selected={selectedIds.has(row.id)}
                selectionActive={selectionActive}
                phone={phone}
                returningRowId={returningRowId}
                actions={actionsFor(row)}
                onMarkReturned={onMarkReturned}
                onToggleSelect={onToggleSelect}
                onLongPressSelect={onLongPressSelect}
                onContextMenu={onContextMenu}
              />
            </li>
          );
        })}
      </ul>
      <RegisterServerEnd
        sentinelRef={sentinelRef}
        active={lane.hasNextPage}
        loading={lane.isFetchingNextPage}
        error={lane.fetchNextPageError}
        load={loadPromise}
        shown={rows.length}
        total={lane.count}
      />
    </>
  );
}

export function ProcessOverview({
  lanes,
  activeLane,
  threeColumns,
  phone,
  criteriaKey,
  hasFilterCriteria,
  onClearAll,
  allowed,
  selectable,
  selectedIds,
  selectedRows,
  selectionActive,
  start,
  returningRowId,
  actionsFor,
  onMarkReturnedRow,
  onMarkReturnedRows,
  onSendRows,
  onDeliverRows,
  onToggleSelect,
  onLongPressSelect,
  onClearSelection,
}: {
  lanes: readonly HomeLaneData[];
  activeLane: HomeLaneId;
  threeColumns: boolean;
  phone: boolean;
  criteriaKey: string;
  hasFilterCriteria: boolean;
  onClearAll: () => void;
  allowed: OrderRowAllowed;
  selectable: boolean;
  selectedIds: ReadonlySet<string>;
  selectedRows: readonly OrderRowItem[];
  selectionActive: boolean;
  start: HomeStart;
  returningRowId: string | null;
  actionsFor: (row: OrderRowItem) => readonly RegisterAction[];
  onMarkReturnedRow: (row: OrderRowItem) => void;
  onMarkReturnedRows: (rows: readonly OrderRowItem[]) => void;
  onSendRows: (rows: readonly OrderRowItem[]) => void;
  onDeliverRows: (rows: readonly OrderRowItem[]) => void;
  onToggleSelect: (
    laneId: HomeLaneId,
    row: OrderRowItem,
    index: number,
    shiftKey: boolean,
  ) => void;
  onLongPressSelect: (
    laneId: HomeLaneId,
    row: OrderRowItem,
    index: number,
  ) => void;
  onClearSelection: () => void;
}) {
  const today = todayIso();
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    row: OrderRowItem;
  } | null>(null);

  const handleContextMenu = useCallback(
    (event: MouseEvent<HTMLElement>, row: OrderRowItem) => {
      event.preventDefault();
      setContextMenu({ x: event.clientX, y: event.clientY, row });
    },
    [],
  );

  const anyLoading = lanes.some((lane) => lane.loading);
  const anyError = lanes.some((lane) => Boolean(lane.error));
  const totalCount = lanes.reduce((sum, lane) => sum + lane.count, 0);

  // Initial load without filters shows all three columns appearing together.
  if (anyLoading && !anyError && !hasFilterCriteria) {
    const canAct = { to_send: false, at_worker: false, ready: false };
    for (const lane of lanes) canAct[lane.id] = lane.canAct;
    return (
      <HomeLanesSkeleton
        canAct={canAct}
        selectable={selectable}
        activeLane={activeLane}
        threeColumns={threeColumns}
        start={start}
      />
    );
  }

  if (!anyLoading && !anyError && totalCount === 0) {
    if (hasFilterCriteria) {
      return (
        <section className="process-overview" aria-label="Home overview">
          <RegisterCard>
            <RegisterNoMatches onClear={onClearAll} />
          </RegisterCard>
        </section>
      );
    }
    const canStart = start.addParty || start.addDenier || start.makeOrder;
    return (
      <section className="process-overview" aria-label="Home overview">
        <div className="home-lane">
          <Empty className="register-empty">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Plus aria-hidden />
              </EmptyMedia>
              <EmptyTitle>
                {canStart ? "Ready to start" : "Nothing needs action"}
              </EmptyTitle>
            </EmptyHeader>
            {canStart && (
              <div className="home-empty-steps">
                {start.addParty && (
                  <Link
                    to="/masters?list=party&task=form"
                    className={buttonClass({ variant: "outline", size: "sm" })}
                  >
                    Add a party
                  </Link>
                )}
                {start.addDenier && (
                  <Link
                    to="/masters?list=quality&task=form"
                    className={buttonClass({ variant: "outline", size: "sm" })}
                  >
                    Add a denier
                  </Link>
                )}
                {start.makeOrder && (
                  <Link
                    to="/orders?task=new"
                    className={buttonClass({ variant: "default", size: "sm" })}
                  >
                    <Plus aria-hidden />
                    Make an order
                  </Link>
                )}
              </div>
            )}
          </Empty>
        </div>
      </section>
    );
  }

  const shownLanes = threeColumns
    ? lanes
    : lanes.filter((lane) => lane.id === activeLane);

  return (
    <section className="process-overview" aria-label="Home overview">
      <div className="home-lanes">
        {shownLanes.map((lane) => (
          <section key={lane.id} className="home-lane" aria-label={lane.title}>
            <div className="home-lane-head">
              <div className="home-lane-title-group">
                <h2 className="home-lane-title">{lane.title}</h2>
                {!lane.error && (
                  <span className="home-lane-count" aria-hidden={lane.loading}>
                    {lane.loading ? "\u2007" : fmtInt(lane.count)}
                  </span>
                )}
              </div>
            </div>

            {threeColumns ? (
              <HomeColumnScroller
                lane={lane}
                today={today}
                selectable={selectable}
                selectedIds={selectedIds}
                selectionActive={selectionActive}
                phone={phone}
                returningRowId={returningRowId}
                actionsFor={actionsFor}
                onMarkReturned={onMarkReturnedRow}
                onToggleSelect={onToggleSelect}
                onLongPressSelect={onLongPressSelect}
                onContextMenu={handleContextMenu}
              />
            ) : (
              <HomeColumnPageList
                lane={lane}
                windowKey={`${lane.id}:${criteriaKey}`}
                today={today}
                selectable={selectable}
                selectedIds={selectedIds}
                selectionActive={selectionActive}
                phone={phone}
                returningRowId={returningRowId}
                actionsFor={actionsFor}
                onMarkReturned={onMarkReturnedRow}
                onToggleSelect={onToggleSelect}
                onLongPressSelect={onLongPressSelect}
                onContextMenu={handleContextMenu}
              />
            )}
          </section>
        ))}
      </div>

      {phone && selectedRows.length > 0 && (
        <div className="board-selection-spacer" aria-hidden />
      )}

      <BoardSelectionBar
        selectedRows={selectedRows}
        allowed={allowed}
        onSend={() => onSendRows(selectedRows)}
        onMarkReturned={() => onMarkReturnedRows(selectedRows)}
        onDeliver={() => onDeliverRows(selectedRows)}
        onClear={onClearSelection}
      />

      {contextMenu && (
        <OrderRowContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          label={`Actions for ${orderRowHeadline(contextMenu.row)}`}
          actions={actionsFor(contextMenu.row)}
          onClose={() => setContextMenu(null)}
        />
      )}
    </section>
  );
}
