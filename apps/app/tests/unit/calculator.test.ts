import { afterEach, describe, expect, test } from "bun:test";
import {
  calculatorCopyValue,
  createCalculatorState,
  dispatchCalculator,
  formatCalculatorValue,
  getCalculatorState,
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

  test("keeps eight recent entries, recalls a result, and clears history independently", () => {
    const state = press("1+1" + "=".repeat(10));
    expect(state.history.map(({ result }) => result)).toEqual([
      "11",
      "10",
      "9",
      "8",
      "7",
      "6",
      "5",
      "4",
    ]);
    expect(state.history.at(-1)).toEqual({
      id: 3,
      expression: "3 + 1 =",
      result: "4",
    });
    const recalled = reduceCalculator(state, { type: "recall", id: 3 });
    expect(press("=", recalled).value).toBe("4");
    expect(press("*5=", recalled).value).toBe("20");
    expect(press("clear", recalled).history).toEqual(state.history);
    expect(reduceCalculator(recalled, { type: "clear-history" })).toMatchObject(
      {
        value: "4",
        history: [],
      },
    );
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
