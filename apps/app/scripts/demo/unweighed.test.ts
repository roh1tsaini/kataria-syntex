import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  jobSendRecordSchema,
  jobSendSchema,
  rawCreateOperationLookupSchema,
  rawEntryInputSchema,
  rawEntrySaveResultSchema,
  rawEntrySchema,
  type JobWorkData,
  type RawSnapshot,
} from "@kataria-syntex/shared";
import { createDemoApi } from "./api.ts";

const unweighedSnapshot: RawSnapshot = {
  entryKind: "receipt",
  date: "2026-10-28",
  supplierId: null,
  ownerId: "demo-company",
  lotNo: "DEMO-UNWEIGHED",
  netKg: null,
  grossKg: null,
  tareKg: null,
  bags: 0,
  eachBagKg: null,
  cones: null,
  boxes: null,
  notes: "Weight not recorded yet",
  denier: "150/48",
  doNo: null,
  challanNo: null,
  invoiceNo: null,
  creditNoteWithStock: false,
};

const jobStockSchema = z.array(
  z.object({
    id: z.string(),
    receiptId: z.string(),
    lotNo: z.string().nullable(),
    denier: z.string().nullable(),
    ownerId: z.string(),
    ownerType: z.enum(["company", "party"]),
    ownerName: z.string(),
    availableKg: z.number().nullable(),
    bags: z.number().int().nullable(),
    cones: z.number().int().nullable(),
    date: z.string(),
  }),
);

const jobWorkDataSchema = z.object({
  sends: z.array(jobSendRecordSchema),
  stock: jobStockSchema,
}) satisfies z.ZodType<JobWorkData>;

function sendInput(
  sourceBatchId: string,
  date: string,
  values: { allMaterialMoved?: boolean; bags?: number; grossKg?: number } = {},
) {
  return jobSendSchema.parse({
    id: crypto.randomUUID(),
    companyId: "demo-company",
    workerId: "demo-worker",
    sourceBatchId,
    date,
    material: "raw",
    grossKg: values.grossKg ?? 10,
    manualLessKg: 0,
    cones: null,
    bags: values.bags ?? 0,
    allMaterialMoved: values.allMaterialMoved ?? false,
    tubeTareId: null,
    bagTareId: null,
    colorIds: [null],
    remarks: null,
  });
}

async function jobWorkData(api: ReturnType<typeof createDemoApi>) {
  const [stockResponse, sendsResponse] = await Promise.all([
    api.request("/api/job-work/stock?company=demo-company"),
    api.request("/api/job-work/sends?company=demo-company"),
  ]);
  expect(stockResponse.status).toBe(200);
  expect(sendsResponse.status).toBe(200);
  const stock = z
    .object({ stock: jobStockSchema })
    .parse(await stockResponse.json()).stock;
  const sends = z
    .object({ sends: z.array(jobSendRecordSchema) })
    .parse(await sendsResponse.json()).sends;
  return jobWorkDataSchema.parse({ sends, stock });
}

describe("local demo unweighed stock", () => {
  test("keeps unknown weight and nullable counts through create, edit, history, restore and operation lookup", async () => {
    const api = createDemoApi();
    const operationId = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const created = await api.request("/api/raw-material", {
      method: "POST",
      body: JSON.stringify({ ...unweighedSnapshot, companyId: "demo-company" }),
      headers: {
        "Content-Type": "application/json",
        "X-Operation-Id": operationId,
        "X-Operation-Created-At": createdAt,
      },
    });
    expect(created.status).toBe(201);
    const { entry } = rawEntrySaveResultSchema.parse(await created.json());
    expect(entry).toMatchObject({ netKg: null, bags: 0, cones: null });

    const lookup = rawCreateOperationLookupSchema.parse(
      await (
        await api.request(`/api/raw-material/operations/${operationId}`)
      ).json(),
    );
    expect(lookup).toMatchObject({
      status: "committed",
      createdAt,
      result: { entry: { netKg: null, bags: 0, cones: null } },
    });

    const path = `/api/raw-material/${entry.id}`;
    const edited = await api.request(path, {
      method: "PUT",
      body: JSON.stringify({ ...unweighedSnapshot, bags: null, cones: 0 }),
      headers: { "Content-Type": "application/json" },
    });
    expect(edited.status).toBe(200);
    expect(
      rawEntrySaveResultSchema.parse(await edited.json()).entry,
    ).toMatchObject({ netKg: null, bags: null, cones: 0 });

    const history = z
      .object({
        versions: z.array(
          z.object({
            version: z.number(),
            data: rawEntryInputSchema,
          }),
        ),
      })
      .parse(await (await api.request(`${path}/history`)).json());
    expect(history.versions).toMatchObject([
      { version: 2, data: { netKg: null, bags: null, cones: 0 } },
      { version: 1, data: { netKg: null, bags: 0, cones: null } },
    ]);

    const restored = await api.request(`${path}/versions/1/restore`, {
      method: "POST",
    });
    expect(
      rawEntrySaveResultSchema.parse(await restored.json()).entry,
    ).toMatchObject({ netKg: null, bags: 0, cones: null });
    expect((await api.request(path, { method: "DELETE" })).status).toBe(204);
    const bin = z
      .object({
        items: z.array(
          z.object({
            id: z.string(),
            title: z.string(),
            description: z.string(),
          }),
        ),
      })
      .parse(await (await api.request("/api/recycle-bin")).json());
    const binItem = bin.items.find((item) => item.id === entry.id);
    expect(binItem?.title).toContain("Lot DEMO-UNWEIGHED");
    expect(binItem?.description).toContain("kg unknown");
    expect(binItem?.title).not.toContain("null kg");
    expect(binItem?.description).not.toContain("null kg");

    const recovered = await api.request(
      `/api/recycle-bin/raw_entry/${entry.id}/restore`,
      { method: "POST" },
    );
    expect(recovered.status).toBe(200);
    const list = z
      .object({ entries: z.array(rawEntrySchema) })
      .parse(
        await (
          await api.request("/api/raw-material?company=demo-company")
        ).json(),
      );
    expect(list.entries.find((row) => row.id === entry.id)).toMatchObject({
      netKg: null,
      bags: 0,
      cones: null,
    });
  });

  test("keeps partial measured sends unknown, then closes, denies and replays the final send", async () => {
    const api = createDemoApi();
    const create = await api.request("/api/raw-material", {
      method: "POST",
      body: JSON.stringify({ ...unweighedSnapshot, companyId: "demo-company" }),
      headers: { "Content-Type": "application/json" },
    });
    const { entry } = rawEntrySaveResultSchema.parse(await create.json());

    const partialInput = sendInput(entry.id, entry.date, { bags: 4 });
    const partialResponse = await api.request("/api/job-work/send", {
      method: "POST",
      body: JSON.stringify(partialInput),
      headers: { "Content-Type": "application/json" },
    });
    expect(partialResponse.status).toBe(201);
    const partial = z
      .object({ send: jobSendRecordSchema })
      .parse(await partialResponse.json()).send;
    expect(partial).toMatchObject({ netKg: 10, allMaterialMoved: false });

    const afterPartial = await jobWorkData(api);
    expect(afterPartial.stock.find((row) => row.id === entry.id)).toMatchObject(
      {
        availableKg: null,
        bags: 0,
        cones: null,
      },
    );

    const finalInput = sendInput(entry.id, entry.date, {
      allMaterialMoved: true,
      grossKg: 5,
    });
    const finalResponse = await api.request("/api/job-work/send", {
      method: "POST",
      body: JSON.stringify(finalInput),
      headers: { "Content-Type": "application/json" },
    });
    expect(finalResponse.status).toBe(201);
    const finalSend = z
      .object({ send: jobSendRecordSchema })
      .parse(await finalResponse.json()).send;
    expect(finalSend).toMatchObject({ netKg: 5, allMaterialMoved: true });
    expect(
      (await jobWorkData(api)).stock.some((row) => row.id === entry.id),
    ).toBe(false);

    const replay = await api.request("/api/job-work/send", {
      method: "POST",
      body: JSON.stringify(finalInput),
      headers: { "Content-Type": "application/json" },
    });
    expect(replay.status).toBe(201);
    expect(
      z.object({ send: jobSendRecordSchema }).parse(await replay.json()).send,
    ).toEqual(finalSend);

    const denied = await api.request("/api/job-work/send", {
      method: "POST",
      body: JSON.stringify(sendInput(entry.id, entry.date)),
      headers: { "Content-Type": "application/json" },
    });
    expect(denied.status).toBe(409);
    expect(await denied.json()).toEqual({ error: "stock_unavailable" });
  });

  test("receipt edits and history restores do not reopen a closed source", async () => {
    const api = createDemoApi();
    const create = await api.request("/api/raw-material", {
      method: "POST",
      body: JSON.stringify({ ...unweighedSnapshot, companyId: "demo-company" }),
      headers: { "Content-Type": "application/json" },
    });
    const { entry } = rawEntrySaveResultSchema.parse(await create.json());
    for (const values of [
      { grossKg: 10, allMaterialMoved: false },
      { grossKg: 5, allMaterialMoved: true },
    ]) {
      const response = await api.request("/api/job-work/send", {
        method: "POST",
        body: JSON.stringify(sendInput(entry.id, entry.date, values)),
        headers: { "Content-Type": "application/json" },
      });
      expect(response.status).toBe(201);
    }

    const edit = async (netKg: number) =>
      api.request(`/api/raw-material/${entry.id}`, {
        method: "PUT",
        body: JSON.stringify({ ...unweighedSnapshot, netKg }),
        headers: { "Content-Type": "application/json" },
      });
    expect((await edit(20)).status).toBe(200);
    const ordinaryReplacement = await edit(30);
    expect(ordinaryReplacement.status).toBe(409);
    expect(await ordinaryReplacement.json()).toEqual({
      error: "weight_correction_required",
    });
    const correct = async (netKg: number) => {
      const page = await api.request(`/api/raw-material/${entry.id}/stock`);
      const current = z
        .object({ stock: z.object({ stockRevision: z.number() }) })
        .parse(await page.json());
      const response = await api.request(
        `/api/raw-material/${entry.id}/weight-correction`,
        {
          method: "POST",
          body: JSON.stringify({
            netKg,
            grossKg: null,
            tareKg: null,
            reason: "Corrected document weight",
            expectedRevision: current.stock.stockRevision,
          }),
          headers: {
            "Content-Type": "application/json",
            "X-Operation-Id": crypto.randomUUID(),
            "X-Operation-Created-At": new Date().toISOString(),
          },
        },
      );
      expect(response.status).toBe(200);
    };
    await correct(30);
    const unsafeRestore = await api.request(
      `/api/raw-material/${entry.id}/versions/2/restore`,
      { method: "POST" },
    );
    expect(unsafeRestore.status).toBe(409);
    expect(await unsafeRestore.json()).toEqual({
      error: "weight_correction_required",
    });
    await correct(20);
    const restore = await api.request(
      `/api/raw-material/${entry.id}/versions/2/restore`,
      { method: "POST" },
    );
    expect(
      rawEntrySaveResultSchema.parse(await restore.json()).entry.netKg,
    ).toBe(20);
    expect(
      (await jobWorkData(api)).stock.some((row) => row.id === entry.id),
    ).toBe(false);

    const denied = await api.request("/api/job-work/send", {
      method: "POST",
      body: JSON.stringify(sendInput(entry.id, entry.date)),
      headers: { "Content-Type": "application/json" },
    });
    expect(denied.status).toBe(409);
    expect(await denied.json()).toEqual({ error: "stock_unavailable" });
  });

  test("known-weight sources still enforce capacity and reject the closure flag", async () => {
    const api = createDemoApi();
    const data = await jobWorkData(api);
    const source = data.stock.find((row) => row.id === "demo-entry-1");
    if (!source || source.availableKg === null)
      throw new Error("Missing measured demo source");
    expect(source.availableKg).toBe(1248.5);

    const closedFlag = await api.request("/api/job-work/send", {
      method: "POST",
      body: JSON.stringify(
        sendInput(source.id, source.date, { allMaterialMoved: true }),
      ),
      headers: { "Content-Type": "application/json" },
    });
    expect(await closedFlag.json()).toEqual({ error: "invalid_job_work" });

    const overCapacity = await api.request("/api/job-work/send", {
      method: "POST",
      body: JSON.stringify(
        sendInput(source.id, source.date, {
          grossKg: source.availableKg + 0.001,
        }),
      ),
      headers: { "Content-Type": "application/json" },
    });
    expect(overCapacity.status).toBe(409);
    expect(await overCapacity.json()).toEqual({ error: "stock_unavailable" });
  });
});
