import { createDevChallanTypes } from "../../scripts/dev-mode/challan-types";
import { describe, expect, test } from "bun:test";
import {
  orderEnvelopeSchema,
  orderPageSchema,
  orderDuplicateCheckResponseSchema,
  orderCreateOperationLookupSchema,
} from "@kataria-syntex/shared";
import { orderOptionsPageSchema } from "@kataria-syntex/shared/orders";
import { createSampleApi } from "../fixtures/sample-api";
import { createSampleRecords } from "../fixtures/sample-records";
import { devOperationRegisters } from "../../scripts/dev-mode/operation-registers";
import { devOrdersApi } from "../../scripts/dev-mode/orders";

const input = {
  companyId: "test-company",
  partyId: "test-supplier-1",
  date: "2026-10-20",
  dueDate: null,
  deliveryLocationId: null,
  notes: null,
  lines: [
    {
      denier: "150/48",
      colorId: null,
      targetKg: 100,
      targetCones: null,
    },
    {
      denier: "75/36",
      colorId: "test-color",
      targetKg: 200,
      targetCones: null,
    },
  ],
};
const headers = () => ({
  "Content-Type": "application/json",
  "X-Operation-Id": crypto.randomUUID(),
  "X-Operation-Created-At": new Date().toISOString(),
});

describe("test orders", () => {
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
          "firstLine",
          "id",
          "number",
          "partyId",
          "partyName",
        ]);
        const firstLine = fullOrder?.lines[0];
        expect(option.firstLine).toEqual(
          firstLine
            ? { denier: firstLine.denier, colorId: firstLine.colorId }
            : null,
        );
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

  test("requires a cancellation scope and can cancel remaining, all, and reopen", async () => {
    const api = createSampleApi();
    const page = orderPageSchema.parse(
      await (
        await api.request("/api/orders?company=test-company&status=open")
      ).json(),
    );
    let order = page.orders.find(
      (item) =>
        item.lines.some((line) => line.status === "completed") &&
        item.lines.some((line) => line.status === "open"),
    );
    if (!order) throw new Error("Missing sample order");
    const change = (body: object) => {
      if (!order) throw new Error("Missing sample order");
      return api.request(
        `/api/orders/${order.id}/status?company=test-company`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
    };
    const base = {
      target: "order",
      status: "cancelled",
      reason: null,
      revision: order.revision,
    };
    expect((await change(base)).status).toBe(409);
    order = orderEnvelopeSchema.parse(
      await (await change({ ...base, cancelScope: "remaining" })).json(),
    ).order;
    expect(order.status).toBe("completed");
    expect(order.lines.map((l) => l.status)).toEqual([
      "completed",
      "cancelled",
    ]);
    order = orderEnvelopeSchema.parse(
      await (
        await change({ ...base, revision: order.revision, cancelScope: "all" })
      ).json(),
    ).order;
    expect(order.status).toBe("cancelled");
    order = orderEnvelopeSchema.parse(
      await (
        await change({
          target: "order",
          status: "open",
          reason: null,
          revision: order.revision,
        })
      ).json(),
    ).order;
    expect(order.status).toBe("open");
  });
  test("creates once, checks duplicates, edits, changes status and recycles", async () => {
    const api = createSampleApi(),
      reference = headers();
    const initial = orderPageSchema.parse(
      await (await api.request("/api/orders?company=test-company")).json(),
    );
    expect(initial.orders).toHaveLength(4);
    const post = () =>
      api.request("/api/orders", {
        method: "POST",
        headers: reference,
        body: JSON.stringify(input),
      });
    const first = await post();
    expect(first.status).toBe(201);
    let { order } = orderEnvelopeSchema.parse(await first.json());
    expect(order.number).toBe(5);
    const replay = await post();
    expect(replay.status).toBe(201);
    expect(orderEnvelopeSchema.parse(await replay.json()).order).toEqual(order);
    const conflict = await api.request("/api/orders", {
      method: "POST",
      headers: reference,
      body: JSON.stringify({ ...input, notes: "changed" }),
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
          `/api/orders/duplicate-check?company=test-company&partyId=test-supplier-1&date=${input.date}`,
        )
      ).json(),
    );
    expect(duplicate.matches).toHaveLength(2);
    const partyResponse = await api.request("/api/parties");
    expect(await partyResponse.json()).toMatchObject({
      parties: expect.arrayContaining([
        expect.objectContaining({
          id: input.partyId,
          name: "Shreeji Yarns",
        }),
      ]),
    });
    const line = order.lines[0];
    if (!line) throw new Error("Missing line");
    const status = await api.request(
      `/api/orders/${order.id}/status?company=test-company`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target: "line",
          lineId: line.id,
          status: "completed",
          reason: "Delivered 97 kg, party closed",
          revision: order.revision,
        }),
      },
    );
    order = orderEnvelopeSchema.parse(await status.json()).order;
    expect(order.status).toBe("open");
    const update = await api.request(
      `/api/orders/${order.id}?company=test-company`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...input,
          companyId: undefined,
          revision: order.revision,
          notes: "Updated",
          lines: order.lines.map((l) => ({
            id: l.id,
            denier: l.denier,
            colorId: l.colorId,
            targetKg: l.targetKg,
            targetCones: l.targetCones,
          })),
        }),
      },
    );
    order = orderEnvelopeSchema.parse(await update.json()).order;
    expect(order.lines[0]?.status).toBe("completed");
    expect(order.notes).toBe("Updated");
    const stale = await api.request(
      `/api/orders/${order.id}?company=test-company&revision=1`,
      {
        method: "DELETE",
      },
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
        expect.objectContaining({ entity: "order", id: order.id }),
      ]),
    });
    expect(
      (
        await api.request(
          `/api/recycle-bin/order/${order.id}/restore?company=test-company`,
          {
            method: "POST",
          },
        )
      ).status,
    ).toBe(200);
    expect(
      orderEnvelopeSchema.parse(
        await (
          await api.request(`/api/orders/${order.id}?company=test-company`)
        ).json(),
      ).order.number,
    ).toBe(5);
    expect(
      (await api.request(`/api/orders/${order.id}?company=test-company-2`))
        .status,
    ).toBe(404);
  });
  test("filters and summarizes before status, searches all fields, and validates cursors", async () => {
    const api = createSampleApi();
    const payload = {
      ...input,
      notes: "OrderNeedle",
      lines: [input.lines[0], input.lines[1]],
    };
    const created = orderEnvelopeSchema.parse(
      await (
        await api.request("/api/orders", {
          method: "POST",
          headers: headers(),
          body: JSON.stringify(payload),
        })
      ).json(),
    ).order;
    for (const q of [
      "ord-5",
      "OrderNeedle",
      created.partyName,
      created.lines[1]?.colorName,
    ]) {
      if (!q) continue;
      const page = orderPageSchema.parse(
        await (
          await api.request(
            `/api/orders?company=test-company&q=${encodeURIComponent(q)}`,
          )
        ).json(),
      );
      expect(page.orders.some((o) => o.id === created.id)).toBe(true);
    }
    const filtered = orderPageSchema.parse(
      await (
        await api.request(
          "/api/orders?company=test-company&status=completed&denier=150%2F48",
        )
      ).json(),
    );
    expect(filtered.summary.openCount).toBe(3);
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
  test("transitions only eligible lines and rejects no-ops", async () => {
    const api = createSampleApi();
    let order = orderEnvelopeSchema.parse(
      await (
        await api.request("/api/orders", {
          method: "POST",
          headers: headers(),
          body: JSON.stringify(input),
        })
      ).json(),
    ).order;
    const change = (body: object) =>
      api.request(`/api/orders/${order.id}/status?company=test-company`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: order.revision,
          reason: null,
          ...body,
        }),
      });
    const lineId = order.lines[0]?.id;
    expect(
      (await change({ target: "line", lineId, status: "open" })).status,
    ).toBe(409);
    order = orderEnvelopeSchema.parse(
      await (
        await change({
          target: "line",
          lineId,
          status: "completed",
          reason: "done",
        })
      ).json(),
    ).order;
    const dup = orderDuplicateCheckResponseSchema.parse(
      await (
        await api.request(
          `/api/orders/duplicate-check?company=test-company&partyId=${input.partyId}&date=${input.date}`,
        )
      ).json(),
    );
    expect(dup.matches.map((l) => l.status)).toEqual(["completed", "open"]);
    expect(
      orderDuplicateCheckResponseSchema.parse(
        await (
          await api.request(
            `/api/orders/duplicate-check?company=test-company&partyId=${input.partyId}&date=${input.date}&exclude=${order.id}`,
          )
        ).json(),
      ).matches,
    ).toHaveLength(0);
    expect(
      (
        await api.request(
          `/api/orders/duplicate-check?company=test-company&party=${input.partyId}&date=${input.date}`,
        )
      ).status,
    ).toBe(400);
    order = orderEnvelopeSchema.parse(
      await (
        await change({
          target: "order",
          status: "completed",
          reason: "finished",
        })
      ).json(),
    ).order;
    expect(order.lines.map((l) => l.statusReason)).toEqual([
      "done",
      "finished",
    ]);
    expect(
      (await change({ target: "order", status: "completed" })).status,
    ).toBe(409);
    expect(
      orderDuplicateCheckResponseSchema.parse(
        await (
          await api.request(
            `/api/orders/duplicate-check?company=test-company&partyId=${input.partyId}&date=${input.date}`,
          )
        ).json(),
      ).matches,
    ).toHaveLength(0);
    order = orderEnvelopeSchema.parse(
      await (await change({ target: "order", status: "open" })).json(),
    ).order;
    expect(order.lines.map((l) => l.statusReason)).toEqual([null, null]);
    expect((await change({ target: "order", status: "open" })).status).toBe(
      409,
    );
    order = orderEnvelopeSchema.parse(
      await (await change({ target: "order", status: "cancelled" })).json(),
    ).order;
    expect(
      (await change({ target: "order", status: "cancelled" })).status,
    ).toBe(409);
  });
  test("order actions reject another company or a missing company", async () => {
    const api = createSampleApi();
    const page = orderPageSchema.parse(
      await (await api.request("/api/orders?company=test-company")).json(),
    );
    const order = page.orders[0];
    if (!order) throw new Error("Missing sample order");
    const json = { "Content-Type": "application/json" };
    const statusBody = JSON.stringify({
      target: "order",
      status: "completed",
      reason: null,
      revision: order.revision,
    });
    const updateBody = JSON.stringify({
      date: order.date,
      dueDate: order.dueDate,
      partyId: order.partyId,
      deliveryLocationId: order.deliveryLocationId,
      notes: order.notes,
      revision: order.revision,
      lines: order.lines.map((line) => ({
        id: line.id,
        denier: line.denier,
        colorId: line.colorId,
        targetKg: line.targetKg,
        targetCones: line.targetCones,
      })),
    });
    for (const [method, path, body] of [
      ["PUT", `/api/orders/${order.id}`, updateBody],
      ["POST", `/api/orders/${order.id}/status`, statusBody],
      [
        "DELETE",
        `/api/orders/${order.id}?revision=${order.revision}`,
        undefined,
      ],
    ] as const) {
      const missing = await api.request(path, {
        method,
        headers: body ? json : undefined,
        body,
      });
      expect(missing.status).toBe(400);
      const wrong = await api.request(
        `${path}${path.includes("?") ? "&" : "?"}company=test-company-2`,
        { method, headers: body ? json : undefined, body },
      );
      expect(wrong.status).toBe(404);
    }
  });

  test("requires operation headers, allows optional company and requires delete revision query", async () => {
    const api = createSampleApi();
    expect(
      (
        await api.request("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        })
      ).status,
    ).toBe(400);
    const order = orderEnvelopeSchema.parse(
      await (
        await api.request("/api/orders", {
          method: "POST",
          headers: headers(),
          body: JSON.stringify(input),
        })
      ).json(),
    ).order;
    expect((await api.request(`/api/orders/${order.id}`)).status).toBe(200);
    expect(
      (await api.request(`/api/orders/${order.id}?company=other`)).status,
    ).toBe(404);
    expect(
      (
        await api.request(`/api/orders/${order.id}?company=test-company`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api.request(`/api/orders/${order.id}?company=test-company`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revision: order.revision }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api.request(
          `/api/orders/${order.id}?company=test-company&revision=${order.revision}`,
          { method: "DELETE" },
        )
      ).status,
    ).toBe(204);
    expect(
      orderDuplicateCheckResponseSchema.parse(
        await (
          await api.request(
            `/api/orders/duplicate-check?company=test-company&partyId=${input.partyId}&date=${input.date}`,
          )
        ).json(),
      ).matches,
    ).toHaveLength(0);
  });

  test("sorts across all records, pages forward and backward without overlap, and rejects bad cursors", async () => {
    const api = createSampleApi();
    const secondParty = "test-party-z";
    await api.request("/api/masters/party", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "party",
        name: "Zeta Buyers",
        locations: [],
      }),
    });
    for (let index = 0; index < 58; index++) {
      const response = await api.request("/api/orders", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          ...input,
          partyId: index % 2 === 0 ? input.partyId : "test-owner",
          date: `2026-09-${String((index % 28) + 1).padStart(2, "0")}`,
          dueDate:
            index % 5 === 0
              ? null
              : `2026-12-${String((index % 20) + 1).padStart(2, "0")}`,
          notes: `Bulk-${index} ${secondParty}`,
        }),
      });
      expect(response.status).toBe(201);
    }

    // Walk full sorted sequence across multiple batches for due date (nulls last) and number.
    for (const query of [
      "sort=due&direction=asc",
      "sort=number&direction=asc",
      "sort=party&direction=asc",
    ]) {
      const seen: Array<{
        id: string;
        dueDate: string | null;
        number: number;
        partyName: string;
      }> = [];
      let cursor: {
        date: string;
        id: string;
        value?: string | number | null;
      } | null = null;
      let secondPageFirstCursor: {
        date: string;
        id: string;
        value?: string | number | null;
        edge?: "next" | "prev";
      } | null = null;
      let pages = 0;
      do {
        const params = new URLSearchParams(`company=test-company&${query}`);
        if (cursor) {
          params.set("beforeDate", cursor.date);
          params.set("beforeId", cursor.id);
          if (cursor.value !== undefined)
            params.set("beforeValue", String(cursor.value ?? ""));
        }
        const page = orderPageSchema.parse(
          await (await api.request(`/api/orders?${params}`)).json(),
        );
        pages++;
        if (pages === 2) secondPageFirstCursor = page.prevCursor ?? null;
        seen.push(...page.orders);
        cursor = page.nextCursor;
      } while (cursor);
      expect(seen.length).toBe(62);
      expect(new Set(seen.map((o) => o.id)).size).toBe(62);
      if (query.startsWith("sort=due")) {
        const firstNull = seen.findIndex((o) => o.dueDate === null);
        expect(firstNull).toBeGreaterThan(0);
        expect(seen.slice(firstNull).every((o) => o.dueDate === null)).toBe(
          true,
        );
      }
      if (query.startsWith("sort=number")) {
        for (let i = 1; i < seen.length; i++)
          expect(seen[i].number).toBeGreaterThan(seen[i - 1].number);
      }
      if (secondPageFirstCursor) {
        const params = new URLSearchParams(
          `company=test-company&${query}&edge=prev`,
        );
        params.set("beforeDate", secondPageFirstCursor.date);
        params.set("beforeId", secondPageFirstCursor.id);
        if (secondPageFirstCursor.value !== undefined)
          params.set("beforeValue", String(secondPageFirstCursor.value ?? ""));
        const prevPage = orderPageSchema.parse(
          await (await api.request(`/api/orders?${params}`)).json(),
        );
        expect(prevPage.orders.map((o) => o.id)).toEqual(
          seen.slice(0, 50).map((o) => o.id),
        );
        expect(prevPage.prevCursor).toBeNull();
      }
    }

    for (const bad of [
      "/api/orders?company=test-company&edge=prev",
      "/api/orders?company=test-company&sort=date&beforeValue=2026-10-20",
      "/api/orders?company=test-company&sort=number&beforeDate=2026-10-20&beforeId=x&beforeValue=abc",
      "/api/orders?company=test-company&sort=due&beforeDate=2026-10-20&beforeId=x&beforeValue=bad",
    ]) {
      expect((await api.request(bad)).status).toBe(400);
    }
  });

  test("seeded downstream records fill order progress and linked records", async () => {
    const api = createSampleApi();
    const page = orderPageSchema.parse(
      await (await api.request("/api/orders?company=test-company")).json(),
    );
    const first = page.orders.find((order) => order.number === 1);
    if (!first) throw new Error("Missing first sample order");
    expect(first.progress?.orderedKg).toBe(300);
    expect(first.progress?.sentKg).toBeGreaterThan(0);
    expect(first.progress?.receivedKg).toBeGreaterThan(0);
    expect("packedKg" in (first.progress ?? {})).toBe(false);
    // Custom challans are standalone and never link to an order or dispatch.
    expect(first.progress?.dispatchedKg).toBe(0);
    const second = page.orders.find((order) => order.number === 2);
    if (!second) throw new Error("Missing second sample order");
    expect(second.progress?.dispatchedKg).toBeGreaterThan(0);
    const detail = orderEnvelopeSchema.parse(
      await (
        await api.request(`/api/orders/${first.id}?company=test-company`)
      ).json(),
    );
    const kinds = (detail.linkedRecords ?? []).map((row) => row.kind);
    expect(kinds).toEqual(expect.arrayContaining(["job_work"]));
    expect(kinds).not.toContain("packing");
    expect(kinds).not.toContain("challan");
    const jw = (detail.linkedRecords ?? []).find(
      (row) => row.kind === "job_work",
    );
    expect(jw?.status).toBeTruthy();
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
    expect(first.progress?.orderedKg).toBe(300);
    expect("packedKg" in (first.progress ?? {})).toBe(false);
    expect(first.progress?.dispatchedKg).toBe(0);
  });

  test("address removed from party keeps existing orders, challans and sends editable with snapshot", async () => {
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
        locations: Array<{ id: string; title: string; address: string }>;
      };
    };
    const firstLoc = party.locations[0];
    if (!firstLoc) throw new Error("Expected seeded party location");

    // 1. Create an order using the party's first address.
    const createOrderRes = await api.request("/api/orders", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        ...input,
        partyId: party.id,
        deliveryLocationId: firstLoc.id,
      }),
    });
    expect(createOrderRes.status).toBe(201);
    const createdOrder = orderEnvelopeSchema.parse(
      await createOrderRes.json(),
    ).order;
    expect(createdOrder.deliveryLocationAddress).toBe(firstLoc.address);

    // 2. Create a delivery challan using the same address.
    const createChallanRes = await api.request("/api/challans", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        revision: null,
        reason: "",
        fields: {
          companyId: "test-company",
          challanType: "delivery",
          typeId: "dc1",
          typeName: "Delivery Challan",
          date: "2026-10-20",
          partyId: party.id,
          partyName: party.name,
          orderId: null,
          orderNo: "",
          deliveryLocationId: firstLoc.id,
          deliveryLocationLabel: "",
          tareItems: [],
          remarks: "",
          rows: [
            {
              key: "row-1",
              boxNo: "BOX-900",
              lotNo: "L-900",
              denier: "150/48",
              colorId: null,
              colorLabel: "",
              bags: "1",
              cones: "10",
              grossKg: "10",
              packingTareKg: "0",
              skipTareIds: [],
              packType: "box",
            },
          ],
        },
      }),
    });
    expect(createChallanRes.status).toBe(201);
    const { id: challanId } = (await createChallanRes.json()) as { id: string };

    // 3. Remove that address from the party.
    const remaining = party.locations.filter((loc) => loc.id !== firstLoc.id);
    const savePartyRes = await api.request(`/api/masters/party/${party.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...party, locations: remaining }),
    });
    expect(savePartyRes.status).toBe(200);

    // 4. Editing the order still succeeds and preserves its snapshot address.
    const editOrderRes = await api.request(
      `/api/orders/${createdOrder.id}?company=test-company`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: createdOrder.revision,
          date: createdOrder.date,
          dueDate: createdOrder.dueDate,
          partyId: party.id,
          deliveryLocationId: firstLoc.id,
          notes: "Updated after address removal",
          lines: createdOrder.lines.map((line) => ({
            id: line.id,
            denier: line.denier,
            colorId: line.colorId,
            jobWorkerId: line.jobWorkerId,
            targetKg: line.targetKg,
            targetCones: line.targetCones,
          })),
        }),
      },
    );
    expect(editOrderRes.status).toBe(200);
    const updatedOrder = orderEnvelopeSchema.parse(
      await editOrderRes.json(),
    ).order;
    expect(updatedOrder.deliveryLocationAddress).toBe(firstLoc.address);

    // 5. Editing the challan still succeeds and preserves its snapshot address.
    const detailRes = await api.request(
      `/api/challans/${challanId}?company=test-company`,
    );
    expect(detailRes.status).toBe(200);
    const { record: challan } = (await detailRes.json()) as {
      record: {
        revision: number;
        deliveryLocationLabel: string;
        [key: string]: unknown;
      };
    };
    expect(challan.deliveryLocationLabel).toBe(firstLoc.address);

    const editChallanRes = await api.request(`/api/challans/${challanId}`, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({
        revision: challan.revision,
        reason: "Edited after address removal",
        fields: {
          companyId: "test-company",
          challanType: "delivery",
          typeId: "dc1",
          typeName: "Delivery Challan",
          date: "2026-10-20",
          partyId: party.id,
          partyName: party.name,
          orderId: null,
          orderNo: "",
          deliveryLocationId: firstLoc.id,
          deliveryLocationLabel: challan.deliveryLocationLabel,
          tareItems: [],
          remarks: "Updated remark",
          rows: [
            {
              key: "row-1",
              boxNo: "BOX-900",
              lotNo: "L-900",
              denier: "150/48",
              colorId: null,
              colorLabel: "",
              bags: "1",
              cones: "10",
              grossKg: "10",
              packingTareKg: "0",
              skipTareIds: [],
              packType: "box",
            },
          ],
        },
      }),
    });
    expect(editChallanRes.status).toBe(200);
    const afterDetailRes = await api.request(
      `/api/challans/${challanId}?company=test-company`,
    );
    const { record: afterChallan } = (await afterDetailRes.json()) as {
      record: {
        deliveryLocationLabel: string;
        remarks: string;
      };
    };
    expect(afterChallan.deliveryLocationLabel).toBe(firstLoc.address);
    expect(afterChallan.remarks).toBe("Updated remark");
  });
});
