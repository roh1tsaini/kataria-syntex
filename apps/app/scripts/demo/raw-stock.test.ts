import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  jobSendSchema,
  rawEntrySaveResultSchema,
  rawStockActionLookupSchema,
  rawStockActionResultSchema,
  rawStockEvidencePageSchema,
  rawStockSummarySchema,
  type RawSnapshot,
} from "@kataria-syntex/shared";
import { createDemoApi } from "./api.ts";

const receipt: RawSnapshot = {
  entryKind: "receipt",
  date: "2026-10-28",
  supplierId: null,
  ownerId: "demo-company",
  lotNo: "STOCK-CHECK",
  netKg: 100,
  grossKg: null,
  tareKg: null,
  bags: 0,
  eachBagKg: null,
  cones: null,
  boxes: null,
  notes: null,
  denier: "150/48",
  doNo: null,
  challanNo: null,
  invoiceNo: null,
  creditNoteWithStock: false,
};

type Operation = {
  id: string;
  createdAt: string;
};

function newOperation(createdAt = new Date().toISOString()): Operation {
  return { id: crypto.randomUUID(), createdAt };
}

function operationHeaders(operation: Operation) {
  return {
    "Content-Type": "application/json",
    "X-Operation-Id": operation.id,
    "X-Operation-Created-At": operation.createdAt,
  };
}

async function createEntry(
  api: ReturnType<typeof createDemoApi>,
  input: RawSnapshot = receipt,
) {
  const response = await api.request("/api/raw-material", {
    method: "POST",
    body: JSON.stringify({ ...input, companyId: "demo-company" }),
    headers: { "Content-Type": "application/json" },
  });
  expect(response.status).toBe(201);
  return rawEntrySaveResultSchema.parse(await response.json()).entry;
}

function sendInput(
  sourceBatchId: string,
  date: string,
  grossKg: number,
  allMaterialMoved = false,
) {
  return jobSendSchema.parse({
    id: crypto.randomUUID(),
    companyId: "demo-company",
    workerId: "demo-worker",
    sourceBatchId,
    date,
    material: "raw",
    grossKg,
    manualLessKg: 0,
    cones: null,
    bags: 0,
    allMaterialMoved,
    tubeTareId: null,
    bagTareId: null,
    colorIds: [null],
    remarks: null,
  });
}

async function send(
  api: ReturnType<typeof createDemoApi>,
  sourceBatchId: string,
  date: string,
  grossKg: number,
  allMaterialMoved = false,
) {
  return api.request("/api/job-work/send", {
    method: "POST",
    body: JSON.stringify(
      sendInput(sourceBatchId, date, grossKg, allMaterialMoved),
    ),
    headers: { "Content-Type": "application/json" },
  });
}

async function readStock(
  api: ReturnType<typeof createDemoApi>,
  entryId: string,
) {
  const response = await api.request(`/api/raw-material/${entryId}/stock`);
  expect(response.status).toBe(200);
  return rawStockEvidencePageSchema.parse(await response.json());
}

async function correctWeight(
  api: ReturnType<typeof createDemoApi>,
  entryId: string,
  expectedRevision: number,
  measurements: {
    netKg: number | null;
    grossKg: number | null;
    tareKg: number | null;
  },
  operation = newOperation(),
  reason = "Receipt weight entered incorrectly",
) {
  return api.request(`/api/raw-material/${entryId}/weight-correction`, {
    method: "POST",
    body: JSON.stringify({ ...measurements, reason, expectedRevision }),
    headers: operationHeaders(operation),
  });
}

async function checkStock(
  api: ReturnType<typeof createDemoApi>,
  entryId: string,
  expectedRevision: number,
  remainingKg: number,
  operation = newOperation(),
) {
  return api.request(`/api/raw-material/${entryId}/physical-check`, {
    method: "POST",
    body: JSON.stringify({ remainingKg, expectedRevision }),
    headers: operationHeaders(operation),
  });
}

describe("local demo physical stock checks", () => {
  test("corrects used receipt weight, checks stock, consumes the check once, and retains its evidence", async () => {
    const api = createDemoApi();
    const entry = await createEntry(api);
    const sent = await send(api, entry.id, entry.date, 90);
    expect(sent.status).toBe(201);

    const beforeCorrection = await readStock(api, entry.id);
    expect(beforeCorrection.stock).toMatchObject({
      stockRevision: 2,
      allocatedKg: 90,
      availableKg: 10,
    });
    const register = z
      .object({
        entries: z.array(z.object({ id: z.string() })),
        stock: z.record(z.string(), rawStockSummarySchema),
      })
      .parse(
        await (
          await api.request("/api/raw-material?company=demo-company")
        ).json(),
      );
    expect(register.stock[entry.id]).toMatchObject({ availableKg: 10 });
    const correctionOperation = newOperation();
    const correctionResponse = await correctWeight(
      api,
      entry.id,
      beforeCorrection.stock.stockRevision,
      { netKg: 80, grossKg: null, tareKg: null },
      correctionOperation,
    );
    expect(correctionResponse.status).toBe(200);
    const correction = rawStockActionResultSchema.parse(
      await correctionResponse.json(),
    );
    expect(correction.stock).toMatchObject({
      receiptKg: 80,
      allocatedKg: 90,
      receiptRemainingKg: -10,
      availableKg: 0,
      requiresCheck: true,
    });

    const checkOperation = newOperation();
    const checkResponse = await checkStock(
      api,
      entry.id,
      correction.stock.stockRevision,
      20,
      checkOperation,
    );
    expect(checkResponse.status).toBe(200);
    const checked = rawStockActionResultSchema.parse(
      await checkResponse.json(),
    );
    expect(checked.record.evidence).toEqual({
      kind: "physical_check",
      remainingKg: 20,
      allocatedKgAtCheck: 90,
    });
    expect(checked.stock).toMatchObject({
      receiptRemainingKg: -10,
      availableKg: 20,
      differenceKg: 30,
      requiresCheck: false,
    });

    const laterSend = await send(api, entry.id, entry.date, 5);
    expect(laterSend.status).toBe(201);
    const afterSend = await readStock(api, entry.id);
    expect(afterSend.stock).toMatchObject({
      allocatedKg: 95,
      receiptRemainingKg: -15,
      availableKg: 15,
      differenceKg: 30,
    });

    const replay = await checkStock(
      api,
      entry.id,
      correction.stock.stockRevision,
      20,
      checkOperation,
    );
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(checked);
    expect((await readStock(api, entry.id)).stock).toMatchObject({
      allocatedKg: 95,
      availableKg: 15,
    });
    const correctionReplay = await correctWeight(
      api,
      entry.id,
      beforeCorrection.stock.stockRevision,
      { netKg: 80, grossKg: null, tareKg: null },
      correctionOperation,
    );
    expect(correctionReplay.status).toBe(200);
    expect(await correctionReplay.json()).toEqual(correction);
    expect((await readStock(api, entry.id)).stock).toMatchObject({
      allocatedKg: 95,
      availableKg: 15,
    });
    const changedPayload = await checkStock(
      api,
      entry.id,
      correction.stock.stockRevision,
      21,
      checkOperation,
    );
    expect(changedPayload.status).toBe(409);
    expect(await changedPayload.json()).toEqual({
      error: "operation_conflict",
    });

    const lookup = rawStockActionLookupSchema.parse(
      await (
        await api.request(`/api/raw-material/operations/${checkOperation.id}`)
      ).json(),
    );
    expect(lookup).toMatchObject({
      status: "committed",
      scope: "raw-material.physical-check",
      createdAt: checkOperation.createdAt,
      result: checked,
    });
    const correctionLookup = rawStockActionLookupSchema.parse(
      await (
        await api.request(
          `/api/raw-material/operations/${correctionOperation.id}`,
        )
      ).json(),
    );
    expect(correctionLookup).toMatchObject({
      status: "committed",
      scope: "raw-material.weight-correction",
      result: correction,
    });

    const wrongScope = await correctWeight(
      api,
      entry.id,
      afterSend.stock.stockRevision,
      { netKg: 79, grossKg: null, tareKg: null },
      checkOperation,
    );
    expect(wrongScope.status).toBe(409);
    expect(await wrongScope.json()).toEqual({ error: "operation_conflict" });

    const staleCheck = await checkStock(
      api,
      entry.id,
      checked.stock.stockRevision,
      30,
    );
    expect(staleCheck.status).toBe(409);
    expect(await staleCheck.json()).toEqual({
      error: "stock_revision_conflict",
    });

    const history = await api.request(`/api/raw-material/${entry.id}/history`);
    expect(await history.json()).toMatchObject({
      versions: [
        { kind: "edit", data: { netKg: 80 } },
        { kind: "create", data: { netKg: 100 } },
      ],
    });
    expect(
      (
        await api.request(`/api/raw-material/${entry.id}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(204);
    const bin = z
      .object({
        items: z.array(
          z.object({ id: z.string(), purgeAt: z.string().nullable() }),
        ),
      })
      .parse(await (await api.request("/api/recycle-bin")).json());
    expect(bin.items.find((item) => item.id === entry.id)?.purgeAt).toBeNull();
    const retained = await readStock(api, entry.id);
    expect(retained.records).toHaveLength(2);
    expect(retained.records.map(({ record }) => record.kind)).toEqual([
      "physical_check",
      "weight_correction",
    ]);
    const restored = await api.request(
      `/api/recycle-bin/raw_entry/${entry.id}/restore`,
      { method: "POST" },
    );
    expect(restored.status).toBe(200);
    expect((await readStock(api, entry.id)).records).toHaveLength(2);
  });

  test("ordinary edits and restores preserve a check but cannot replace used known measurements", async () => {
    const api = createDemoApi();
    const entry = await createEntry(api);
    expect((await send(api, entry.id, entry.date, 90)).status).toBe(201);
    let page = await readStock(api, entry.id);
    const correction = await correctWeight(
      api,
      entry.id,
      page.stock.stockRevision,
      {
        netKg: 80,
        grossKg: null,
        tareKg: null,
      },
    );
    expect(correction.status).toBe(200);
    const corrected = rawStockActionResultSchema.parse(await correction.json());
    const check = await checkStock(
      api,
      entry.id,
      corrected.stock.stockRevision,
      20,
    );
    expect(check.status).toBe(200);
    const checked = rawStockActionResultSchema.parse(await check.json());
    const correctionAfterCheck = await correctWeight(
      api,
      entry.id,
      checked.stock.stockRevision,
      { netKg: 80, grossKg: 80, tareKg: 0 },
      newOperation(),
      "Recorded gross and tare after the physical check",
    );
    expect(correctionAfterCheck.status).toBe(200);
    expect(
      rawStockActionResultSchema.parse(await correctionAfterCheck.json()).stock,
    ).toMatchObject({ availableKg: 20, latestCheck: { remainingKg: 20 } });

    const edit = await api.request(`/api/raw-material/${entry.id}`, {
      method: "PUT",
      body: JSON.stringify({
        ...receipt,
        netKg: 80,
        grossKg: 80,
        tareKg: 0,
        notes: "Checked source",
      }),
      headers: { "Content-Type": "application/json" },
    });
    expect(edit.status).toBe(200);
    page = await readStock(api, entry.id);
    expect(page.stock).toMatchObject({
      availableKg: 20,
      latestCheck: { remainingKg: 20 },
    });

    const restored = await api.request(
      `/api/raw-material/${entry.id}/versions/3/restore`,
      { method: "POST" },
    );
    expect(restored.status).toBe(200);
    page = await readStock(api, entry.id);
    expect(page.stock).toMatchObject({
      availableKg: 20,
      latestCheck: { remainingKg: 20 },
    });

    const replacingMeasurement = await api.request(
      `/api/raw-material/${entry.id}/versions/1/restore`,
      { method: "POST" },
    );
    expect(replacingMeasurement.status).toBe(409);
    expect(await replacingMeasurement.json()).toEqual({
      error: "weight_correction_required",
    });
    const changingOwner = await api.request(`/api/raw-material/${entry.id}`, {
      method: "PUT",
      body: JSON.stringify({
        ...receipt,
        netKg: 80,
        grossKg: 80,
        tareKg: 0,
        ownerId: "demo-owner",
      }),
      headers: { "Content-Type": "application/json" },
    });
    expect(changingOwner.status).toBe(409);
    expect(await changingOwner.json()).toEqual({
      error: "stock_already_moved",
    });

    expect((await send(api, entry.id, entry.date, 5)).status).toBe(201);
    expect((await readStock(api, entry.id)).stock).toMatchObject({
      availableKg: 15,
      latestCheck: { remainingKg: 20 },
    });
  });

  test("retains originally unknown availability, holds cleared used weights, and only positive checks reopen closure", async () => {
    const api = createDemoApi();
    const unknownEntry = await createEntry(api, {
      ...receipt,
      lotNo: "UNKNOWN-WEIGHT",
      netKg: null,
    });
    expect(
      (await send(api, unknownEntry.id, unknownEntry.date, 5)).status,
    ).toBe(201);
    let page = await readStock(api, unknownEntry.id);
    expect(page.stock).toMatchObject({
      availableKg: null,
      requiresCheck: false,
    });
    const unknownCorrection = await correctWeight(
      api,
      unknownEntry.id,
      page.stock.stockRevision,
      { netKg: null, grossKg: 20, tareKg: null },
    );
    expect(unknownCorrection.status).toBe(200);
    page = await readStock(api, unknownEntry.id);
    expect(page.stock).toMatchObject({
      availableKg: null,
      requiresCheck: false,
    });
    const nearlyDayOldOperation = newOperation(
      new Date(Date.now() - 23 * 60 * 60 * 1000).toISOString(),
    );
    const physicalCheck = await checkStock(
      api,
      unknownEntry.id,
      page.stock.stockRevision,
      12,
      nearlyDayOldOperation,
    );
    expect(physicalCheck.status).toBe(200);
    expect(
      await (
        await api.request(
          `/api/raw-material/operations/${nearlyDayOldOperation.id}`,
        )
      ).json(),
    ).toMatchObject({
      status: "committed",
      createdAt: nearlyDayOldOperation.createdAt,
    });
    expect(
      (await send(api, unknownEntry.id, unknownEntry.date, 5)).status,
    ).toBe(201);
    expect((await readStock(api, unknownEntry.id)).stock).toMatchObject({
      receiptKg: null,
      allocatedKg: 10,
      availableKg: 7,
    });
    const overSend = await send(api, unknownEntry.id, unknownEntry.date, 8);
    expect(overSend.status).toBe(409);
    expect(await overSend.json()).toEqual({ error: "stock_unavailable" });

    const usedEntry = await createEntry(api, {
      ...receipt,
      lotNo: "CLEARED-WEIGHT",
    });
    expect((await send(api, usedEntry.id, usedEntry.date, 90)).status).toBe(
      201,
    );
    page = await readStock(api, usedEntry.id);
    const clearWeight = await correctWeight(
      api,
      usedEntry.id,
      page.stock.stockRevision,
      { netKg: null, grossKg: null, tareKg: null },
      newOperation(),
      "Original weight was wrong",
    );
    expect(clearWeight.status).toBe(200);
    const held = rawStockActionResultSchema.parse(await clearWeight.json());
    expect(held.stock).toMatchObject({
      availableKg: 0,
      requiresCheck: true,
    });
    const heldSend = await send(api, usedEntry.id, usedEntry.date, 1);
    expect(heldSend.status).toBe(409);
    expect(await heldSend.json()).toEqual({ error: "stock_check_required" });

    const closedEntry = await createEntry(api, {
      ...receipt,
      lotNo: "CLOSED-UNKNOWN",
      netKg: null,
    });
    expect((await send(api, closedEntry.id, closedEntry.date, 5)).status).toBe(
      201,
    );
    expect(
      (await send(api, closedEntry.id, closedEntry.date, 2, true)).status,
    ).toBe(201);
    page = await readStock(api, closedEntry.id);
    const zero = await checkStock(
      api,
      closedEntry.id,
      page.stock.stockRevision,
      0,
    );
    expect(zero.status).toBe(200);
    const zeroResult = rawStockActionResultSchema.parse(await zero.json());
    expect(zeroResult.stock).toMatchObject({
      allMaterialMoved: true,
      availableKg: 0,
    });
    const positive = await checkStock(
      api,
      closedEntry.id,
      zeroResult.stock.stockRevision,
      3,
    );
    expect(positive.status).toBe(200);
    expect(
      rawStockActionResultSchema.parse(await positive.json()).stock,
    ).toMatchObject({ allMaterialMoved: false, availableKg: 3 });
    const sourceList = await api.request(
      "/api/job-work/stock?company=demo-company",
    );
    const jobWork = z
      .object({
        stock: z.array(
          z.object({ id: z.string(), availableKg: z.number().nullable() }),
        ),
      })
      .parse(await sourceList.json());
    expect(jobWork.stock).toContainEqual(
      expect.objectContaining({ id: closedEntry.id, availableKg: 3 }),
    );
  });
});
