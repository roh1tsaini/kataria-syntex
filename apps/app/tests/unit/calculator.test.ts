import { afterEach, describe, expect, test } from "bun:test";
import {
  calculatorCopyValue,
  createCalculatorState,
  dispatchCalculator,
  formatCalculatorValue,
  getCalculatorPreview,
  getCalculatorState,
  HISTORY_LIMIT,
  reduceCalculator,
  resetCalculatorState,
  subscribeCalculator,
  type CalculatorKey,
  type CalculatorState,
} from "../../src/main/lib/calculator";

function press(
  keys: string,
  initial = createCalculatorState(),
): CalculatorState {
  return keys
    .split(" ")
    .flatMap((part) =>
      part === "backspace" || part === "sign" || part === "clear"
        ? [part]
        : [...part],
    )
    .reduce(
      (state, key) =>
        reduceCalculator(state, { type: "key", key: key as CalculatorKey }),
      initial,
    );
}

function pasted(
  text: string,
  initial = createCalculatorState(),
): CalculatorState {
  return reduceCalculator(initial, { type: "paste", text });
}

function recalled(id: number, initial: CalculatorState): CalculatorState {
  return reduceCalculator(initial, { type: "recall", id });
}

describe("decimal calculator", () => {
  test.each([
    ["0.1+0.2=", "0.3"],
    ["18.45-1.2=", "17.25"],
    ["1.005*100=", "100.5"],
    ["9999999999999998+1=", "9999999999999999"],
    ["0.000000000123*0.0000000001=", "0.0000000000000000000123"],
    ["1/3=", "0.3333333333"],
    ["2/3=", "0.6666666667"],
    ["1/2048=", "0.0004882813"],
    ["1 sign /2048=", "-0.0004882813"],
    ["9/6=", "1.5"],
    ["9000000000000001/1=", "9000000000000001"],
    ["4/2=", "2"],
    ["2+3*4=", "20"],
    ["5+*3=", "15"],
    ["10+5===", "25"],
    ["5+==", "15"],
    ["7-7=", "0"],
    ["9+7=2", "2"],
    ["003..2", "3.2"],
  ])("%s gives %s", (keys, expected) => {
    expect(press(keys).value).toBe(expected);
  });

  test.each([
    ["200+18%=", "236"],
    ["200-18%=", "164"],
    ["200*18%=", "36"],
    ["200/25%=", "800"],
    ["50%", "0.5"],
    ["200+18%==", "272"],
    ["200+18%2=", "202"],
  ])("applies percent in %s", (keys, expected) => {
    expect(press(keys).value).toBe(expected);
  });

  test("exposes the transformed additive percentage before equals", () => {
    const state = press("200+18%");
    expect(state.value).toBe("36");
    expect(state.pending).toEqual({ operator: "+", operand: "200" });
  });

  test.each([
    ["sign 12.5", "-12.5"],
    ["12.5 sign sign", "12.5"],
    ["8- sign 2=", "10"],
    ["2+3= sign", "-5"],
    ["2+3= sign =", "-5"],
    ["2+3= backspace", "5"],
    ["12.5 backspace backspace", "12"],
    ["1 sign backspace", "0"],
    ["0. backspace", "0"],
  ])("edits the current value with %s", (keys, expected) => {
    expect(press(keys).value).toBe(expected);
  });

  test("clears an entry while retaining its operator, then clears the whole expression", () => {
    const clearedEntry = press("14+65 clear");
    expect(clearedEntry.value).toBe("0");
    expect(clearedEntry.pending?.operator).toBe("+");
    expect(press("2=", clearedEntry).value).toBe("16");
    expect(press("=", clearedEntry).value).toBe("14");
    expect(press("clear", clearedEntry)).toEqual(createCalculatorState());
    expect(press("14+ clear")).toEqual(createCalculatorState());
  });

  test("recovers from division by zero on the next digit or clear", () => {
    const error = press("8/0=");
    expect(error.error).toBe("Can't divide by zero");
    expect(error.history).toEqual([]);
    expect(press("3+5=", error).value).toBe("8");
    expect(press("clear", error)).toEqual(createCalculatorState());
  });

  test("bounds typed and calculated overflow and preserves prior history", () => {
    const initial = press("1+1=");
    for (const keys of ["12345678901234567", "9999999999999999*2="]) {
      const error = press(keys, initial);
      expect(error.error).toBe("Number too large");
      expect(error.history).toEqual(initial.history);
      expect(press(".5", error).value).toBe("0.5");
    }
  });

  test("groups the display without changing the plain decimal for the clipboard", () => {
    expect(formatCalculatorValue("-12345678.500")).toBe("−1,23,45,678.500");
    expect(formatCalculatorValue("1250.")).toBe("1,250.");
    expect(calculatorCopyValue("-12345678.500")).toBe("-12345678.5");
    expect(calculatorCopyValue("1250.")).toBe("1250");
    expect(calculatorCopyValue("-0")).toBe("0");
  });

  test("keeps thirty recent entries, recalls a result, and clears history independently", () => {
    const state = press("1+1" + "=".repeat(40));
    expect(HISTORY_LIMIT).toBe(30);
    expect(state.history).toHaveLength(HISTORY_LIMIT);
    expect(state.history[0]).toEqual({
      id: 40,
      expression: "40 + 1 =",
      result: "41",
    });
    expect(state.history.at(-1)).toEqual({
      id: 11,
      expression: "11 + 1 =",
      result: "12",
    });
    const loaded = recalled(11, state);
    expect(press("=", loaded).value).toBe("12");
    expect(press("*5=", loaded).value).toBe("60");
    expect(press("clear", loaded).history).toEqual(state.history);
    expect(reduceCalculator(loaded, { type: "clear-history" })).toMatchObject({
      value: "12",
      history: [],
    });
  });
});

describe("calculator preview", () => {
  test.each([
    ["500+1", "501"],
    ["500-1", "499"],
    ["7*3", "21"],
    ["10/4", "2.5"],
    ["0.1+0.2", "0.3"],
    ["200+18%2", "202"],
    // A percentage under a pending sum leaves the transformed figure on the
    // display, and the preview under it still names the total equals reaches.
    ["200+18%", "236"],
    ["200-18%", "164"],
    ["200*18%", "36"],
  ])("previews %s as %s while typing", (keys, expected) => {
    const current = press(keys);
    expect(["typing", "operand"]).toContain(current.phase);
    expect(getCalculatorPreview(current)).toBe(expected);
  });

  test("shows nothing before an operator, after it, or once the work is finished", () => {
    expect(getCalculatorPreview(createCalculatorState())).toBeNull();
    const waiting = press("500+");
    expect(waiting.phase).toBe("waiting");
    expect(getCalculatorPreview(waiting)).toBeNull();
    expect(getCalculatorPreview(press("2+3="))).toBeNull();
  });

  test("hides a divide by zero or an overflow until equals reports it", () => {
    const division = press("8/0");
    expect(division.phase).toBe("typing");
    expect(getCalculatorPreview(division)).toBeNull();
    const overflow = press("9999999999999999*2");
    expect(overflow.phase).toBe("typing");
    expect(getCalculatorPreview(overflow)).toBeNull();
    expect(getCalculatorPreview(press("8/0="))).toBeNull();
  });

  test("reads the state without changing it", () => {
    const typing = press("500+1");
    const snapshot = { ...typing };
    expect(getCalculatorPreview(typing)).toBe("501");
    expect(getCalculatorPreview(typing)).toBe("501");
    expect(typing).toEqual(snapshot);
  });
});

describe("calculator paste", () => {
  test.each([
    ["1,23,456.75", "123456.75"],
    ["₹ 4,500.50", "4500.50"],
    ["$1,250", "1250"],
    ["€ 99", "99"],
    ["£12.5", "12.5"],
    ["INR 1,00,000", "100000"],
    ["Rs. 4,500.50", "4500.50"],
    ["Rs4500", "4500"],
    ["−42.5", "-42.5"],
    [".5", "0.5"],
    ["-.5", "-0.5"],
    ["0012.50", "12.50"],
    ["-0", "0"],
    ["+7.", "7"],
    ["  2_500  ", "2500"],
    // Indian amounts end with `/-`, and a challan or receipt keeps it.
    ["1,25,000/-", "125000"],
    ["Rs. 1,25,000/-", "125000"],
    ["₹ 4,500.50/-", "4500.50"],
  ])("pastes %p as %p", (text, expected) => {
    const state = pasted(text);
    expect(state).toMatchObject({
      value: expected,
      phase: "typing",
      pending: null,
      repeat: null,
      expression: "",
      error: null,
    });
  });

  test.each(["", "   ", "hello", "1.2.3", "--5", "12 apples", "₹", "1e5"])(
    "leaves the work on screen alone when %p is not a number",
    (text) => {
      const typing = press("12.5");
      expect(pasted(text, typing)).toBe(typing);
    },
  );

  test("refuses a pasted number beyond the digit limits", () => {
    const typing = press("12.5");
    for (const text of [
      "9".repeat(17),
      "0." + "1".repeat(33),
      "₹ " + "9".repeat(17) + ".5",
    ]) {
      expect(pasted(text, typing)).toBe(typing);
    }
    expect(pasted("9".repeat(16), typing).value).toBe("9".repeat(16));
    expect(pasted("0." + "1".repeat(32), typing).value).toBe(
      "0." + "1".repeat(32),
    );
  });

  test("fills the second operand of a pending sum", () => {
    const waiting = press("200+");
    const operand = pasted("45", waiting);
    expect(operand).toMatchObject({
      value: "45",
      phase: "typing",
      pending: { operator: "+", operand: "200" },
      expression: "200 +",
    });
    expect(press("=", operand).value).toBe("245");
  });

  test("replaces a second operand already typed", () => {
    const typing = press("200+99");
    const replaced = pasted("₹ 45", typing);
    expect(replaced.value).toBe("45");
    expect(replaced.pending).toEqual({ operator: "+", operand: "200" });
    expect(replaced.expression).toBe("200 +");
    expect(press("=", replaced).value).toBe("245");
  });

  test("starts a fresh entry after an error and keeps the history", () => {
    const error = press("8/0=", press("1+1="));
    expect(error.error).toBe("Can't divide by zero");
    const state = pasted("17.25", error);
    expect(state).toMatchObject({
      value: "17.25",
      phase: "typing",
      pending: null,
      repeat: null,
      expression: "",
      error: null,
    });
    expect(state.history).toEqual(error.history);
    expect(press("+2=", state).value).toBe("19.25");
  });
});

describe("calculator recall", () => {
  const finished = press("120+5=");

  test("loads a recalled result and its expression when idle", () => {
    const state = recalled(1, finished);
    expect(state).toMatchObject({
      value: "125",
      phase: "ready",
      pending: null,
      repeat: null,
      expression: "120 + 5 =",
      error: null,
    });
    expect(press("=", state).value).toBe("125");
    expect(press("*4=", state).value).toBe("500");
  });

  test("uses a recalled result as the second operand of a pending sum", () => {
    const waiting = press("500+", finished);
    const state = recalled(1, waiting);
    expect(state).toMatchObject({
      value: "125",
      phase: "typing",
      pending: { operator: "+", operand: "500" },
      expression: "500 +",
      repeat: null,
    });
    expect(press("=", state).value).toBe("625");
  });

  test("uses a recalled result as the operand left by a percentage", () => {
    const operand = press("200+18%", finished);
    expect(operand.phase).toBe("operand");
    const state = recalled(1, operand);
    expect(state.value).toBe("125");
    expect(state.expression).toBe("200 +");
    expect(press("=", state).value).toBe("325");
  });

  test("ignores an id that is no longer in the history", () => {
    expect(recalled(99, finished)).toBe(finished);
  });
});

afterEach(resetCalculatorState);

test("session stays available across subscribers and resets for the next account", () => {
  const observed: string[] = [];
  const unsubscribe = subscribeCalculator(() =>
    observed.push(getCalculatorState().value),
  );
  dispatchCalculator({ type: "key", key: "2" });
  unsubscribe();
  dispatchCalculator({ type: "key", key: "+" });
  dispatchCalculator({ type: "key", key: "3" });
  dispatchCalculator({ type: "key", key: "=" });
  expect(getCalculatorState().history[0]?.result).toBe("5");
  expect(observed).toEqual(["2"]);
  resetCalculatorState();
  expect(getCalculatorState()).toEqual(createCalculatorState());
});

test("pasting through the session store reaches every calculator surface", () => {
  dispatchCalculator({ type: "key", key: "2" });
  dispatchCalculator({ type: "key", key: "+" });
  dispatchCalculator({ type: "paste", text: "₹ 1,000" });
  expect(getCalculatorState()).toMatchObject({
    value: "1000",
    phase: "typing",
    pending: { operator: "+", operand: "2" },
  });
  expect(getCalculatorPreview(getCalculatorState())).toBe("1002");
  dispatchCalculator({ type: "key", key: "=" });
  expect(getCalculatorState().history[0]).toEqual({
    id: 1,
    expression: "2 + 1,000 =",
    result: "1002",
  });
});
