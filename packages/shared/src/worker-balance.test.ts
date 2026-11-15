import { describe, expect, test } from "bun:test";
import {
  resolveWorkerBalance,
  resolveWorkerConeBalance,
  workerBalanceInputSchema,
  workerBalanceResultSchema,
  workerConeBalanceInputSchema,
  type WorkerBalanceInput,
} from "./worker-balance";

describe("worker cone comparisons", () => {
  test("keeps converted PVC and final-cone counts separate, including on closure", () => {
    for (const relation of ["changed", "unknown"] as const)
      for (const closed of [false, true])
        expect(
          resolveWorkerConeBalance({
            sentCones: 100,
            returnedCones: 80,
            settledMissingCones: 0,
            relation,
            closed,
          }),
        ).toEqual({ comparable: false, pendingCones: null });
  });

  test("compares the same physical cones and releases only explicitly settled missing cones", () => {
    expect(
      resolveWorkerConeBalance({
        sentCones: 100,
        returnedCones: 40,
        settledMissingCones: 10,
        relation: "same",
        closed: false,
      }),
    ).toEqual({ comparable: true, pendingCones: 50 });
    expect(
      resolveWorkerConeBalance({
        sentCones: 100,
        returnedCones: 98,
        settledMissingCones: 0,
        relation: "same",
        closed: true,
      }),
    ).toEqual({ comparable: true, pendingCones: 0 });
  });

  test("missing counts stay unknown even if the send is explicitly closed", () => {
    for (const field of [
      "sentCones",
      "returnedCones",
      "settledMissingCones",
    ] as const)
      expect(
        resolveWorkerConeBalance({
          sentCones: 100,
          returnedCones: 40,
          settledMissingCones: 0,
          relation: "same",
          closed: true,
          [field]: null,
        }),
      ).toEqual({ comparable: false, pendingCones: null });
  });

  test("retains measured zero, avoids negative pending and rejects unsafe counts", () => {
    expect(
      resolveWorkerConeBalance({
        sentCones: 100,
        returnedCones: 0,
        settledMissingCones: 0,
        relation: "same",
        closed: false,
      }).pendingCones,
    ).toBe(100);
    expect(
      resolveWorkerConeBalance({
        sentCones: Number.MAX_SAFE_INTEGER,
        returnedCones: Number.MAX_SAFE_INTEGER,
        settledMissingCones: Number.MAX_SAFE_INTEGER,
        relation: "same",
        closed: false,
      }).pendingCones,
    ).toBe(0);
    for (const count of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1])
      expect(
        workerConeBalanceInputSchema.safeParse({
          sentCones: count,
          returnedCones: 0,
          settledMissingCones: 0,
          relation: "same",
          closed: false,
        }).success,
      ).toBe(false);
  });
});

function resolve(overrides: Partial<WorkerBalanceInput> = {}) {
  return resolveWorkerBalance({
    sentNetKg: 100,
    receivedKnownNetKg: 0,
    unknownReturnCount: 0,
    settledMissingKnownNetKg: 0,
    unknownMissingSettlementCount: 0,
    closed: false,
    ...overrides,
  });
}

describe("worker balance schemas", () => {
  test("input and output reject missing fields and extra fields", () => {
    expect(
      workerBalanceInputSchema.safeParse({
        sentNetKg: 100,
        receivedKnownNetKg: 0,
        unknownReturnCount: 0,
        settledMissingKnownNetKg: 0,
        unknownMissingSettlementCount: 0,
      }).success,
    ).toBe(false);
    expect(
      workerBalanceInputSchema.safeParse({
        sentNetKg: 100,
        receivedKnownNetKg: 0,
        unknownReturnCount: 0,
        unknownMissingSettlementCount: 0,
        closed: false,
      }).success,
    ).toBe(false);
    expect(
      workerBalanceInputSchema.safeParse({
        sentNetKg: 100,
        receivedKnownNetKg: 0,
        unknownReturnCount: 0,
        settledMissingKnownNetKg: 0,
        closed: false,
      }).success,
    ).toBe(false);
    expect(
      workerBalanceInputSchema.safeParse({
        sentNetKg: 100,
        receivedKnownNetKg: 0,
        unknownReturnCount: 0,
        settledMissingKnownNetKg: 0,
        unknownMissingSettlementCount: 0,
        closed: false,
        extra: true,
      }).success,
    ).toBe(false);

    const result = resolve();
    const { sentNetKg: _sentNetKg, ...incompleteResult } = result;
    expect(workerBalanceResultSchema.safeParse(incompleteResult).success).toBe(
      false,
    );
    const {
      settledMissingKnownNetKg: _settledMissingKnownNetKg,
      ...resultWithoutSettlementWeight
    } = result;
    expect(
      workerBalanceResultSchema.safeParse(resultWithoutSettlementWeight)
        .success,
    ).toBe(false);
    const {
      unknownMissingSettlementCount: _unknownMissingSettlementCount,
      ...resultWithoutSettlementCount
    } = result;
    expect(
      workerBalanceResultSchema.safeParse(resultWithoutSettlementCount).success,
    ).toBe(false);
    expect(
      workerBalanceResultSchema.safeParse({ ...result, extra: true }).success,
    ).toBe(false);
  });

  test("rejects non-finite, negative, over-precise and unsafe gram weights", () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, -1, 1.0001]) {
      expect(
        workerBalanceInputSchema.safeParse({
          sentNetKg: value,
          receivedKnownNetKg: 0,
          unknownReturnCount: 0,
          settledMissingKnownNetKg: 0,
          unknownMissingSettlementCount: 0,
          closed: false,
        }).success,
      ).toBe(false);
      expect(
        workerBalanceInputSchema.safeParse({
          sentNetKg: 100,
          receivedKnownNetKg: value,
          unknownReturnCount: 0,
          settledMissingKnownNetKg: 0,
          unknownMissingSettlementCount: 0,
          closed: false,
        }).success,
      ).toBe(false);
      expect(
        workerBalanceInputSchema.safeParse({
          sentNetKg: 100,
          receivedKnownNetKg: 0,
          unknownReturnCount: 0,
          settledMissingKnownNetKg: value,
          unknownMissingSettlementCount: 0,
          closed: false,
        }).success,
      ).toBe(false);
    }

    expect(
      workerBalanceInputSchema.safeParse({
        sentNetKg: Number.MAX_SAFE_INTEGER,
        receivedKnownNetKg: 0,
        unknownReturnCount: 0,
        settledMissingKnownNetKg: 0,
        unknownMissingSettlementCount: 0,
        closed: false,
      }).success,
    ).toBe(false);
    expect(
      workerBalanceInputSchema.safeParse({
        sentNetKg: 0,
        receivedKnownNetKg: 0,
        unknownReturnCount: 0,
        settledMissingKnownNetKg: 0,
        unknownMissingSettlementCount: 0,
        closed: false,
      }).success,
    ).toBe(false);
  });

  test("requires a nonnegative safe integer unknown-return count", () => {
    for (const value of [
      -1,
      0.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
    ])
      expect(
        workerBalanceInputSchema.safeParse({
          sentNetKg: 100,
          receivedKnownNetKg: 0,
          unknownReturnCount: value,
          settledMissingKnownNetKg: 0,
          unknownMissingSettlementCount: 0,
          closed: false,
        }).success,
      ).toBe(false);
  });

  test("requires a nonnegative safe integer unknown-settlement count", () => {
    for (const value of [
      -1,
      0.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
    ])
      expect(
        workerBalanceInputSchema.safeParse({
          sentNetKg: 100,
          receivedKnownNetKg: 0,
          unknownReturnCount: 0,
          settledMissingKnownNetKg: 0,
          unknownMissingSettlementCount: value,
          closed: false,
        }).success,
      ).toBe(false);
  });
});

describe("worker balance resolver", () => {
  test("keeps a partial measured return open", () => {
    expect(resolve({ receivedKnownNetKg: 40 })).toMatchObject({
      sentNetKg: 100,
      receivedKnownNetKg: 40,
      unknownReturnCount: 0,
      closed: false,
      receivedKg: 40,
      pendingKg: 60,
      varianceKg: null,
    });
  });

  test("subtracts explicit missing-stock settlements from pending", () => {
    expect(
      resolve({
        receivedKnownNetKg: 40,
        settledMissingKnownNetKg: 20,
      }),
    ).toMatchObject({
      sentNetKg: 100,
      receivedKnownNetKg: 40,
      settledMissingKnownNetKg: 20,
      unknownMissingSettlementCount: 0,
      receivedKg: 40,
      pendingKg: 40,
      varianceKg: null,
      closed: false,
    });
  });

  test("zero settlement leaves a declaration open", () => {
    expect(
      resolve({
        receivedKnownNetKg: 40,
        settledMissingKnownNetKg: 0,
      }),
    ).toMatchObject({
      settledMissingKnownNetKg: 0,
      pendingKg: 60,
      closed: false,
    });
  });

  test("does not infer closure when known settlements reduce pending to zero", () => {
    expect(
      resolve({
        receivedKnownNetKg: 40,
        settledMissingKnownNetKg: 60,
      }),
    ).toMatchObject({
      receivedKg: 40,
      pendingKg: 0,
      varianceKg: null,
      closed: false,
    });
  });

  test("keeps known returns when an open missing-stock settlement is unknown", () => {
    expect(
      resolve({
        receivedKnownNetKg: 40,
        unknownMissingSettlementCount: 1,
      }),
    ).toMatchObject({
      receivedKnownNetKg: 40,
      unknownReturnCount: 0,
      settledMissingKnownNetKg: 0,
      unknownMissingSettlementCount: 1,
      receivedKg: 40,
      pendingKg: null,
      varianceKg: null,
      closed: false,
    });
  });

  test("reports no-return sent weight as pending", () => {
    expect(resolve()).toMatchObject({
      receivedKg: 0,
      pendingKg: 100,
      varianceKg: null,
      closed: false,
    });
  });

  test("keeps unknown returns separate from the known received portion", () => {
    expect(
      resolve({ receivedKnownNetKg: 40, unknownReturnCount: 1 }),
    ).toMatchObject({
      receivedKnownNetKg: 40,
      unknownReturnCount: 1,
      receivedKg: null,
      pendingKg: null,
      varianceKg: null,
      closed: false,
    });

    expect(
      resolve({ receivedKnownNetKg: 60, unknownReturnCount: 0 }),
    ).toMatchObject({
      receivedKnownNetKg: 60,
      unknownReturnCount: 0,
      receivedKg: 60,
      pendingKg: 40,
      varianceKg: null,
      closed: false,
    });
  });

  test("closes explicitly with a negative or positive final variance", () => {
    expect(resolve({ receivedKnownNetKg: 98, closed: true })).toMatchObject({
      receivedKg: 98,
      pendingKg: 0,
      varianceKg: -2,
      closed: true,
    });
    expect(resolve({ receivedKnownNetKg: 101, closed: true })).toMatchObject({
      receivedKg: 101,
      pendingKg: 0,
      varianceKg: 1,
      closed: true,
    });

    expect(
      resolve({
        receivedKnownNetKg: 80,
        settledMissingKnownNetKg: 20,
        closed: true,
      }),
    ).toMatchObject({
      receivedKg: 80,
      pendingKg: 0,
      varianceKg: -20,
      closed: true,
    });
  });

  test("keeps closed variance based on returns when settlement weight is unknown", () => {
    expect(
      resolve({
        receivedKnownNetKg: 80,
        unknownMissingSettlementCount: 1,
        closed: true,
      }),
    ).toMatchObject({
      receivedKnownNetKg: 80,
      receivedKg: 80,
      pendingKg: 0,
      varianceKg: -20,
      closed: true,
    });
  });

  test("closes unknown-weight returns without inventing received kg or variance", () => {
    expect(
      resolve({
        receivedKnownNetKg: 40,
        unknownReturnCount: 1,
        closed: true,
      }),
    ).toMatchObject({
      receivedKnownNetKg: 40,
      receivedKg: null,
      pendingKg: 0,
      varianceKg: null,
      closed: true,
    });
  });

  test("does not close an open send when measured returns exceed sent kg", () => {
    expect(resolve({ receivedKnownNetKg: 101 })).toMatchObject({
      receivedKg: 101,
      pendingKg: 0,
      varianceKg: null,
      closed: false,
    });
  });

  test("calculates decimal kg through integer grams", () => {
    expect(
      resolveWorkerBalance({
        sentNetKg: 0.3,
        receivedKnownNetKg: 0.2,
        unknownReturnCount: 0,
        settledMissingKnownNetKg: 0,
        unknownMissingSettlementCount: 0,
        closed: false,
      }).pendingKg,
    ).toBe(0.1);
  });

  test("does not cap lifetime aggregates at a single-receipt limit", () => {
    expect(
      resolveWorkerBalance({
        sentNetKg: 100_000_000.001,
        receivedKnownNetKg: 0,
        unknownReturnCount: 0,
        settledMissingKnownNetKg: 0,
        unknownMissingSettlementCount: 0,
        closed: false,
      }).pendingKg,
    ).toBe(100_000_000.001);
  });

  test("keeps pending safe when large known quantities would overflow if added", () => {
    const maximumSafeKg = Number.MAX_SAFE_INTEGER / 1000;

    expect(
      resolveWorkerBalance({
        sentNetKg: maximumSafeKg,
        receivedKnownNetKg: maximumSafeKg,
        unknownReturnCount: 0,
        settledMissingKnownNetKg: maximumSafeKg,
        unknownMissingSettlementCount: 0,
        closed: false,
      }).pendingKg,
    ).toBe(0);
  });
});
