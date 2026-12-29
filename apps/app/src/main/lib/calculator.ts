export const calculatorOperators = {
  "+": "+",
  "-": "−",
  "*": "×",
  "/": "÷",
} as const;

type Operator = keyof typeof calculatorOperators;
type Digit = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";
export type CalculatorKey =
  Digit | Operator | "." | "=" | "%" | "sign" | "backspace" | "clear";

type Operation = { operator: Operator; operand: string };
type HistoryEntry = { id: number; expression: string; result: string };
type CalculatorError = "Can't divide by zero" | "Number too large";

export type CalculatorState = {
  value: string;
  phase: "ready" | "waiting" | "typing" | "operand";
  pending: Operation | null;
  repeat: Operation | null;
  expression: string;
  error: CalculatorError | null;
  history: readonly HistoryEntry[];
  nextId: number;
};

type CalculatorAction =
  | { type: "key"; key: CalculatorKey }
  | { type: "paste"; text: string }
  | { type: "recall"; id: number }
  | { type: "clear-history" };

const MAX_DIGITS = 16;
const MAX_FRACTION = 32;
const DIVISION_PLACES = 10;
// A full-screen calculator keeps about a workday of sums, not only the last few.
export const HISTORY_LIMIT = 30;

export function createCalculatorState(): CalculatorState {
  return {
    value: "0",
    phase: "ready",
    pending: null,
    repeat: null,
    expression: "",
    error: null,
    history: [],
    nextId: 1,
  };
}

type Decimal = { coefficient: bigint; scale: number };
const powerOfTen = (scale: number) => 10n ** BigInt(scale);
const absolute = (value: bigint) => (value < 0n ? -value : value);

function parseDecimal(value: string): Decimal {
  const [whole, fraction = ""] = value.split(".");
  return { coefficient: BigInt(whole + fraction), scale: fraction.length };
}

function decimalString({ coefficient, scale }: Decimal): string {
  const sign = coefficient < 0n ? "-" : "";
  const digits = absolute(coefficient)
    .toString()
    .padStart(scale + 1, "0");
  if (scale === 0) return sign + digits;
  const whole = digits.slice(0, -scale);
  const fraction = digits.slice(-scale).replace(/0+$/, "");
  return sign + whole + (fraction ? "." + fraction : "");
}

export function calculatorCopyValue(value: string): string {
  return decimalString(parseDecimal(value));
}

export function formatCalculatorValue(value: string): string {
  const [integer, fraction] = value.replace("-", "−").split(".");
  const grouped = integer.replace(/\B(?=(\d\d)+(\d)(?!\d))/g, ",");
  return grouped + (fraction === undefined ? "" : "." + fraction);
}

type Calculation = { value: string } | { error: CalculatorError };

/** One digit budget for typed, calculated and pasted values, so every figure on
 *  the display keeps room for its Indian grouping. */
function withinLimits(value: string): boolean {
  const [whole, fraction = ""] = value.replace("-", "").split(".");
  return whole.length <= MAX_DIGITS && fraction.length <= MAX_FRACTION;
}

function checkedDecimal(decimal: Decimal): Calculation {
  const value = decimalString(decimal);
  return withinLimits(value) ? { value } : { error: "Number too large" };
}

function calculate(
  left: string,
  operator: Operator,
  right: string,
): Calculation {
  const a = parseDecimal(left);
  const b = parseDecimal(right);
  if (operator === "*") {
    return checkedDecimal({
      coefficient: a.coefficient * b.coefficient,
      scale: a.scale + b.scale,
    });
  }
  if (operator === "/") {
    if (b.coefficient === 0n) return { error: "Can't divide by zero" };
    const numerator =
      absolute(a.coefficient) * powerOfTen(b.scale + DIVISION_PLACES);
    const denominator = absolute(b.coefficient) * powerOfTen(a.scale);
    const quotient = numerator / denominator;
    // Round at the last place, with ties away from zero in either direction.
    const rounded =
      quotient + ((numerator % denominator) * 2n >= denominator ? 1n : 0n);
    const negative = a.coefficient < 0n !== b.coefficient < 0n;
    return checkedDecimal({
      coefficient: negative ? -rounded : rounded,
      scale: DIVISION_PLACES,
    });
  }
  const scale = Math.max(a.scale, b.scale);
  const aa = a.coefficient * powerOfTen(scale - a.scale);
  const bb = b.coefficient * powerOfTen(scale - b.scale);
  return checkedDecimal({
    coefficient: operator === "+" ? aa + bb : aa - bb,
    scale,
  });
}

/** The running total the pending operator would reach if equals were pressed
 *  now, or null when there is nothing safe to show. It reuses the same exact
 *  engine as equals, so the preview can never disagree with the answer. A typed
 *  operand and the operand a percentage leaves behind both show it, so pressing
 *  `%` mid-sum keeps the total that `=` would reach under the transformed
 *  figure. A divide by zero or an overflow stays hidden while typing: mid-number,
 *  those are not errors yet and the display should not flash one. */
export function getCalculatorPreview(state: CalculatorState): string | null {
  const pending = state.pending;
  if (
    state.error !== null ||
    pending === null ||
    (state.phase !== "typing" && state.phase !== "operand")
  ) {
    return null;
  }
  const result = calculate(pending.operand, pending.operator, state.value);
  return "error" in result || !withinLimits(result.value) ? null : result.value;
}

function clearCalculation(state: CalculatorState): CalculatorState {
  return {
    ...createCalculatorState(),
    history: state.history,
    nextId: state.nextId,
  };
}

function fail(state: CalculatorState, error: CalculatorError): CalculatorState {
  return { ...clearCalculation(state), error };
}

function complete(
  state: CalculatorState,
  value: string,
  expression: string,
  repeat: Operation | null,
): CalculatorState {
  return {
    ...clearCalculation(state),
    value,
    repeat,
    expression,
    history: [
      { id: state.nextId, expression, result: value },
      ...state.history,
    ].slice(0, HISTORY_LIMIT),
    nextId: state.nextId + 1,
  };
}

function binaryExpression(
  left: string,
  operator: Operator,
  right = "",
): string {
  return (
    formatCalculatorValue(left) +
    " " +
    calculatorOperators[operator] +
    " " +
    formatCalculatorValue(right)
  ).trimEnd();
}

function selectOperator(
  state: CalculatorState,
  operator: Operator,
): CalculatorState {
  let value = calculatorCopyValue(state.value);
  if (state.pending && state.phase !== "waiting") {
    const result = calculate(
      state.pending.operand,
      state.pending.operator,
      value,
    );
    if ("error" in result) return fail(state, result.error);
    value = result.value;
  }
  return {
    ...clearCalculation(state),
    value,
    phase: "waiting",
    pending: { operator, operand: value },
    expression: binaryExpression(value, operator),
  };
}

function equals(state: CalculatorState): CalculatorState {
  const left = state.pending?.operand ?? calculatorCopyValue(state.value);
  const operation = state.pending
    ? {
        operator: state.pending.operator,
        operand: calculatorCopyValue(state.value),
      }
    : state.repeat;
  if (!operation) return state;
  const { operator, operand } = operation;
  const result = calculate(left, operator, operand);
  return "error" in result
    ? fail(state, result.error)
    : complete(
        state,
        result.value,
        binaryExpression(left, operator, operand) + " =",
        operation,
      );
}

function percent(state: CalculatorState): CalculatorState {
  if (state.phase === "waiting") return state;
  const entry = parseDecimal(state.value);
  const pending = state.pending;
  // For addition and subtraction, the percentage is relative to the left operand.
  const base =
    pending && (pending.operator === "+" || pending.operator === "-")
      ? parseDecimal(pending.operand)
      : { coefficient: 1n, scale: 0 };
  const result = checkedDecimal({
    coefficient: base.coefficient * entry.coefficient,
    scale: base.scale + entry.scale + 2,
  });
  if ("error" in result) return fail(state, result.error);
  if (!pending) {
    return complete(
      state,
      result.value,
      formatCalculatorValue(calculatorCopyValue(state.value)) + "% =",
      null,
    );
  }
  return { ...state, value: result.value, phase: "operand" };
}

/** Reads a pasted figure as plain decimal text, or null when the text is not a
 *  number. Figures arrive from challans, receipts, orders and spreadsheets, so
 *  currency marks, Indian grouping commas, spaces, underscores, the trailing
 *  `/-` Indian amounts end with and the Unicode minus are stripped before the
 *  shape is checked. */
function readPastedValue(text: string): string | null {
  const trimmed = text
    .trim()
    .replace(/\s*\/-$/, "")
    .replace(/^(?:₹|\$|€|£)\s*/, "")
    .replace(/\s*(?:₹|\$|€|£)$/, "")
    .replace(/^(?:INR|Rs\.?)\s*/i, "")
    .replace(/\s*(?:INR|Rs\.?)$/i, "")
    .replace(/[,\s_]/g, "")
    .replace(/−/g, "-");
  const digits = trimmed.startsWith("+") ? trimmed.slice(1) : trimmed;
  if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(digits)) return null;
  const negative = digits.startsWith("-");
  const [whole, fraction = ""] = (negative ? digits.slice(1) : digits).split(
    ".",
  );
  const value =
    (whole.replace(/^0+(?=\d)/, "") || "0") + (fraction ? "." + fraction : "");
  // An oversized paste is refused whole: clamping would silently change the
  // figure the user copied.
  if (!withinLimits(value)) return null;
  const zero = /^0(?:\.0*)?$/.test(value);
  return negative && !zero ? "-" + value : value;
}

function paste(state: CalculatorState, text: string): CalculatorState {
  const value = readPastedValue(text);
  // Text that is not a number leaves the work on screen untouched: pasting a
  // name or an order note by mistake must never clear the current sum.
  if (value === null) return state;
  if (state.pending !== null) {
    // A pasted figure becomes the second operand of the sum already on screen.
    return { ...state, value, phase: "typing", repeat: null };
  }
  return { ...clearCalculation(state), value, phase: "typing" };
}

function recall(state: CalculatorState, id: number): CalculatorState {
  const entry = state.history.find(({ id: entryId }) => entryId === id);
  if (!entry) return state;
  const pending = state.pending;
  if (
    state.error === null &&
    pending !== null &&
    (state.phase === "waiting" || state.phase === "operand")
  ) {
    // Tapping a past result mid-sum fills the second operand instead of throwing
    // away the operator just pressed: 500 + then 125 is ready for equals.
    return {
      ...state,
      value: entry.result,
      phase: "typing",
      expression: binaryExpression(pending.operand, pending.operator),
      repeat: null,
    };
  }
  return {
    ...clearCalculation(state),
    value: entry.result,
    expression: entry.expression,
  };
}

function enterDigit(state: CalculatorState, key: Digit | "."): CalculatorState {
  let value = state.phase === "typing" ? state.value : "0";
  if (key === ".") {
    if (value.includes(".")) return state;
    value += key;
  } else if (value === "0" || value === "-0") {
    value = value.startsWith("-") ? "-" + key : key;
  } else {
    value += key;
  }
  if (value.replace(/^[-]?0\.|[.-]/g, "").length > MAX_DIGITS) {
    return fail(state, "Number too large");
  }
  return {
    ...state,
    value,
    phase: "typing",
    error: null,
    repeat: null,
    expression: state.pending ? state.expression : "",
  };
}

export function reduceCalculator(
  state: CalculatorState,
  action: CalculatorAction,
): CalculatorState {
  if (action.type === "clear-history") return { ...state, history: [] };
  if (action.type === "paste") return paste(state, action.text);
  if (action.type === "recall") return recall(state, action.id);
  const { key } = action;
  if (key === "clear") {
    if (state.phase === "typing" && state.pending) {
      return { ...state, value: "0", phase: "operand" };
    }
    return clearCalculation(state);
  }
  switch (key) {
    case "+":
    case "-":
    case "*":
    case "/":
      return state.error ? state : selectOperator(state, key);
    case "=":
      return state.error ? state : equals(state);
    case "%":
      return state.error ? state : percent(state);
    case "sign": {
      if (state.error) return state;
      const value = state.phase === "waiting" ? "0" : state.value;
      return {
        ...state,
        value: value.startsWith("-") ? value.slice(1) : "-" + value,
        phase:
          state.phase === "waiting" ||
          (state.phase === "ready" && value === "0")
            ? "typing"
            : state.phase,
        expression: state.pending ? state.expression : "",
        repeat: null,
      };
    }
    case "backspace": {
      if (state.phase !== "typing") return state;
      const value = state.value.slice(0, -1);
      return { ...state, value: value === "" || value === "-" ? "0" : value };
    }
    default:
      return enterDigit(state, key);
  }
}

let session = createCalculatorState();
const listeners = new Set<() => void>();

function setCalculatorState(next: CalculatorState): void {
  if (next === session) return;
  session = next;
  listeners.forEach((listener) => listener());
}

export function resetCalculatorState(): void {
  setCalculatorState(createCalculatorState());
}

/** Puts back a state this module produced; anything else is refused. */
export function restoreCalculatorState(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  const state = value as CalculatorState;
  if (
    typeof state.value !== "string" ||
    typeof state.expression !== "string" ||
    !Array.isArray(state.history) ||
    state.history.length > HISTORY_LIMIT ||
    !Number.isSafeInteger(state.nextId)
  )
    return false;
  try {
    formatCalculatorValue(state.value);
    getCalculatorPreview(state);
  } catch {
    return false;
  }
  setCalculatorState(state);
  return true;
}

export function getCalculatorState(): CalculatorState {
  return session;
}

export function subscribeCalculator(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function dispatchCalculator(action: CalculatorAction): void {
  setCalculatorState(reduceCalculator(session, action));
}
