import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import {
  defaultRangeExtractor,
  measureElement,
  useVirtualizer,
} from "@tanstack/react-virtual";
import { GripVertical } from "lucide-react";
import { nearestScrollContainer } from "./work-page";
import { Button } from "./ui/button";
import { FieldActionSheet } from "./ui/action-sheet";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "./ui/sliding-choice";
import "./register-board.css";

type RegisterView = "list" | "board";
export type RegisterMove = {
  targetId: string;
  label: string;
  onMove: () => void;
};

export function useRegisterView(defaultView: RegisterView = "list") {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const requested = params.get("view");
  const view: RegisterView =
    requested === "board" || requested === "list" ? requested : defaultView;
  const setView = (nextView: RegisterView) => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (nextView === defaultView) next.delete("view");
        else next.set("view", nextView);
        return next;
      },
      { replace: true, state: location.state, preventScrollReset: true },
    );
  };
  return { view, setView };
}

export function RegisterViewControl({
  value,
  onChange,
}: {
  value: RegisterView;
  onChange: (value: RegisterView) => void;
}) {
  const labelId = useId();
  return (
    <div className="register-view-control">
      <span id={labelId}>View</span>
      <SlidingChoiceGroup
        role="group"
        aria-labelledby={labelId}
        className="register-view-choices"
      >
        {(["list", "board"] as const).map((option) => (
          <Button
            key={option}
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={value === option}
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
        variant="outline"
        size="sm"
        aria-label={`Move ${name}`}
        onClick={() => {
          if (moves.length === 1) moves[0].onMove();
          else setOpen(true);
        }}
      >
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
type BoardProps<T extends { id: string }> = {
  label: string;
  columns: readonly Column[];
  records: readonly T[];
  columnFor: (record: T) => string;
  recordName: (record: T) => string;
  renderCard: (record: T) => ReactNode;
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
  movesFor,
  dragMovesFor,
  counts,
}: BoardProps<T>) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const dragged = records.find((record) => record.id === draggedId);
  const supported = dragged
    ? ((dragMovesFor ?? movesFor)?.(dragged) ?? [])
    : [];
  return (
    <>
      <div
        className="register-board-scroll"
        role="region"
        aria-label={label}
        tabIndex={0}
      >
        <div className="register-board register-virtual-list">
          {columns.map((column) => {
            const rows = records.filter(
              (record) => columnFor(record) === column.id,
            );
            const move = supported.find((item) => item.targetId === column.id);
            return (
              <section
                key={column.id}
                className="register-board-column"
                aria-label={column.label}
                data-drop-target={move ? "available" : undefined}
                data-drop-over={move && over === column.id ? "true" : undefined}
                onDragOver={(event) => {
                  if (move) {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    setOver(column.id);
                  }
                }}
                onDragLeave={(event) => {
                  if (
                    !event.currentTarget.contains(
                      event.relatedTarget as Node | null,
                    )
                  )
                    setOver(null);
                }}
                onDrop={(event) => {
                  if (!move || !dragged) return;
                  event.preventDefault();
                  setAnnouncement(
                    `${move.label} requested for ${recordName(dragged)}.`,
                  );
                  setDraggedId(null);
                  setOver(null);
                  move.onMove();
                }}
              >
                <h3 className="register-board-heading">
                  <span>{column.label}</span>
                  <span
                    className="register-board-count"
                    aria-label={`${(counts?.[column.id] ?? rows.length).toLocaleString("en-IN")} records`}
                  >
                    {(counts?.[column.id] ?? rows.length).toLocaleString(
                      "en-IN",
                    )}
                  </span>
                </h3>
                <BoardColumn
                  rows={rows}
                  renderCard={renderCard}
                  recordName={recordName}
                  movesFor={movesFor}
                  dragMovesFor={dragMovesFor}
                  onDragStart={(record) => {
                    setDraggedId(record.id);
                    setAnnouncement(
                      `Dragging ${recordName(record)}. Supported destinations are highlighted.`,
                    );
                  }}
                  onDragEnd={() => {
                    setDraggedId(null);
                    setOver(null);
                  }}
                />
              </section>
            );
          })}
        </div>
      </div>
      <span className="sr-only" role="status" aria-live="polite">
        {announcement}
      </span>
    </>
  );
}

function BoardColumn<T extends { id: string }>({
  rows,
  renderCard,
  recordName,
  movesFor,
  dragMovesFor,
  onDragStart,
  onDragEnd,
}: {
  rows: readonly T[];
  renderCard: (record: T) => ReactNode;
  recordName: (record: T) => string;
  movesFor?: (record: T) => readonly RegisterMove[];
  dragMovesFor?: (record: T) => readonly RegisterMove[];
  onDragStart: (record: T) => void;
  onDragEnd: () => void;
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
    estimateSize: () => 220,
    overscan: 4,
    useAnimationFrameWithResizeObserver: true,
    getItemKey: (index) => rows[index].id,
    measureElement: (element, entry, instance) => {
      const previous = sizes.current.get(element) ?? 220;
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
        const dragMoves = (dragMovesFor ?? movesFor)?.(record) ?? [];
        const name = recordName(record);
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
            <article className="register-board-card">
              {dragMoves.length > 0 && (
                <button
                  type="button"
                  className="register-board-drag"
                  draggable
                  aria-label={`Drag ${name}`}
                  title="Drag to a highlighted destination"
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", record.id);
                    onDragStart(record);
                  }}
                  onDragEnd={onDragEnd}
                >
                  <GripVertical aria-hidden />
                </button>
              )}
              {renderCard(record)}
              <RegisterMoveButton name={name} moves={moves} />
            </article>
          </li>
        );
      })}
    </ul>
  );
}
