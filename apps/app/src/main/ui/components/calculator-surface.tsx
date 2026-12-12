import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { registerDataCache } from "@kataria-syntex/app-core/data-caches";
import { Check, Copy, Delete } from "lucide-react";
import {
  calculatorCopyValue,
  calculatorOperators,
  dispatchCalculator,
  formatCalculatorValue,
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

/** History, display and keypad shared by the dialog and the floating panel. */
export function CalculatorSurface(): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLOutputElement>(null);
  const expressionLine = useRef<HTMLSpanElement>(null);
  const state = useSyncExternalStore(subscribeCalculator, getCalculatorState);
  const [copyFeedback, setCopyFeedback] = useState<{
    source: CalculatorState;
    copied: boolean;
  } | null>(null);
  const [flash, setFlash] = useState<{ key: CalculatorKey; count: number }>();
  const feedback = copyFeedback?.source === state ? copyFeedback : null;
  const display = formatCalculatorValue(state.value);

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
    const element = root.current;
    if (!element) return;
    const doc = element.ownerDocument;
    function onKeyDown(event: KeyboardEvent) {
      if (!element || event.defaultPrevented || event.isComposing) return;
      const target = event.target;
      const scope = element.closest("[data-calculator-scope]") ?? element;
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
      // Enter and Space keep activating the focused Copy, Close or history
      // button instead of pressing equals.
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
    doc.addEventListener("keydown", onKeyDown, true);
    return () => doc.removeEventListener("keydown", onKeyDown, true);
  }, [copyResult]);

  // A long expression clips its start, never its operator or equals, so the
  // display always ends on the operation that produced the result.
  useLayoutEffect(() => {
    const line = expressionLine.current;
    if (line) line.scrollLeft = line.scrollWidth;
  }, [state.expression]);

  // The floating panel leaves the workspace usable, so a click on the display
  // or the blank part of the tape can land outside every control and drop
  // focus out of the calculator; typed digits would then go nowhere. Moving
  // focus to the surface keeps the keypad listening.
  function keepKeypadFocus(event: ReactMouseEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest("button, a, input, select, textarea")) return;
    event.currentTarget.focus({ preventScroll: true });
  }

  const glyphs: Partial<Record<CalculatorKey, string>> = {
    ...calculatorOperators,
    clear: state.phase === "typing" ? "C" : "AC",
    sign: "±",
  };
  const labels: Partial<Record<CalculatorKey, string>> = {
    ...keyLabels,
    clear: state.phase === "typing" ? "C, clear entry" : "AC, clear all",
  };

  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- The handler only moves focus to this container; every action inside keeps its own keyboard support.
    <div
      ref={root}
      className="calculator-surface"
      // Programmatic focus only: it exists so a click on the display or the
      // tape background keeps keystrokes on the keypad.
      tabIndex={-1}
      onClick={keepKeypadFocus}
    >
      <CalculatorHistory
        history={state.history}
        onClear={() => {
          dispatchCalculator({ type: "clear-history" });
          // The Clear button leaves with the last entry, so focus the result
          // to keep keyboard entry inside the calculator.
          readout.current?.focus({ preventScroll: true });
        }}
      />

      <div className="calculator-display">
        <div className="calculator-display-top">
          <Button
            variant="ghost"
            size="xs"
            shape="control"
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
          <span
            ref={expressionLine}
            className="calculator-expression"
            title={state.expression || undefined}
          >
            {state.expression}
          </span>
        </div>
        <output
          ref={readout}
          aria-label="Result"
          className="calculator-readout"
          // Clearing the tape removes the Clear button that held focus.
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
        <div
          className={feedback?.copied ? "sr-only" : "calculator-copy-status"}
          role="status"
        >
          {feedback
            ? feedback.copied
              ? "Result copied"
              : "Couldn’t copy the result"
            : ""}
        </div>
      </div>

      <div className="calculator-keypad" role="group" aria-label="Keypad">
        {keypad.map((key) => {
          const role = keyRole(key);
          return (
            <Button
              key={key}
              variant={
                role === "equals"
                  ? "default"
                  : role === "utility"
                    ? "secondary"
                    : "outline"
              }
              shape="control"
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
            </Button>
          );
        })}
      </div>
    </div>
  );
}

function CalculatorHistory({
  history,
  onClear,
}: {
  history: CalculatorState["history"];
  onClear: () => void;
}): ReactNode {
  const tape = useRef<HTMLOListElement>(null);
  // The tape is the calculator's one upright scroller, so it states its own
  // edge fade through the ref its plays and reveals already hold.
  useScrollEdgeFade(tape);
  const newest = history[0]?.id;
  // Entries already present when the calculator opens appear without motion.
  const [openedWith] = useState(newest ?? 0);

  // Keep the newest entry, at the bottom beside the display, in view.
  useLayoutEffect(() => {
    const list = tape.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [newest]);

  return (
    // The tape carries its own name instead of a heading label: its band holds
    // the Clear action, or the one quiet line that says the tape is empty.
    <section className="calculator-history" aria-label="History">
      {history.length === 0 ? (
        <p className="calculator-history-empty">
          Finished calculations appear here.
        </p>
      ) : (
        <div className="calculator-history-bar">
          <Button
            variant="ghost"
            size="xs"
            shape="control"
            aria-label="Clear history"
            onClick={onClear}
          >
            Clear
          </Button>
        </div>
      )}
      {history.length > 0 && (
        <ol ref={tape} className="calculator-tape scroll-edge-fade-y">
          {[...history].reverse().map(({ id, expression, result }) => {
            const value = formatCalculatorValue(result);
            return (
              <li key={id} data-new={id > openedWith ? "" : undefined}>
                <Button
                  variant="ghost"
                  size="xs"
                  shape="control"
                  className="calculator-tape-item"
                  // Name what tapping does, not just what the row holds; the
                  // tooltip alone never reaches a screen reader.
                  aria-label={`${expression} ${value}. Use this result`}
                  title="Use this result"
                  onClick={() => dispatchCalculator({ type: "recall", id })}
                >
                  <span className="calculator-expression">{expression}</span>
                  <span className="calculator-tape-result">{value}</span>
                </Button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
