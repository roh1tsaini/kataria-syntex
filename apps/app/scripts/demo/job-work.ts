import { Hono } from "hono";
import {
  jobSendSchema,
  jobReceiptSchema,
  roundJobKg,
  type JobSend,
  type JobVersion,
} from "@kataria-syntex/shared/job-work";
import { IN_HOUSE_PARTY_ID } from "@kataria-syntex/shared/masters";
import type { RawSnapshot } from "@kataria-syntex/shared";
import {
  jobConeBatches,
  splitJobWeight,
  receiptAllocation,
  JobWorkError,
} from "../../src/server/modules/job-work-calculations.ts";
import type { createDemoRecords } from "./content/records.ts";

/** In-memory sample API only. Real transactions are verified separately with the TiDB driver. */
export function demoJobWorkApi(data: ReturnType<typeof createDemoRecords>) {
  const app = new Hono();
  const sends: JobSend[] = [];
  const versions = new Map<string, JobVersion[]>();
  const allocations = new Map<string, number>();
  const requests = new Map<string, string>();
  const receiptRequests = new Map<string, string>();
  const companyNumbers = new Map<string, number>();
  const colorName = (id: string | null) => {
    const color = data.masters.find(
      (row) => row.kind === "color" && row.id === id,
    );
    return color?.kind === "color"
      ? `${color.name}${color.code ? `-${color.code}` : ""}`
      : null;
  };
  const addVersion = (send: JobSend, kind: "create" | "edit") => {
    const current = versions.get(send.id) ?? [];
    current.unshift({
      version: current.length + 1,
      kind,
      byName: data.user.name,
      at: new Date().toISOString(),
      data: structuredClone(send),
    });
    versions.set(send.id, current);
  };
  const issue = (input: ReturnType<typeof jobSendSchema.parse>) => {
    const previous = sends.find((send) => send.id === input.id);
    if (previous) {
      if (requests.get(input.id) !== JSON.stringify(input))
        throw new JobWorkError("job_work_conflict");
      return previous;
    }
    const entry = data.entries.find(
      (row) =>
        row.id === input.sourceBatchId &&
        row.companyId === input.companyId &&
        !row.deletedAt,
    );
    const company = data.masters.find(
      (row) => row.kind === "company" && row.id === input.companyId,
    );
    const worker = data.masters.find(
      (row) => row.kind === "party" && row.id === input.workerId,
    );
    if (
      !entry ||
      company?.kind !== "company" ||
      worker?.kind !== "party" ||
      worker.id === IN_HOUSE_PARTY_ID ||
      input.date < entry.date
    )
      throw new JobWorkError("invalid_job_work");
    const tare = (id: string | null, type: "tube" | "bag") => {
      if (!id) return null;
      const value = data.masters.find((row) => row.id === id);
      if (
        value?.kind !== "tare_item" ||
        !value.active ||
        !value.grams ||
        value.type !== type
      )
        throw new JobWorkError("invalid_job_work");
      return { name: value.name, grams: value.grams };
    };
    const tubeTare = tare(input.tubeTareId, "tube");
    const bagTare = tare(input.bagTareId, "bag");
    const lessKg = roundJobKg(
      input.manualLessKg ??
        ((input.cones ?? 0) * (tubeTare?.grams ?? 0) +
          input.bags * (bagTare?.grams ?? 0)) /
          1000,
    );
    const netKg = roundJobKg(input.grossKg - lessKg);
    if (
      netKg <= 0 ||
      (input.manualLessKg === null &&
        ((input.cones !== null && !tubeTare) || (input.bags > 0 && !bagTare)))
    )
      throw new JobWorkError("invalid_job_work");
    if (netKg > entry.netKg - (allocations.get(entry.id) ?? 0))
      throw new JobWorkError("stock_unavailable");
    const counts = jobConeBatches(
      input.cones,
      worker.jobWorker?.capacityCones ?? null,
    );
    if (
      (input.colorIds.length !== 1 &&
        input.colorIds.length !== counts.length) ||
      input.colorIds.some((id) => id !== null && !colorName(id)) ||
      (input.material === "soft" && input.colorIds.some((id) => id === null))
    )
      throw new JobWorkError("invalid_job_work");
    const weights = splitJobWeight(
      netKg,
      counts.map((count) => count ?? 1),
    );
    const serial = companyNumbers.get(company.id) ?? 1;
    const now = new Date().toISOString();
    const send: JobSend = {
      id: input.id,
      companyId: company.id,
      number: `JW1-${serial}`,
      date: input.date,
      workerId: worker.id,
      workerName: worker.name,
      workerAddress: worker.address,
      workerGstin: worker.gstin,
      companyName: company.name,
      companyAddress: company.address,
      companyGstin: company.gstin,
      companyPan: company.pan,
      companyMobile: company.mobile,
      companyTerms: company.terms,
      ownerId: entry.ownerId,
      ownerType: entry.ownerType,
      ownerName: entry.ownerName,
      sourceBatchId: entry.id,
      lotNo: entry.lotNo,
      denier: entry.denier,
      material: input.material,
      grossKg: roundJobKg(input.grossKg),
      lessKg,
      netKg,
      cones: input.cones,
      bags: input.bags,
      capacityCones: worker.jobWorker?.capacityCones ?? null,
      alertDays: worker.jobWorker?.alertDays ?? null,
      kgBasis: worker.jobWorker?.kgBasis ?? "unknown",
      tubeTare,
      bagTare,
      manualLess: input.manualLessKg !== null,
      remarks: input.remarks,
      byName: data.user.name,
      createdAt: now,
      rows: counts.map((cones, index) => {
        const id = crypto.randomUUID();
        const colorId =
          input.colorIds.length === 1
            ? (input.colorIds[0] ?? null)
            : (input.colorIds[index] ?? null);
        return {
          id,
          batchId: id,
          colorId,
          colorName: colorName(colorId),
          cones,
          kg: weights[index] ?? 0,
          bags:
            Math.round((input.bags * (index + 1)) / counts.length) -
            Math.round((input.bags * index) / counts.length),
          receivedCones: 0,
          coveredKg: 0,
        };
      }),
      receipts: [],
    };
    allocations.set(
      entry.id,
      roundJobKg((allocations.get(entry.id) ?? 0) + netKg),
    );
    companyNumbers.set(company.id, serial + 1);
    sends.push(send);
    requests.set(input.id, JSON.stringify(input));
    addVersion(send, "create");
    return send;
  };
  const source = data.entries.find((row) => row.id === "demo-entry-5");
  if (source)
    issue(
      jobSendSchema.parse({
        id: crypto.randomUUID(),
        companyId: source.companyId,
        sourceBatchId: source.id,
        date: source.date,
        workerId: "demo-worker",
        material: "soft",
        grossKg: 164,
        manualLessKg: 4,
        cones: 160,
        bags: 2,
        tubeTareId: "demo-tube",
        bagTareId: null,
        colorIds: ["demo-color"],
        remarks: "Sample send-out",
      }),
    );

  app.onError((error, c) =>
    c.json(
      {
        error: error instanceof JobWorkError ? error.code : "invalid_job_work",
      },
      400,
    ),
  );
  app.get("/", (c) => {
    const company = c.req.query("company");
    if (!company) return c.json({ error: "invalid_request" }, 400);
    return c.json({
      sends: sends.filter((send) => send.companyId === company),
      stock: data.entries
        .filter(
          (entry) =>
            entry.companyId === company &&
            !entry.deletedAt &&
            entry.netKg - (allocations.get(entry.id) ?? 0) > 0,
        )
        .map((entry) => ({
          id: entry.id,
          date: entry.date,
          lotNo: entry.lotNo,
          denier: entry.denier,
          ownerId: entry.ownerId,
          ownerType: entry.ownerType,
          ownerName: entry.ownerName,
          availableKg: roundJobKg(
            entry.netKg - (allocations.get(entry.id) ?? 0),
          ),
        })),
    });
  });
  app.post("/send", async (c) => {
    const parsed = jobSendSchema.safeParse(await c.req.json<unknown>());
    if (!parsed.success) return c.json({ error: "invalid_job_work" }, 400);
    return c.json({ send: issue(parsed.data) }, 201);
  });
  app.post("/receive", async (c) => {
    const parsed = jobReceiptSchema.safeParse(await c.req.json<unknown>());
    if (!parsed.success) return c.json({ error: "invalid_job_work" }, 400);
    const input = parsed.data;
    const live = sends.find(
      (row) => row.id === input.sendId && row.companyId === input.companyId,
    );
    if (!live) throw new JobWorkError("not_found");
    if (receiptRequests.has(input.id)) {
      if (receiptRequests.get(input.id) !== JSON.stringify(input))
        throw new JobWorkError("job_work_conflict");
      return c.json({ send: live });
    }
    if (input.date < live.date) throw new JobWorkError("invalid_job_work");
    const send = structuredClone(live);
    const now = new Date().toISOString();
    const receipt: JobSend["receipts"][number] = {
      id: input.id,
      date: input.date,
      challanNo: input.challanNo,
      byName: data.user.name,
      createdAt: now,
      rows: [],
    };
    for (const inputRow of input.rows) {
      const row = send.rows.find((row) => row.id === inputRow.sendRowId);
      if (!row || (inputRow.colorId !== null && !colorName(inputRow.colorId)))
        throw new JobWorkError("invalid_job_work");
      const result = receiptAllocation(send, row, inputRow);
      row.coveredKg = roundJobKg(row.coveredKg + result.coveredKg);
      row.receivedCones += result.cones ?? 0;
      receipt.rows.push({
        ...result,
        sendRowId: row.id,
        batchId: crypto.randomUUID(),
        colorId: inputRow.colorId,
        colorName: colorName(inputRow.colorId),
        lotNo: inputRow.lotNo,
        colorChanged: inputRow.colorId !== row.colorId,
      });
    }
    send.receipts.push(receipt);
    Object.assign(live, send);
    receiptRequests.set(input.id, JSON.stringify(input));
    addVersion(live, "edit");
    return c.json({ send: live }, 201);
  });
  app.get("/:id/history", (c) => {
    const send = sends.find(
      (row) =>
        row.id === c.req.param("id") &&
        row.companyId === c.req.query("company"),
    );
    return send
      ? c.json({ versions: versions.get(send.id) ?? [] })
      : c.json({ error: "not_found" }, 404);
  });
  return {
    app,
    canAmend: (id: string, input: RawSnapshot) => {
      const allocated = allocations.get(id) ?? 0;
      const entry = data.entries.find((row) => row.id === id);
      return (
        allocated === 0 ||
        (!!entry &&
          input.netKg >= allocated &&
          input.ownerId === entry.ownerId &&
          input.denier === entry.denier)
      );
    },
  };
}
