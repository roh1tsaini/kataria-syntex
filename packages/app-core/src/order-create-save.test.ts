import { expect, test } from "bun:test";
import { configureCore, type PlatformAdapter } from "./adapter";
import {
  OrderCreateSaveController,
  type OrderCreateSaveContext,
} from "./order-create-save";
import type { OrderCreateInput, OrderRecord } from "@kataria-syntex/shared";

const context: OrderCreateSaveContext = {
  userId: "u",
  companyId: "c",
  authVersion: 1,
};

const input: Omit<OrderCreateInput, "companyId"> = {
  date: "2026-01-02",
  orders: [
    {
      partyId: "p",
      deliveryLocationId: null,
      denier: "30",
      colorId: null,
      jobWorkerId: null,
      targetKg: null,
      targetCones: null,
      dueDate: null,
      notes: null,
    },
  ],
};

const order: OrderRecord = {
  id: "order-1",
  companyId: "c",
  orderNo: "ORD-1",
  number: 1,
  date: "2026-01-02",
  dueDate: null,
  partyId: "p",
  partyName: "Party",
  deliveryLocationId: null,
  deliveryLocationAddress: null,
  denier: "30",
  colorId: null,
  colorName: null,
  jobWorkerId: null,
  jobWorkerName: null,
  targetKg: null,
  targetCones: null,
  notes: null,
  status: "open",
  statusReason: null,
  statusChangedAt: null,
  finishedBy: null,
  revision: 1,
  createdAt: "2026-01-02T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
};

function setup(transport: NonNullable<PlatformAdapter["transport"]>) {
  configureCore({
    host: "web",
    apiBaseUrl: "",
    appVersion: "test",
    storage: { get: () => null, set: () => {}, delete: () => {} },
    readToken: async () => null,
    writeToken: async () => {},
    onNetworkChange: () => () => {},
    transport,
    printDocument: async () => {},
  });
}

test("uncertain save retains original payload and reference and blocks changed payload", async () => {
  const posts: { body: unknown; headers: Record<string, string> }[] = [];
  setup(async (_path, init) => {
    if (init.method === "POST") {
      posts.push({ body: init.body, headers: { ...init.headers } });
      throw new Error("offline");
    }
    return { status: 200, body: { status: "unknown" }, headers: {} };
  });
  const controller = new OrderCreateSaveController({
    readCurrentContext: () => context,
  });
  expect((await controller.submit(input)).status).toBe("uncertain");
  expect(
    (
      await controller.submit({
        ...input,
        orders: [{ ...input.orders[0]!, notes: "changed" }],
      })
    ).status,
  ).toBe("rejected");
  expect((await controller.retryOriginal()).status).toBe("uncertain");
  expect(posts).toHaveLength(2);
  expect(posts[1]?.body).toEqual(posts[0]?.body);
  expect(posts[1]?.headers["X-Operation-Id"]).toEqual(
    posts[0]?.headers["X-Operation-Id"],
  );
  expect(posts[1]?.headers["X-Operation-Created-At"]).toEqual(
    posts[0]?.headers["X-Operation-Created-At"],
  );
  expect(posts[0]?.headers["X-Operation-Id"]).toBeTruthy();
  expect(posts[0]?.headers["X-Operation-Created-At"]).toBeTruthy();
});

test("conflict blocks retry and scope changes invalidate", async () => {
  let calls = 0;
  setup(async () => {
    calls++;
    return { status: 409, body: { error: "operation_conflict" }, headers: {} };
  });
  let current: OrderCreateSaveContext = context;
  const controller = new OrderCreateSaveController({
    readCurrentContext: () => current,
  });
  expect((await controller.submit(input)).status).toBe("rejected");
  await controller.retryOriginal();
  expect(calls).toBe(1);
  current = { ...context, companyId: "other" };
  expect(controller.getState().status).toBe("invalidated");
});

test("definitive rejection permits a fresh save", async () => {
  let calls = 0;
  setup(async () => {
    calls++;
    return { status: 400, body: { error: "invalid_request" }, headers: {} };
  });
  const controller = new OrderCreateSaveController({
    readCurrentContext: () => context,
  });
  await controller.submit(input);
  await controller.submit({
    ...input,
    orders: [{ ...input.orders[0]!, notes: "corrected" }],
  });
  expect(calls).toBe(2);
});

test("an invalid authVersion is rejected before transport", async () => {
  let calls = 0;
  setup(async () => {
    calls++;
    return { status: 200, body: {}, headers: {} };
  });
  const controller = new OrderCreateSaveController({
    readCurrentContext: () => ({ ...context, authVersion: 0 }),
  });
  expect(await controller.submit(input)).toMatchObject({
    status: "rejected",
    reason: "invalid_context",
  });
  expect(calls).toBe(0);
});

for (const explicitCheck of [false, true]) {
  test(`matching receipt commits via ${explicitCheck ? "explicit" : "automatic"} check`, async () => {
    let createdAt = "";
    let checks = 0;
    setup(async (_path, init) => {
      if (init.method === "POST") {
        createdAt = init.headers["X-Operation-Created-At"] ?? "";
        throw new Error("offline");
      }
      checks++;
      return {
        status: 200,
        body:
          explicitCheck && checks === 1
            ? { status: "unknown" }
            : {
                status: "committed",
                scope: "order_create",
                createdAt,
                result: { orders: [order] },
              },
        headers: {},
      };
    });
    const controller = new OrderCreateSaveController({
      readCurrentContext: () => context,
    });
    const initial = await controller.submit(input);
    if (explicitCheck) {
      expect(initial.status).toBe("uncertain");
      expect(await controller.checkStatus()).toEqual({
        status: "committed",
        orders: [order],
      });
    } else {
      expect(initial).toEqual({ status: "committed", orders: [order] });
    }
    expect(checks).toBe(explicitCheck ? 2 : 1);
  });
}

for (const invalid of [
  "schema",
  "scope",
  "createdAt",
  "notes",
  "denier",
  "worker",
] as const) {
  test(`rejects a receipt with invalid ${invalid}`, async () => {
    let createdAt = "";
    setup(async (_path, init) => {
      if (init.method === "POST") {
        createdAt = init.headers["X-Operation-Created-At"] ?? "";
        throw new Error("offline");
      }
      const savedOrder: OrderRecord = {
        ...order,
        notes: invalid === "notes" ? "different" : order.notes,
        denier: invalid === "denier" ? "different" : order.denier,
        jobWorkerId: invalid === "worker" ? "other-worker" : order.jobWorkerId,
      };
      return {
        status: 200,
        body:
          invalid === "schema"
            ? { status: "committed" }
            : {
                status: "committed",
                scope: invalid === "scope" ? "other" : "order_create",
                createdAt: invalid === "createdAt" ? "different" : createdAt,
                result: { orders: [savedOrder] },
              },
        headers: {},
      };
    });
    const controller = new OrderCreateSaveController({
      readCurrentContext: () => context,
    });
    expect(await controller.submit(input)).toMatchObject({
      status: "uncertain",
      error: { code: "invalid_receipt" },
    });
    expect(await controller.checkStatus()).toMatchObject({
      status: "uncertain",
      error: { code: "invalid_receipt" },
    });
  });
}

for (const failure of ["unknown", "network"] as const) {
  test(`${failure} lookup preserves the original intent for checking and retrying`, async () => {
    const posts: { body: unknown; headers: Record<string, string> }[] = [];
    const lookups: string[] = [];
    setup(async (path, init) => {
      if (init.method === "POST") {
        posts.push({ body: init.body, headers: { ...init.headers } });
        throw new Error("offline");
      }
      lookups.push(path);
      if (failure === "network") throw new Error("offline");
      return { status: 200, body: { status: "unknown" }, headers: {} };
    });
    const controller = new OrderCreateSaveController({
      readCurrentContext: () => context,
    });
    const code = failure === "network" ? "lookup_failed" : "receipt_unknown";
    for (const action of [
      () => controller.submit(input),
      () => controller.checkStatus(),
      () => controller.retryOriginal(),
    ]) {
      expect(await action()).toMatchObject({
        status: "uncertain",
        error: { code },
      });
    }
    expect(posts).toHaveLength(2);
    expect(posts[1]?.body).toEqual(posts[0]?.body);
    expect(posts[1]?.headers["X-Operation-Id"]).toEqual(
      posts[0]?.headers["X-Operation-Id"],
    );
    expect(posts[1]?.headers["X-Operation-Created-At"]).toEqual(
      posts[0]?.headers["X-Operation-Created-At"],
    );
    expect(posts[0]?.headers["X-Operation-Id"]).toBeTruthy();
    expect(posts[0]?.headers["X-Operation-Created-At"]).toBeTruthy();
    expect(lookups).toHaveLength(3);
    expect(new Set(lookups).size).toBe(1);
    expect(lookups[0]).toContain(
      posts[0]?.headers["X-Operation-Id"] ?? "missing",
    );
  });
}
