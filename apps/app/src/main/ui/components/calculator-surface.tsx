import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { registerDataCache } from "@kataria-syntex/app-core";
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

/** History, display and keypad shared by the dialog and the floating panel. */
export function CalculatorSurface(): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLOutputElement>(null);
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
    <div ref={root} className="calculator-surface">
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
            variant="outline"
            size="xs"
            shape="capsule"
            className="calculator-copy"
            disabled={Boolean(state.error)}
            focusableWhenDisabled
            aria-keyshortcuts="Control+C Meta+C"
            onClick={() => void copyResult()}
          >
            {feedback?.copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            {feedback?.copied ? "Copied" : "Copy"}
          </Button>
          <span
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
                  fontSize: `clamp(calc(var(--text-meta) / var(--text-scale)), calc(100cqi / ${Math.max(display.length, 1) * 0.68}), var(--calc-readout-max))`,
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
              shape="capsule"
              className="calculator-key"
              data-calculator-key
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
              onClick={() => dispatchCalculator({ type: "key", key })}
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
  const headingId = useId();
  const newest = history[0]?.id;
  // Entries already present when the calculator opens appear without motion.
  const [openedWith] = useState(newest ?? 0);

  // Keep the newest entry, at the bottom beside the display, in view.
  useLayoutEffect(() => {
    const list = tape.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [newest]);

  return (
    <section className="calculator-history" aria-labelledby={headingId}>
      <div className="calculator-history-heading">
        <h2 id={headingId}>History</h2>
        {history.length > 0 && (
          <Button
            variant="ghost"
            size="xs"
            shape="capsule"
            aria-label="Clear history"
            onClick={onClear}
          >
            Clear
          </Button>
        )}
      </div>
      {history.length === 0 ? (
        <p className="calculator-history-empty">
          Finished calculations appear here.
        </p>
      ) : (
        <ol ref={tape} className="calculator-tape">
          {[...history].reverse().map(({ id, expression, result }) => {
            const value = formatCalculatorValue(result);
            return (
              <li key={id} data-new={id > openedWith ? "" : undefined}>
                <Button
                  variant="ghost"
                  size="xs"
                  shape="capsule"
                  className="calculator-tape-item"
                  aria-label={`${expression} ${value}`}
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
