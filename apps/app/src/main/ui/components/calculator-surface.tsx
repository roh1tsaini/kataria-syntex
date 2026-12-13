import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { registerDataCache } from "@kataria-syntex/app-core/data-caches";
import { Check, Copy, Delete, History } from "lucide-react";
import {
  calculatorCopyValue,
  calculatorOperators,
  dispatchCalculator,
  formatCalculatorValue,
  getCalculatorPreview,
  getCalculatorState,
  resetCalculatorState,
  subscribeCalculator,
  type CalculatorKey,
  type CalculatorState,
} from "@/lib/calculator";
import { copyText } from "@/lib/platform";
import { useScrollEdgeFade } from "@/ui/lib/scroll-edge-fades";
import { Button } from "./ui/button";
import "./calculator-surface.css";

registerDataCache(resetCalculatorState);

const keypad = [
  "clear",
  "backspace",
  "%",
  "/",
  "7",
  "8",
  "9",
  "*",
  "4",
  "5",
  "6",
  "-",
  "1",
  "2",
  "3",
  "+",
  "sign",
  "0",
  ".",
  "=",
] as const satisfies readonly CalculatorKey[];

const keyLabels: Partial<Record<CalculatorKey, string>> = {
  backspace: "Backspace",
  "%": "Percent",
  "/": "Divide",
  "*": "Multiply",
  "-": "Subtract",
  "+": "Add",
  sign: "Change sign",
  ".": "Decimal point",
  "=": "Equals",
};

const keyShortcuts: Partial<Record<CalculatorKey, string>> = {
  clear: "Delete C",
  backspace: "Backspace",
  "=": "Enter",
};

type KeyRole = "digit" | "operator" | "utility" | "equals";

/** The two places the one instrument is painted: the full-screen page of the
 *  phone and the Android shell, and the movable panel of the wide web and
 *  desktop layouts. Anatomy and keys never differ; only the sizing does. */
export type CalculatorSurfaceVariant = "page" | "panel";

function keyRole(key: CalculatorKey): KeyRole {
  if (key === "=") return "equals";
  if (key === "+" || key === "-" || key === "*" || key === "/")
    return "operator";
  if (key === "clear" || key === "backspace" || key === "%") return "utility";
  return "digit";
}

function keyboardKey(event: KeyboardEvent): CalculatorKey | undefined {
  // Numpad decimal types "," on some keyboard layouts; it still means a point.
  if (event.code === "NumpadDecimal" && event.key !== "Delete") return ".";
  switch (event.key) {
    case "Enter":
      return "=";
    case "Backspace":
      return "backspace";
    case "Delete":
    case "c":
    case "C":
      return "clear";
    default:
      return keypad.find(
        (button) => button === event.key && button.length === 1,
      );
  }
}

function hasTextSelection(): boolean {
  const selection = document.getSelection();
  return Boolean(selection && !selection.isCollapsed);
}

function editableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      'input, textarea, [contenteditable="true"], [contenteditable=""]',
    ) !== null
  );
}

/** Advance widths in em for the result's tabular figures, separators and minus,
 *  so a long value uses the display's full width instead of a character count.
 *  The margin leaves room for the whole-pixel glyph advances a small size
 *  rounds up, which is what keeps the widest value inside the display band. */
function readoutWidth(value: string): number {
  let width = 0;
  for (const glyph of value) {
    width += glyph === "," || glyph === "." ? 0.25 : 0.62;
  }
  return Math.max(width * 1.05, 1);
}

/**
 * The calculator's one instrument: the live display, its utility strip and the
 * 4 by 5 pill keypad, shared by the page and the panel so both carry the same
 * keys, aria names, paste and keyboard hooks. The host around it owns the shell
 * integration; this component owns everything that touches the calculator's
 * own state.
 */
export function CalculatorSurface({
  variant,
  historyOpen,
  historyToggleRef,
  onToggleHistory,
}: {
  variant: CalculatorSurfaceVariant;
  /** The single-column History view covers the keypad; the tape peek steps in. */
  historyOpen: boolean;
  /** The capsule that opens that view, so closing it hands focus back. */
  historyToggleRef: RefObject<HTMLButtonElement | null>;
  onToggleHistory: () => void;
}): ReactNode {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const expressionRef = useRef<HTMLSpanElement>(null);
  const readoutRef = useRef<HTMLOutputElement>(null);
  const historyViewRef = useRef<HTMLDivElement>(null);
  const state = useSyncExternalStore(subscribeCalculator, getCalculatorState);
  const [copyFeedback, setCopyFeedback] = useState<{
    source: CalculatorState;
    copied: boolean;
  } | null>(null);
  const [flash, setFlash] = useState<{ key: CalculatorKey; count: number }>();
  const feedback = copyFeedback?.source === state ? copyFeedback : null;
  const display = formatCalculatorValue(state.value);
  const preview = state.error ? null : getCalculatorPreview(state);

  const copyResult = useCallback(async () => {
    const source = getCalculatorState();
    if (source.error) return;
    let copied = false;
    try {
      await copyText(calculatorCopyValue(source.value));
      copied = true;
    } catch {
      // Failure feedback stays inside the calculator.
    }
    if (getCalculatorState() === source) setCopyFeedback({ source, copied });
  }, []);

  useEffect(() => {
    const element = surfaceRef.current;
    if (!element) return;
    const doc = element.ownerDocument;
    // A host that is closed, closing or inert keeps no keys at all: the two
    // presentations can both be mounted for a moment, and only the one on
    // screen may answer.
    function liveScope(): HTMLElement | null {
      const scope = element?.closest<HTMLElement>("[data-calculator-scope]");
      return scope && !scope.inert ? scope : null;
    }
    function onKeyDown(event: KeyboardEvent) {
      if (!element || event.defaultPrevented || event.isComposing) return;
      const scope = liveScope();
      if (!scope) return;
      const target = event.target;
      const inScope = target instanceof Node && scope.contains(target);
      if (!inScope || event.altKey) return;
      if (event.ctrlKey || event.metaKey) {
        if (
          (event.key === "c" || event.key === "C") &&
          !event.shiftKey &&
          !hasTextSelection()
        ) {
          event.preventDefault();
          void copyResult();
        }
        return;
      }
      // Enter and Space keep activating the focused Copy, History, Close or
      // history-row button instead of pressing equals.
      if (
        event.key === "Enter" &&
        target instanceof Element &&
        target.closest("button:not([data-calculator-key])")
      )
        return;
      const key = keyboardKey(event);
      if (!key) return;
      event.preventDefault();
      event.stopPropagation();
      dispatchCalculator({ type: "key", key });
      setFlash((previous) => ({ key, count: (previous?.count ?? 0) + 1 }));
    }
    // A pasted figure lands on the display instead of vanishing: a figure copied
    // from a challan, receipt or spreadsheet is what this instrument is for.
    // Fields keep their own paste, and text with no figure is left alone.
    function onPaste(event: ClipboardEvent) {
      if (!element || event.defaultPrevented) return;
      const scope = liveScope();
      if (!scope) return;
      if (!(event.target instanceof Node) || !scope.contains(event.target))
        return;
      if (editableTarget(event.target)) return;
      const text = event.clipboardData?.getData("text") ?? "";
      if (!/\d/.test(text)) return;
      event.preventDefault();
      dispatchCalculator({ type: "paste", text });
    }
    doc.addEventListener("keydown", onKeyDown, true);
    doc.addEventListener("paste", onPaste, true);
    return () => {
      doc.removeEventListener("keydown", onKeyDown, true);
      doc.removeEventListener("paste", onPaste, true);
    };
  }, [copyResult]);

  // A long expression clips its start, never its operator or equals, so the
  // display always ends on the operation that produced the result.
  useLayoutEffect(() => {
    const line = expressionRef.current;
    if (line) line.scrollLeft = line.scrollWidth;
  }, [state.expression]);

  // An extreme paste keeps the same rule on the readout: its last figure stays
  // in view instead of the display widening the page under it.
  useLayoutEffect(() => {
    const readout = readoutRef.current;
    if (readout) readout.scrollLeft = readout.scrollWidth;
  }, [display, state.error]);

  // Moving into the History view and back keeps the keyboard on the calculator
  // and never leaves focus on an element that has just left the screen.
  const historyWasOpen = useRef(false);
  useLayoutEffect(() => {
    if (historyOpen) historyViewRef.current?.focus({ preventScroll: true });
    else if (historyWasOpen.current)
      historyToggleRef.current?.focus({ preventScroll: true });
    historyWasOpen.current = historyOpen;
  }, [historyOpen, historyToggleRef]);

  const glyphs: Partial<Record<CalculatorKey, string>> = {
    ...calculatorOperators,
    clear: state.phase === "typing" ? "C" : "AC",
    sign: "±",
  };
  const labels: Partial<Record<CalculatorKey, string>> = {
    ...keyLabels,
    clear: state.phase === "typing" ? "C, clear entry" : "AC, clear all",
  };
  const hasHistory = state.history.length > 0;
  const previewLine =
    preview === null ? "" : `= ${formatCalculatorValue(preview)}`;

  return (
    <div ref={surfaceRef} className="calculator-surface" data-variant={variant}>
      <CalculatorTape
        history={state.history}
        hidden={historyOpen}
        // The panel never changes its own height, so its tape band keeps one
        // size whether it is empty or full and the keys never move.
        stable={variant === "panel"}
      />

      <div className="calculator-display">
        <span
          ref={expressionRef}
          className="calculator-expression"
          title={state.expression || undefined}
        >
          {state.expression}
        </span>
        <output
          ref={readoutRef}
          aria-label="Result"
          className="calculator-readout"
          // Programmatic focus only, so clearing the tape lands the person back
          // on the result without drawing a box around a figure.
          tabIndex={-1}
          data-error={state.error ? "" : undefined}
          style={
            state.error
              ? undefined
              : {
                  // Fit ordinary long values on one line. Extremely small exact
                  // decimals can wrap instead of shrinking below a readable size.
                  fontSize: `clamp(calc(var(--text-meta) / var(--text-scale)), calc(100cqi / ${readoutWidth(display).toFixed(2)}), var(--calc-readout-max))`,
                }
          }
        >
          {state.error ?? display}
        </output>
        {/* The live preview takes its own line under the result on the page,
            where the display has the width to give it one: the utility strip
            then holds nothing but its two quiet capsules, so Copy and History
            keep their own width at 320 pixels and at 150% text. The panel keeps
            the preview at the end of that strip, because its own column is
            narrow and its height is the one that cannot spare a line. */}
        {variant === "page" && (
          <span className="calculator-preview" data-calculator-preview>
            {previewLine}
          </span>
        )}
        <div className="calculator-utility">
          <div className="calculator-utility-actions">
            <Button
              variant="ghost"
              size="sm"
              className="calculator-copy"
              data-copied={feedback?.copied ? "" : undefined}
              disabled={Boolean(state.error)}
              focusableWhenDisabled
              aria-keyshortcuts="Control+C Meta+C"
              onClick={() => void copyResult()}
            >
              {feedback?.copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              <span
                // A new label node replays the settle motion on each change, so
                // the confirmation is noticed where the result already is.
                key={feedback?.copied ? "copied" : "copy"}
                className="calculator-copy-label"
              >
                {feedback?.copied ? "Copied" : "Copy"}
              </span>
            </Button>
            {hasHistory && (
              <Button
                ref={historyToggleRef}
                variant="ghost"
                size="sm"
                className="calculator-history-toggle"
                aria-expanded={historyOpen}
                aria-controls="calculator-history-view"
                onClick={onToggleHistory}
              >
                <History aria-hidden />
                <span>History</span>
                <span className="calculator-history-count">
                  {state.history.length}
                </span>
              </Button>
            )}
          </div>
          {variant === "panel" && (
            <span className="calculator-preview" data-calculator-preview>
              {previewLine}
            </span>
          )}
        </div>
        <div
          className={feedback?.copied ? "sr-only" : "calculator-copy-status"}
          role="status"
        >
          {feedback?.copied ? (
            <span className="sr-only">Copied</span>
          ) : feedback ? (
            "Couldn’t copy the result"
          ) : (
            ""
          )}
        </div>
      </div>

      <div className="calculator-keypad-area">
        <div className="calculator-keypad" role="group" aria-label="Keypad">
          {keypad.map((key) => {
            const role = keyRole(key);
            return (
              <button
                key={key}
                type="button"
                className="calculator-key"
                data-calculator-key
                data-key-value={key}
                data-key-role={role}
                data-flash={
                  flash?.key === key
                    ? flash.count % 2
                      ? "odd"
                      : "even"
                    : undefined
                }
                aria-label={labels[key]}
                aria-keyshortcuts={
                  key === "sign" ? undefined : (keyShortcuts[key] ?? key)
                }
                aria-pressed={
                  role === "operator"
                    ? key === state.pending?.operator
                    : undefined
                }
                onClick={() => {
                  dispatchCalculator({ type: "key", key });
                  // A tap is over in a moment, so the key echoes its press the
                  // same way a typed key does instead of relying on `:active`.
                  setFlash((previous) => ({
                    key,
                    count: (previous?.count ?? 0) + 1,
                  }));
                }}
              >
                {key === "backspace" ? (
                  <Delete aria-hidden />
                ) : (
                  (glyphs[key] ?? key)
                )}
              </button>
            );
          })}
        </div>
        <div
          ref={historyViewRef}
          id="calculator-history-view"
          className="calculator-history-view"
          data-open={historyOpen ? "true" : undefined}
          tabIndex={-1}
          inert={!historyOpen || undefined}
        >
          <CalculatorHistoryPanel
            variant="overlay"
            onClose={onToggleHistory}
            onCleared={() => {
              // The last entry is gone, so the view has nothing left to show:
              // it steps aside and typing continues on the result.
              onToggleHistory();
              readoutRef.current?.focus({ preventScroll: true });
            }}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * The recent tape in the single-column layout: the last finished lines, bottom
 * anchored beside the display they feed. On the page it only exists while there
 * is something to read, so an untouched calculator keeps open breathing space
 * instead of an empty box; on the panel the band keeps one height, because a
 * panel that resized under the thumb would move the keys.
 */
function CalculatorTape({
  history,
  hidden,
  stable,
}: {
  history: CalculatorState["history"];
  hidden: boolean;
  stable: boolean;
}): ReactNode {
  const tape = useRef<HTMLOListElement>(null);
  useScrollEdgeFade(tape);
  const newest = history[0]?.id;

  // Keep the newest entry, at the bottom beside the display, in view.
  useLayoutEffect(() => {
    const list = tape.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [newest]);

  if (history.length === 0 && !stable) return null;
  return (
    <div
      className="calculator-tape-peek"
      data-hidden={hidden ? "true" : undefined}
      data-empty={history.length === 0 ? "" : undefined}
      inert={hidden || undefined}
    >
      {history.length === 0 ? (
        <p className="calculator-tape-hint">Past calculations appear here</p>
      ) : (
        <ol
          ref={tape}
          className="calculator-tape scroll-edge-fade-y"
          aria-label="Recent calculations"
        >
          {[...history].reverse().map(({ id, expression, result }) => {
            const value = formatCalculatorValue(result);
            return (
              <li key={id}>
                <button
                  type="button"
                  className="calculator-tape-line"
                  // Name what tapping does, not just what the row holds; a
                  // tooltip alone never reaches a screen reader.
                  aria-label={`${expression} ${value}. Use this result`}
                  title="Use this result"
                  onClick={() => dispatchCalculator({ type: "recall", id })}
                >
                  <span className="calculator-tape-expression">
                    {expression}
                  </span>
                  <span className="calculator-tape-result">{value}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/**
 * One history card for both presentations: the wide page's side column and the
 * integrated view over the keypad. Entries read newest first, and each one
 * recalls its result, so the card is the tape's fast way back into the keypad.
 */
export function CalculatorHistoryPanel({
  variant,
  onClose,
  onCleared,
}: {
  variant: "column" | "overlay";
  /** Leaves the integrated view; the wide column never closes itself. */
  onClose?: () => void;
  /** The last entry just left, so the host can return to the keypad. */
  onCleared?: () => void;
}): ReactNode {
  const state = useSyncExternalStore(subscribeCalculator, getCalculatorState);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  useScrollEdgeFade(listRef);
  const history = state.history;
  const count = history.length;
  const overlay = variant === "overlay";

  return (
    <div
      ref={panelRef}
      className="calculator-history-panel ui-surface"
      data-variant={variant}
      // Programmatic focus only: clearing the tape removes the button that
      // held focus, so the card takes it and typing keeps reaching the keypad.
      tabIndex={-1}
    >
      <div className="calculator-history-head">
        <p className="calculator-history-title">History</p>
        {count > 0 && <span className="calculator-history-count">{count}</span>}
        {count > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="calculator-history-clear"
            onClick={() => {
              dispatchCalculator({ type: "clear-history" });
              if (count > 1) panelRef.current?.focus({ preventScroll: true });
              else onCleared?.();
            }}
          >
            Clear
          </Button>
        )}
      </div>
      {count === 0 ? (
        <div className="calculator-history-empty">
          <span className="calculator-history-empty-mark" aria-hidden="true">
            <History />
          </span>
          <p>Past calculations appear here</p>
        </div>
      ) : (
        <ol
          ref={listRef}
          className="calculator-history-list scroll-edge-fade-y"
          aria-label="Past calculations"
        >
          {history.map(({ id, expression, result }) => {
            const value = formatCalculatorValue(result);
            return (
              <li key={id}>
                <button
                  type="button"
                  className="calculator-history-row"
                  aria-label={`${expression} ${value}. Use this result`}
                  title="Use this result"
                  onClick={() => {
                    dispatchCalculator({ type: "recall", id });
                    // A recalled line is what the keypad is for, so the
                    // integrated view steps aside and typing continues.
                    onClose?.();
                  }}
                >
                  <span className="calculator-history-expression">
                    {expression}
                  </span>
                  <span className="calculator-history-value">{value}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {overlay && (
        <div className="calculator-history-foot">
          <Button variant="outline" onClick={onClose}>
            Back to keypad
          </Button>
        </div>
      )}
    </div>
  );
}
