import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  workerArrivalCreateSchema,
  workerArrivalPageSchema,
  workerArrivalRecordSchema,
  workerArrivalSaveResultSchema,
  workerArrivalUpdateSchema,
  type WorkerArrivalInput,
} from "@kataria-syntex/shared";
import {
  jobSendRecordSchema,
  type JobSend,
} from "@kataria-syntex/shared/job-work";
import { createDemoRecords } from "./content/records.ts";
import { demoJobWorkApi } from "./job-work.ts";
import { demoWorkerArrivalsApi } from "./worker-arrivals.ts";

function measurements(
  overrides: Partial<WorkerArrivalInput["measurements"]> = {},
): WorkerArrivalInput["measurements"] {
  return { grossKg: null, tareKg: null, netKg: null, ...overrides };
}

function sourceLink(
  sendId: string,
  overrides: Partial<
    WorkerArrivalInput["outputs"][number]["sourceLinks"][number]
  > = {},
): WorkerArrivalInput["outputs"][number]["sourceLinks"][number] {
  return {
    sendId,
    netKg: null,
    coneRelation: "unknown",
    cones: null,
    ...overrides,
  };
}

function output(
  overrides: Partial<WorkerArrivalInput["outputs"][number]> = {},
): WorkerArrivalInput["outputs"][number] {
  return {
    id: crypto.randomUUID(),
    matchingStatus: "matched",
    measurements: measurements(),
    recovered: false,
    qcStatus: "unchecked",
    lotNo: null,
    denier: null,
    colorId: null,
    bags: null,
    cones: null,
    sourceLinks: [sourceLink("send-a")],
    ...overrides,
  };
}

function arrival(
  outputs: WorkerArrivalInput["outputs"],
  overrides: Partial<WorkerArrivalInput> = {},
): WorkerArrivalInput {
  return workerArrivalCreateSchema.parse({
    id: crypto.randomUUID(),
    companyId: "demo-company",
    workerId: "demo-worker",
    date: "2026-11-02",
    challanNo: null,
    notes: null,
    measurements: measurements(),
    outputs,
    ...overrides,
  });
}

function send(
  id: string,
  options: {
    companyId?: string;
    workerId?: string;
    ownerId?: string;
    ownerType?: "company" | "party";
    sourceBatchId?: string;
    netKg?: number;
  } = {},
): JobSend {
  const companyId = options.companyId ?? "demo-company";
  const workerId = options.workerId ?? "demo-worker";
  const ownerType = options.ownerType ?? "company";
  const ownerId =
    options.ownerId ?? (ownerType === "company" ? companyId : "demo-owner");
  return jobSendRecordSchema.parse({
    id,
    companyId,
    number: `JW-${id}`,
    date: "2026-11-01",
    workerId,
    workerName: "Demo worker",
    workerAddress: null,
    workerGstin: null,
    companyName: "Kataria Syntex",
    companyAddress: null,
    companyGstin: null,
    companyPan: null,
    companyMobile: null,
    companyTerms: null,
    ownerId,
    ownerType,
    ownerName: ownerId,
    sourceBatchId: options.sourceBatchId ?? `batch-${id}`,
    lotNo: "LOT-1",
    denier: "150/48",
    material: "soft",
    grossKg: options.netKg ?? 100,
    lessKg: 0,
    netKg: options.netKg ?? 100,
    allMaterialMoved: false,
    bags: 0,
    cones: 100,
    capacityCones: 100,
    alertDays: 3,
    tubeTare: null,
    bagTare: null,
    manualLess: false,
    remarks: null,
    byName: "Demo user",
    createdAt: "2026-11-01T00:00:00.000Z",
    rows: [],
  });
}

function fixture(sends: JobSend[] = [send("send-a")]) {
  const data = createDemoRecords();
  const api = demoWorkerArrivalsApi(data, () => sends);
  return { data, api };
}

function operation() {
  return { id: crypto.randomUUID(), createdAt: new Date().toISOString() };
}

function operationHeaders(reference: ReturnType<typeof operation>) {
  return {
    "Content-Type": "application/json",
    "X-Operation-Id": reference.id,
    "X-Operation-Created-At": reference.createdAt,
  };
}

async function createArrival(
  api: ReturnType<typeof demoWorkerArrivalsApi>,
  input: WorkerArrivalInput,
  reference = operation(),
) {
  const response = await api.app.request("/", {
    method: "POST",
    headers: operationHeaders(reference),
    body: JSON.stringify(input),
  });
  const result =
    response.status === 201
      ? workerArrivalSaveResultSchema.parse(await response.json())
      : null;
  return { response, result, reference };
}

async function updateArrival(
  api: ReturnType<typeof demoWorkerArrivalsApi>,
  input: ReturnType<typeof workerArrivalUpdateSchema.parse>,
  reference = operation(),
) {
  const response = await api.app.request(`/${input.arrival.id}`, {
    method: "PUT",
    headers: operationHeaders(reference),
    body: JSON.stringify(input),
  });
  const result =
    response.status === 200
      ? workerArrivalSaveResultSchema.parse(await response.json())
      : null;
  return { response, result, reference };
}

describe("local demo worker arrivals", () => {
  test("the register counts only portions whose QC is unchecked", async () => {
    const { api } = fixture();
    const input = arrival([
      output({ qcStatus: "unchecked" }),
      output({ qcStatus: "good" }),
      output({ qcStatus: "failed" }),
      output({ qcStatus: "unchecked" }),
    ]);
    const saved = await createArrival(api, input);
    expect(saved.response.status).toBe(201);

    const readSummary = async () => {
      const response = await api.app.request("/?company=demo-company");
      const page = workerArrivalPageSchema.parse(await response.json());
      return page.arrivals.find((item) => item.id === input.id);
    };
    expect(await readSummary()).toMatchObject({
      portionCount: 4,
      uncheckedPortionCount: 2,
      failedPortionCount: 1,
    });

    const updated = await updateArrival(
      api,
      workerArrivalUpdateSchema.parse({
        arrival: {
          ...input,
          outputs: input.outputs.map((item) =>
            item.qcStatus === "unchecked"
              ? { ...item, qcStatus: "good" }
              : item,
          ),
        },
        expectedRevision: 1,
        reason: null,
      }),
    );
    expect(updated.response.status).toBe(200);
    expect(await readSummary()).toMatchObject({
      uncheckedPortionCount: 0,
      failedPortionCount: 1,
    });
  });

  test("unallocated recovered stock records actual measurements, preserves closure and retries without duplicate stock", async () => {
    const { api } = fixture();
    await createArrival(
      api,
      arrival([output({ measurements: measurements({ netKg: 80 }) })]),
    );
    const closed = await api.sendApp.request("/complete", {
      method: "POST",
      headers: operationHeaders(operation()),
      body: JSON.stringify({
        companyId: "demo-company",
        sendId: "send-a",
        expectedRevision: 1,
      }),
    });
    expect(closed.status).toBe(200);
    const ordinary = arrival([
      output({ measurements: measurements({ netKg: 5 }), qcStatus: "good" }),
    ]);
    const rejected = await createArrival(api, ordinary);
    expect(rejected.response.status).toBe(409);
    expect(await rejected.response.json()).toEqual({
      error: "worker_send_closed",
    });
    const recovered = {
      ...ordinary,
      outputs: ordinary.outputs.map((part) => ({ ...part, recovered: true })),
    };
    const reference = operation();
    const saved = await createArrival(api, recovered, reference);
    if (!saved.result) throw new Error("Recovery was not saved");
    expect(api.balanceForSend("send-a")?.quantities).toMatchObject({
      receivedKg: 85,
      pendingKg: 0,
      closed: true,
    });
    const first = api.balanceForSend("send-a");
    const replay = await createArrival(api, recovered, reference);
    expect(replay.result).toEqual(saved.result);
    expect(api.balanceForSend("send-a")).toEqual(first);
    expect(api.stockBatchIds()).toHaveLength(2);
    const page = workerArrivalPageSchema.parse(
      await (await api.app.request("/?company=demo-company")).json(),
    );
    expect(
      page.arrivals.find((item) => item.id === recovered.id)
        ?.pendingRecoveryPortionCount,
    ).toBe(1);
    const corrected = {
      ...recovered,
      outputs: recovered.outputs.map((part) => ({
        ...part,
        measurements: measurements({ netKg: 4 }),
      })),
    };
    const update = await updateArrival(api, {
      arrival: corrected,
      expectedRevision: 1,
      reason: "Corrected the recovery's actual weighing",
    });
    expect(update.response.status).toBe(200);
    expect(api.balanceForSend("send-a")?.quantities).toMatchObject({
      receivedKg: 84,
      closed: true,
    });
    expect(api.stockBatchIds()).toHaveLength(2);
    expect(api.evidenceForArrival(recovered.id)).toHaveLength(2);
  });
  test("unweighed failed recovery remains unweighed and failed while its missing-case allocation is pending", async () => {
    const { api } = fixture();
    await createArrival(
      api,
      arrival([output({ measurements: measurements({ netKg: 100 }) })]),
    );
    await api.sendApp.request("/complete", {
      method: "POST",
      headers: operationHeaders(operation()),
      body: JSON.stringify({
        companyId: "demo-company",
        sendId: "send-a",
        expectedRevision: 1,
      }),
    });
    const input = arrival([
      output({ recovered: true, qcStatus: "failed", cones: 10 }),
    ]);
    const saved = await createArrival(api, input);
    expect(saved.response.status).toBe(201);
    expect(saved.result?.record.arrival.outputs[0]).toMatchObject({
      recovered: true,
      qcStatus: "failed",
      measurements: { netKg: null },
      cones: 10,
    });
    expect(api.balanceForSend("send-a")?.quantities).toMatchObject({
      receivedKg: null,
      closed: true,
      varianceKg: null,
    });
  });
  test("creates matched unweighed stock once and keeps unmatched weight unknown", async () => {
    const { api } = fixture();
    const matched = output({
      measurements: measurements(),
      sourceLinks: [sourceLink("send-a")],
    });
    const unmatched = output({
      matchingStatus: "needs_matching",
      recovered: false,
      qcStatus: "failed",
      sourceLinks: [],
    });
    const input = arrival([matched, unmatched]);

    const { response, result } = await createArrival(api, input);

    expect(response.status).toBe(201);
    if (!result) throw new Error("Missing create result");
    const record = workerArrivalRecordSchema.parse(result.record);
    const matchedBatch = record.batches[matched.id];
    expect(matchedBatch).toEqual(expect.any(String));
    if (!matchedBatch)
      throw new Error("Matched portion has no batch reference");
    expect(record.batches[unmatched.id]).toBeNull();
    expect(record.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 0, hasUnknownWeight: true },
    ]);
    expect(record.arrival.outputs[0]?.measurements.netKg).toBeNull();
    expect(api.stockBatchIds()).toEqual([matchedBatch]);
    expect(api.outputStockForBatch(matchedBatch)).toMatchObject({
      outputId: matched.id,
      kg: null,
      weightSupplied: false,
    });
    expect(api.balanceForSend("send-a")).toMatchObject({
      quantities: {
        receivedKnownNetKg: 0,
        unknownReturnCount: 1,
        receivedKg: null,
      },
    });
  });

  test("partially matched portions later match and keep output and batch IDs through weighing", async () => {
    const { api } = fixture();
    const matched = output({
      measurements: measurements({ netKg: 10 }),
      recovered: false,
      qcStatus: "good",
      sourceLinks: [sourceLink("send-a", { netKg: 10 })],
    });
    const unmatched = output({
      matchingStatus: "needs_matching",
      measurements: measurements({ netKg: 10 }),
      recovered: false,
      qcStatus: "failed",
      sourceLinks: [],
    });
    const initial = arrival([matched, unmatched], {
      measurements: measurements({ grossKg: 20, tareKg: 0, netKg: 20 }),
    });
    const created = await createArrival(api, initial);
    expect(created.response.status).toBe(201);
    if (!created.result) throw new Error("Missing create result");
    const firstRecord = created.result.record;
    const firstBatch = firstRecord.batches[matched.id];
    expect(firstRecord.matchingStatus).toBe("partially_matched");
    expect(firstRecord.batches[unmatched.id]).toBeNull();

    const matchedLater = workerArrivalCreateSchema.parse({
      ...initial,
      outputs: initial.outputs.map((item) =>
        item.id === unmatched.id
          ? {
              ...item,
              matchingStatus: "matched",
              sourceLinks: [sourceLink("send-a", { netKg: 10 })],
            }
          : item,
      ),
    });
    const matchingUpdate = await updateArrival(
      api,
      workerArrivalUpdateSchema.parse({
        arrival: matchedLater,
        expectedRevision: 1,
        reason: null,
      }),
    );
    expect(matchingUpdate.response.status).toBe(200);
    if (!matchingUpdate.result) throw new Error("Missing matching result");
    const secondRecord = matchingUpdate.result.record;
    const secondBatch = secondRecord.batches[unmatched.id];
    expect(secondRecord.arrival.id).toBe(initial.id);
    expect(secondRecord.arrival.outputs.map((item) => item.id)).toEqual([
      matched.id,
      unmatched.id,
    ]);
    expect(secondRecord.batches[matched.id]).toBe(firstBatch);
    expect(secondBatch).toEqual(expect.any(String));
    expect(secondRecord.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 20, hasUnknownWeight: false },
    ]);

    const weighed = workerArrivalCreateSchema.parse({
      ...matchedLater,
      measurements: measurements({ grossKg: 22, tareKg: 0, netKg: 22 }),
      outputs: matchedLater.outputs.map((item) =>
        item.id === unmatched.id
          ? {
              ...item,
              measurements: measurements({ netKg: 12 }),
              sourceLinks: [sourceLink("send-a", { netKg: 12 })],
            }
          : item,
      ),
    });
    const weightUpdate = await updateArrival(
      api,
      workerArrivalUpdateSchema.parse({
        arrival: weighed,
        expectedRevision: 2,
        reason: "Recorded the missing output weight",
      }),
    );
    expect(weightUpdate.response.status).toBe(200);
    if (!weightUpdate.result) throw new Error("Missing weight result");
    expect(weightUpdate.result.record.batches).toEqual(secondRecord.batches);
    expect(
      weightUpdate.result.record.arrival.outputs.map((item) => item.qcStatus),
    ).toEqual(["good", "failed"]);
    expect(api.stockBatchIds()).toHaveLength(2);
    expect(api.balanceForSend("send-a")?.quantities.receivedKnownNetKg).toBe(
      22,
    );
    expect(api.evidenceForArrival(initial.id)[2]?.reason).toBe(
      "Recorded the missing output weight",
    );
  });

  test("148kg linked to same-owner sends keeps unknown source shares unknown", async () => {
    const owner = { ownerId: "demo-owner", ownerType: "party" as const };
    const { api } = fixture([
      send("send-a", { ...owner, netKg: 200 }),
      send("send-b", { ...owner, netKg: 300 }),
    ]);
    const portion = output({
      measurements: measurements({ netKg: 148 }),
      sourceLinks: [sourceLink("send-a", { netKg: 52 }), sourceLink("send-b")],
    });

    const { response, result } = await createArrival(
      api,
      arrival([portion], {
        measurements: measurements({ grossKg: 148, tareKg: 0, netKg: 148 }),
      }),
    );

    expect(response.status).toBe(201);
    if (!result) throw new Error("Missing create result");
    expect(result.record.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 52, hasUnknownWeight: false },
      { sendId: "send-b", knownNetKg: 0, hasUnknownWeight: true },
    ]);
    expect(result.record.sources).toEqual([
      {
        sendId: "send-a",
        sourceBatchId: "batch-send-a",
        ownerId: "demo-owner",
        ownerType: "party",
      },
      {
        sendId: "send-b",
        sourceBatchId: "batch-send-b",
        ownerId: "demo-owner",
        ownerType: "party",
      },
    ]);
    expect(api.stockBatchIds()).toHaveLength(1);
    expect(api.balanceForSend("send-a")?.quantities.receivedKnownNetKg).toBe(
      52,
    );
    expect(api.balanceForSend("send-b")?.quantities.receivedKg).toBeNull();
    expect(api.balanceForSend("send-a")?.coneBalance).toEqual({
      comparable: false,
      pendingCones: null,
    });
  });

  test("known and unknown return contributions update balances by delta", async () => {
    const { api } = fixture();
    const portion = output({
      measurements: measurements({ netKg: 30 }),
      sourceLinks: [sourceLink("send-a")],
    });
    const initial = arrival([portion], {
      measurements: measurements({ grossKg: 30, tareKg: 0, netKg: 30 }),
    });
    const created = await createArrival(api, initial);
    expect(created.response.status).toBe(201);
    if (!created.result) throw new Error("Missing create result");
    expect(created.result.record.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 30, hasUnknownWeight: false },
    ]);
    const originalBatch = created.result.record.batches[portion.id];

    const unknown = workerArrivalCreateSchema.parse({
      ...initial,
      measurements: measurements(),
      outputs: initial.outputs.map((item) => ({
        ...item,
        measurements: measurements(),
      })),
    });
    const toUnknown = await updateArrival(
      api,
      workerArrivalUpdateSchema.parse({
        arrival: unknown,
        expectedRevision: 1,
        reason: "Weight was not recorded on the return slip",
      }),
    );
    expect(toUnknown.response.status).toBe(200);
    if (!toUnknown.result) throw new Error("Missing unknown update result");
    expect(toUnknown.result.record.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 0, hasUnknownWeight: true },
    ]);
    expect(api.balanceForSend("send-a")).toMatchObject({
      quantities: {
        receivedKnownNetKg: 0,
        unknownReturnCount: 1,
        receivedKg: null,
      },
    });

    const weighed = workerArrivalCreateSchema.parse({
      ...unknown,
      measurements: measurements({ netKg: 20 }),
      outputs: unknown.outputs.map((item) => ({
        ...item,
        measurements: measurements({ netKg: 20 }),
      })),
    });
    const toKnown = await updateArrival(
      api,
      workerArrivalUpdateSchema.parse({
        arrival: weighed,
        expectedRevision: 2,
        reason: null,
      }),
    );
    expect(toKnown.response.status).toBe(200);
    if (!toKnown.result) throw new Error("Missing known update result");
    expect(toKnown.result.record.contributions).toEqual([
      { sendId: "send-a", knownNetKg: 20, hasUnknownWeight: false },
    ]);
    expect(toKnown.result.record.batches[portion.id]).toBe(originalBatch);
    expect(api.balanceForSend("send-a")).toMatchObject({
      quantities: {
        receivedKnownNetKg: 20,
        unknownReturnCount: 0,
        receivedKg: 20,
      },
    });
    expect(api.evidenceForArrival(initial.id)[1]?.reason).toBe(
      "Weight was not recorded on the return slip",
    );
  });

  test("operation retries return original proof after later edits and reject changed requests", async () => {
    const { api } = fixture();
    const portion = output({
      measurements: measurements({ netKg: 10 }),
      sourceLinks: [sourceLink("send-a", { netKg: 10 })],
    });
    const input = arrival([portion], {
      measurements: measurements({ grossKg: 10, tareKg: 0, netKg: 10 }),
    });
    const createOperation = operation();
    const created = await createArrival(api, input, createOperation);
    expect(created.response.status).toBe(201);
    if (!created.result) throw new Error("Missing create result");

    const edited = workerArrivalCreateSchema.parse({
      ...input,
      notes: "Later edit",
    });
    const update = await updateArrival(
      api,
      workerArrivalUpdateSchema.parse({
        arrival: edited,
        expectedRevision: 1,
        reason: null,
      }),
    );
    expect(update.response.status).toBe(200);

    const replay = await createArrival(api, input, createOperation);
    expect(replay.response.status).toBe(201);
    expect(replay.result).toEqual(created.result);
    expect(replay.result?.record.revision).toBe(1);
    const current = await api.app.request(`/${input.id}?company=demo-company`);
    const currentBody = (await current.json()) as { record: unknown };
    expect(workerArrivalRecordSchema.parse(currentBody.record).revision).toBe(
      2,
    );

    const changedPayload = await createArrival(
      api,
      workerArrivalCreateSchema.parse({ ...input, notes: "Changed request" }),
      createOperation,
    );
    expect(changedPayload.response.status).toBe(409);
    expect(await changedPayload.response.json()).toEqual({
      error: "operation_conflict",
    });

    const changedTimestamp = await createArrival(api, input, {
      ...createOperation,
      createdAt: new Date(
        Date.parse(createOperation.createdAt) + 1,
      ).toISOString(),
    });
    expect(changedTimestamp.response.status).toBe(409);

    const lookup = await api.app.request(`/operations/${createOperation.id}`);
    expect(await lookup.json()).toEqual({
      status: "committed",
      scope: "worker.arrival.create",
      createdAt: createOperation.createdAt,
      result: created.result,
    });
  });

  test("rejects stale revisions without changing the saved arrival", async () => {
    const { api } = fixture();
    const initial = arrival([
      output({
        measurements: measurements({ netKg: 10 }),
        sourceLinks: [sourceLink("send-a", { netKg: 10 })],
      }),
    ]);
    const created = await createArrival(api, initial);
    expect(created.response.status).toBe(201);

    const currentInput = workerArrivalCreateSchema.parse({
      ...initial,
      notes: "Revision two",
    });
    const updated = await updateArrival(
      api,
      workerArrivalUpdateSchema.parse({
        arrival: currentInput,
        expectedRevision: 1,
        reason: null,
      }),
    );
    expect(updated.response.status).toBe(200);

    const stale = await updateArrival(
      api,
      workerArrivalUpdateSchema.parse({
        arrival: workerArrivalCreateSchema.parse({
          ...initial,
          notes: "Stale",
        }),
        expectedRevision: 1,
        reason: null,
      }),
    );
    expect(stale.response.status).toBe(409);
    expect(await stale.response.json()).toEqual({ error: "job_work_conflict" });
    const read = await api.app.request(`/${initial.id}?company=demo-company`);
    const record = workerArrivalRecordSchema.parse(
      ((await read.json()) as { record: unknown }).record,
    );
    expect(record).toMatchObject({
      revision: 2,
      arrival: { notes: "Revision two" },
    });
  });

  test("guards actual send company, worker, and owner identities atomically", async () => {
    const foreignCompany = fixture([
      send("send-a", { companyId: "demo-company-2" }),
    ]);
    const invalidCompany = arrival([
      output({ sourceLinks: [sourceLink("send-a")] }),
    ]);
    const rejectedCompany = await createArrival(
      foreignCompany.api,
      invalidCompany,
    );
    expect(rejectedCompany.response.status).toBe(400);
    expect(foreignCompany.api.stockBatchIds()).toEqual([]);

    const foreignWorker = send("send-a", { workerId: "another-worker" });
    const first = fixture([foreignWorker]);
    const invalidWorker = arrival([
      output({ sourceLinks: [sourceLink("send-a")] }),
    ]);
    const rejectedWorker = await createArrival(first.api, invalidWorker);
    expect(rejectedWorker.response.status).toBe(400);
    expect(first.api.stockBatchIds()).toEqual([]);
    expect(first.api.evidenceForArrival(invalidWorker.id)).toEqual([]);

    const mixedOwners = fixture([
      send("send-a", { ownerId: "demo-owner", ownerType: "party" }),
      send("send-b", { ownerId: "another-owner", ownerType: "party" }),
    ]);
    const invalidOwners = arrival([
      output({
        measurements: measurements({ netKg: 10 }),
        sourceLinks: [
          sourceLink("send-a", { netKg: 5 }),
          sourceLink("send-b", { netKg: 5 }),
        ],
      }),
    ]);
    const rejectedOwners = await createArrival(mixedOwners.api, invalidOwners);
    expect(rejectedOwners.response.status).toBe(400);
    expect(mixedOwners.api.stockBatchIds()).toEqual([]);
    expect(
      mixedOwners.api.balanceForSend("send-a")?.quantities.receivedKnownNetKg,
    ).toBe(0);

    const payloadWithOwnerOverride = {
      ...invalidOwners,
      outputs: invalidOwners.outputs.map((item) => ({
        ...item,
        ownerId: "forged-owner",
      })),
    };
    expect(
      workerArrivalCreateSchema.safeParse(payloadWithOwnerOverride).success,
    ).toBe(false);
  });

  test("requires operation headers and enforces the operation age window", async () => {
    const { api } = fixture();
    const input = arrival([
      output({ matchingStatus: "needs_matching", sourceLinks: [] }),
    ]);
    const missingHeaders = await api.app.request("/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    expect(missingHeaders.status).toBe(400);
    expect(await missingHeaders.json()).toEqual({ error: "operation_invalid" });

    const expired = await createArrival(api, input, {
      id: crypto.randomUUID(),
      createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    });
    expect(expired.response.status).toBe(409);
    expect(await expired.response.json()).toEqual({
      error: "operation_expired",
    });
    const unknown = await api.app.request(`/operations/${crypto.randomUUID()}`);
    expect(await unknown.json()).toEqual({ status: "unknown" });
  });

  test("lists 50 arrivals with a stable date-and-ID cursor", async () => {
    const { api } = fixture([]);
    for (let index = 0; index < 51; index++) {
      const input = arrival([
        output({ matchingStatus: "needs_matching", sourceLinks: [] }),
      ]);
      const response = await createArrival(api, input);
      expect(response.response.status).toBe(201);
    }

    const first = await api.app.request("/?company=demo-company");
    expect(first.status).toBe(200);
    const page = await first.json();
    const parsed = workerArrivalPageSchema.parse(page);
    expect(parsed.arrivals).toHaveLength(50);
    expect(parsed.nextCursor).not.toBeNull();
    const cursor = parsed.nextCursor;
    if (!cursor) throw new Error("Missing page cursor");
    const second = await api.app.request(
      `/?company=demo-company&beforeDate=${cursor.date}&beforeId=${cursor.id}`,
    );
    const lastPage = await second.json();
    expect(workerArrivalPageSchema.parse(lastPage).arrivals).toHaveLength(1);
  });

  test("mounts the arrival router without rewriting issued sends", async () => {
    const data = createDemoRecords();
    const jobWork = demoJobWorkApi(data);
    const sendsSchema = z.object({ sends: z.array(jobSendRecordSchema) });
    const before = sendsSchema.parse(
      await (await jobWork.app.request("/sends?company=demo-company")).json(),
    ).sends;
    const input = arrival([
      output({ matchingStatus: "needs_matching", sourceLinks: [] }),
    ]);
    const response = await jobWork.app.request("/arrivals", {
      method: "POST",
      headers: operationHeaders(operation()),
      body: JSON.stringify(input),
    });
    expect(response.status).toBe(201);
    const page = await jobWork.app.request("/arrivals?company=demo-company");
    expect(
      workerArrivalPageSchema.parse(await page.json()).arrivals,
    ).toHaveLength(1);
    const after = sendsSchema.parse(
      await (await jobWork.app.request("/sends?company=demo-company")).json(),
    ).sends;
    expect(after).toEqual(before);
  });

  test("searches across fields, sorts by worker A-Z, tracks total vs totalMatching, and pages backward", async () => {
    const { api, data } = fixture([]);
    const baseParty = data.masters.find((m) => m.kind === "party");
    if (!baseParty || baseParty.kind !== "party")
      throw new Error("Missing party fixture");
    const secondWorker = {
      ...baseParty,
      id: "demo-worker-alpha",
      name: "Alpha Dyeing",
    };
    data.masters.push(secondWorker);
    data.parties.push(secondWorker);
    const createdIds: string[] = [];
    for (let i = 0; i < 55; i++) {
      const id = crypto.randomUUID();
      createdIds.push(id);
      const res = await api.app.request("/", {
        method: "POST",
        headers: operationHeaders(operation()),
        body: JSON.stringify({
          id,
          companyId: "demo-company",
          workerId: i === 0 ? "demo-worker-alpha" : "demo-worker",
          date: `2026-10-${String((i % 28) + 1).padStart(2, "0")}`,
          challanNo: i === 0 ? "CH-ALPHA" : `CH-${String(i).padStart(2, "0")}`,
          notes: i === 0 ? "Special batch" : null,
          measurements: measurements(),
          outputs: [
            output({
              matchingStatus: "needs_matching",
              sourceLinks: [],
            }),
          ],
        }),
      });
      expect(res.status).toBe(201);
    }

    const filtered = workerArrivalPageSchema.parse(
      await (
        await api.app.request(
          "/?company=demo-company&sort=worker&direction=asc&q=alpha%20needs%20matching",
        )
      ).json(),
    );
    expect(filtered.total).toBe(55);
    expect(filtered.totalMatching).toBe(1);
    expect(filtered.arrivals[0]?.workerName).toBe("Alpha Dyeing");

    const page1 = workerArrivalPageSchema.parse(
      await (
        await api.app.request(
          "/?company=demo-company&sort=worker&direction=asc",
        )
      ).json(),
    );
    expect(page1.arrivals[0]?.workerId).toBe("demo-worker-alpha");
    expect(page1.prevCursor).toBeNull();
    expect(page1.nextCursor).not.toBeNull();
    const cursor = page1.nextCursor;
    if (!cursor) throw new Error("Missing worker cursor");

    const page2 = workerArrivalPageSchema.parse(
      await (
        await api.app.request(
          `/?company=demo-company&sort=worker&direction=asc&beforeDate=${cursor.date}&beforeId=${cursor.id}&beforeWorker=${encodeURIComponent(cursor.worker ?? "")}`,
        )
      ).json(),
    );
    expect(page2.arrivals).toHaveLength(5);
    expect(page2.prevCursor).not.toBeNull();
    const prev = page2.prevCursor;
    if (!prev) throw new Error("Missing prevCursor");

    const back = workerArrivalPageSchema.parse(
      await (
        await api.app.request(
          `/?company=demo-company&sort=worker&direction=asc&beforeDate=${prev.date}&beforeId=${prev.id}&beforeWorker=${encodeURIComponent(prev.worker ?? "")}&edge=prev`,
        )
      ).json(),
    );
    expect(back.arrivals.map((a) => a.id)).toEqual(
      page1.arrivals.map((a) => a.id),
    );
    expect(back.prevCursor).toBeNull();
  });
});
