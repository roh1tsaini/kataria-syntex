import { describe, expect, test } from "bun:test";
import {
  resolveWorkerReturn,
  workerReturnInputSchema,
  type WorkerReturnInput,
} from "./worker-return";

type Measurements = WorkerReturnInput["measurements"];
type Source = WorkerReturnInput["sources"][number];
type Output = WorkerReturnInput["outputs"][number];

function measurements(overrides: Partial<Measurements> = {}): Measurements {
  return { grossKg: null, tareKg: null, netKg: null, ...overrides };
}

function source(
  sendId = "send-a",
  ownerId = "owner-a",
  ownerType: Source["ownerType"] = "company",
): Source {
  return { sendId, ownerId, ownerType };
}

function output(
  id = "output-a",
  netKg: number | null = null,
  sendIds: string[] = ["send-a"],
  measurementOverrides: Partial<Measurements> = {},
): Output {
  return {
    id,
    matchingStatus: sendIds.length === 0 ? "needs_matching" : "matched",
    measurements: measurements({ ...measurementOverrides, netKg }),
    sourceLinks: sendIds.map((sendId) => ({ sendId, netKg: null })),
  };
}

function workerReturn(
  overrides: Partial<WorkerReturnInput> = {},
): WorkerReturnInput {
  return {
    measurements: measurements(),
    sources: [source()],
    outputs: [output()],
    ...overrides,
  };
}

describe("worker return schema", () => {
  test("allows an unlinked arrival while it needs matching", () => {
    const input = workerReturn({
      sources: [],
      outputs: [output("unmatched", null, [])],
    });

    expect(workerReturnInputSchema.parse(input)).toMatchObject({
      sources: [],
      outputs: [{ matchingStatus: "needs_matching", sourceLinks: [] }],
    });
    expect(resolveWorkerReturn(input).contributions).toEqual([]);
  });

  test("records known kg on a completely unmatched arrival without inventing source shares", () => {
    const result = resolveWorkerReturn({
      measurements: measurements({ netKg: 10 }),
      sources: [],
      outputs: [output("unmatched", 10, [])],
    });
    expect(result.matchingStatus).toBe("needs_matching");
    expect(result.outputs[0]?.measurements.netKg).toBe(10);
    expect(result.contributions).toEqual([]);
  });

  test("credits a matched portion while a separate portion remains held", () => {
    const result = resolveWorkerReturn({
      measurements: measurements({ netKg: 100 }),
      sources: [source()],
      outputs: [output("matched", 40), output("unmatched", 60, [])],
    });
    expect(result.matchingStatus).toBe("partially_matched");
    expect(result.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 40, hasUnknownWeight: false },
    ]);
    expect(result.outputs[1]?.matchingStatus).toBe("needs_matching");
  });

  test("never assigns the whole arrival or an inferred complement to its only identified send", () => {
    const result = resolveWorkerReturn({
      measurements: measurements({ netKg: 100 }),
      sources: [source()],
      outputs: [output("matched", null), output("unmatched", 60, [])],
    });
    expect(result.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 0, hasUnknownWeight: true },
    ]);
    const matched = resolveWorkerReturn({
      measurements: result.measurements,
      sources: result.sources,
      outputs: result.outputs.map((part) => ({
        ...part,
        matchingStatus: "matched",
        sourceLinks: [{ sendId: "send-a", netKg: null }],
      })),
    });
    expect(matched.outputs.map((part) => part.id)).toEqual([
      "matched",
      "unmatched",
    ]);
    expect(matched.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 100, hasUnknownWeight: false },
    ]);
  });

  test("tentative source links on an unmatched portion do not release worker responsibility", () => {
    const result = resolveWorkerReturn({
      measurements: measurements({ netKg: 30 }),
      sources: [source(), source("send-b")],
      outputs: [
        output("matched", 20),
        {
          ...output("unmatched", 10, ["send-b"]),
          matchingStatus: "needs_matching",
        },
      ],
    });
    expect(result.matchingStatus).toBe("partially_matched");
    expect(result.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 20, hasUnknownWeight: false },
    ]);
  });

  test("requires sources and a source link for every matched output", () => {
    expect(
      workerReturnInputSchema.safeParse(
        workerReturn({
          sources: [],
          outputs: [output("part", null, ["send-a"])],
        }),
      ).success,
    ).toBe(false);
    expect(
      workerReturnInputSchema.safeParse(
        workerReturn({
          outputs: [{ ...output("part", null, []), matchingStatus: "matched" }],
        }),
      ).success,
    ).toBe(false);
  });

  test("trims references, requires business ids, and rejects extra fields", () => {
    const parsed = workerReturnInputSchema.parse(
      workerReturn({
        sources: [source(" send-a ", " owner-a ")],
        outputs: [output(" output-a ", null)],
      }),
    );
    expect(parsed.sources[0]?.sendId).toBe("send-a");
    expect(parsed.sources[0]?.ownerId).toBe("owner-a");
    expect(parsed.outputs[0]?.id).toBe("output-a");

    for (const badId of ["", "   ", "x".repeat(37)])
      expect(
        workerReturnInputSchema.safeParse(
          workerReturn({ sources: [source(badId)] }),
        ).success,
      ).toBe(false);

    expect(
      workerReturnInputSchema.safeParse({
        ...workerReturn(),
        extra: true,
      }).success,
    ).toBe(false);
    expect(
      workerReturnInputSchema.safeParse({
        ...workerReturn(),
        measurements: { ...measurements(), extra: true },
      }).success,
    ).toBe(false);
  });

  test("rejects duplicate source ids, output ids, and links", () => {
    expect(
      workerReturnInputSchema.safeParse(
        workerReturn({ sources: [source(), source()] }),
      ).success,
    ).toBe(false);
    expect(
      workerReturnInputSchema.safeParse(
        workerReturn({ outputs: [output(), output()] }),
      ).success,
    ).toBe(false);
    expect(
      workerReturnInputSchema.safeParse(
        workerReturn({ outputs: [output("part", null, ["send-a", "send-a"])] }),
      ).success,
    ).toBe(false);
  });

  test("requires every source to be used and every link to resolve", () => {
    expect(
      workerReturnInputSchema.safeParse(
        workerReturn({ sources: [source(), source("send-b")] }),
      ).success,
    ).toBe(false);
    expect(
      workerReturnInputSchema.safeParse(
        workerReturn({ outputs: [output("part", null, ["missing-send"])] }),
      ).success,
    ).toBe(false);
  });

  test("allows multiple sends for one owner but rejects mixed owners", () => {
    const sameOwner = workerReturn({
      sources: [
        source("send-a", "party-1", "party"),
        source("send-b", "party-1", "party"),
      ],
      measurements: measurements({ netKg: 148 }),
      outputs: [output("mixed", 148, ["send-a", "send-b"])],
    });
    expect(workerReturnInputSchema.safeParse(sameOwner).success).toBe(true);

    const mixedOwners = workerReturn({
      sources: [
        source("send-a", "company-1"),
        source("send-b", "party-1", "party"),
      ],
      outputs: [output("mixed", 10, ["send-a", "send-b"])],
      measurements: measurements({ netKg: 10 }),
    });
    expect(workerReturnInputSchema.safeParse(mixedOwners).success).toBe(false);
  });

  test("caps each list and requires at least one output", () => {
    expect(
      workerReturnInputSchema.safeParse(
        workerReturn({
          sources: [],
          outputs: [],
        }),
      ).success,
    ).toBe(false);
    expect(
      workerReturnInputSchema.safeParse(
        workerReturn({
          sources: [],
          outputs: Array.from({ length: 201 }, (_, index) =>
            output(`output-${index}`, null, []),
          ),
        }),
      ).success,
    ).toBe(false);
  });
});

describe("worker return measurements", () => {
  test("derives net from gross and tare, including zero tare", () => {
    const parsed = workerReturnInputSchema.parse(
      workerReturn({
        measurements: measurements({ grossKg: 101, tareKg: 1 }),
        outputs: [
          output("part", null, ["send-a"], { grossKg: 100.5, tareKg: 0.5 }),
        ],
      }),
    );
    expect(parsed.measurements).toEqual({
      grossKg: 101,
      tareKg: 1,
      netKg: 100,
    });
    expect(parsed.outputs[0]?.measurements).toEqual({
      grossKg: 100.5,
      tareKg: 0.5,
      netKg: 100,
    });
    expect(
      workerReturnInputSchema.parse(
        workerReturn({
          measurements: measurements({ grossKg: 1, tareKg: 0 }),
          outputs: [output("part", 1)],
        }),
      ).measurements.netKg,
    ).toBe(1);

    const resolved = resolveWorkerReturn(
      workerReturn({
        measurements: measurements({ grossKg: 101, tareKg: 1 }),
        outputs: [output("unweighed-part")],
      }),
    );
    expect(resolved.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 100, hasUnknownWeight: false },
    ]);
  });

  test("preserves partial measurements and does not infer backwards", () => {
    const parsed = workerReturnInputSchema.parse(
      workerReturn({
        measurements: measurements({ grossKg: 10 }),
        outputs: [output("part", 1, ["send-a"], { tareKg: 0.5 })],
      }),
    );
    expect(parsed.measurements).toEqual({
      grossKg: 10,
      tareKg: null,
      netKg: null,
    });
    expect(parsed.outputs[0]?.measurements).toEqual({
      grossKg: null,
      tareKg: 0.5,
      netKg: 1,
    });
  });

  test("rejects blank-as-zero, invalid precision, unsafe, and out-of-range weights", () => {
    for (const badMeasurement of [
      { ...measurements(), grossKg: 0 },
      { ...measurements(), netKg: 0 },
      { ...measurements(), grossKg: -1 },
      { ...measurements(), tareKg: -0.001 },
      { ...measurements(), netKg: 1.0001 },
      { ...measurements(), tareKg: 1.0001 },
      { ...measurements(), grossKg: 100_000_000.001 },
      { ...measurements(), netKg: Number.MAX_SAFE_INTEGER },
      { ...measurements(), netKg: Number.POSITIVE_INFINITY },
      { ...measurements(), grossKg: Number.NaN },
    ])
      expect(
        workerReturnInputSchema.safeParse(
          workerReturn({ measurements: badMeasurement }),
        ).success,
      ).toBe(false);

    expect(
      workerReturnInputSchema.safeParse(
        workerReturn({
          measurements: measurements({
            grossKg: 1,
            tareKg: 1,
          }),
        }),
      ).success,
    ).toBe(false);
    expect(
      workerReturnInputSchema.safeParse(
        workerReturn({
          measurements: measurements({ grossKg: 1, netKg: 2 }),
        }),
      ).success,
    ).toBe(false);
    expect(
      workerReturnInputSchema.safeParse(
        workerReturn({
          measurements: measurements({ grossKg: 2, tareKg: 0.5, netKg: 1 }),
        }),
      ).success,
    ).toBe(false);
  });
});

describe("worker return resolver", () => {
  test("leaves an unweighed one-source arrival unknown when its header is unknown", () => {
    expect(resolveWorkerReturn(workerReturn()).contributions).toEqual([
      { sendId: "send-a", knownNetKg: 0, hasUnknownWeight: true },
    ]);
  });

  test("aggregates separate outputs linked to the same send", () => {
    const resolved = resolveWorkerReturn(
      workerReturn({
        measurements: measurements({ netKg: 100 }),
        outputs: [output("good", 40), output("failed", 60)],
      }),
    );
    expect(resolved.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 100, hasUnknownWeight: false },
    ]);
  });

  test("uses a known whole-arrival net for its only source despite unweighed parts", () => {
    const resolved = resolveWorkerReturn(
      workerReturn({
        measurements: measurements({ netKg: 148 }),
        outputs: [output("good"), output("failed")],
      }),
    );
    expect(resolved.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 148, hasUnknownWeight: false },
    ]);
    expect(resolved.outputs.map((part) => part.measurements.netKg)).toEqual([
      null,
      null,
    ]);
  });

  test("keeps measured portions and unknown portions separate", () => {
    const resolved = resolveWorkerReturn(
      workerReturn({
        measurements: measurements({ netKg: 150 }),
        sources: [source("send-a"), source("send-b")],
        outputs: [
          output("measured-a", 50, ["send-a"]),
          output("mixed", 100, ["send-a", "send-b"]),
        ],
      }),
    );
    expect(resolved.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 50, hasUnknownWeight: true },
      { sendId: "send-b", knownNetKg: 0, hasUnknownWeight: true },
    ]);
  });

  test("does not allocate a mixed output's remainder to an unknown source", () => {
    const resolved = resolveWorkerReturn(
      workerReturn({
        measurements: measurements({ netKg: 148 }),
        sources: [source("send-a", "owner-a"), source("send-b", "owner-a")],
        outputs: [output("mixed", 148, ["send-a", "send-b"])],
      }),
    );
    expect(resolved.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 0, hasUnknownWeight: true },
      { sendId: "send-b", knownNetKg: 0, hasUnknownWeight: true },
    ]);
  });

  test("counts explicit link weights without filling another source's share", () => {
    const resolved = resolveWorkerReturn(
      workerReturn({
        measurements: measurements({ netKg: 100 }),
        sources: [source("send-a"), source("send-b")],
        outputs: [
          {
            ...output("mixed", 100, ["send-a", "send-b"]),
            sourceLinks: [
              { sendId: "send-a", netKg: 40 },
              { sendId: "send-b", netKg: null },
            ],
          },
        ],
      }),
    );
    expect(resolved.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 40, hasUnknownWeight: false },
      { sendId: "send-b", knownNetKg: 0, hasUnknownWeight: true },
    ]);
  });

  test("allows a measured same-owner mix but does not apportion its known net", () => {
    const resolved = resolveWorkerReturn(
      workerReturn({
        measurements: measurements({ netKg: 148 }),
        sources: [
          source("send-100", "party-1", "party"),
          source("send-50", "party-1", "party"),
        ],
        outputs: [output("mixed", 148, ["send-100", "send-50"])],
      }),
    );
    expect(resolved.contributions).toEqual([
      { sendId: "send-100", knownNetKg: 0, hasUnknownWeight: true },
      { sendId: "send-50", knownNetKg: 0, hasUnknownWeight: true },
    ]);
  });

  test("checks known output sums against the header without allocating remainders", () => {
    expect(
      workerReturnInputSchema.safeParse(
        workerReturn({
          measurements: measurements({ netKg: 148 }),
          outputs: [output("known", 100), output("unknown")],
        }),
      ).success,
    ).toBe(true);
    expect(
      workerReturnInputSchema.safeParse(
        workerReturn({
          measurements: measurements({ netKg: 148 }),
          outputs: [output("known-a", 100), output("known-b", 47)],
        }),
      ).success,
    ).toBe(false);
    expect(
      workerReturnInputSchema.safeParse(
        workerReturn({
          measurements: measurements({ netKg: 148 }),
          outputs: [output("too-heavy", 149), output("unknown")],
        }),
      ).success,
    ).toBe(false);
  });

  test("requires fully known source links to reconcile and bounds known subsets", () => {
    const input = workerReturn({
      measurements: measurements({ netKg: 100 }),
      sources: [source("send-a"), source("send-b")],
      outputs: [
        {
          ...output("mixed", 100, ["send-a", "send-b"]),
          sourceLinks: [
            { sendId: "send-a", netKg: 60 },
            { sendId: "send-b", netKg: 40 },
          ],
        },
      ],
    });
    expect(resolveWorkerReturn(input).contributions).toEqual([
      { sendId: "send-a", knownNetKg: 60, hasUnknownWeight: false },
      { sendId: "send-b", knownNetKg: 40, hasUnknownWeight: false },
    ]);

    for (const linkWeights of [
      [60, 50],
      [40, 40],
    ])
      expect(
        workerReturnInputSchema.safeParse(
          workerReturn({
            measurements: measurements({ netKg: 100 }),
            sources: [source("send-a"), source("send-b")],
            outputs: [
              {
                ...output("mixed", 100, ["send-a", "send-b"]),
                sourceLinks: [
                  { sendId: "send-a", netKg: linkWeights[0] ?? null },
                  { sendId: "send-b", netKg: linkWeights[1] ?? null },
                ],
              },
            ],
          }),
        ).success,
      ).toBe(false);
  });
});
