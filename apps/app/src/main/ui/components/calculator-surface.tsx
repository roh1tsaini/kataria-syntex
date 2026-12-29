import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { registerDataCache } from "@kataria-syntex/app-core/data-caches";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { restartCalculator } from "@/lib/restart-memory";
import { Check, Copy, Delete } from "lucide-react";
import {
  calculatorCopyValue,
  calculatorOperators,
  dispatchCalculator,
  formatCalculatorValue,
  getCalculatorPreview,
  getCalculatorState,
  resetCalculatorState,
  restoreCalculatorState,
  subscribeCalculator,
  type CalculatorKey,
  type CalculatorState,
} from "@/lib/calculator";
import {
  copyText,
  hapticError,
  hapticImpact,
  hapticSuccess,
  hapticTap,
} from "@/lib/platform";
import { Button } from "./ui/button";
import "./calculator-surface.css";

registerDataCache(resetCalculatorState);
// An update restart gives back the sums that were on screen.
restoreCalculatorState(
  restartCalculator(useAuth.getState().user?.id)?.sums ?? null,
);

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
 * The calculator's one instrument, the same in every host: past sums on top,
 * the screen under them and the keypad at the bottom, so a finished sum moves
 * up one step and nothing ever covers the keys. The host around it owns the
 * shell integration; this component owns everything that touches the
 * calculator's own state.
 */
export function CalculatorSurface(): ReactNode {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const expressionRef = useRef<HTMLSpanElement>(null);
  const readoutRef = useRef<HTMLOutputElement>(null);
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
      hapticSuccess();
    } catch {
      hapticError();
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

  const glyphs: Partial<Record<CalculatorKey, string>> = {
    ...calculatorOperators,
    clear: state.phase === "typing" ? "C" : "AC",
    sign: "±",
  };
  const labels: Partial<Record<CalculatorKey, string>> = {
    ...keyLabels,
    clear: state.phase === "typing" ? "C, clear entry" : "AC, clear all",
  };
  const previewLine =
    preview === null ? "" : `= ${formatCalculatorValue(preview)}`;

  return (
    <div ref={surfaceRef} className="calculator-surface">
      <CalculatorHistory
        history={state.history}
        // The last line is gone, so typing continues on the result.
        onCleared={() => readoutRef.current?.focus({ preventScroll: true })}
      />

      <div className="calculator-screen">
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
          // Programmatic focus only, so clearing the history lands the person
          // back on the result without drawing a box around a figure.
          tabIndex={-1}
          data-error={state.error ? "" : undefined}
          style={
            state.error
              ? undefined
              : {
                  // Fit ordinary long values on one line. Extremely small exact
                  // decimals can wrap instead of shrinking below a readable size.
                  fontSize: `clamp(var(--text-meta), calc(100cqi / ${readoutWidth(display).toFixed(2)}), var(--calc-readout-max))`,
                }
          }
        >
          {state.error ?? display}
        </output>
        <div className="calculator-screen-foot">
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
            {feedback?.copied ? "Copied" : "Copy"}
          </Button>
          <span className="calculator-preview" data-calculator-preview>
            {previewLine}
          </span>
        </div>
        <div
          className={feedback?.copied ? "sr-only" : "calculator-copy-status"}
          role="status"
        >
          {feedback
            ? feedback.copied
              ? "Copied"
              : "Couldn’t copy the result"
            : ""}
        </div>
      </div>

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
                if (key === "=" || key === "clear") hapticImpact();
                else hapticTap();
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
    </div>
  );
}

/**
 * Past sums, oldest at the top and the newest beside the screen it came from.
 * Tapping one puts its result back on the screen.
 */
function CalculatorHistory({
  history,
  onCleared,
}: {
  history: CalculatorState["history"];
  onCleared: () => void;
}): ReactNode {
  const listRef = useRef<HTMLOListElement>(null);
  const newest = history[0]?.id;

  useLayoutEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [newest]);

  return (
    <div className="calculator-history">
      <div className="calculator-history-head">
        <p className="calculator-history-title">History</p>
        {history.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="calculator-history-clear"
            onClick={() => {
              dispatchCalculator({ type: "clear-history" });
              onCleared();
            }}
          >
            Clear
          </Button>
        )}
      </div>
      {history.length === 0 ? (
        <p className="calculator-history-empty">Finished sums appear here</p>
      ) : (
        <ol
          ref={listRef}
          className="calculator-history-list"
          aria-label="Past calculations"
        >
          {[...history].reverse().map(({ id, expression, result }) => {
            const value = formatCalculatorValue(result);
            return (
              <li key={id}>
                <button
                  type="button"
                  className="calculator-history-row"
                  aria-label={`${expression} ${value}. Use this result`}
                  title="Use this result"
                  onClick={() => dispatchCalculator({ type: "recall", id })}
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
    </div>
  );
}
