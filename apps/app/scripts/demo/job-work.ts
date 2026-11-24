import { Hono } from "hono";
import {
  jobSendSchema,
  jobSendRecordSchema,
  jobSendRequestHash,
  jobSendCreateQuerySchema,
  JOB_SEND_CREATE_SCOPE,
  roundJobKg,
  type JobSource,
  type JobSend,
  type JobVersion,
} from "@kataria-syntex/shared/job-work";
import { IN_HOUSE_PARTY_ID } from "@kataria-syntex/shared/masters";
import {
  rawStockEvidenceRecordSchema,
  replacesKnownRawMeasurements,
  resolveRawStockSummary,
  sharedChallanUrl,
  type RawSnapshot,
  type RawStockActionResult,
  type RawStockEvidencePage,
  type RawStockEvidenceRecord,
  type RawStockPhysicalCheckInput,
  type RawStockSummary,
  type RawStockWeightCorrectionInput,
} from "@kataria-syntex/shared";
import {
  jobConeBatches,
  JobWorkError,
} from "../../src/server/modules/job-work-calculations.ts";
import type { createDemoRecords } from "./content/records.ts";
import { demoWorkerArrivalsApi } from "./worker-arrivals.ts";

/** In-memory sample API only. Real transactions are verified separately with the TiDB driver. */
export function demoJobWorkApi(data: ReturnType<typeof createDemoRecords>) {
  const app = new Hono();
  const sends: JobSend[] = [];
  const versions = new Map<string, JobVersion[]>();
  const allocations = new Map<string, number>();
  const closedSources = new Set<string>();
  const stockRevisions = new Map(data.entries.map((entry) => [entry.id, 1]));
  const quantityReviewRequired = new Set<string>();
  const stockEvidence = new Map<string, RawStockEvidenceRecord[]>(
    data.entries.map((entry) => [entry.id, []]),
  );
  const requests = new Map<string, string>();
  const companyNumbers = new Map<string, number>();
  const colorName = (id: string | null) => {
    const color = data.masters.find(
      (row) => row.kind === "color" && row.id === id,
    );
    return color?.kind === "color"
      ? `${color.name}${color.code ? `-${color.code}` : ""}`
      : null;
  };
  const entryById = (id: string) => data.entries.find((row) => row.id === id);
  const latestCheck = (id: string) =>
    [...(stockEvidence.get(id) ?? [])]
      .reverse()
      .find((record) => record.kind === "physical_check");
  const stockSummary = (id: string): RawStockSummary => {
    const entry = entryById(id);
    const stockRevision = stockRevisions.get(id);
    if (!entry || stockRevision === undefined)
      throw new JobWorkError("not_found");
    const check = latestCheck(id);
    const latestCheckSnapshot =
      check?.evidence.kind === "physical_check"
        ? {
            id: check.id,
            remainingKg: check.evidence.remainingKg,
            allocatedKgAtCheck: check.evidence.allocatedKgAtCheck,
            stockRevision: check.stockRevision,
            userId: check.userId,
            at: check.at,
          }
        : null;
    return resolveRawStockSummary({
      stockRevision,
      receiptKg: entry.netKg,
      allocatedKg: allocations.get(id) ?? 0,
      allMaterialMoved: closedSources.has(id),
      quantityReviewRequired: quantityReviewRequired.has(id),
      latestCheck: latestCheckSnapshot,
    });
  };
  const advanceStockRevision = (id: string): number => {
    const revision = stockRevisions.get(id);
    if (
      revision === undefined ||
      !Number.isSafeInteger(revision) ||
      revision >= Number.MAX_SAFE_INTEGER
    )
      throw new JobWorkError("invalid_job_work");
    const nextRevision = revision + 1;
    stockRevisions.set(id, nextRevision);
    return nextRevision;
  };
  const appendStockEvidence = (record: RawStockEvidenceRecord) => {
    const records = stockEvidence.get(record.batchId);
    if (!records) throw new JobWorkError("not_found");
    records.push(record);
  };
  const evidencePage = (
    id: string,
    beforeRevision?: number,
  ): RawStockEvidencePage => {
    const records = [...(stockEvidence.get(id) ?? [])]
      .filter(
        (record) =>
          beforeRevision === undefined || record.stockRevision < beforeRevision,
      )
      .sort((a, b) => b.stockRevision - a.stockRevision);
    const page = records.slice(0, 51);
    const visible = page.slice(0, 50).map((record) => ({
      record,
      byName: record.userId === data.user.id ? data.user.name : null,
    }));
    const entry = entryById(id);
    if (!entry) throw new JobWorkError("not_found");
    return {
      stock: stockSummary(id),
      measurements: {
        netKg: entry.netKg,
        grossKg: entry.grossKg,
        tareKg: entry.tareKg,
      },
      records: visible,
      nextRevision:
        page.length > 50
          ? (visible.at(-1)?.record.stockRevision ?? null)
          : null,
    };
  };
  const applyPhysicalCheck = (
    id: string,
    input: RawStockPhysicalCheckInput,
  ): RawStockActionResult | null => {
    const before = stockSummary(id);
    if (before.stockRevision !== input.expectedRevision) return null;
    const stockRevision = advanceStockRevision(id);
    const at = new Date().toISOString();
    const record = rawStockEvidenceRecordSchema.parse({
      id: crypto.randomUUID(),
      batchId: id,
      kind: "physical_check",
      stockRevision,
      userId: data.user.id,
      at,
      evidence: {
        kind: "physical_check",
        remainingKg: input.remainingKg,
        allocatedKgAtCheck: before.allocatedKg,
      },
    });
    appendStockEvidence(record);
    quantityReviewRequired.delete(id);
    if (input.remainingKg > 0) closedSources.delete(id);
    return {
      entryId: id,
      stock: stockSummary(id),
      record,
    };
  };
  const applyWeightCorrection = (
    id: string,
    input: RawStockWeightCorrectionInput,
  ): RawStockActionResult | null => {
    const entry = entryById(id);
    if (!entry) throw new JobWorkError("not_found");
    const beforeStock = stockSummary(id);
    if (beforeStock.stockRevision !== input.expectedRevision) return null;
    const before = {
      netKg: entry.netKg,
      grossKg: entry.grossKg,
      tareKg: entry.tareKg,
    };
    const after = {
      netKg: input.netKg,
      grossKg: input.grossKg,
      tareKg: input.tareKg,
    };
    if (
      before.netKg === after.netKg &&
      before.grossKg === after.grossKg &&
      before.tareKg === after.tareKg
    )
      return null;
    const hasValidCheck =
      beforeStock.latestCheck !== null && !beforeStock.requiresCheck;
    const erasedUsedWeight =
      beforeStock.allocatedKg > 0 &&
      before.netKg !== null &&
      after.netKg === null;
    const requiresReview = hasValidCheck
      ? false
      : after.netKg !== null
        ? false
        : erasedUsedWeight || quantityReviewRequired.has(id);
    const stockRevision = advanceStockRevision(id);
    const at = new Date().toISOString();
    const record = rawStockEvidenceRecordSchema.parse({
      id: crypto.randomUUID(),
      batchId: id,
      kind: "weight_correction",
      stockRevision,
      userId: data.user.id,
      at,
      evidence: {
        kind: "weight_correction",
        before,
        after,
        reason: input.reason,
      },
    });
    appendStockEvidence(record);
    Object.assign(entry, after);
    if (requiresReview) quantityReviewRequired.add(id);
    else quantityReviewRequired.delete(id);
    return {
      entryId: id,
      stock: stockSummary(id),
      record,
    };
  };
  const ordinaryEditError = (
    id: string,
    input: RawSnapshot,
  ): "stock_already_moved" | "weight_correction_required" | null => {
    const entry = entryById(id);
    if (!entry) return "stock_already_moved";
    const used =
      (allocations.get(id) ?? 0) > 0 ||
      latestCheck(id) !== undefined ||
      closedSources.has(id);
    if (!used) return null;
    if (input.ownerId !== entry.ownerId || input.denier !== entry.denier)
      return "stock_already_moved";
    return replacesKnownRawMeasurements(entry, input)
      ? "weight_correction_required"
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
    const stock = stockSummary(entry.id);
    if (stock.requiresCheck) throw new DemoStockError("stock_check_required");
    if (stock.allMaterialMoved) throw new JobWorkError("stock_unavailable");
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
    if (stock.availableKg !== null && input.allMaterialMoved)
      throw new JobWorkError("invalid_job_work");
    if (stock.availableKg !== null && netKg > stock.availableKg)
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
      allMaterialMoved: input.allMaterialMoved,
      cones: input.cones,
      bags: input.bags,
      capacityCones: worker.jobWorker?.capacityCones ?? null,
      alertDays: worker.jobWorker?.alertDays ?? null,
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
          colorId,
          colorName: colorName(colorId),
          cones,
        };
      }),
    };
    allocations.set(
      entry.id,
      roundJobKg((allocations.get(entry.id) ?? 0) + netKg),
    );
    if (input.allMaterialMoved && stock.availableKg === null)
      closedSources.add(entry.id);
    advanceStockRevision(entry.id);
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
  const workerArrivalsApi = demoWorkerArrivalsApi(data, () => sends);
  app.route("/arrivals", workerArrivalsApi.app);
  app.route("/", workerArrivalsApi.sendApp);

  app.onError((error, c) => {
    if (error instanceof DemoStockError)
      return c.json({ error: error.code }, 409);
    const code =
      error instanceof JobWorkError ? error.code : "invalid_job_work";
    const status =
      code === "not_found"
        ? 404
        : code === "stock_unavailable" || code === "job_work_conflict"
          ? 409
          : 400;
    return c.json({ error: code }, status);
  });
  app.get("/", (c) => {
    const company = c.req.query("company");
    if (!company) return c.json({ error: "invalid_request" }, 400);
    const stock: JobSource[] = data.entries
      .filter(
        (entry) =>
          entry.companyId === company &&
          !entry.deletedAt &&
          !closedSources.has(entry.id),
      )
      .map((entry) => {
        const stock = stockSummary(entry.id);
        return {
          id: entry.id,
          receiptId: entry.id,
          date: entry.date,
          lotNo: entry.lotNo,
          denier: entry.denier,
          ownerId: entry.ownerId,
          ownerType: entry.ownerType,
          ownerName: entry.ownerName,
          availableKg: stock.availableKg,
          bags: entry.bags,
          cones: entry.cones,
        };
      })
      .filter((entry) => entry.availableKg === null || entry.availableKg > 0)
      .sort((a, b) => b.date.localeCompare(a.date));
    return c.json({
      sends: sends
        .filter((send) => send.companyId === company)
        .map((send) => jobSendRecordSchema.parse(send)),
      stock,
    });
  });
  app.post("/send", async (c) => {
    const parsed = jobSendSchema.safeParse(await c.req.json<unknown>());
    if (!parsed.success) return c.json({ error: "invalid_job_work" }, 400);
    return c.json(
      {
        status: "committed" as const,
        scope: JOB_SEND_CREATE_SCOPE,
        companyId: parsed.data.companyId,
        userId: data.user.id,
        send: jobSendRecordSchema.parse(issue(parsed.data)),
        requestHash: await jobSendRequestHash(parsed.data),
      },
      201,
    );
  });
  app.get("/send/:id/create", async (c) => {
    const id = c.req.param("id");
    const query = jobSendCreateQuerySchema.safeParse(c.req.query());
    if (
      !query.success ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
    )
      return c.json({ error: "invalid_request" }, 400);
    const send = sends.find(
      (row) => row.id === id && row.companyId === query.data.company,
    );
    const request = requests.get(id);
    if (!send || !request) return c.json({ status: "unknown" as const });
    const hash = await jobSendRequestHash(
      jobSendSchema.parse(JSON.parse(request)),
    );
    if (hash !== query.data.hash)
      return c.json({ status: "conflict" as const });
    return c.json({
      status: "committed" as const,
      scope: JOB_SEND_CREATE_SCOPE,
      companyId: send.companyId,
      userId: data.user.id,
      requestHash: hash,
      send,
    });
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
  // One live sample link per send: reused until it is turned off.
  const shareLinks = new Map<string, string>();
  const newShareCode = () =>
    Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString(
      "base64url",
    );
  app.post("/sends/:id/share-link", (c) => {
    const send = sends.find((row) => row.id === c.req.param("id"));
    if (!send) return c.json({ error: "not_found" }, 404);
    const code = shareLinks.get(send.id) ?? newShareCode();
    shareLinks.set(send.id, code);
    return c.json({ url: sharedChallanUrl(code) });
  });
  app.delete("/sends/:id/share-link", (c) => {
    shareLinks.delete(c.req.param("id"));
    return c.json({ ok: true } as const);
  });
  return {
    app,
    listSends: (companyId: string) =>
      structuredClone(sends.filter((send) => send.companyId === companyId)),
    listArrivals: workerArrivalsApi.listArrivals,
    advanceStockRevision,
    applyPhysicalCheck,
    applyWeightCorrection,
    evidencePage,
    hasEvidence: (id: string) => (stockEvidence.get(id)?.length ?? 0) > 0,
    ordinaryEditError,
    registerEntry: (id: string) => {
      stockRevisions.set(id, 1);
      allocations.set(id, 0);
      stockEvidence.set(id, []);
    },
    stockForCompany: (companyId: string) =>
      Object.fromEntries(
        data.entries
          .filter((entry) => entry.companyId === companyId && !entry.deletedAt)
          .map((entry) => [entry.id, stockSummary(entry.id)]),
      ),
    stockSummary,
    hasIssuedSend: (id: string) =>
      sends.some((send) => send.sourceBatchId === id),
  };
}

class DemoStockError extends Error {
  constructor(public readonly code: "stock_check_required") {
    super(code);
  }
}
