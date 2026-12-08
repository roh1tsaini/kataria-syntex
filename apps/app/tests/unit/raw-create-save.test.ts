import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import {
  RawCreateSaveController,
  type RawCreateSaveContext,
} from "@kataria-syntex/app-core";
import type { RawEntry, RawEntryInput } from "@kataria-syntex/shared";
import { deferred, testAdapter } from "./adapter";

const entry: RawEntry = {
  id: "11111111-1111-4111-8111-111111111111",
  entryKind: "receipt",
  date: "2026-10-31",
  supplierId: "supplier-id",
  supplierName: "Supplier",
  ownerId: "owner-id",
  ownerType: "company",
  ownerName: "Company",
  lotNo: "LOT-1",
  netKg: 10.123,
  grossKg: 11,
  tareKg: null,
  bags: null,
  eachBagKg: null,
  cones: null,
  boxes: null,
  notes: "Box reference",
  denier: "120D",
  doNo: null,
  challanNo: "C-1",
  invoiceNo: null,
  creditNoteWithStock: false,
  createdAt: "2026-10-31T10:00:00.000Z",
};

const input: RawEntryInput = {
  entryKind: "receipt",
  date: "2026-10-31",
  supplierId: " supplier-id ",
  ownerId: " owner-id ",
  lotNo: " LOT-1 ",
  netKg: 10.123,
  grossKg: 11,
  tareKg: null,
  bags: null,
  eachBagKg: null,
  cones: null,
  boxes: null,
  notes: " Box reference ",
  denier: " 120D ",
  doNo: null,
  challanNo: " C-1 ",
  invoiceNo: null,
  creditNoteWithStock: false,
};

const normalized = {
  companyId: "company-id",
  entryKind: "receipt" as const,
  date: "2026-10-31",
  supplierId: "supplier-id",
  ownerId: "owner-id",
  lotNo: "LOT-1",
  netKg: 10.123,
  grossKg: 11,
  tareKg: null,
  bags: null,
  eachBagKg: null,
  cones: null,
  boxes: null,
  notes: "Box reference",
  denier: "120D",
  doNo: null,
  challanNo: "C-1",
  invoiceNo: null,
  creditNoteWithStock: false,
};

const context: RawCreateSaveContext = {
  workRoleVersion: 1,
  userId: "staff",
  companyId: "company-id",
  permissionVersion: 1,
  role: "staff",
};

function setup(initial: RawCreateSaveContext | null = context) {
  let current = initial;
  const controller = new RawCreateSaveController({
    readCurrentContext: () => current,
  });
  return {
    controller,
    setContext: (next: RawCreateSaveContext | null) => {
      current = next;
    },
  };
}

function headerOf(
  call: readonly unknown[] | undefined,
  name: string,
): string | null {
  const init = call?.[1] as RequestInit | undefined;
  return new Headers(init?.headers).get(name);
}

function bodyOf(call: readonly unknown[] | undefined): string | undefined {
  const init = call?.[1] as RequestInit | undefined;
  return typeof init?.body === "string" ? init.body : undefined;
}

function committedLookup(createdAt: string) {
  return {
    status: "committed",
    scope: "raw-material.create",
    createdAt,
    result: { entry },
  };
}

function committedResponse() {
  return Response.json({ entry }, { status: 201 });
}

/** Bun's fetch type also carries preconnect(); the controller only uses the call signature. */
function fetchMock(
  implementation: (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => Promise<Response>,
): typeof fetch {
  return implementation as unknown as typeof fetch;
}

function postCalls(fetcher: { mock: { calls: readonly unknown[][] } }) {
  return fetcher.mock.calls.filter(
    (call) => (call[1] as RequestInit | undefined)?.method === "POST",
  );
}

beforeEach(() => {
  testAdapter();
});
afterEach(() => {
  mock.restore();
});

describe("raw-material create save intent", () => {
  test("the client does not invent a saved net from response gross and tare", async () => {
    const { controller } = setup();
    spyOn(globalThis, "fetch").mockImplementation(
      fetchMock(async () =>
        Response.json(
          { entry: { ...entry, netKg: null, grossKg: 11, tareKg: 0 } },
          { status: 201 },
        ),
      ),
    );
    expect(
      (
        await controller.submit({
          ...input,
          netKg: null,
          grossKg: 11,
          tareKg: 0,
        })
      ).status,
    ).not.toBe("committed");
  });

  test.each(["netKg", "grossKg", "tareKg", "bags", "cones"])(
    "an incomplete saved reply missing %s is not accepted as confirmation",
    async (field) => {
      const { controller } = setup();
      const incomplete: Record<string, unknown> = { ...entry };
      delete incomplete[field];
      spyOn(globalThis, "fetch").mockImplementation(
        fetchMock(async () =>
          Response.json({ entry: incomplete }, { status: 201 }),
        ),
      );
      expect((await controller.submit(input)).status).not.toBe("committed");
    },
  );

  test("an unweighed receipt preserves actual counts including zero", async () => {
    const { controller } = setup();
    const unweighed = {
      ...entry,
      netKg: null,
      grossKg: null,
      bags: 3,
      cones: 0,
    };
    const fetcher = spyOn(globalThis, "fetch").mockImplementation(
      fetchMock(async () =>
        Response.json({ entry: unweighed }, { status: 201 }),
      ),
    );
    expect(
      await controller.submit({
        ...input,
        netKg: null,
        grossKg: null,
        bags: 3,
        cones: 0,
      }),
    ).toEqual({ status: "committed", entry: unweighed });
    expect(JSON.parse(bodyOf(fetcher.mock.calls[0]) ?? "null")).toMatchObject({
      netKg: null,
      bags: 3,
      cones: 0,
    });
  });

  test.each(["bags", "cones"] as const)(
    "a reply with different %s is not proof of the saved intent",
    async (count) => {
      const { controller } = setup();
      const fetcher = spyOn(globalThis, "fetch").mockImplementation(
        fetchMock(async () =>
          Response.json({ entry: { ...entry, [count]: 4 } }, { status: 201 }),
        ),
      );
      const state = await controller.submit(input);
      expect(state.status).not.toBe("committed");
      expect(postCalls(fetcher)).toHaveLength(1);
    },
  );

  test("constructing the controller does not read context or touch the network", () => {
    const readCurrentContext = mock(() => context);
    const fetcher = spyOn(globalThis, "fetch");
    new RawCreateSaveController({ readCurrentContext });
    expect(readCurrentContext).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  test("a valid explicit save normalizes once and sends one captured reference", async () => {
    const { controller } = setup();
    const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(
      committedResponse(),
    );

    expect(await controller.submit(input)).toEqual({
      status: "committed",
      entry,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const call = fetcher.mock.calls[0];
    expect(String(call?.[0])).toBe(
      "https://app.example.invalid/api/raw-material",
    );
    expect((call?.[1] as RequestInit | undefined)?.method).toBe("POST");
    expect(JSON.parse(bodyOf(call) ?? "null")).toEqual(normalized);
    expect(headerOf(call, "X-Operation-Id")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    const createdAt = headerOf(call, "X-Operation-Created-At");
    if (!createdAt) throw new Error("missing operation timestamp");
    expect(new Date(createdAt).toISOString()).toBe(createdAt);
    expect(controller.getState()).toEqual({ status: "committed", entry });
  });

  test("invalid input never creates a reference or a request", async () => {
    const { controller } = setup();
    const fetcher = spyOn(globalThis, "fetch");

    expect(await controller.submit({ ...input, netKg: 0 })).toMatchObject({
      status: "rejected",
      reason: "invalid_input",
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(controller.getState()).toMatchObject({
      status: "rejected",
      reason: "invalid_input",
    });
  });

  test.each([
    ["a signed-out context", null],
    [
      "a staff context without an assigned role",
      { ...context, role: "staff" as const, workRoleVersion: 0 },
    ],
    [
      "a context without a valid permission version",
      { ...context, permissionVersion: 0 },
    ],
  ])("%s never creates a reference or a request", async (_name, current) => {
    const { controller } = setup(current);
    const fetcher = spyOn(globalThis, "fetch");

    expect(await controller.submit(input)).toMatchObject({
      status: "rejected",
      reason: "invalid_context",
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  test("double and concurrent submits share one active write", async () => {
    const { controller } = setup();
    const pending = deferred<Response>();
    const fetcher = spyOn(globalThis, "fetch").mockReturnValueOnce(
      pending.promise,
    );

    const first = controller.submit(input);
    const second = controller.submit(input);
    expect(second).toBe(first);
    pending.resolve(committedResponse());

    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual({ status: "committed", entry });
    expect(b).toEqual(a);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(postCalls(fetcher)).toHaveLength(1);
  });

  test("a committed save is returned again without another write", async () => {
    const { controller } = setup();
    const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(
      committedResponse(),
    );

    expect(await controller.submit(input)).toEqual({
      status: "committed",
      entry,
    });
    expect(await controller.submit(input)).toEqual({
      status: "committed",
      entry,
    });
    expect(await controller.retry()).toEqual({ status: "committed", entry });
    expect(await controller.check()).toEqual({ status: "committed", entry });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  test("a different payload cannot replace a committed result", async () => {
    const { controller } = setup();
    const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(
      committedResponse(),
    );
    await controller.submit(input);

    expect(await controller.submit({ ...input, lotNo: "OTHER" })).toMatchObject(
      { status: "rejected", reason: "payload_mismatch" },
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(controller.getState()).toEqual({ status: "committed", entry });
  });
});

describe("raw-material create reconciliation", () => {
  test("a lost acknowledgement is resolved by one matching receipt GET", async () => {
    const { controller } = setup();
    let postedAt = "";
    const fetcher = spyOn(globalThis, "fetch")
      .mockImplementationOnce(
        fetchMock(async (_url, init) => {
          postedAt =
            new Headers(init?.headers).get("X-Operation-Created-At") ?? "";
          throw new TypeError("offline");
        }),
      )
      .mockImplementationOnce(
        fetchMock(async () => Response.json(committedLookup(postedAt))),
      );

    expect(await controller.submit(input)).toEqual({
      status: "committed",
      entry,
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    const operationId = headerOf(fetcher.mock.calls[0], "X-Operation-Id");
    expect(String(fetcher.mock.calls[1]?.[0])).toBe(
      `https://app.example.invalid/api/raw-material/operations/${operationId}`,
    );
    expect(headerOf(fetcher.mock.calls[1], "X-Operation-Id")).toBeNull();
    expect(
      (fetcher.mock.calls[1]?.[1] as RequestInit | undefined)?.method,
    ).toBe("GET");
  });

  test("a malformed success is reconciled by one receipt GET", async () => {
    const { controller } = setup();
    let postedAt = "";
    const fetcher = spyOn(globalThis, "fetch")
      .mockImplementationOnce(
        fetchMock(async (_url, init) => {
          postedAt =
            new Headers(init?.headers).get("X-Operation-Created-At") ?? "";
          return Response.json({ entry: {} }, { status: 201 });
        }),
      )
      .mockImplementationOnce(
        fetchMock(async () => Response.json(committedLookup(postedAt))),
      );

    expect(await controller.submit(input)).toEqual({
      status: "committed",
      entry,
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(postCalls(fetcher)).toHaveLength(1);
  });

  test("a 5xx response reconciles with one receipt GET", async () => {
    const { controller } = setup();
    let postedAt = "";
    const fetcher = spyOn(globalThis, "fetch")
      .mockImplementationOnce(
        fetchMock(async (_url, init) => {
          postedAt =
            new Headers(init?.headers).get("X-Operation-Created-At") ?? "";
          return Response.json(
            { error: "internal_server_error" },
            { status: 500 },
          );
        }),
      )
      .mockImplementationOnce(
        fetchMock(async () => Response.json(committedLookup(postedAt))),
      );

    expect(await controller.submit(input)).toEqual({
      status: "committed",
      entry,
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  test("a successful reply for different details requires receipt reconciliation", async () => {
    const { controller } = setup();
    let postedAt = "";
    const fetcher = spyOn(globalThis, "fetch")
      .mockImplementationOnce(
        fetchMock(async (_url, init) => {
          postedAt =
            new Headers(init?.headers).get("X-Operation-Created-At") ?? "";
          return Response.json(
            { entry: { ...entry, netKg: 11.123 } },
            { status: 201 },
          );
        }),
      )
      .mockImplementationOnce(
        fetchMock(async () => Response.json(committedLookup(postedAt))),
      );
    expect(await controller.submit(input)).toEqual({
      status: "committed",
      entry,
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(postCalls(fetcher)).toHaveLength(1);
  });

  test.each([400, 401, 403, 429])(
    "a later %i rejection cannot erase uncertainty about the original save",
    async (status) => {
      const { controller } = setup();
      const fetcher = spyOn(globalThis, "fetch")
        .mockRejectedValueOnce(new TypeError("acknowledgement lost"))
        .mockResolvedValueOnce(Response.json({ status: "unknown" }))
        .mockResolvedValueOnce(
          Response.json({ error: "invalid_request" }, { status }),
        )
        .mockResolvedValueOnce(Response.json({ status: "unknown" }));
      expect(await controller.submit(input)).toMatchObject({
        status: "uncertain",
      });
      expect(await controller.retry()).toMatchObject({ status: "uncertain" });
      expect(controller.getState()).toMatchObject({ status: "uncertain" });
      const posts = postCalls(fetcher);
      expect(posts).toHaveLength(2);
      expect(headerOf(posts[1], "X-Operation-Id")).toBe(
        headerOf(posts[0], "X-Operation-Id"),
      );
      expect(bodyOf(posts[1])).toBe(bodyOf(posts[0]));
      expect(fetcher).toHaveBeenCalledTimes(4);
    },
  );

  test("a rejected retry can still confirm the original committed save", async () => {
    const { controller } = setup();
    let postedAt = "";
    const fetcher = spyOn(globalThis, "fetch")
      .mockImplementationOnce(
        fetchMock(async (_url, init) => {
          postedAt =
            new Headers(init?.headers).get("X-Operation-Created-At") ?? "";
          throw new TypeError("acknowledgement lost");
        }),
      )
      .mockResolvedValueOnce(Response.json({ status: "unknown" }))
      .mockResolvedValueOnce(
        Response.json({ error: "rate_limited" }, { status: 429 }),
      )
      .mockImplementationOnce(
        fetchMock(async () => Response.json(committedLookup(postedAt))),
      );
    expect(await controller.submit(input)).toMatchObject({
      status: "uncertain",
    });
    expect(await controller.retry()).toEqual({ status: "committed", entry });
    expect(postCalls(fetcher)).toHaveLength(2);
  });

  test.each(["operation_conflict", "operation_expired"])(
    "%s during a retry preserves uncertainty and blocks further writes",
    async (code) => {
      const { controller } = setup();
      const fetcher = spyOn(globalThis, "fetch")
        .mockRejectedValueOnce(new TypeError("acknowledgement lost"))
        .mockResolvedValueOnce(Response.json({ status: "unknown" }))
        .mockResolvedValueOnce(Response.json({ error: code }, { status: 409 }))
        .mockResolvedValueOnce(Response.json({ status: "unknown" }));
      expect(await controller.submit(input)).toMatchObject({
        status: "uncertain",
      });
      const expectedRestriction = {
        status: "uncertain",
        retryBlocked: code === "operation_conflict" ? "conflict" : "expired",
      };
      expect(await controller.retry()).toMatchObject(expectedRestriction);
      expect(await controller.retry()).toMatchObject(expectedRestriction);
      expect(fetcher).toHaveBeenCalledTimes(4);
      fetcher.mockResolvedValueOnce(Response.json({ status: "unknown" }));
      expect(await controller.check()).toMatchObject(expectedRestriction);
      expect(await controller.retry()).toMatchObject(expectedRestriction);
      expect(fetcher).toHaveBeenCalledTimes(5);
      expect(postCalls(fetcher)).toHaveLength(2);
    },
  );

  test("an unknown receipt remains uncertain and repeated submit does not POST", async () => {
    const { controller } = setup();
    const fetcher = spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(Response.json({ status: "unknown" }));

    const result = await controller.submit(input);
    expect(result).toMatchObject({ status: "uncertain" });
    expect(fetcher).toHaveBeenCalledTimes(2);

    expect(await controller.submit(input)).toMatchObject({
      status: "uncertain",
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(postCalls(fetcher)).toHaveLength(1);
  });

  test("a failed receipt lookup remains uncertain", async () => {
    const { controller } = setup();
    const fetcher = spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockRejectedValueOnce(new TypeError("still offline"));

    expect(await controller.submit(input)).toMatchObject({
      status: "uncertain",
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(controller.getState()).toMatchObject({ status: "uncertain" });
  });

  test("explicit check is read-only and can resolve the original intent", async () => {
    const { controller } = setup();
    let postedAt = "";
    const fetcher = spyOn(globalThis, "fetch")
      .mockImplementationOnce(
        fetchMock(async (_url, init) => {
          postedAt =
            new Headers(init?.headers).get("X-Operation-Created-At") ?? "";
          throw new TypeError("offline");
        }),
      )
      .mockResolvedValueOnce(Response.json({ status: "unknown" }));

    await controller.submit(input);
    expect(fetcher).toHaveBeenCalledTimes(2);

    fetcher.mockResolvedValueOnce(Response.json(committedLookup(postedAt)));
    expect(await controller.check()).toEqual({ status: "committed", entry });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(postCalls(fetcher)).toHaveLength(1);
    expect(headerOf(fetcher.mock.calls[2], "X-Operation-Id")).toBeNull();
  });

  test("explicit retry reuses the original payload and reference", async () => {
    const { controller } = setup();
    let postedAt = "";
    const fetcher = spyOn(globalThis, "fetch")
      .mockImplementationOnce(
        fetchMock(async (_url, init) => {
          postedAt =
            new Headers(init?.headers).get("X-Operation-Created-At") ?? "";
          throw new TypeError("offline");
        }),
      )
      .mockResolvedValueOnce(Response.json({ status: "unknown" }))
      .mockResolvedValueOnce(committedResponse());

    await controller.submit(input);
    expect(fetcher).toHaveBeenCalledTimes(2);

    expect(await controller.retry()).toEqual({ status: "committed", entry });
    expect(fetcher).toHaveBeenCalledTimes(3);
    const original = fetcher.mock.calls[0];
    const retried = fetcher.mock.calls[2];
    expect(headerOf(retried, "X-Operation-Id")).toBe(
      headerOf(original, "X-Operation-Id"),
    );
    expect(headerOf(retried, "X-Operation-Created-At")).toBe(postedAt);
    expect(bodyOf(retried)).toBe(bodyOf(original));
  });

  test("retry while the first write is active shares that write", async () => {
    const { controller } = setup();
    const pending = deferred<Response>();
    const fetcher = spyOn(globalThis, "fetch").mockReturnValueOnce(
      pending.promise,
    );

    const first = controller.submit(input);
    const retried = controller.retry();
    expect(retried).toBe(first);
    pending.resolve(committedResponse());
    expect(await retried).toEqual({ status: "committed", entry });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  test("a changed payload is refused while the original intent is uncertain", async () => {
    const { controller } = setup();
    const fetcher = spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(Response.json({ status: "unknown" }));

    await controller.submit(input);
    const original = fetcher.mock.calls[0];

    expect(await controller.submit({ ...input, lotNo: "OTHER" })).toMatchObject(
      { status: "rejected", reason: "payload_mismatch" },
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(controller.getState()).toMatchObject({ status: "uncertain" });

    fetcher.mockResolvedValueOnce(committedResponse());
    expect(await controller.retry()).toEqual({ status: "committed", entry });
    const retried = fetcher.mock.calls[2];
    expect(headerOf(retried, "X-Operation-Id")).toBe(
      headerOf(original, "X-Operation-Id"),
    );
    expect(bodyOf(retried)).toBe(bodyOf(original));
  });

  const invalidProofs: Array<[string, (createdAt: string) => unknown]> = [
    [
      "different saved details",
      (createdAt) => ({
        ...committedLookup(createdAt),
        result: { entry: { ...entry, supplierId: "another-supplier" } },
      }),
    ],
    [
      "different saved tare",
      (createdAt) => ({
        ...committedLookup(createdAt),
        result: { entry: { ...entry, tareKg: 0.877 } },
      }),
    ],
    [
      "different saved notes",
      (createdAt) => ({
        ...committedLookup(createdAt),
        result: { entry: { ...entry, notes: "Different box reference" } },
      }),
    ],
    [
      "another scope",
      (createdAt) => ({
        ...committedLookup(createdAt),
        scope: "raw-material.update",
      }),
    ],
    [
      "another reference timestamp",
      (createdAt) => ({
        ...committedLookup(createdAt),
        createdAt: new Date(Date.parse(createdAt) + 1000).toISOString(),
      }),
    ],
    [
      "a missing reference timestamp",
      (createdAt) => {
        const { createdAt: _ignored, ...rest } = committedLookup(createdAt);
        return rest;
      },
    ],
    [
      "a malformed entry",
      (createdAt) => ({
        ...committedLookup(createdAt),
        result: { entry: { ...entry, netKg: 0 } },
      }),
    ],
    [
      "a missing result",
      (createdAt) => ({ ...committedLookup(createdAt), result: undefined }),
    ],
  ];

  test.each(invalidProofs)(
    "a receipt with %s is not accepted as proof",
    async (_name, build) => {
      const { controller } = setup();
      let postedAt = "";
      const fetcher = spyOn(globalThis, "fetch")
        .mockImplementationOnce(
          fetchMock(async (_url, init) => {
            postedAt =
              new Headers(init?.headers).get("X-Operation-Created-At") ?? "";
            throw new TypeError("offline");
          }),
        )
        .mockImplementationOnce(
          fetchMock(async () => Response.json(build(postedAt))),
        );

      expect(await controller.submit(input)).toMatchObject({
        status: "uncertain",
      });
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(controller.getState()).toMatchObject({ status: "uncertain" });
    },
  );

  test.each([
    ["operation_conflict", "conflict"],
    ["operation_expired", "expired"],
  ] as const)(
    "%s stays rejected without a fresh reference and can be reconciled",
    async (code, reason) => {
      const { controller } = setup();
      let postedAt = "";
      const fetcher = spyOn(globalThis, "fetch").mockImplementationOnce(
        fetchMock(async (_url, init) => {
          postedAt =
            new Headers(init?.headers).get("X-Operation-Created-At") ?? "";
          return Response.json({ error: code }, { status: 409 });
        }),
      );

      expect(await controller.submit(input)).toMatchObject({
        status: "rejected",
        reason,
      });
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(postCalls(fetcher)).toHaveLength(1);

      expect(await controller.submit(input)).toMatchObject({
        status: "rejected",
        reason,
      });
      expect(await controller.retry()).toMatchObject({
        status: "rejected",
        reason,
      });
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(postCalls(fetcher)).toHaveLength(1);

      fetcher.mockResolvedValueOnce(Response.json({ status: "unknown" }));
      expect(await controller.check()).toMatchObject({
        status: "rejected",
        reason,
      });
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(headerOf(fetcher.mock.calls[1], "X-Operation-Id")).toBeNull();

      fetcher.mockResolvedValueOnce(Response.json(committedLookup(postedAt)));
      expect(await controller.check()).toEqual({
        status: "committed",
        entry,
      });
      expect(fetcher).toHaveBeenCalledTimes(3);
      expect(postCalls(fetcher)).toHaveLength(1);
    },
  );
});

describe("raw-material create context safety", () => {
  // A user or company change replaces the signed-in identity, so an
  // in-flight save is orphaned and its late result is dropped.
  const invalidatingChanges: Array<[string, RawCreateSaveContext]> = [
    ["user", { ...context, userId: "other" }],
    ["company", { ...context, companyId: "other-company" }],
  ];
  // Permission-version and role refreshes keep the same user and company,
  // so they must not orphan an uncertain or in-flight save.
  const toleratedChanges: Array<[string, RawCreateSaveContext]> = [
    ["permission version", { ...context, permissionVersion: 2 }],
    ["role", { ...context, role: "super_admin" }],
  ];

  test.each(invalidatingChanges)(
    "a %s change during a deferred POST invalidates without a late result",
    async (_name, next) => {
      const { controller, setContext } = setup();
      const started = deferred<void>();
      const pending = deferred<Response>();
      const fetcher = spyOn(globalThis, "fetch").mockImplementationOnce(
        fetchMock(async () => {
          started.resolve();
          return pending.promise;
        }),
      );

      const saving = controller.submit(input);
      await started.promise;
      setContext(next);
      pending.resolve(committedResponse());

      expect(await saving).toEqual({ status: "invalidated" });
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(controller.getState()).toEqual({ status: "invalidated" });
    },
  );

  test.each(invalidatingChanges)(
    "a %s change during a deferred receipt GET invalidates without a late result",
    async (_name, next) => {
      const { controller, setContext } = setup();
      const started = deferred<void>();
      const lookup = deferred<Response>();
      let postedAt = "";
      const fetcher = spyOn(globalThis, "fetch")
        .mockImplementationOnce(
          fetchMock(async (_url, init) => {
            postedAt =
              new Headers(init?.headers).get("X-Operation-Created-At") ?? "";
            throw new TypeError("offline");
          }),
        )
        .mockImplementationOnce(
          fetchMock(async () => {
            started.resolve();
            return lookup.promise;
          }),
        );

      const saving = controller.submit(input);
      await started.promise;
      setContext(next);
      lookup.resolve(Response.json(committedLookup(postedAt)));

      expect(await saving).toEqual({ status: "invalidated" });
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(controller.getState()).toEqual({ status: "invalidated" });
    },
  );

  test.each(toleratedChanges)(
    "a %s change during a deferred POST does not invalidate the save",
    async (_name, next) => {
      const { controller, setContext } = setup();
      const started = deferred<void>();
      const pending = deferred<Response>();
      const fetcher = spyOn(globalThis, "fetch").mockImplementationOnce(
        fetchMock(async () => {
          started.resolve();
          return pending.promise;
        }),
      );

      const saving = controller.submit(input);
      await started.promise;
      setContext(next);
      pending.resolve(committedResponse());

      expect(await saving).toEqual({ status: "committed", entry });
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(controller.getState()).toEqual({ status: "committed", entry });
    },
  );

  test.each(toleratedChanges)(
    "a %s change during a deferred receipt GET does not invalidate the save",
    async (_name, next) => {
      const { controller, setContext } = setup();
      const started = deferred<void>();
      const lookup = deferred<Response>();
      let postedAt = "";
      const fetcher = spyOn(globalThis, "fetch")
        .mockImplementationOnce(
          fetchMock(async (_url, init) => {
            postedAt =
              new Headers(init?.headers).get("X-Operation-Created-At") ?? "";
            throw new TypeError("offline");
          }),
        )
        .mockImplementationOnce(
          fetchMock(async () => {
            started.resolve();
            return lookup.promise;
          }),
        );

      const saving = controller.submit(input);
      await started.promise;
      setContext(next);
      lookup.resolve(Response.json(committedLookup(postedAt)));

      expect(await saving).toEqual({ status: "committed", entry });
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(controller.getState()).toEqual({ status: "committed", entry });
    },
  );

  test("dispose suppresses a late committed POST result", async () => {
    const { controller } = setup();
    const started = deferred<void>();
    const pending = deferred<Response>();
    const fetcher = spyOn(globalThis, "fetch").mockImplementationOnce(
      fetchMock(async () => {
        started.resolve();
        return pending.promise;
      }),
    );

    const saving = controller.submit(input);
    await started.promise;
    controller.dispose();
    pending.resolve(committedResponse());

    expect(await saving).toEqual({ status: "invalidated" });
    expect(controller.getState()).toEqual({ status: "invalidated" });
    expect(await controller.submit(input)).toEqual({ status: "invalidated" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  test("invalidate suppresses a late committed receipt result", async () => {
    const { controller } = setup();
    const started = deferred<void>();
    const lookup = deferred<Response>();
    const fetcher = spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockImplementationOnce(
        fetchMock(async () => {
          started.resolve();
          return lookup.promise;
        }),
      );

    const saving = controller.submit(input);
    await started.promise;
    controller.invalidate();
    lookup.resolve(Response.json(committedLookup(entry.createdAt)));

    expect(await saving).toEqual({ status: "invalidated" });
    expect(controller.getState()).toEqual({ status: "invalidated" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe("raw-material create through the Electron IPC transport", () => {
  test("the controller composes with the shared IPC write and read paths", async () => {
    let postedAt = "";
    let operationId = "";
    const transport = mock(
      async (
        _path: string,
        init: {
          method: string;
          headers: Record<string, string>;
          body?: string;
          timeoutMs: number;
        },
      ) => {
        if (init.method === "POST") {
          postedAt = init.headers["X-Operation-Created-At"] ?? "";
          operationId = init.headers["X-Operation-Id"] ?? "";
          throw new Error("IPC lost");
        }
        return {
          status: 200,
          body: committedLookup(postedAt),
          headers: {},
        };
      },
    );
    testAdapter({ host: "electron", transport });
    const fetcher = spyOn(globalThis, "fetch").mockRejectedValue(
      new Error("unexpected fetch"),
    );
    const { controller } = setup();

    expect(await controller.submit(input)).toEqual({
      status: "committed",
      entry,
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(transport).toHaveBeenCalledTimes(2);
    expect(transport.mock.calls[0]?.[0]).toBe("/raw-material");
    expect(transport.mock.calls[1]?.[0]).toBe(
      `/raw-material/operations/${operationId}`,
    );
    expect(
      transport.mock.calls[1]?.[1].headers["X-Operation-Id"],
    ).toBeUndefined();
  });
});
