import { expect, test } from "bun:test";
import { z } from "zod";
import {
  jobSendSchema,
  jobSendRecordSchema,
  jobSendRequestHash,
  jobSendsPageSchema,
  workerArrivalCreateSchema,
  workerSendBalanceRecordSchema,
  workerSendCompleteResultSchema,
} from "@kataria-syntex/shared";
import { createDemoApi } from "./api.ts";

type Demo = ReturnType<typeof createDemoApi>;
const jsonHeaders = { "Content-Type": "application/json" };
function operation() {
  return {
    ...jsonHeaders,
    "X-Operation-Id": crypto.randomUUID(),
    "X-Operation-Created-At": new Date().toISOString(),
  };
}
async function send(api: Demo) {
  const input = jobSendSchema.parse({
    id: crypto.randomUUID(),
    companyId: "demo-company",
    workerId: "demo-worker",
    sourceBatchId: "demo-entry-1",
    date: new Date().toISOString().slice(0, 10),
    material: "soft",
    grossKg: 100,
    manualLessKg: 0,
    cones: 100,
    bags: 3,
    allMaterialMoved: false,
    tubeTareId: null,
    bagTareId: null,
    colorIds: ["demo-color"],
    remarks: null,
  });
  const response = await api.request("/api/job-work/send", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(input),
  });
  expect(response.status).toBe(201);
  const result = z
    .object({ send: jobSendRecordSchema })
    .parse(await response.json());
  return { input, send: result.send };
}
async function stock(api: Demo) {
  return z
    .object({
      stock: z.array(
        z.object({ id: z.string(), availableKg: z.number().nullable() }),
      ),
    })
    .parse(
      await (
        await api.request("/api/job-work/stock?company=demo-company")
      ).json(),
    ).stock;
}
async function balance(api: Demo, id: string) {
  return z
    .object({ balances: z.record(z.string(), workerSendBalanceRecordSchema) })
    .parse(
      await (
        await api.request(
          `/api/job-work/balances?company=demo-company&sendId=${id}`,
        )
      ).json(),
    ).balances[id];
}

test("demo sends retain count-only plans, and exact retries consume the source once", async () => {
  const api = createDemoApi();
  const before = (await stock(api)).find(
    (row) => row.id === "demo-entry-1",
  )?.availableKg;
  if (before == null) throw new Error("Missing measured source");
  const created = await send(api);
  const hash = await jobSendRequestHash(created.input);
  const lookup = (company: string, requestHash: string) =>
    api.request(
      `/api/job-work/send/${created.input.id}/create?company=${company}&hash=${requestHash}`,
    );
  expect(await (await lookup("demo-company", hash)).json()).toMatchObject({
    status: "committed",
    send: { id: created.input.id },
    requestHash: hash,
  });
  expect(await (await lookup("demo-company", "f".repeat(64))).json()).toEqual({
    status: "conflict",
  });
  expect(await (await lookup("demo-company-2", hash)).json()).toEqual({
    status: "unknown",
  });
  expect(created.send.rows.map((row) => row.cones)).toEqual([80, 20]);
  for (const row of created.send.rows)
    expect(Object.keys(row).sort()).toEqual([
      "colorId",
      "colorName",
      "cones",
      "id",
    ]);
  const retry = await api.request("/api/job-work/send", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(created.input),
  });
  expect(retry.status).toBe(201);
  expect(
    z.object({ send: jobSendRecordSchema }).parse(await retry.json()).send,
  ).toEqual(created.send);
  expect(
    (await stock(api)).find((row) => row.id === "demo-entry-1")?.availableKg,
  ).toBe(before - 100);
  const changed = await api.request("/api/job-work/send", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ ...created.input, grossKg: 101 }),
  });
  expect(changed.status).toBe(409);
  expect(
    (await stock(api)).find((row) => row.id === "demo-entry-1")?.availableKg,
  ).toBe(before - 100);
  expect(
    (
      await api.request("/api/job-work/receive", {
        method: "POST",
        headers: jsonHeaders,
        body: "{}",
      })
    ).status,
  ).toBe(404);
});

for (const netKg of [98, 101, null]) {
  test(`demo completion preserves actual ${netKg ?? "unknown"} kg and its immutable retry proof`, async () => {
    const api = createDemoApi();
    const created = await send(api);
    const arrival = workerArrivalCreateSchema.parse({
      id: crypto.randomUUID(),
      companyId: "demo-company",
      workerId: "demo-worker",
      date: created.send.date,
      challanNo: null,
      notes: null,
      measurements: { grossKg: null, tareKg: null, netKg: null },
      outputs: [
        {
          id: crypto.randomUUID(),
          matchingStatus: "matched",
          recovered: false,
          qcStatus: "good",
          lotNo: null,
          denier: null,
          colorId: null,
          bags: null,
          cones: null,
          measurements: { grossKg: null, tareKg: null, netKg },
          sourceLinks: [
            {
              sendId: created.send.id,
              netKg: null,
              coneRelation: "unknown",
              cones: null,
            },
          ],
        },
      ],
    });
    expect(
      (
        await api.request("/api/job-work/arrivals", {
          method: "POST",
          headers: operation(),
          body: JSON.stringify(arrival),
        })
      ).status,
    ).toBe(201);
    const current = await balance(api, created.send.id);
    if (!current) throw new Error("Missing current balance");
    expect(current.quantities.closed).toBe(false);
    const input = {
      companyId: "demo-company",
      sendId: created.send.id,
      expectedRevision: current.revision,
    };
    const headers = operation();
    const submit = () =>
      api.request("/api/job-work/complete", {
        method: "POST",
        headers,
        body: JSON.stringify(input),
      });
    const completed = await submit();
    expect(completed.status).toBe(200);
    const proof = workerSendCompleteResultSchema.parse(await completed.json());
    expect(proof.balance.quantities).toMatchObject({
      closed: true,
      receivedKg: netKg,
      pendingKg: 0,
      varianceKg: netKg === null ? null : netKg - 100,
    });
    const lookup = await api.request(
      `/api/job-work/operations/${headers["X-Operation-Id"]}`,
    );
    expect(await lookup.json()).toMatchObject({
      status: "committed",
      result: proof,
    });
    expect(await (await submit()).json()).toEqual(proof);
    expect((await balance(api, created.send.id))?.revision).toBe(
      current.revision + 1,
    );
    const stale = await api.request("/api/job-work/complete", {
      method: "POST",
      headers: operation(),
      body: JSON.stringify(input),
    });
    expect(stale.status).toBe(409);
    expect((await balance(api, created.send.id))?.revision).toBe(
      current.revision + 1,
    );
  });
}

test("a receipt referenced by an issued send is retained and restore does not refill it", async () => {
  const api = createDemoApi();
  await send(api);
  const available = (await stock(api)).find(
    (row) => row.id === "demo-entry-1",
  )?.availableKg;
  expect(
    (await api.request("/api/raw-material/demo-entry-1", { method: "DELETE" }))
      .status,
  ).toBe(204);
  const bin = z
    .object({
      items: z.array(
        z.object({ id: z.string(), purgeAt: z.string().nullable() }),
      ),
    })
    .parse(await (await api.request("/api/recycle-bin")).json());
  expect(
    bin.items.find((item) => item.id === "demo-entry-1")?.purgeAt,
  ).toBeNull();
  expect(
    (
      await api.request("/api/recycle-bin/raw_entry/demo-entry-1/restore", {
        method: "POST",
      })
    ).status,
  ).toBe(200);
  expect(
    (await stock(api)).find((row) => row.id === "demo-entry-1")?.availableKg,
  ).toBe(available);
});

test("job sends register paginates forward and backward with server search, filter, sort and aggregates", async () => {
  const api = createDemoApi();
  const baseDate = new Date().toISOString().slice(0, 10);
  for (let index = 0; index < 55; index += 1) {
    const response = await api.request("/api/job-work/send", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify(
        jobSendSchema.parse({
          id: crypto.randomUUID(),
          companyId: "demo-company",
          workerId: "demo-worker",
          sourceBatchId: "demo-entry-1",
          date: baseDate,
          material: "raw",
          grossKg: 5 + index * 0.1,
          manualLessKg: 0,
          cones: null,
          bags: 1,
          allMaterialMoved: false,
          tubeTareId: null,
          bagTareId: null,
          colorIds: [null],
          remarks: `BATCH-KEY-${index + 1}`,
        }),
      ),
    });
    expect(response.status).toBe(201);
  }

  const page1 = jobSendsPageSchema.parse(
    await (
      await api.request(
        "/api/job-work/sends?company=demo-company&sort=pendingKg&direction=desc",
      )
    ).json(),
  );
  expect(page1.sends).toHaveLength(50);
  expect(page1.prevCursor).toBeNull();
  expect(page1.nextCursor).not.toBeNull();
  expect(page1.summary.total).toBeGreaterThanOrEqual(56);
  expect(page1.summary.openCount).toBe(page1.summary.total);
  expect(page1.summary.knownPendingKg).toBeGreaterThan(0);

  const page2 = jobSendsPageSchema.parse(
    await (
      await api.request(
        `/api/job-work/sends?company=demo-company&sort=pendingKg&direction=desc&cursor=${encodeURIComponent(JSON.stringify(page1.nextCursor))}`,
      )
    ).json(),
  );
  expect(page2.sends.length).toBeGreaterThan(0);
  expect(page2.prevCursor?.edge).toBe("prev");

  const back = jobSendsPageSchema.parse(
    await (
      await api.request(
        `/api/job-work/sends?company=demo-company&sort=pendingKg&direction=desc&cursor=${encodeURIComponent(JSON.stringify(page2.prevCursor))}`,
      )
    ).json(),
  );
  expect(back.sends.map((s) => s.id)).toEqual(page1.sends.map((s) => s.id));
  expect(back.prevCursor).toBeNull();

  const filtered = jobSendsPageSchema.parse(
    await (
      await api.request(
        "/api/job-work/sends?company=demo-company&q=JW1-1%20demo&status=pending",
      )
    ).json(),
  );
  expect(filtered.summary.count).toBe(filtered.sends.length);

  const byId = await api.request(
    `/api/job-work/sends/${encodeURIComponent(page1.sends[0].id)}?company=demo-company`,
  );
  expect(byId.status).toBe(200);
});
