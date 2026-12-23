import { describe, expect, test } from "bun:test";
import {
  orderEnvelopeSchema,
  orderPageSchema,
  orderDuplicateCheckResponseSchema,
  orderHistoryPayloadSchema,
  orderCreateOperationLookupSchema,
} from "@kataria-syntex/shared";
import { orderOptionsPageSchema } from "@kataria-syntex/shared/orders";
import { createDemoApi } from "./api.ts";
import { createDemoRecords } from "./content/records.ts";
import { demoOperationRegisters } from "./operation-registers.ts";
import { demoOrdersApi } from "./orders.ts";

const input = {
  companyId: "demo-company",
  partyId: "demo-supplier-1",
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
      notes: null,
    },
    {
      denier: "75/36",
      colorId: "demo-color",
      targetKg: 200,
      targetCones: null,
      notes: null,
    },
  ],
};
const headers = () => ({
  "Content-Type": "application/json",
  "X-Operation-Id": crypto.randomUUID(),
  "X-Operation-Created-At": new Date().toISOString(),
});

describe("demo orders", () => {
  test("mirrors slim options, search and cursor state", async () => {
    const api = createDemoApi();
    const compare = async (suffix: string) => {
      const full = orderPageSchema.parse(
        await (
          await api.request(`/api/orders?company=demo-company${suffix}`)
        ).json(),
      );
      const options = orderOptionsPageSchema.parse(
        await (
          await api.request(`/api/orders/options?company=demo-company${suffix}`)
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
    const api = createDemoApi();
    const page = orderPageSchema.parse(
      await (
        await api.request("/api/orders?company=demo-company&status=in_progress")
      ).json(),
    );
    let order = page.orders[0];
    if (!order) throw new Error("Missing sample order");
    const change = (body: object) =>
      api.request(`/api/orders/${order.id}/status?company=demo-company`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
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
  test("creates once, checks duplicates, edits, changes status, restores history and recycles", async () => {
    const api = createDemoApi(),
      reference = headers();
    const initial = orderPageSchema.parse(
      await (await api.request("/api/orders?company=demo-company")).json(),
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
          `/api/orders/duplicate-check?company=demo-company&partyId=demo-supplier-1&date=${input.date}`,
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
      `/api/orders/${order.id}/status?company=demo-company`,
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
    expect(order.status).toBe("in_progress");
    const update = await api.request(
      `/api/orders/${order.id}?company=demo-company`,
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
            notes: l.notes,
          })),
        }),
      },
    );
    order = orderEnvelopeSchema.parse(await update.json()).order;
    expect(order.lines[0]?.status).toBe("completed");
    const history = orderHistoryPayloadSchema.parse(
      await (
        await api.request(
          `/api/orders/${order.id}/history?company=demo-company`,
        )
      ).json(),
    );
    expect(history.versions).toHaveLength(3);
    const restored = await api.request(
      `/api/orders/${order.id}/versions/1/restore?company=demo-company`,
      { method: "POST" },
    );
    order = orderEnvelopeSchema.parse(await restored.json()).order;
    expect(order.notes).toBeNull();
    const stale = await api.request(
      `/api/orders/${order.id}?company=demo-company&revision=1`,
      {
        method: "DELETE",
      },
    );
    expect(stale.status).toBe(409);
    expect(
      (
        await api.request(
          `/api/orders/${order.id}?company=demo-company&revision=${order.revision}`,
          { method: "DELETE" },
        )
      ).status,
    ).toBe(204);
    expect(
      await (await api.request("/api/recycle-bin?company=demo-company")).json(),
    ).toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({ entity: "order", id: order.id }),
      ]),
    });
    expect(
      (
        await api.request(
          `/api/recycle-bin/order/${order.id}/restore?company=demo-company`,
          {
            method: "POST",
          },
        )
      ).status,
    ).toBe(200);
    expect(
      orderEnvelopeSchema.parse(
        await (
          await api.request(`/api/orders/${order.id}?company=demo-company`)
        ).json(),
      ).order.number,
    ).toBe(5);
    expect(
      (await api.request(`/api/orders/${order.id}?company=demo-company-2`))
        .status,
    ).toBe(404);
  });
  test("filters and summarizes before status, searches all fields, and validates cursors", async () => {
    const api = createDemoApi();
    const payload = {
      ...input,
      notes: "OrderNeedle",
      lines: [{ ...input.lines[0], notes: "LineNeedle" }, input.lines[1]],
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
      "LineNeedle",
      created.partyName,
      created.lines[1]?.colorName,
    ]) {
      if (!q) continue;
      const page = orderPageSchema.parse(
        await (
          await api.request(
            `/api/orders?company=demo-company&q=${encodeURIComponent(q)}`,
          )
        ).json(),
      );
      expect(page.orders.some((o) => o.id === created.id)).toBe(true);
    }
    const filtered = orderPageSchema.parse(
      await (
        await api.request(
          "/api/orders?company=demo-company&status=completed&denier=150%2F48",
        )
      ).json(),
    );
    expect(filtered.summary.openCount).toBe(2);
    expect(filtered.summary.inProgressCount).toBe(1);
    expect(filtered.summary.totalMatching).toBe(0);
    const partial = orderPageSchema.parse(
      await (
        await api.request("/api/orders?company=demo-company&denier=150")
      ).json(),
    );
    expect(partial.orders).toHaveLength(0);
    expect(
      (
        await api.request(
          "/api/orders?company=demo-company&beforeDate=2026-01-01",
        )
      ).status,
    ).toBe(400);
    expect(
      (await api.request("/api/orders?company=demo-company&beforeId=abc"))
        .status,
    ).toBe(400);
  });
  test("transitions only eligible lines and rejects no-ops", async () => {
    const api = createDemoApi();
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
      api.request(`/api/orders/${order.id}/status?company=demo-company`, {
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
          `/api/orders/duplicate-check?company=demo-company&partyId=${input.partyId}&date=${input.date}`,
        )
      ).json(),
    );
    expect(dup.matches.map((l) => l.status)).toEqual(["completed", "open"]);
    expect(
      orderDuplicateCheckResponseSchema.parse(
        await (
          await api.request(
            `/api/orders/duplicate-check?company=demo-company&partyId=${input.partyId}&date=${input.date}&exclude=${order.id}`,
          )
        ).json(),
      ).matches,
    ).toHaveLength(0);
    expect(
      (
        await api.request(
          `/api/orders/duplicate-check?company=demo-company&party=${input.partyId}&date=${input.date}`,
        )
      ).status,
    ).toBe(400);
    order = orderEnvelopeSchema.parse(
      await (await change({ target: "order", status: "in_progress" })).json(),
    ).order;
    expect(order.lines.map((l) => l.status)).toEqual([
      "completed",
      "in_progress",
    ]);
    expect(
      (await change({ target: "order", status: "in_progress" })).status,
    ).toBe(409);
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
            `/api/orders/duplicate-check?company=demo-company&partyId=${input.partyId}&date=${input.date}`,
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
    const api = createDemoApi();
    const page = orderPageSchema.parse(
      await (await api.request("/api/orders?company=demo-company")).json(),
    );
    const order = page.orders[0];
    if (!order) throw new Error("Missing sample order");
    const json = { "Content-Type": "application/json" };
    const statusBody = JSON.stringify({
      target: "order",
      status: "in_progress",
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
        notes: line.notes,
      })),
    });
    for (const [method, path, body] of [
      ["PUT", `/api/orders/${order.id}`, updateBody],
      ["POST", `/api/orders/${order.id}/status`, statusBody],
      ["GET", `/api/orders/${order.id}/history`, undefined],
      ["POST", `/api/orders/${order.id}/versions/1/restore`, undefined],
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
        `${path}${path.includes("?") ? "&" : "?"}company=demo-company-2`,
        { method, headers: body ? json : undefined, body },
      );
      expect(wrong.status).toBe(404);
    }
  });

  test("requires operation headers, allows optional company and accepts delete body", async () => {
    const api = createDemoApi();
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
        await api.request(`/api/orders/${order.id}?company=demo-company`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api.request(`/api/orders/${order.id}?company=demo-company`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revision: order.revision }),
        })
      ).status,
    ).toBe(204);
    expect(
      orderDuplicateCheckResponseSchema.parse(
        await (
          await api.request(
            `/api/orders/duplicate-check?company=demo-company&partyId=${input.partyId}&date=${input.date}`,
          )
        ).json(),
      ).matches,
    ).toHaveLength(0);
  });

  test("sorts across all records, pages forward and backward without overlap, and rejects bad cursors", async () => {
    const api = createDemoApi();
    const secondParty = "demo-party-z";
    await api.request("/api/parties", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Zeta Buyers",
      }),
    });
    for (let index = 0; index < 58; index++) {
      const response = await api.request("/api/orders", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          ...input,
          partyId: index % 2 === 0 ? input.partyId : "demo-owner",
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
        const params = new URLSearchParams(`company=demo-company&${query}`);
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
          `company=demo-company&${query}&edge=prev`,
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
      "/api/orders?company=demo-company&edge=prev",
      "/api/orders?company=demo-company&sort=date&beforeValue=2026-10-20",
      "/api/orders?company=demo-company&sort=number&beforeDate=2026-10-20&beforeId=x&beforeValue=abc",
      "/api/orders?company=demo-company&sort=due&beforeDate=2026-10-20&beforeId=x&beforeValue=bad",
    ]) {
      expect((await api.request(bad)).status).toBe(400);
    }
  });

  test("seeded downstream records fill order progress and linked records", async () => {
    const api = createDemoApi();
    const page = orderPageSchema.parse(
      await (await api.request("/api/orders?company=demo-company")).json(),
    );
    const first = page.orders.find((order) => order.number === 1);
    if (!first) throw new Error("Missing first sample order");
    expect(first.progress?.orderedKg).toBe(300);
    expect(first.progress?.sentKg).toBeGreaterThan(0);
    expect(first.progress?.receivedKg).toBeGreaterThan(0);
    expect(first.progress?.packedKg).toBe(0);
    // Custom challans are standalone and never link to an order or dispatch.
    expect(first.progress?.dispatchedKg).toBe(0);
    const second = page.orders.find((order) => order.number === 2);
    if (!second) throw new Error("Missing second sample order");
    expect(second.progress?.packedKg).toBeGreaterThan(0);
    expect(second.progress?.dispatchedKg).toBeGreaterThan(0);
    const detail = orderEnvelopeSchema.parse(
      await (
        await api.request(`/api/orders/${first.id}?company=demo-company`)
      ).json(),
    );
    const kinds = (detail.linkedRecords ?? []).map((row) => row.kind);
    expect(kinds).toEqual(
      expect.arrayContaining(["job_work_send", "job_work_receive"]),
    );
    expect(kinds).not.toContain("packing");
    expect(kinds).not.toContain("challan");
    // The send badge carries its derived pending status, not a stored field.
    const send = (detail.linkedRecords ?? []).find(
      (row) => row.kind === "job_work_send",
    );
    expect(send?.status).toBeTruthy();
  });

  test("active orders for overview carry computed progress", () => {
    const data = createDemoRecords();
    const operations = demoOperationRegisters(data);
    const orders = demoOrdersApi(data, operations);
    const active = orders.listActiveOrders("demo-company");
    expect(active.length).toBeGreaterThan(0);
    expect(active.every((order) => order.progress !== undefined)).toBe(true);
    const first = active.find((order) => order.number === 1);
    if (!first) throw new Error("Missing first sample order");
    expect(first.progress?.orderedKg).toBe(300);
    expect(first.progress?.sentKg).toBeGreaterThan(0);
    expect(first.progress?.receivedKg).toBeGreaterThan(0);
    expect(first.progress?.packedKg).toBe(0);
    expect(first.progress?.dispatchedKg).toBe(0);
  });
});
