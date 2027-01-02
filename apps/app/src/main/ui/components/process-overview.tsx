/**
 * Home board: three columns of orders that need work now (Not sent, With
 * job worker, Ready to deliver). On PC (>= 1100px) all three columns fill the
 * remaining window height and scroll independently with sticky headers and
 * scroll fades. Below 1100px (including phone), the three names sit in the
 * shared chip row and one column shows at a time while the page scrolls.
 */
import { memo, useEffect, useRef, type PointerEvent, useMemo } from "react";
import { Link } from "react-router-dom";
import { Factory } from "lucide-react";
import { fmtInt } from "@kataria-syntex/shared/format";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import { useLanePlace, useLaneReturn } from "@/ui/hooks/use-lane-return";
import { rememberLoadedRows } from "@/ui/lib/loaded-shape";
import {
  boardColumnQty,
  orderRowHeadline,
  orderRowMetaFacts,
} from "./order-board/order-row-helpers";
import type { OrderRowAllowed } from "./order-board/order-row-menu";
import { BoardSelectionBar } from "./order-board/board-selection-bar";
import {
  HomeLaneLoading,
  HomeStartCard,
  type HomeStart,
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
import { Checkbox } from "./ui/checkbox";
import { LoadErrorNotice } from "./ui/load-error-notice";
import { RegisterError } from "@/ui/components/register-controls";
import { openRowMenu } from "@/ui/components/register-card";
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
  /** False until the column was read once; a failed refresh keeps its cards. */
  known: boolean;
  onRetry: () => void;
  emptyText: string;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPageError: Error | null;
  onLoadMore: () => Promise<unknown>;
};

/** What every card of the board is given alike. */
type BoardProps = {
  selectable: boolean;
  selectionActive: boolean;
  phone: boolean;
  actionsFor: (row: OrderRowItem) => readonly RegisterAction[];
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
};

type BoardCardProps = BoardProps & {
  laneId: HomeLaneId;
  row: OrderRowItem;
  index: number;
  selected: boolean;
};

const BoardCard = memo(function BoardCard({
  laneId,
  row,
  index,
  selectable,
  selected,
  selectionActive,
  phone,
  actionsFor,
  onToggleSelect,
  onLongPressSelect,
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
  const detailTo = `/orders?task=detail:${encodeURIComponent(row.id)}`;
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
      onContextMenu={openRowMenu}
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
              data-opens-order={row.id}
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
            {qty.rejected && (
              <span className="board-card-rejected">{qty.rejected}</span>
            )}
          </div>
        </div>
        <div
          className="board-card-actions"
          data-dimmed={selectionActive ? "true" : undefined}
        >
          <RegisterActions record={rowLabel} actions={actionsFor(row)} />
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
      </div>
    </article>
  );
});

/**
 * One column. Side by side each scrolls by itself under its heading; alone it
 * scrolls with the page. The window finds whichever scroller holds the list.
 */
function HomeColumn({
  lane,
  windowKey,
  takePlace,
  selectedIds,
  board,
}: {
  lane: HomeLaneData;
  windowKey: string;
  takePlace: ReturnType<typeof useLaneReturn>;
  selectedIds: ReadonlySet<string>;
  board: BoardProps;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const { rows } = lane;
  const shown = lane.known;
  const list = useRegisterWindow(rows, listRef, board.phone ? 124 : 112, {
    enabled: shown && rows.length > 0,
    windowKey,
    list: homeLaneKey(lane.id),
  });
  useLanePlace(
    listRef,
    lane.id,
    windowKey,
    shown && rows.length > 0,
    takePlace,
  );
  useEffect(() => {
    if (shown) rememberLoadedRows(homeLaneKey(lane.id), rows.length);
  }, [lane.id, shown, rows.length]);

  if (lane.error && rows.length === 0)
    return <RegisterError message={lane.error} onRetry={lane.onRetry} />;
  if (!shown)
    return <HomeLaneLoading id={lane.id} selectable={board.selectable} />;
  if (rows.length === 0)
    return <p className="home-lane-empty">{lane.emptyText}</p>;
  return (
    <>
      {lane.error && (
        <div className="pb-(--space-2)">
          <LoadErrorNotice
            message={lane.error}
            busy={false}
            onRetry={lane.onRetry}
          />
        </div>
      )}
      <ul
        ref={listRef}
        className="home-lane-virtual-list"
        style={{ height: list.getTotalSize() }}
        data-lane={lane.id}
        aria-label={lane.title}
      >
        {list.getVirtualItems().map(({ index, start }) => {
          const row = rows[index];
          if (!row) return null;
          return (
            <li
              key={row.id}
              className="home-lane-virtual-item"
              data-index={index}
              data-last={index === rows.length - 1 ? "" : undefined}
              ref={list.measureElement}
              style={{ transform: `translateY(${start}px)` }}
            >
              <BoardCard
                {...board}
                laneId={lane.id}
                row={row}
                index={index}
                selected={selectedIds.has(row.id)}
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
        load={lane.onLoadMore}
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
  actionsFor,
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
  actionsFor: (row: OrderRowItem) => readonly RegisterAction[];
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
  // Cards on screen render again only when something they show has changed.
  const board = useMemo<BoardProps>(
    () => ({
      selectable,
      selectionActive,
      phone,
      actionsFor,
      onToggleSelect,
      onLongPressSelect,
    }),
    [
      actionsFor,
      onLongPressSelect,
      onToggleSelect,
      phone,
      selectable,
      selectionActive,
    ],
  );

  const takePlace = useLaneReturn(activeLane);
  const anyLoading = lanes.some((lane) => lane.loading);
  const anyError = lanes.some((lane) => Boolean(lane.error));
  const totalCount = lanes.reduce((sum, lane) => sum + lane.count, 0);

  // Initial load without filters shows all three columns appearing together.
  if (anyLoading && !anyError && !hasFilterCriteria) {
    return (
      <HomeLanesSkeleton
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
    return (
      <section className="process-overview" aria-label="Home overview">
        <HomeStartCard start={start} />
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
                {(lane.known || lane.loading) && (
                  <span className="home-lane-count" aria-hidden={lane.loading}>
                    {lane.loading ? "\u2007" : fmtInt(lane.count)}
                  </span>
                )}
              </div>
            </div>

            <div
              className={threeColumns ? "home-lane-scroll" : undefined}
              data-lane-scroll={threeColumns ? lane.id : undefined}
            >
              <HomeColumn
                lane={lane}
                windowKey={`${lane.id}:${criteriaKey}`}
                takePlace={takePlace}
                selectedIds={selectedIds}
                board={board}
              />
            </div>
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
    </section>
  );
}
