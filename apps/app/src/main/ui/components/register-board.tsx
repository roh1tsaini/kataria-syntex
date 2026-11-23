import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  defaultRangeExtractor,
  measureElement,
  useVirtualizer,
} from "@tanstack/react-virtual";
import { ArrowRight, GripVertical } from "lucide-react";
import {
  usePointerDrag,
  type PointerPosition,
} from "@/ui/hooks/use-pointer-drag";
import { getMotionTiming } from "@/ui/lib/motion";
import { nearestScrollContainer } from "./work-page";
import { REGISTER_ACTION } from "./register-card";
import { Button } from "./ui/button";
import { FieldActionSheet } from "./ui/action-sheet";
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
        aria-label="View"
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

export function RegisterMoveButton({
  name,
  moves,
}: {
  name: string;
  moves: readonly RegisterMove[];
}) {
  const [open, setOpen] = useState(false);
  if (!moves.length) return null;
  return (
    <>
      <Button
        type="button"
        {...REGISTER_ACTION}
        aria-label={`Move ${name}`}
        onClick={() => {
          if (moves.length === 1) moves[0].onMove();
          else setOpen(true);
        }}
      >
        <ArrowRight aria-hidden />
        Move
      </Button>
      {moves.length > 1 && (
        <FieldActionSheet
          open={open}
          onOpenChange={setOpen}
          title={`Move ${name}`}
        >
          <div className="register-move-options">
            {moves.map((move) => (
              <Button
                key={move.targetId}
                type="button"
                variant="outline"
                onClick={() => {
                  setOpen(false);
                  move.onMove();
                }}
              >
                {move.label}
              </Button>
            ))}
          </div>
        </FieldActionSheet>
      )}
    </>
  );
}

type Column = { id: string; label: string };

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
  return `translate3d(${position.x - offset.x}px, ${position.y - offset.y}px, 0) scale(1.03) rotate(var(--board-drag-rotation))`;
}
type BoardProps<T extends { id: string }> = {
  label: string;
  columns: readonly Column[];
  records: readonly T[];
  columnFor: (record: T) => string;
  recordName: (record: T) => string;
  renderCard: (record: T) => BoardCardContent;
  renderActions?: (record: T) => ReactNode;
  movesFor?: (record: T) => readonly RegisterMove[];
  dragMovesFor?: (record: T) => readonly RegisterMove[];
  counts?: Record<string, number>;
};

export function RegisterBoard<T extends { id: string }>({
  label,
  columns,
  records,
  columnFor,
  recordName,
  renderCard,
  renderActions,
  movesFor,
  dragMovesFor,
  counts,
}: BoardProps<T>) {
  const [announcement, setAnnouncement] = useState("");
  const [preview, setPreview] = useState<BoardDragPreview | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const recordsById = useMemo(
    () => new Map(records.map((record) => [record.id, record])),
    [records],
  );
  const grouped = useMemo(() => {
    const result = new Map(columns.map((column) => [column.id, [] as T[]]));
    for (const record of records) result.get(columnFor(record))?.push(record);
    return result;
  }, [records, columns, columnFor]);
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
          (dragMovesFor ?? movesFor)?.(record).find(
            (item) => item.targetId === targetId,
          );
        if (record && move) {
          setAnnouncement(`${move.label} requested for ${recordName(record)}.`);
          setPreview(null);
          move.onMove();
          return;
        }
        if (record)
          setAnnouncement(`Drag cancelled for ${recordName(record)}.`);
        if (
          !record ||
          !drag.source.isConnected ||
          window.matchMedia("(prefers-reduced-motion: reduce)").matches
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
    if (!preview?.returnTo || !node) return;
    const { duration, easing } = getMotionTiming("enter");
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
  }, [preview]);
  const dragged = draggingId ? recordsById.get(draggingId) : undefined;
  const supported = useMemo(
    () => (dragged ? ((dragMovesFor ?? movesFor)?.(dragged) ?? []) : []),
    [dragged, dragMovesFor, movesFor],
  );
  const previewRecord = preview ? recordsById.get(preview.id) : undefined;
  const previewColumn = previewRecord && columnFor(previewRecord);
  return (
    <>
      <div
        ref={boardRef}
        className="register-board-scroll"
        role="region"
        aria-label={label}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard users must be able to scroll the board.
        tabIndex={0}
      >
        <div className="register-board register-virtual-list">
          {columns.map((column) => {
            const rows = grouped.get(column.id) ?? [];
            const move = supported.find((item) => item.targetId === column.id);
            return (
              <section
                key={column.id}
                className="register-board-column"
                aria-label={column.label}
                data-drop-target={column.id}
                data-drop-available={move ? "" : undefined}
                data-drop-over={
                  move && hoveredDropTarget === column.id ? "" : undefined
                }
              >
                <h3 className="register-board-heading">
                  <span className="register-board-title">{column.label}</span>
                  <span
                    className="register-board-count"
                    aria-label={`${(counts?.[column.id] ?? rows.length).toLocaleString("en-IN")} records`}
                  >
                    {(counts?.[column.id] ?? rows.length).toLocaleString(
                      "en-IN",
                    )}
                  </span>
                </h3>
                {(counts?.[column.id] ?? rows.length) === 0 && (
                  <p className="register-board-empty">No records here</p>
                )}
                <BoardColumn
                  rows={rows}
                  renderCard={renderCard}
                  renderActions={renderActions}
                  recordName={recordName}
                  movesFor={movesFor}
                  dragMovesFor={dragMovesFor}
                  getPointerHandlers={getPointerHandlers}
                  previewId={
                    column.id === previewColumn ? preview?.id : undefined
                  }
                />
              </section>
            );
          })}
        </div>
      </div>
      {preview &&
        previewRecord &&
        createPortal(
          <div
            key={preview.id}
            className="register-board-card register-board-drag-preview"
            aria-hidden="true"
            inert
            ref={(node) => {
              previewRef.current = node;
              if (!node) return;
              if (!preview.returnTo) {
                node.style.transform = previewTransform(
                  position.current ?? preview.initial,
                  preview.offset,
                );
              }
            }}
            style={{
              width: preview.width,
              transformOrigin: `${preview.offset.x}px ${preview.offset.y}px`,
            }}
          >
            <BoardCardContents
              movable
              name={recordName(previewRecord)}
              moves={movesFor?.(previewRecord) ?? []}
              actions={renderActions?.(previewRecord)}
              content={renderCard(previewRecord)}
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
  renderCard,
  renderActions,
  recordName,
  movesFor,
  dragMovesFor,
  getPointerHandlers,
  previewId,
}: {
  rows: readonly T[];
  renderCard: (record: T) => BoardCardContent;
  renderActions?: (record: T) => ReactNode;
  recordName: (record: T) => string;
  movesFor?: (record: T) => readonly RegisterMove[];
  dragMovesFor?: (record: T) => readonly RegisterMove[];
  getPointerHandlers: ReturnType<typeof usePointerDrag>["getPointerHandlers"];
  previewId?: string;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const [geometry, setGeometry] = useState<{
    root: HTMLElement | null;
    margin: number;
  }>({ root: null, margin: 0 });
  const sizes = useRef(new WeakMap<Element, number>());
  const focused = useRef<string | null>(null);
  const [, refreshFocus] = useState(0);
  const currentRows = useRef(rows);
  currentRows.current = rows;
  useEffect(() => {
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
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    const register = list.closest(".ui-register");
    if (register) observer.observe(register);
    return () => observer.disconnect();
  });
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => geometry.root,
    scrollMargin: geometry.margin,
    estimateSize: () => 120,
    overscan: 4,
    useAnimationFrameWithResizeObserver: true,
    getItemKey: (index) => rows[index].id,
    measureElement: (element, entry, instance) => {
      const previous = sizes.current.get(element) ?? 120;
      if (!element.getClientRects().length) return previous;
      const size = measureElement(element, entry, instance);
      if (size > 0) {
        sizes.current.set(element, size);
        return size;
      }
      return previous;
    },
    rangeExtractor: (range) => {
      const indexes = defaultRangeExtractor(range);
      const index = currentRows.current.findIndex(
        (row) => row.id === focused.current,
      );
      if (index >= 0 && !indexes.includes(index)) indexes.push(index);
      if (previewId) {
        const source = rows.findIndex((row) => row.id === previewId);
        if (source >= 0 && !indexes.includes(source)) indexes.push(source);
      }
      return indexes.sort((a, b) => a - b);
    },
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
        focused.current = item?.dataset.recordId ?? null;
        refreshFocus((value) => value + 1);
      }}
      onBlurCapture={() =>
        queueMicrotask(() => {
          if (!listRef.current?.contains(document.activeElement)) {
            focused.current = null;
            refreshFocus((value) => value + 1);
          }
        })
      }
    >
      {virtual.getVirtualItems().map((item) => {
        const record = rows[item.index];
        const moves = movesFor?.(record) ?? [];
        const dragMoves = dragMovesFor?.(record) ?? moves;
        const movable = dragMoves.length > 0;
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
            <article
              className="register-board-card"
              data-pointer-draggable={movable ? "" : undefined}
              data-drag-source={previewId === record.id ? "" : undefined}
              {...(movable ? getPointerHandlers(record.id) : undefined)}
            >
              <BoardCardContents
                movable={movable}
                name={recordName(record)}
                moves={moves}
                actions={renderActions?.(record)}
                content={renderCard(record)}
              />
            </article>
          </li>
        );
      })}
    </ul>
  );
}

function BoardCardContents({
  movable,
  name,
  moves,
  actions,
  content,
}: {
  movable: boolean;
  name: string;
  moves: readonly RegisterMove[];
  actions?: ReactNode;
  content: BoardCardContent;
}) {
  const hasActions = moves.length > 0 || Boolean(actions);
  return (
    <>
      {movable && (
        <span className="register-board-grip" aria-hidden="true">
          <GripVertical />
        </span>
      )}
      <div className="register-board-record">
        <div className="register-board-name" title={content.titleText}>
          {typeof content.title === "string" ? (
            <span className="register-board-name-text">{content.title}</span>
          ) : (
            content.title
          )}
        </div>
        {content.meta && (
          <p className="register-board-meta" title={content.meta}>
            {content.meta}
          </p>
        )}
        <div className="register-board-figures">
          <p className="register-board-quantity" title={content.quantity}>
            {content.quantity}
          </p>
          {content.detail && (
            <p className="register-board-detail" title={content.detail}>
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
                <RegisterMoveButton name={name} moves={moves} />
                {actions}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
