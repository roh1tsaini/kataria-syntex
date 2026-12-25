import { cn } from "@/ui/lib/cn";
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import {
  defaultRangeExtractor,
  measureElement,
  useVirtualizer,
} from "@tanstack/react-virtual";
import { ChevronRight, GripVertical } from "lucide-react";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useHorizontalScrollRestore } from "@/ui/hooks/use-horizontal-scroll-restore";
import { useRegisterLayout } from "@/ui/hooks/use-register-layout";
import { useSectionChipsScroll } from "@/ui/hooks/use-section-chips-scroll";
import {
  usePointerDrag,
  type PointerPosition,
} from "@/ui/hooks/use-pointer-drag";
import { createLayoutFrame } from "@/ui/lib/layout-frame";
import { getMotionTiming, reducedMotionList } from "@/ui/lib/motion";
import { Skeleton } from "./motion";
import { LoadingMoreButton } from "./register-loading";
import { nearestScrollContainer } from "./work-page";
import { RegisterActions, type RegisterAction } from "./register-card";
import { Button } from "./ui/button";
import { useTooltip } from "./ui/tooltip";
import { ViewSwitchTransition } from "./ui/motion-helpers";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "./ui/sliding-choice";
import "./register-board.css";

import type { RegisterView } from "@/ui/hooks/use-register-view";
export { useRegisterView } from "@/ui/hooks/use-register-view";

export type RegisterMove = {
  targetId: string;
  label: string;
  onMove: () => void;
};

export type BoardColumnDef = {
  id: string;
  label: string;
  seeAllTo?: string;
  seeAllLabel?: string;
  loading?: boolean;
};
import { fmtInt } from "@kataria-syntex/shared/format";

export function RegisterViewControl({
  value,
  onChange,
}: {
  value: RegisterView;
  onChange: (value: RegisterView) => void;
}) {
  return (
    <div className="register-view-control">
      <SlidingChoiceGroup
        role="group"
        aria-label="List or board"
        className="register-view-choices segmented-choice"
      >
        {(["list", "board"] as const).map((option) => (
          <Button
            key={option}
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={value === option}
            data-choice-item=""
            onClick={() => onChange(option)}
          >
            <SlidingChoiceIndicator active={value === option} />
            {option === "list" ? "List" : "Board"}
          </Button>
        ))}
      </SlidingChoiceGroup>
    </div>
  );
}

/**
 * Crossfades with a subtle scale when switching between List and Board using
 * the shared ViewSwitchTransition helper.
 */
export function RegisterViewPanel({
  view,
  children,
}: {
  view: RegisterView;
  children: ReactNode;
}) {
  return (
    <ViewSwitchTransition viewKey={view} className="register-view-panel">
      {children}
    </ViewSwitchTransition>
  );
}

/**
 * What a board card says about a record. Every register's card is laid out the
 * same way: name, one muted line, the key quantity, then a foot row with the
 * quiet detail line, status chips and the card's actions.
 */
export type BoardCardContent = {
  /** Visible name: a link or button that opens the record, or plain text. */
  title: ReactNode;
  /** Full name, shown on hover when the card shortens it. */
  titleText: string;
  /** Type, sender and date. */
  meta?: string;
  /** The recorded quantity or target. */
  quantity: string;
  /** Set when the quantity is a written summary rather than a figure, so it
   * reads at body weight instead of competing with the card title. */
  quantityIsText?: boolean;
  /** Owner or other quieter facts. */
  detail?: string;
  /** Status chips. */
  status?: ReactNode;
};

type BoardDragPreview = {
  id: string;
  width: number;
  offset: PointerPosition;
  initial: PointerPosition;
  returnTo: PointerPosition | null;
};

function previewTransform(position: PointerPosition, offset: PointerPosition) {
  return `translate3d(${position.x - offset.x}px, ${position.y - offset.y}px, 0) scale(1.03)`;
}

const BOARD_CARD_ESTIMATE = 120;
const estimateBoardCardSize = () => BOARD_CARD_ESTIMATE;

type BoardProps<T extends { id: string }> = {
  label: string;
  columns: readonly BoardColumnDef[];
  records: readonly T[];
  columnFor: (record: T) => string;
  recordName: (record: T) => string;
  renderCard: (record: T) => BoardCardContent;
  actionsFor?: (record: T) => readonly RegisterAction[];
  renderActions?: (record: T) => ReactNode;
  dragMovesFor?: (record: T) => readonly RegisterMove[];
  onUnsupportedDrop?: (record: T, targetId: string) => void;
  counts?: Record<string, number>;
};

type BoardRenderProps<T extends { id: string }> = Pick<
  BoardProps<T>,
  "renderCard" | "actionsFor" | "renderActions" | "recordName" | "dragMovesFor"
>;

type PointerHandlers = ReturnType<typeof usePointerDrag>["getPointerHandlers"];

/** What a board column hands the board: how to re-measure its scroll margin
 *  and which nodes can move that margin (its scroller, the vertical siblings
 *  above it, and the ancestors between it and the scroller). */
type BoardColumnMeasureEntry = {
  measure: () => void;
  collect: () => {
    targets: readonly Element[];
    ancestors: readonly Element[];
  } | null;
};

type RegisterBoardColumnMeasure = (
  columnId: string,
  entry: BoardColumnMeasureEntry,
) => () => void;

export function RegisterBoard<T extends { id: string }>({
  label,
  columns,
  records,
  columnFor,
  recordName,
  renderCard,
  actionsFor,
  renderActions,
  dragMovesFor,
  onUnsupportedDrop,
  counts,
}: BoardProps<T>) {
  const phone = useFormFactor();
  const tabPrefix = useId();
  const [pickedColumn, setPickedColumn] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [preview, setPreview] = useState<BoardDragPreview | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  // The register around a board drops its frame; the board states that here.
  useRegisterLayout(boardRef, "board");
  // A wide board scrolls sideways like a wide table, so it keeps its place
  // across work-tab switches through the same shared hook. The same pass
  // states the sideways overflow and its inline end as attributes, so the
  // scroll cue at the board's top-right corner answers with CSS instead of
  // React state: scrolling never re-renders the board. The rail itself
  // paints at the board's bottom edge, which can sit below the fold, so the
  // cue is the above-the-fold affordance that a cut column stays reachable.
  const scrollEdge = useRef<{
    overflow: boolean | null;
    atEnd: boolean | null;
  }>({ overflow: null, atEnd: null });
  useHorizontalScrollRestore(boardRef, {
    onLayout: (element) => {
      const overflow = !phone && element.scrollWidth > element.clientWidth + 1;
      if (overflow !== scrollEdge.current.overflow) {
        scrollEdge.current.overflow = overflow;
        element.toggleAttribute("data-board-overflow", overflow);
        // A board that now fits cannot sit at a sideways end either, so the
        // end state clears with the overflow it belonged to.
        if (!overflow && scrollEdge.current.atEnd !== false) {
          scrollEdge.current.atEnd = false;
          element.removeAttribute("data-board-scroll-end");
        }
      }
    },
    onScroll: (element) => {
      if (!scrollEdge.current.overflow) return;
      const maxScroll = element.scrollWidth - element.clientWidth;
      const atEnd = element.scrollLeft >= maxScroll - 1;
      if (atEnd !== scrollEdge.current.atEnd) {
        scrollEdge.current.atEnd = atEnd;
        element.toggleAttribute("data-board-scroll-end", atEnd);
      }
    },
  });
  // The cue walks the board one column per press, so a press never overshoots
  // past the column the reader wants.
  const scrollBoardRight = useCallback(() => {
    const board = boardRef.current;
    if (!board) return;
    const row = board.firstElementChild;
    const column = row?.firstElementChild;
    const gap = row ? parseFloat(getComputedStyle(row).columnGap) || 0 : 0;
    const step = column
      ? column.getBoundingClientRect().width + gap
      : board.clientWidth;
    const reducedMotion = reducedMotionList()?.matches ?? false;
    board.scrollBy({
      left: step,
      behavior: reducedMotion ? "instant" : "smooth",
    });
  }, []);
  // The cue names itself the same way on hover as it does to a screen reader:
  // the styled label is decorative and aria-hidden, so the aria-label stays
  // the button's only accessible name.
  const scrollCueTooltip = useTooltip("Scroll board right");
  // One board owns one ResizeObserver and one MutationObserver for every
  // column: columns share the one scroller and the vertical siblings above
  // the board, so per-column observers only duplicated the same watch over
  // the same nodes. Each column registers its measure; the board observes
  // the union of the registered nodes and coalesces the measures into one
  // layout frame.
  const columnMeasures = useRef(new Map<string, BoardColumnMeasureEntry>());
  const syncColumnObservers = useRef<() => void>(() => undefined);
  const registerBoardColumn = useCallback<RegisterBoardColumnMeasure>(
    (columnId, entry) => {
      columnMeasures.current.set(columnId, entry);
      syncColumnObservers.current();
      return () => {
        if (columnMeasures.current.get(columnId) === entry)
          columnMeasures.current.delete(columnId);
        syncColumnObservers.current();
      };
    },
    [],
  );
  const columnKey = columns
    .map((column) => `${column.id}:${column.label}`)
    .join("\n");
  useLayoutEffect(() => {
    const board = boardRef.current;
    let lastFit: boolean | null = null;
    // A wide board that fits its columns clips sideways overflow, so its
    // sticky column headings follow the page scroll instead of a board
    // scroller. The flex row under the board reports its full content width
    // even while the board clips, so measuring it still notices when a
    // shrinking window makes the columns overflow again.
    const measureFit = () => {
      if (!board || phone) return;
      const fit =
        (board.firstElementChild?.scrollWidth ?? board.scrollWidth) <=
        board.clientWidth + 1;
      if (fit === lastFit) return;
      lastFit = fit;
      if (fit) board.setAttribute("data-board-fit", "true");
      else board.removeAttribute("data-board-fit");
    };
    let sync: () => void = () => undefined;
    const frame = createLayoutFrame(() => {
      measureFit();
      for (const entry of columnMeasures.current.values()) entry.measure();
    });
    const resizeObserver = new ResizeObserver(frame.schedule);
    if (board && phone) board.removeAttribute("data-board-fit");
    measureFit();
    const mutationObserver = new MutationObserver(() => {
      sync();
      frame.schedule();
    });
    const observedTargets = new Set<Element>();
    const observedAncestors = new Set<Element>();
    sync = () => {
      const targets = new Set<Element>();
      const ancestors = new Set<Element>();
      if (board && !phone) {
        targets.add(board);
        if (board.firstElementChild) targets.add(board.firstElementChild);
      }
      for (const entry of columnMeasures.current.values()) {
        const collected = entry.collect();
        if (!collected) continue;
        for (const target of collected.targets) targets.add(target);
        for (const ancestor of collected.ancestors) ancestors.add(ancestor);
      }
      for (const target of observedTargets) {
        if (!targets.has(target)) {
          resizeObserver.unobserve(target);
          observedTargets.delete(target);
        }
      }
      for (const target of targets) {
        if (!observedTargets.has(target)) {
          resizeObserver.observe(target);
          observedTargets.add(target);
        }
      }
      // MutationObserver cannot drop one node, so a departed ancestor means
      // the watch restarts over the current set.
      let removedAncestor = false;
      for (const ancestor of observedAncestors) {
        if (!ancestors.has(ancestor)) {
          observedAncestors.delete(ancestor);
          removedAncestor = true;
        }
      }
      if (removedAncestor) {
        mutationObserver.disconnect();
        observedAncestors.clear();
      }
      for (const ancestor of ancestors) {
        if (!observedAncestors.has(ancestor)) {
          mutationObserver.observe(ancestor, { childList: true });
          observedAncestors.add(ancestor);
        }
      }
    };
    syncColumnObservers.current = sync;
    sync();
    return () => {
      syncColumnObservers.current = () => undefined;
      frame.cancel();
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      board?.removeAttribute("data-board-fit");
    };
  }, [phone, columnKey]);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const recordsById = useMemo(
    () => new Map(records.map((record) => [record.id, record])),
    [records],
  );
  const grouped = useMemo(() => {
    const result = new Map(columns.map((column) => [column.id, [] as T[]]));
    for (const record of records) result.get(columnFor(record))?.push(record);
    return result;
  }, [records, columns, columnFor]);
  const countFor = useCallback(
    (columnId: string) =>
      counts?.[columnId] ?? grouped.get(columnId)?.length ?? 0,
    [counts, grouped],
  );
  const defaultColumnId = useMemo(() => {
    const firstNonEmpty = columns.find((col) => countFor(col.id) > 0);
    return firstNonEmpty?.id ?? columns[0]?.id ?? null;
  }, [columns, countFor]);
  const activeColumnId =
    pickedColumn && columns.some((col) => col.id === pickedColumn)
      ? pickedColumn
      : defaultColumnId;
  const tabsStripRef = useSectionChipsScroll(activeColumnId);
  const visibleColumns = useMemo(() => {
    if (!phone) return columns;
    const match = columns.find((col) => col.id === activeColumnId);
    return match ? [match] : columns.slice(0, 1);
  }, [phone, columns, activeColumnId]);

  const { draggingId, getPointerHandlers, hoveredDropTarget, position } =
    usePointerDrag({
      dropRoot: boardRef,
      ignoreSelector:
        "button, a, input, select, textarea, label, [contenteditable], [role='button']",
      onStart(drag) {
        const bounds = drag.source.getBoundingClientRect();
        const record = recordsById.get(drag.id);
        setPreview({
          id: drag.id,
          width: bounds.width,
          offset: {
            x: drag.origin.x - bounds.left,
            y: drag.origin.y - bounds.top,
          },
          initial: drag.position,
          returnTo: null,
        });
        if (record) {
          setAnnouncement(
            `Dragging ${recordName(record)}. Supported destinations are highlighted.`,
          );
        }
      },
      onFrame(drag) {
        const node = previewRef.current;
        if (!node || preview?.id !== drag.id || preview.returnTo) return;
        node.style.transform = previewTransform(drag.position, preview.offset);
      },
      onFinish(drag, targetId) {
        const record = recordsById.get(drag.id);
        const move =
          record &&
          dragMovesFor?.(record).find((item) => item.targetId === targetId);
        if (record && move) {
          setAnnouncement(`${move.label} requested for ${recordName(record)}.`);
          setPreview(null);
          move.onMove();
          return;
        }
        if (
          record &&
          targetId &&
          targetId !== columnFor(record) &&
          onUnsupportedDrop
        ) {
          onUnsupportedDrop(record, targetId);
        }
        if (record)
          setAnnouncement(`Drag cancelled for ${recordName(record)}.`);
        if (
          !record ||
          !drag.source.isConnected ||
          (reducedMotionList()?.matches ?? false)
        ) {
          setPreview(null);
          return;
        }
        const bounds = drag.source.getBoundingClientRect();
        setPreview(
          (current) =>
            current && {
              ...current,
              returnTo: { x: bounds.left, y: bounds.top },
            },
        );
      },
    });
  useLayoutEffect(() => {
    const node = previewRef.current;
    if (!preview || !node) return;
    if (!preview.returnTo) {
      node.style.transform = previewTransform(
        position.current ?? preview.initial,
        preview.offset,
      );
      return;
    }
    const { duration, easing } = getMotionTiming("enter");
    if (duration <= 0) {
      setPreview(null);
      return;
    }
    const { x, y } = preview.returnTo;
    const animation = node.animate(
      [
        { transform: getComputedStyle(node).transform },
        { transform: `translate3d(${x}px, ${y}px, 0)` },
      ],
      { duration, easing, fill: "forwards" },
    );
    animation.onfinish = () =>
      setPreview((current) => (current === preview ? null : current));
    return () => animation.cancel();
  }, [preview, position]);

  const onTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let next = -1;
    if (event.key === "ArrowRight") next = (index + 1) % columns.length;
    else if (event.key === "ArrowLeft")
      next = (index - 1 + columns.length) % columns.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = columns.length - 1;
    if (next < 0) return;
    event.preventDefault();
    const target = columns[next];
    if (target) {
      setPickedColumn(target.id);
      tabRefs.current[next]?.focus();
    }
  };

  const dragged = draggingId ? recordsById.get(draggingId) : undefined;
  const supported = useMemo(
    () => (dragged ? (dragMovesFor?.(dragged) ?? []) : []),
    [dragged, dragMovesFor],
  );
  const previewRecord = preview ? recordsById.get(preview.id) : undefined;
  // A card that leaves the list mid-drag takes its floating copy with it.
  useEffect(() => {
    if (preview && !previewRecord) setPreview(null);
  }, [preview, previewRecord]);
  const previewColumn = previewRecord && columnFor(previewRecord);

  const boardColumns = (
    <div className="register-board">
      {visibleColumns.map((column) => {
        const rows = grouped.get(column.id) ?? [];
        const count = countFor(column.id);
        const isLoading = Boolean(column.loading && rows.length === 0);
        const isEmpty = !isLoading && count === 0;
        const move = supported.find((item) => item.targetId === column.id);
        return (
          <section
            key={column.id}
            id={phone ? `${tabPrefix}-panel-${column.id}` : undefined}
            role={phone ? "tabpanel" : undefined}
            aria-label={column.label}
            className="register-board-column"
            data-empty={isEmpty ? "" : undefined}
            /* A phone column with no visible heading states that itself, so
               the CSS adds its top inset without a `:has()` walk. */
            data-heading={phone && !column.seeAllTo ? "hidden" : undefined}
            data-drop-target={column.id}
            data-drop-available={move ? "" : undefined}
            data-drop-over={
              move && hoveredDropTarget === column.id ? "" : undefined
            }
          >
            {/* The selected phone tab already shows the column and its count,
                so without See all the heading stays for screen readers only. */}
            <div
              className={cn(
                "register-board-heading",
                phone && !column.seeAllTo && "sr-only",
              )}
            >
              <h3 className="register-board-heading-main">
                <span className="register-board-title">{column.label}</span>
                {!isLoading && (
                  <span
                    className="register-board-count"
                    aria-label={`${fmtInt(count)} records`}
                  >
                    {fmtInt(count)}
                  </span>
                )}
              </h3>
              {column.seeAllTo && (
                <Link
                  className="register-board-see-all"
                  to={column.seeAllTo}
                  aria-label={
                    column.seeAllLabel ??
                    `See all ${column.label.toLowerCase()}`
                  }
                >
                  See all
                </Link>
              )}
            </div>
            {isLoading ? (
              <div
                className="register-board-loading"
                role="status"
                aria-label={`Loading ${column.label.toLowerCase()}…`}
              >
                {[0, 1].map((slot) => (
                  <div key={slot} className="register-board-item" aria-hidden>
                    {/* The placeholder holds the height the virtualizer
                        estimates, so a column never changes size as the real
                        cards replace the skeletons. */}
                    <div
                      className="register-board-card"
                      style={{ blockSize: BOARD_CARD_ESTIMATE }}
                    >
                      <div className="register-board-record">
                        <Skeleton className="h-[1lh] w-36 max-w-full" />
                        <Skeleton className="h-3 w-24 max-w-full" />
                        <Skeleton className="h-[1lh] w-28 max-w-full" />
                        <div className="register-board-foot">
                          <Skeleton shape="pill" className="h-5 w-16" />
                          {/* The loaded card foot holds one three-dot trigger,
                              so loading holds the same disabled control and
                              wrapper at its exact wide and phone geometry. */}
                          <div className="register-board-actions">
                            <LoadingMoreButton />
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <>
                {isEmpty && (
                  <p className="register-board-empty">No records here</p>
                )}
                <MemoBoardColumn
                  rows={rows}
                  columnId={column.id}
                  registerBoardColumn={registerBoardColumn}
                  showEmpty={isEmpty}
                  renderCard={renderCard}
                  actionsFor={actionsFor}
                  renderActions={renderActions}
                  recordName={recordName}
                  dragMovesFor={dragMovesFor}
                  getPointerHandlers={phone ? undefined : getPointerHandlers}
                  previewId={
                    column.id === previewColumn ? preview?.id : undefined
                  }
                />
              </>
            )}
          </section>
        );
      })}
    </div>
  );

  return (
    <>
      {phone && columns.length > 0 && (
        <div
          ref={tabsStripRef}
          className="section-chips register-board-tabs"
          role="tablist"
          aria-label={label}
        >
          {columns.map((column, index) => {
            const selected = column.id === activeColumnId;
            const count = countFor(column.id);
            return (
              <button
                key={column.id}
                ref={(node) => {
                  tabRefs.current[index] = node;
                }}
                id={`${tabPrefix}-tab-${column.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                /* Phone mounts one panel at a time, so only the selected tab
                   names a panel that exists in the document. */
                aria-controls={
                  selected ? `${tabPrefix}-panel-${column.id}` : undefined
                }
                tabIndex={selected ? 0 : -1}
                className="section-chip register-board-tab"
                onClick={() => setPickedColumn(column.id)}
                onKeyDown={(event) => onTabKeyDown(event, index)}
              >
                <span>{column.label}</span>
                {!column.loading && (
                  <span className="section-chip-count">{fmtInt(count)}</span>
                )}
              </button>
            );
          })}
        </div>
      )}
      <div className="register-board-frame">
        <div
          ref={boardRef}
          className="register-board-scroll"
          data-phone={phone ? "" : undefined}
          role="region"
          aria-label={label}
          tabIndex={phone ? undefined : 0}
        >
          {phone ? (
            <ViewSwitchTransition
              viewKey={activeColumnId ?? ""}
              className="register-board-panel"
            >
              {boardColumns}
            </ViewSwitchTransition>
          ) : (
            boardColumns
          )}
        </div>
        {/* The cue is the scroller's next sibling, so the scroller's own
            overflow attributes answer its visibility with a sibling
            combinator. Flex order gives it a separate row above the board,
            where no travelling column or heading can pass beneath it. */}
        <button
          type="button"
          className="register-board-scroll-cue"
          aria-label="Scroll board right"
          {...scrollCueTooltip}
          onClick={scrollBoardRight}
        >
          <ChevronRight aria-hidden />
        </button>
      </div>
      {preview &&
        previewRecord &&
        createPortal(
          <div
            key={preview.id}
            className="register-board-card register-board-drag-preview"
            aria-hidden="true"
            inert
            ref={previewRef}
            style={{
              width: preview.width,
              transformOrigin: `${preview.offset.x}px ${preview.offset.y}px`,
            }}
          >
            <MemoBoardRecord
              record={previewRecord}
              recordName={recordName}
              renderCard={renderCard}
              actionsFor={actionsFor}
              renderActions={renderActions}
            />
          </div>,
          document.body,
        )}
      <span className="sr-only" role="status" aria-live="polite">
        {announcement}
      </span>
    </>
  );
}

function BoardColumn<T extends { id: string }>({
  rows,
  columnId,
  registerBoardColumn,
  showEmpty,
  renderCard,
  actionsFor,
  renderActions,
  recordName,
  dragMovesFor,
  getPointerHandlers,
  previewId,
}: BoardRenderProps<T> & {
  rows: readonly T[];
  columnId: string;
  registerBoardColumn: RegisterBoardColumnMeasure;
  showEmpty: boolean;
  getPointerHandlers?: PointerHandlers;
  previewId?: string;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const [geometry, setGeometry] = useState<{
    root: HTMLElement | null;
    margin: number;
  }>({ root: null, margin: 0 });
  const sizes = useRef(new WeakMap<Element, number>());
  const [focused, setFocused] = useState<string | null>(null);
  const indexesById = useMemo(
    () => new Map(rows.map((row, index) => [row.id, index])),
    [rows],
  );
  const getItemKey = useCallback((index: number) => rows[index].id, [rows]);
  useLayoutEffect(() => {
    const list = listRef.current;
    const root = nearestScrollContainer(list);
    if (!list || !root) return;
    const measure = () => {
      if (!list.getClientRects().length) return;
      const margin =
        list.getBoundingClientRect().top -
        root.getBoundingClientRect().top +
        root.scrollTop;
      setGeometry((previous) =>
        previous.root === root && Math.abs(previous.margin - margin) < 0.5
          ? previous
          : { root, margin },
      );
    };
    measure();
    // The board watches the shared scroller and the vertical preceding
    // siblings above `list` (never wrapping ancestors or horizontal sibling
    // board columns whose height changes when virtualized cards measure)
    // with one observer set for all columns; this column only registers
    // its measure and the nodes that can move its top edge.
    const collect: BoardColumnMeasureEntry["collect"] = () => {
      if (!list.isConnected) return null;
      const targets = new Set<Element>([root]);
      for (
        let cursor: Element | null = list;
        cursor && cursor !== root;
        cursor = cursor.parentElement
      ) {
        if (cursor.classList.contains("register-board-column")) continue;
        for (
          let sibling = cursor.previousElementSibling;
          sibling;
          sibling = sibling.previousElementSibling
        ) {
          targets.add(sibling);
        }
      }
      const ancestors: Element[] = [];
      for (
        let parent = list.parentElement;
        parent;
        parent = parent === root ? null : parent.parentElement
      ) {
        ancestors.push(parent);
        if (parent === root) break;
      }
      return { targets: [...targets], ancestors };
    };
    return registerBoardColumn(columnId, { measure, collect });
  }, [columnId, registerBoardColumn, showEmpty]);
  const focusedIndex = focused === null ? -1 : (indexesById.get(focused) ?? -1);
  const sourceIndex =
    previewId === undefined ? -1 : (indexesById.get(previewId) ?? -1);
  const rangeExtractor = useCallback(
    (range: Parameters<typeof defaultRangeExtractor>[0]) => {
      const indexes = defaultRangeExtractor(range);
      if (focusedIndex >= 0 && !indexes.includes(focusedIndex))
        indexes.push(focusedIndex);
      if (sourceIndex >= 0 && !indexes.includes(sourceIndex))
        indexes.push(sourceIndex);
      return indexes.sort((a, b) => a - b);
    },
    [focusedIndex, sourceIndex],
  );
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => geometry.root,
    scrollMargin: geometry.margin,
    estimateSize: estimateBoardCardSize,
    overscan: 4,
    // Columns share a scroller. Batch their React updates so one column
    // doesn't change layout before the next reads the same scroll offset.
    useFlushSync: false,
    useAnimationFrameWithResizeObserver: true,
    getItemKey,
    measureElement: (element, entry, instance) => {
      const previous = sizes.current.get(element) ?? BOARD_CARD_ESTIMATE;
      const size = measureElement(element, entry, instance);
      if (size > 0) {
        sizes.current.set(element, size);
        return size;
      }
      return previous;
    },
    rangeExtractor,
  });
  return (
    <ul
      ref={listRef}
      className="register-virtual-list register-board-list"
      style={{ height: virtual.getTotalSize() }}
      onFocusCapture={(event) => {
        const item = (event.target as HTMLElement).closest<HTMLElement>(
          "[data-record-id]",
        );
        setFocused(item?.dataset.recordId ?? null);
      }}
      onBlurCapture={() =>
        queueMicrotask(() => {
          const list = listRef.current;
          if (list && !list.contains(document.activeElement)) setFocused(null);
        })
      }
    >
      {virtual.getVirtualItems().map((item) => {
        const record = rows[item.index];
        return (
          <li
            key={record.id}
            data-index={item.index}
            data-record-id={record.id}
            ref={virtual.measureElement}
            className="register-board-item"
            style={{
              transform: `translateY(${item.start - geometry.margin}px)`,
            }}
          >
            <MemoBoardRecord
              record={record}
              recordName={recordName}
              renderCard={renderCard}
              actionsFor={actionsFor}
              renderActions={renderActions}
              dragMovesFor={dragMovesFor}
              getPointerHandlers={getPointerHandlers}
              isSource={previewId === record.id}
            />
          </li>
        );
      })}
    </ul>
  );
}

const MemoBoardColumn = memo(BoardColumn) as typeof BoardColumn;

function BoardRecord<T extends { id: string }>({
  record,
  recordName,
  renderCard,
  actionsFor,
  renderActions,
  dragMovesFor,
  getPointerHandlers,
  isSource,
}: BoardRenderProps<T> & {
  record: T;
  getPointerHandlers?: PointerHandlers;
  isSource?: boolean;
}) {
  const actions = actionsFor?.(record) ?? [];
  const movable = Boolean(
    getPointerHandlers && (dragMovesFor?.(record).length ?? 0) > 0,
  );
  const name = recordName(record);
  const contents = (
    <BoardCardContents
      movable={
        movable ||
        (!getPointerHandlers && Boolean(dragMovesFor?.(record).length))
      }
      name={name}
      actions={actions}
      extraActions={renderActions?.(record)}
      content={renderCard(record)}
    />
  );
  return (
    <article
      className="register-board-card"
      data-pointer-draggable={movable ? "" : undefined}
      data-drag-source={isSource ? "" : undefined}
      {...(movable && getPointerHandlers
        ? getPointerHandlers(record.id)
        : undefined)}
    >
      {contents}
    </article>
  );
}

const MemoBoardRecord = memo(BoardRecord) as typeof BoardRecord;

function BoardFacts({ text }: { text: string }) {
  const facts = text.split(/\s*·\s*/);
  return (
    <span className="register-board-facts">
      {facts.map((fact, index) => (
        <Fragment key={index}>
          {index > 0 && " "}
          <span
            className={
              fact.length <= 24
                ? "register-board-fact register-board-fact-nowrap"
                : "register-board-fact"
            }
          >
            {fact}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

function BoardCardContents({
  movable,
  name,
  actions,
  extraActions,
  content,
}: {
  movable: boolean;
  name: string;
  actions: readonly RegisterAction[];
  extraActions?: ReactNode;
  content: BoardCardContent;
}) {
  const hasActions = actions.length > 0 || Boolean(extraActions);
  // Every clamped line keeps its full text one hover away on the app's own
  // tooltip, never the browser's native bubble. The lines are plain text,
  // so the label stays decorative and out of the accessible name.
  const nameTooltip = useTooltip(content.titleText);
  const metaTooltip = useTooltip(content.meta ?? null);
  const quantityTooltip = useTooltip(content.quantity);
  const detailTooltip = useTooltip(content.detail ?? null);
  return (
    <>
      {movable && (
        <span className="register-board-grip" aria-hidden="true">
          <GripVertical />
        </span>
      )}
      <div className="register-board-record">
        <div className="register-board-name" {...nameTooltip}>
          {typeof content.title === "string" ? (
            <span className="register-board-name-text">{content.title}</span>
          ) : (
            content.title
          )}
        </div>
        {content.meta && (
          <p className="register-board-meta" {...metaTooltip}>
            <BoardFacts text={content.meta} />
          </p>
        )}
        <div className="register-board-figures">
          <p
            className="register-board-quantity"
            data-text={content.quantityIsText ? "" : undefined}
            {...quantityTooltip}
          >
            {content.quantityIsText ? (
              <BoardFacts text={content.quantity} />
            ) : (
              content.quantity
            )}
          </p>
          {content.detail && (
            <p className="register-board-detail" {...detailTooltip}>
              {content.detail}
            </p>
          )}
        </div>
        {(content.status || hasActions) && (
          <div className="register-board-foot">
            {content.status && (
              <div className="register-board-status">{content.status}</div>
            )}
            {hasActions && (
              <div className="register-board-actions">
                <RegisterActions record={name} actions={actions} />
                {extraActions}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
