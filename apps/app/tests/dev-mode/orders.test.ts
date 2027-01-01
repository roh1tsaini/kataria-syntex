import { createDevChallanTypes } from "../../scripts/dev-mode/challan-types";
import { describe, expect, test } from "bun:test";
import {
  orderEnvelopeSchema,
  orderPageSchema,
  orderDuplicateCheckResponseSchema,
  orderCreateOperationLookupSchema,
  orderNumberingSchema,
  orderOptionsPageSchema,
  orderSaveResultSchema,
} from "@kataria-syntex/shared/orders";
import { createSampleApi } from "../fixtures/sample-api";
import { createSampleRecords } from "../fixtures/sample-records";
import { devOperationRegisters } from "../../scripts/dev-mode/operation-registers";
import { devOrdersApi } from "../../scripts/dev-mode/orders";

const entryA = {
  partyId: "test-supplier-1",
  deliveryLocationId: null,
  denier: "150/48",
  colorId: null,
  jobWorkerId: null,
  targetKg: 100,
  targetCones: null,
  notes: null,
};
const entryB = {
  partyId: "test-supplier-1",
  deliveryLocationId: null,
  denier: "75/36",
  colorId: "test-color",
  jobWorkerId: null,
  targetKg: 200,
  targetCones: null,
  notes: null,
};
const batch = {
  companyId: "test-company",
  date: "2026-10-20",
  orders: [entryA, entryB],
};
const headers = () => ({
  "Content-Type": "application/json",
  "X-Operation-Id": crypto.randomUUID(),
  "X-Operation-Created-At": new Date().toISOString(),
});

describe("dev orders", () => {
  test("mirrors slim options, search and cursor state", async () => {
    const api = createSampleApi();
    const compare = async (suffix: string) => {
      const full = orderPageSchema.parse(
        await (
          await api.request(`/api/orders?company=test-company${suffix}`)
        ).json(),
      );
      const options = orderOptionsPageSchema.parse(
        await (
          await api.request(`/api/orders/options?company=test-company${suffix}`)
        ).json(),
      );
      expect(options.orders.map((order) => order.id)).toEqual(
        full.orders.map((order) => order.id),
      );
      expect(options.nextCursor).toEqual(full.nextCursor);
      expect(options.prevCursor).toEqual(full.prevCursor);
      for (const option of options.orders) {
        const fullOrder = full.orders.find((order) => order.id === option.id);
        expect(fullOrder).toBeDefined();
        expect(Object.keys(option).sort()).toEqual([
          "colorId",
          "colorName",
          "denier",
          "id",
          "orderNo",
          "partyId",
          "partyName",
        ]);
        expect(option.denier).toBe(fullOrder?.denier);
        expect(option.colorId).toBe(fullOrder?.colorId);
        expect(option.orderNo).toBe(fullOrder?.orderNo);
      }
      return full;
    };
    const initial = await compare("");
    const first = initial.orders[0];
    const last = initial.orders.at(-1);
    if (!first || !last) throw new Error("Missing sample orders");
    await compare(`&q=${encodeURIComponent(first.partyName)}`);
    await compare(
      `&beforeDate=${encodeURIComponent(last.date)}&beforeId=${encodeURIComponent(last.id)}`,
    );
    await compare(
      `&beforeDate=${encodeURIComponent(first.date)}&beforeId=${encodeURIComponent(first.id)}&edge=prev`,
    );
  });

  test("reads and pages only the orders between two days", async () => {
    const api = createSampleApi();
    for (const date of ["2026-03-31", "2026-04-01", "2026-04-30"]) {
      const saved = await api.request("/api/orders", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          ...batch,
          date,
          orders: Array.from({ length: 30 }, () => entryA),
        }),
      });
      expect(saved.status).toBe(201);
    }
    const range = "company=test-company&first=2026-04-01&last=2026-04-30";
    const read = async (path: string) =>
      orderPageSchema.parse(await (await api.request(path)).json());
    const page = await read(`/api/orders?${range}`);
    expect(page.summary).toMatchObject({ totalMatching: 60, openCount: 60 });
    expect(page.orders).toHaveLength(50);
    const cursor = page.nextCursor!;
    const rest = await read(
      `/api/orders?${range}&beforeDate=${cursor.date}&beforeId=${cursor.id}`,
    );
    expect(rest.orders).toHaveLength(10);
    expect(rest.nextCursor).toBeNull();
    expect(
      new Set([...page.orders, ...rest.orders].map((order) => order.date)),
    ).toEqual(new Set(["2026-04-30", "2026-04-01"]));

    const options = orderOptionsPageSchema.parse(
      await (await api.request(`/api/orders/options?${range}`)).json(),
    );
    expect(options.orders.map((order) => order.id)).toEqual(
      page.orders.map((order) => order.id),
    );
    const reversed = await read(
      "/api/orders?company=test-company&first=2026-04-30&last=2026-04-01",
    );
    expect(reversed.orders).toEqual([]);
    expect(
      (await api.request("/api/orders?company=test-company&first=2026-02-30"))
        .status,
    ).toBe(400);
  });

  test("creates consecutive orders once, rolls back bad batches, edits, transitions and recycles", async () => {
    const api = createSampleApi();
    const reference = headers();
    const initial = orderPageSchema.parse(
      await (await api.request("/api/orders?company=test-company")).json(),
    );
    expect(initial.orders).toHaveLength(4);

    // Invalid second entry must not allocate a number for the first entry.
    const badBatch = await api.request("/api/orders", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        ...batch,
        orders: [entryA, { ...entryB, denier: "MISSING" }],
      }),
    });
    expect(badBatch.status).toBe(400);
    expect(
      orderNumberingSchema.parse(
        await (
          await api.request("/api/orders/numbering?company=test-company")
        ).json(),
      ).nextNumber,
    ).toBe(5);

    const post = () =>
      api.request("/api/orders", {
        method: "POST",
        headers: reference,
        body: JSON.stringify(batch),
      });
    const first = await post();
    expect(first.status).toBe(201);
    const created = orderSaveResultSchema.parse(await first.json()).orders;
    expect(created).toHaveLength(2);
    expect(created.map((item) => [item.number, item.orderNo])).toEqual([
      [5, "ORD-5"],
      [6, "ORD-6"],
    ]);

    const replay = await post();
    expect(replay.status).toBe(201);
    expect(orderSaveResultSchema.parse(await replay.json()).orders).toEqual(
      created,
    );
    const conflict = await api.request("/api/orders", {
      method: "POST",
      headers: reference,
      body: JSON.stringify({
        ...batch,
        orders: [{ ...entryA, notes: "changed" }, entryB],
      }),
    });
    expect(conflict.status).toBe(409);

    const receipt = orderCreateOperationLookupSchema.parse(
      await (
        await api.request(
          `/api/orders/operations/${reference["X-Operation-Id"]}`,
        )
      ).json(),
    );
    expect(receipt.status).toBe("committed");

    const duplicate = orderDuplicateCheckResponseSchema.parse(
      await (
        await api.request(
          `/api/orders/duplicate-check?company=test-company&partyId=test-supplier-1&date=${batch.date}`,
        )
      ).json(),
    );
    expect(duplicate.matches).toHaveLength(2);

    let order = created[0]!;
    const status = await api.request(
      `/api/orders/${order.id}/status?company=test-company`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "completed",
          reason: "Delivered 97 kg, party closed",
          revision: order.revision,
        }),
      },
    );
    order = orderEnvelopeSchema.parse(await status.json()).order;
    expect(order.status).toBe("completed");
    expect(order.statusReason).toBe("Delivered 97 kg, party closed");

    const noOp = await api.request(
      `/api/orders/${order.id}/status?company=test-company`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "completed",
          reason: null,
          revision: order.revision,
        }),
      },
    );
    expect(noOp.status).toBe(409);

    const update = await api.request(
      `/api/orders/${order.id}?company=test-company`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...entryA,
          date: order.date,
          revision: order.revision,
          notes: "Updated",
        }),
      },
    );
    order = orderEnvelopeSchema.parse(await update.json()).order;
    expect(order.status).toBe("completed");
    expect(order.notes).toBe("Updated");

    const stale = await api.request(
      `/api/orders/${order.id}?company=test-company&revision=1`,
      { method: "DELETE" },
    );
    expect(stale.status).toBe(409);
    expect(
      (
        await api.request(
          `/api/orders/${order.id}?company=test-company&revision=${order.revision}`,
          { method: "DELETE" },
        )
      ).status,
    ).toBe(204);
    expect(
      await (await api.request("/api/recycle-bin?company=test-company")).json(),
    ).toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({
          entity: "order",
          id: order.id,
          title: expect.stringContaining("ORD-5"),
        }),
      ]),
    });
    expect(
      (
        await api.request(
          `/api/recycle-bin/order/${order.id}/restore?company=test-company`,
          { method: "POST" },
        )
      ).status,
    ).toBe(200);
    expect(
      orderEnvelopeSchema.parse(
        await (
          await api.request(`/api/orders/${order.id}?company=test-company`)
        ).json(),
      ).order.orderNo,
    ).toBe("ORD-5");
    expect(
      (await api.request(`/api/orders/${order.id}?company=test-company-2`))
        .status,
    ).toBe(404);
  });

  test("order numbering enforces used numbers (including Recycle bin) and yearly restart", async () => {
    const api = createSampleApi();
    // Initial sample orders are ORD-1..ORD-4.
    const refused = await api.request("/api/orders/numbering", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: "test-company",
        prefix: "ORD",
        suffix: "",
        resetOnFinancialYear: false,
        nextNumber: 4,
      }),
    });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "order_number_used" });

    // Create an order with custom prefix/suffix + yearly restart, then delete it into Recycle bin.
    const savedSettings = orderNumberingSchema.parse(
      await (
        await api.request("/api/orders/numbering", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            companyId: "test-company",
            prefix: "PO/",
            suffix: "/FY",
            resetOnFinancialYear: true,
            nextNumber: 1,
          }),
        })
      ).json(),
    );
    expect(savedSettings.nextOrderNo).toBe("PO/1/FY");

    const oldFy = orderSaveResultSchema.parse(
      await (
        await api.request("/api/orders", {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({
            companyId: "test-company",
            date: "2026-03-31",
            orders: [entryA],
          }),
        })
      ).json(),
    ).orders[0]!;
    expect(oldFy.orderNo).toBe("PO/1/FY");

    const newFy = orderSaveResultSchema.parse(
      await (
        await api.request("/api/orders", {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({
            companyId: "test-company",
            date: "2026-04-01",
            orders: [entryA],
          }),
        })
      ).json(),
    ).orders[0]!;
    expect(newFy.orderNo).toBe("PO/1/FY");

    // Deleting newFy into the Recycle bin still blocks reusing 1 in FY 2026-27.
    expect(
      (
        await api.request(
          `/api/orders/${newFy.id}?company=test-company&revision=${newFy.revision}`,
          { method: "DELETE" },
        )
      ).status,
    ).toBe(204);
    const reuse = await api.request("/api/orders/numbering", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: "test-company",
        prefix: "PO/",
        suffix: "/FY",
        resetOnFinancialYear: true,
        nextNumber: 1,
      }),
    });
    expect(reuse.status).toBe(409);
    expect(await reuse.json()).toEqual({ error: "order_number_used" });

    // Optional date selects the matching financial year counter when yearly restart is on.
    const nextFy = orderNumberingSchema.parse(
      await (
        await api.request(
          "/api/orders/numbering?company=test-company&date=2027-04-01",
        )
      ).json(),
    );
    expect(nextFy.nextNumber).toBe(1);
    expect(nextFy.nextOrderNo).toBe("PO/1/FY");
    expect(
      (
        await api.request(
          "/api/orders/numbering?company=test-company&date=not-a-date",
        )
      ).status,
    ).toBe(400);
  });

  test("filters and summarizes before status, searches all fields, and validates cursors", async () => {
    const api = createSampleApi();
    const payload = {
      ...batch,
      orders: [{ ...entryA, notes: "OrderNeedle" }, entryB],
    };
    const created = orderSaveResultSchema.parse(
      await (
        await api.request("/api/orders", {
          method: "POST",
          headers: headers(),
          body: JSON.stringify(payload),
        })
      ).json(),
    ).orders;
    for (const q of [
      "ord-5",
      "OrderNeedle",
      created[0]?.partyName,
      created[1]?.colorName,
    ]) {
      if (!q) continue;
      const page = orderPageSchema.parse(
        await (
          await api.request(
            `/api/orders?company=test-company&q=${encodeURIComponent(q)}`,
          )
        ).json(),
      );
      expect(
        page.orders.some(
          (o) => o.id === created[0]?.id || o.id === created[1]?.id,
        ),
      ).toBe(true);
    }
    const filtered = orderPageSchema.parse(
      await (
        await api.request(
          "/api/orders?company=test-company&status=completed&denier=150%2F48",
        )
      ).json(),
    );
    expect(filtered.summary.openCount).toBe(2);
    expect(filtered.summary.totalMatching).toBe(0);
    const partial = orderPageSchema.parse(
      await (
        await api.request("/api/orders?company=test-company&denier=150")
      ).json(),
    );
    expect(partial.orders).toHaveLength(0);
    expect(
      (
        await api.request(
          "/api/orders?company=test-company&beforeDate=2026-01-01",
        )
      ).status,
    ).toBe(400);
    expect(
      (await api.request("/api/orders?company=test-company&beforeId=abc"))
        .status,
    ).toBe(400);
  });

  test("seeded downstream records fill order progress and linked records", async () => {
    const api = createSampleApi();
    const page = orderPageSchema.parse(
      await (await api.request("/api/orders?company=test-company")).json(),
    );
    const first = page.orders.find((order) => order.number === 1);
    if (!first) throw new Error("Missing first sample order");
    expect(first.progress?.orderedKg).toBe(100);
    expect(first.progress?.sentKg).toBeGreaterThan(0);
    expect(first.progress?.goodKg).toBeGreaterThan(0);
    expect(first.progress?.deliveredKg).toBe(0);
    const second = page.orders.find((order) => order.number === 2);
    if (!second) throw new Error("Missing second sample order");
    expect(second.progress?.deliveredKg).toBeGreaterThan(0);
    const detail = orderEnvelopeSchema.parse(
      await (
        await api.request(`/api/orders/${first.id}?company=test-company`)
      ).json(),
    );
    const kinds = (detail.linkedRecords ?? []).map((row) => row.kind);
    expect(kinds).toEqual(expect.arrayContaining(["job_work"]));
    expect(kinds).not.toContain("challan");
  });

  test("active orders for overview carry computed progress", () => {
    const data = createSampleRecords();
    const operations = devOperationRegisters(
      data,
      createDevChallanTypes(data.challanTypes),
    );
    const orders = devOrdersApi(data, operations);
    const active = orders.listActiveOrders("test-company");
    expect(active.length).toBeGreaterThan(0);
    expect(active.every((order) => order.progress !== undefined)).toBe(true);
    const first = active.find((order) => order.number === 1);
    if (!first) throw new Error("Missing first sample order");
    expect(first.progress?.orderedKg).toBe(100);
    expect(first.progress?.deliveredKg).toBe(0);
  });

  test("address removed from party keeps existing orders editable with snapshot", async () => {
    const api = createSampleApi();
    const partyRes = await api.request("/api/masters/party/test-owner");
    expect(partyRes.status).toBe(200);
    const { record: party } = (await partyRes.json()) as {
      record: {
        kind: "party";
        id: string;
        name: string;
        gstin: string;
        mobile: string;
        locations: Array<{ id: string; address: string }>;
      };
    };
    const firstLoc = party.locations[0];
    if (!firstLoc) throw new Error("Expected seeded party location");

    const createOrderRes = await api.request("/api/orders", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        companyId: "test-company",
        date: "2026-10-20",
        orders: [
          {
            ...entryA,
            partyId: party.id,
            deliveryLocationId: firstLoc.id,
          },
        ],
      }),
    });
    expect(createOrderRes.status).toBe(201);
    const createdOrder = orderSaveResultSchema.parse(
      await createOrderRes.json(),
    ).orders[0]!;
    expect(createdOrder.deliveryLocationAddress).toBe(firstLoc.address);

    const remaining = party.locations.filter((loc) => loc.id !== firstLoc.id);
    expect(
      (
        await api.request(`/api/masters/party/${party.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...party, locations: remaining }),
        })
      ).status,
    ).toBe(200);

    const editOrderRes = await api.request(
      `/api/orders/${createdOrder.id}?company=test-company`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          partyId: party.id,
          deliveryLocationId: firstLoc.id,
          denier: createdOrder.denier,
          colorId: createdOrder.colorId,
          jobWorkerId: createdOrder.jobWorkerId,
          targetKg: createdOrder.targetKg,
          targetCones: createdOrder.targetCones,
          date: createdOrder.date,
          notes: "Updated after address removal",
          revision: createdOrder.revision,
        }),
      },
    );
    expect(editOrderRes.status).toBe(200);
    expect(
      orderEnvelopeSchema.parse(await editOrderRes.json()).order
        .deliveryLocationAddress,
    ).toBe(firstLoc.address);
  });
});
