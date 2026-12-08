import { expect, test } from "bun:test";
import {
  createMissingCaseState,
  settleMissingCase,
  reopenMissingCase,
  recoverMissingCase,
  missingCaseStateSchema,
} from "./worker-missing";

const kg = (netKg: number | null) => ({ netKg, cones: null });
test("109A: recovered yarn reduces reopened responsibility first and keeps settlement history inputs unchanged", () => {
  const reported = createMissingCaseState(kg(20));
  const settled = settleMissingCase(reported, "all");
  const recovered = recoverMissingCase(settled, kg(5)).state;
  const reopened = reopenMissingCase(recovered, kg(10));
  const result = recoverMissingCase(reopened, kg(3));
  expect(result.state.open.netKg).toBe(7);
  expect(result.state.settled.netKg).toBe(5);
  expect(result.state.recovered.netKg).toBe(8);
  expect(result.state.actualRecovered.netKg).toBe(8);
  expect(result.fromOpen.netKg).toBe(3);
  expect(result.fromSettled.empty).toBe(true);
  expect(settled.settled.netKg).toBe(20);
  expect(reopened.open.netKg).toBe(10);
  expect(reported.open.netKg).toBe(20);
});

test("an identifiable recovered settled portion leaves open responsibility untouched", () => {
  let state = settleMissingCase(createMissingCaseState(kg(20)), "all");
  state = recoverMissingCase(state, kg(5)).state;
  state = reopenMissingCase(state, kg(10));
  const result = recoverMissingCase(state, kg(3), {
    priority: "settled_first",
  });
  expect(result.state.open.netKg).toBe(10);
  expect(result.state.settled.netKg).toBe(2);
  expect(result.fromSettled.netKg).toBe(3);
});

test("an identified split can explicitly recover one kg from open and two kg from settled responsibility", () => {
  const state = reopenMissingCase(
    settleMissingCase(createMissingCaseState(kg(20)), "all"),
    kg(10),
  );
  const result = recoverMissingCase(state, kg(3), { fromOpen: kg(1) });
  expect(result.state.open.netKg).toBe(9);
  expect(result.state.settled.netKg).toBe(8);
  expect(result.fromOpen.netKg).toBe(1);
  expect(result.fromSettled.netKg).toBe(2);
});

test("partial settlement keeps the remaining case open until the last explicit settlement", () => {
  const initial = createMissingCaseState(kg(20));
  const half = settleMissingCase(initial, kg(10));
  expect(half.open).toMatchObject({ netKg: 10, empty: false });
  const full = settleMissingCase(half, kg(10));
  expect(full.open).toEqual({ netKg: 0, cones: 0, empty: true });
  expect(full.settled.netKg).toBe(20);
});

test("cone-only partial and whole settlement keep unknown kg unknown without converting counts", () => {
  const initial = createMissingCaseState({ netKg: null, cones: 10 });
  const half = settleMissingCase(initial, { netKg: null, cones: 4 });
  expect(half.open).toMatchObject({ netKg: null, cones: 6, empty: false });
  expect(half.settled).toMatchObject({ netKg: null, cones: 4 });
  const full = settleMissingCase(half, "all");
  expect(full.open.empty).toBe(true);
  expect(full.settled).toMatchObject({ netKg: null, cones: 10 });
  const reopened = reopenMissingCase(full, { netKg: null, cones: 3 });
  expect(reopened.open).toMatchObject({ netKg: null, cones: 3 });
  expect(reopened.settled).toMatchObject({ netKg: null, cones: 7 });
});

test("a fully settled known whole may retain its total without guessing the kg of earlier cone-based parts", () => {
  const initial = createMissingCaseState({ netKg: 20, cones: 10 });
  const half = settleMissingCase(initial, { netKg: null, cones: 4 });
  expect(half.open.netKg).toBeNull();
  expect(half.settled.netKg).toBeNull();
  const full = settleMissingCase(half, "all");
  expect(full.settled).toMatchObject({ netKg: 20, cones: 10 });
});

test("a case with no known positive amount cannot be declared", () => {
  expect(() => createMissingCaseState(kg(null))).toThrow(
    "missing_quantity_required",
  );
  expect(() => createMissingCaseState({ netKg: null, cones: 0 })).toThrow(
    "missing_quantity_required",
  );
  expect(() => createMissingCaseState({ netKg: 0, cones: null })).toThrow(
    "missing_quantity_required",
  );
  // One known measure is enough: an unweighed cone-only case stays valid.
  const coneOnly = createMissingCaseState({ netKg: null, cones: 5 });
  const full = settleMissingCase(coneOnly, "all");
  expect(full.open.empty).toBe(true);
  expect(full.settled).toMatchObject({ netKg: null, cones: 5 });
  const reopened = reopenMissingCase(full, "all");
  expect(reopened.open).toMatchObject({
    netKg: null,
    cones: 5,
    empty: false,
  });
  expect(reopened.settled.empty).toBe(true);
});

test("recovery beyond the recorded case preserves actual kg, caps responsibility relief and never reopens it", () => {
  const settled = settleMissingCase(createMissingCaseState(kg(20)), "all");
  const result = recoverMissingCase(settled, kg(21));
  expect(result.state.actualRecovered.netKg).toBe(21);
  expect(result.state.recovered.netKg).toBe(20);
  expect(result.state.settled.netKg).toBe(0);
  expect(result.state.open.empty).toBe(true);
  expect(result.state.settled.empty).toBe(true);
});

test("known responsibilities conserve every gram through settlement, recovery and reopening", () => {
  for (const settledKg of [0, 1, 7, 15, 20]) {
    for (const recoveredKg of [1, 3, 10, 20, 21]) {
      let state = createMissingCaseState(kg(20));
      if (settledKg > 0) state = settleMissingCase(state, kg(settledKg));
      state = recoverMissingCase(state, kg(recoveredKg)).state;
      const stillSettled = state.settled.netKg ?? 0;
      if (stillSettled > 0)
        state = reopenMissingCase(state, kg(Math.min(1, stillSettled)));
      expect(
        (state.open.netKg ?? 0) +
          (state.settled.netKg ?? 0) +
          (state.recovered.netKg ?? 0),
      ).toBe(20);
      expect(state.actualRecovered.netKg).toBe(recoveredKg);
      expect(state.open.empty).toBe(state.open.netKg === 0);
      expect(state.settled.empty).toBe(state.settled.netKg === 0);
    }
  }
});

test("explicit whole-case recovery can close the case while keeping its separate actual measurement", () => {
  const state = settleMissingCase(createMissingCaseState(kg(20)), "all");
  const result = recoverMissingCase(state, kg(19), { allRemaining: true });
  expect(result.state.settled.empty).toBe(true);
  expect(result.state.open.empty).toBe(true);
  expect(result.state.recovered.netKg).toBe(20);
  expect(result.state.actualRecovered.netKg).toBe(19);
});

test("open-first recovery can span the remaining open and settled amounts", () => {
  const state = settleMissingCase(createMissingCaseState(kg(20)), kg(15));
  const result = recoverMissingCase(state, kg(8));
  expect(result.fromOpen.netKg).toBe(5);
  expect(result.fromSettled.netKg).toBe(3);
  expect(result.state.open.netKg).toBe(0);
  expect(result.state.settled.netKg).toBe(12);
});

test("unknown partial recovery records unknown measurements without clearing the case", () => {
  const state = settleMissingCase(createMissingCaseState(kg(20)), "all");
  const result = recoverMissingCase(state, kg(null));
  expect(result.state.settled).toMatchObject({ netKg: null, empty: false });
  expect(result.state.actualRecovered.netKg).toBeNull();
  expect(result.state.open.empty).toBe(true);
});

test("a recovery with a known zero beside an unknown measure is rejected", () => {
  const state = settleMissingCase(createMissingCaseState(kg(20)), "all");
  expect(() => recoverMissingCase(state, { netKg: null, cones: 0 })).toThrow(
    "missing_quantity_required",
  );
  expect(() => recoverMissingCase(state, { netKg: 0, cones: null })).toThrow(
    "missing_quantity_required",
  );
  expect(() => recoverMissingCase(state, { netKg: 0, cones: 0 })).toThrow(
    "missing_quantity_required",
  );
  // One known positive measure is enough, and a wholly unweighed recovery
  // still records that material came back unweighed.
  expect(
    recoverMissingCase(state, { netKg: 1, cones: null }).fromSettled.netKg,
  ).toBe(1);
  expect(
    recoverMissingCase(state, { netKg: null, cones: null }).state
      .actualRecovered.netKg,
  ).toBeNull();
});

test("settlement and reopening cannot release more than a known available case amount", () => {
  const state = createMissingCaseState(kg(20));
  expect(() => settleMissingCase(state, kg(21))).toThrow(
    "missing_quantity_exceeds_balance",
  );
  const settled = settleMissingCase(state, kg(10));
  expect(() => reopenMissingCase(settled, kg(11))).toThrow(
    "missing_quantity_exceeds_balance",
  );
  expect(() => settleMissingCase(state, kg(null))).toThrow(
    "missing_quantity_required",
  );
});

test("invalid precision, negative counts and impossible empty states are rejected", () => {
  expect(() => createMissingCaseState(kg(0.0001))).toThrow();
  expect(() => createMissingCaseState({ netKg: null, cones: -1 })).toThrow();
  expect(() => createMissingCaseState({ netKg: 0, cones: 0 })).toThrow(
    "missing_quantity_required",
  );
  const state = createMissingCaseState(kg(20));
  expect(
    missingCaseStateSchema.safeParse({
      ...state,
      open: { ...state.open, empty: true },
    }).success,
  ).toBe(false);
  expect(() => recoverMissingCase(state, kg(3), { fromOpen: kg(4) })).toThrow(
    "missing_quantity_exceeds_balance",
  );
});
