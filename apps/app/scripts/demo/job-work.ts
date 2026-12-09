import { Hono } from "hono";
import {
  jobSendSchema,
  jobSendRecordSchema,
  jobSendRequestHash,
  jobSendCreateQuerySchema,
  jobSendCursorSchema,
  jobSendListCriteriaSchema,
  JOB_SEND_CREATE_SCOPE,
  roundJobKg,
  type JobSource,
  type JobSend,
  type JobSendCursor,
  type JobVersion,
} from "@kataria-syntex/shared/job-work";
import {
  readScopedCursor,
  REGISTER_BATCH,
  registerScope,
  registerWords,
} from "../../src/server/lib/register-read.ts";
import { IN_HOUSE_PARTY_ID } from "@kataria-syntex/shared/masters";
import {
  colourProgramCreateSchema,
  colourProgramDeliveryCreateSchema,
  colourProgramEntrySchema,
  colourProgramHistoryPayloadSchema,
  colourProgramListResponseSchema,
  colourProgramQuerySchema,
  colourProgramStatus,
  colourProgramUpdateSchema,
  computeColourProgramPendingKg,
  computeWorkerQualityLedger,
  normalizeQualityKey,
  rawStockEvidenceRecordSchema,
  replacesKnownRawMeasurements,
  resolveRawStockSummary,
  sharedChallanUrl,
  workerQualityLedgerQuerySchema,
  workerQualityLedgerResponseSchema,
  workerQualityOpeningUpsertSchema,
  type ColourProgramEntry,
  type ColourProgramHistorySnapshot,
  type ColourProgramHistoryVersion,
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
import { demoWorkerReconciliationApi } from "./worker-reconciliation.ts";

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
  const colourProgram: ColourProgramEntry[] = [];
  const colourProgramVersions = new Map<
    string,
    ColourProgramHistoryVersion[]
  >();
  const workerOpenings = new Map<string, number>();
  const colorRecord = (id: string | null) =>
    data.masters.find((row) => row.kind === "color" && row.id === id);
  const colorName = (id: string | null) => {
    const color = colorRecord(id);
    return color?.kind === "color"
      ? `${color.name}${color.code ? `-${color.code}` : ""}`
      : null;
  };
  const partyName = (id: string | null) => {
    if (!id) return null;
    const found = data.masters.find(
      (row) => row.kind === "party" && row.id === id,
    );
    return found?.kind === "party" ? found.name : null;
  };
  const colourProgramSnapshot = (
    entry: ColourProgramEntry,
  ): ColourProgramHistorySnapshot => ({
    date: entry.date,
    workerId: entry.workerId,
    workerName: entry.workerName,
    denier: entry.denier,
    colorId: entry.colorId,
    colorName: entry.colorName,
    deliveryPartyId: entry.deliveryPartyId,
    deliveryPartyName: entry.deliveryPartyName,
    brokerId: entry.brokerId,
    brokerName: entry.brokerName,
    plannedKg: entry.plannedKg,
    notes: entry.notes,
  });
  const rememberColourProgramVersion = (
    entry: ColourProgramEntry,
    kind: "create" | "edit",
    before: ColourProgramEntry | null,
  ) => {
    const saved = colourProgramVersions.get(entry.id) ?? [];
    saved.unshift({
      version: (saved[0]?.version ?? 0) + 1,
      kind,
      byName: data.user.name,
      at: entry.updatedAt,
      data: colourProgramSnapshot(entry),
      before: before === null ? null : colourProgramSnapshot(before),
    });
    colourProgramVersions.set(entry.id, saved);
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
    for (const plan of input.colorPlans ?? []) {
      if (plan.deliveryPartyId && !partyName(plan.deliveryPartyId))
        throw new JobWorkError("invalid_job_work");
      if (plan.brokerId && !partyName(plan.brokerId))
        throw new JobWorkError("invalid_job_work");
    }
    const serial = companyNumbers.get(company.id) ?? 1;
    const allowanceKg =
      input.allowanceKg == null ? null : roundJobKg(input.allowanceKg);
    const now = new Date().toISOString();
    const rows = counts.map((cones, index) => {
      const id = crypto.randomUUID();
      const colorId =
        input.colorIds.length === 1
          ? (input.colorIds[0] ?? null)
          : (input.colorIds[index] ?? null);
      const plan =
        input.colorPlans &&
        (input.colorPlans.length === 1
          ? index === 0
            ? input.colorPlans[0]
            : undefined
          : input.colorPlans[index]);
      const plannedKg =
        plan?.plannedKg != null ? roundJobKg(plan.plannedKg) : null;
      const deliveryPartyId = plan?.deliveryPartyId ?? null;
      const deliveryPartyName = partyName(deliveryPartyId);
      const brokerId = plan?.brokerId ?? null;
      const brokerName = partyName(brokerId);
      return {
        id,
        colorId,
        colorName: colorName(colorId),
        cones,
        ...(plannedKg !== null ? { plannedKg } : {}),
        ...(deliveryPartyId ? { deliveryPartyId, deliveryPartyName } : {}),
        ...(brokerId ? { brokerId, brokerName } : {}),
      };
    });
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
      ...(allowanceKg !== null ? { allowanceKg } : {}),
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
      rows,
    };
    for (const row of rows) {
      if (row.plannedKg == null) continue;
      const color = colorRecord(row.colorId);
      colourProgram.push(
        colourProgramEntrySchema.parse({
          id: crypto.randomUUID(),
          companyId: company.id,
          date: send.date,
          sendId: send.id,
          sendNumber: send.number,
          sendRowId: row.id,
          workerId: worker.id,
          workerName: worker.name,
          denier: entry.denier,
          colorId: row.colorId,
          colorCode: color?.kind === "color" ? color.code : null,
          colorName: color?.kind === "color" ? color.name : null,
          deliveryPartyId: row.deliveryPartyId ?? null,
          deliveryPartyName: row.deliveryPartyName ?? null,
          brokerId: row.brokerId ?? null,
          brokerName: row.brokerName ?? null,
          plannedKg: row.plannedKg,
          deliveredKg: 0,
          pendingKg: row.plannedKg,
          status: "pending",
          notes: input.remarks,
          deliveries: [],
          revision: 1,
          createdAt: now,
          updatedAt: now,
        }),
      );
    }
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
  const reconciliationApi = demoWorkerReconciliationApi(data, {
    listSends: () => sends,
    listArrivals: workerArrivalsApi.listArrivals,
    balanceForSend: (sendId) => workerArrivalsApi.balanceForSend(sendId),
    openings: workerOpenings,
  });
  app.route("/arrivals", workerArrivalsApi.app);
  app.route("/reconciliation", reconciliationApi.app);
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
  const stockFor = (company: string): JobSource[] =>
    data.entries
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
  app.get("/stock", (c) => {
    const company = c.req.query("company");
    if (!company) return c.json({ error: "invalid_request" }, 400);
    return c.json({ stock: stockFor(company) });
  });
  app.get("/sends", async (c) => {
    const parsed = jobSendListCriteriaSchema.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const criteria = parsed.data;
    const scope = await registerScope(
      { userId: data.user.id, permissionVersion: data.user.permissionVersion },
      "job-sends",
      criteria,
    );
    const cursor = readScopedCursor(
      c.req.query("cursor"),
      scope,
      jobSendCursorSchema,
    );
    if (cursor === null) return c.json({ error: "invalid_request" }, 400);
    const companySends = sends.filter(
      (send) => send.companyId === criteria.company,
    );
    const balanceOf = new Map(
      companySends.map((send) => [
        send.id,
        workerArrivalsApi.balanceForSend(send.id),
      ]),
    );
    const words = registerWords(criteria.q);
    const direction = criteria.direction === "asc" ? 1 : -1;
    const matching = companySends
      .filter((send) => {
        const balance = balanceOf.get(send.id);
        if (criteria.workerId && send.workerId !== criteria.workerId)
          return false;
        if (
          criteria.status === "pending" &&
          balance?.quantities.closed !== false
        )
          return false;
        if (
          criteria.status === "completed" &&
          balance?.quantities.closed !== true
        )
          return false;
        if (!words.length) return true;
        const text = [
          send.workerName,
          send.number,
          send.lotNo,
          send.ownerName,
          send.denier,
          ...send.rows.flatMap((row) => [
            row.colorName,
            row.deliveryPartyName,
            row.brokerName,
          ]),
          send.remarks,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .sort((a, b) => {
        let compared = 0;
        if (criteria.sort === "pendingKg") {
          const aPending = balanceOf.get(a.id)?.quantities.pendingKg ?? null;
          const bPending = balanceOf.get(b.id)?.quantities.pendingKg ?? null;
          if (aPending !== bPending && (aPending === null || bPending === null))
            return aPending === null ? 1 : -1;
          compared = (aPending ?? 0) - (bPending ?? 0);
        } else if (criteria.sort === "workerName") {
          compared = a.workerName
            .toLowerCase()
            .localeCompare(b.workerName.toLowerCase());
        } else {
          compared = a.date.localeCompare(b.date);
        }
        return (
          direction * compared ||
          b.createdAt.localeCompare(a.createdAt) ||
          a.id.localeCompare(b.id)
        );
      });
    const reverse = cursor?.edge === "prev";
    const foundIndex = cursor
      ? matching.findIndex((send) => send.id === cursor.id)
      : -1;
    const end = reverse
      ? Math.max(0, foundIndex)
      : Math.min(
          matching.length,
          (foundIndex === -1 ? 0 : foundIndex + 1) + REGISTER_BATCH,
        );
    const start = reverse
      ? Math.max(0, end - REGISTER_BATCH)
      : foundIndex === -1
        ? 0
        : foundIndex + 1;
    const page = matching.slice(start, end);
    const first = page[0];
    const last = page.at(-1);
    const makeCursor = (item: JobSend, edge?: "prev"): JobSendCursor => {
      const pendingKg = balanceOf.get(item.id)?.quantities.pendingKg ?? null;
      return {
        scope,
        id: item.id,
        date: item.date,
        createdAt: item.createdAt,
        ...(criteria.sort === "date"
          ? {}
          : {
              value:
                criteria.sort === "workerName"
                  ? item.workerName.toLowerCase()
                  : pendingKg === null
                    ? null
                    : Math.round(pendingKg * 1000),
            }),
        ...(edge ? { edge } : {}),
      };
    };
    const openWorkers = new Set<string>();
    let openCount = 0;
    let closedCount = 0;
    let knownPendingKg = 0;
    let unweighedPending = 0;
    for (const send of matching) {
      const balance = balanceOf.get(send.id);
      if (balance?.quantities.closed) {
        closedCount += 1;
        continue;
      }
      openCount += 1;
      openWorkers.add(send.workerId);
      const pending = balance?.quantities.pendingKg ?? null;
      if (pending === null) unweighedPending += 1;
      else knownPendingKg = roundJobKg(knownPendingKg + pending);
    }
    const workers = cursor
      ? undefined
      : [
          ...new Map(
            companySends.map((send) => [
              send.workerId,
              { id: send.workerId, name: send.workerName },
            ]),
          ).values(),
        ].sort((a, b) => a.name.localeCompare(b.name));
    return c.json({
      sends: page.map((send) => jobSendRecordSchema.parse(send)),
      balances: Object.fromEntries(
        page.flatMap((send) => {
          const balance = balanceOf.get(send.id);
          return balance ? [[send.id, balance]] : [];
        }),
      ),
      summary: {
        count: matching.length,
        total: companySends.length,
        openCount,
        closedCount,
        knownPendingKg,
        unweighedPending,
        openWorkers: openWorkers.size,
        hasAvailableStock: stockFor(criteria.company).length > 0,
      },
      workers,
      nextCursor: last && end < matching.length ? makeCursor(last) : null,
      prevCursor: first && start > 0 ? makeCursor(first, "prev") : null,
    });
  });
  app.get("/sends/:id", (c) => {
    const company = c.req.query("company");
    const id = c.req.param("id");
    if (!company || !id) return c.json({ error: "invalid_request" }, 400);
    const send = sends.find(
      (item) => item.id === id && item.companyId === company,
    );
    if (!send) return c.json({ error: "not_found" }, 404);
    return c.json({
      send: jobSendRecordSchema.parse(send),
      balance: workerArrivalsApi.balanceForSend(send.id),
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

  const sampleSky = colorRecord("demo-color-sky");
  if (source && sampleSky?.kind === "color") {
    const sampleDate = source.date;
    const plannedKg = 240;
    const deliveredKg = 100;
    const sampleTimestamp = new Date().toISOString();
    colourProgram.push(
      colourProgramEntrySchema.parse({
        id: "30000000-0000-4000-8000-000000000001",
        companyId: "demo-company",
        date: sampleDate,
        sendId: sends[0]?.id ?? null,
        sendNumber: sends[0]?.number ?? null,
        sendRowId: sends[0]?.rows[0]?.id ?? null,
        workerId: "demo-worker",
        workerName: "Surat Dye Works",
        denier: "300 LICHI",
        colorId: sampleSky.id,
        colorCode: sampleSky.code,
        colorName: sampleSky.name,
        deliveryPartyId: "demo-owner",
        deliveryPartyName: "Shah Textiles",
        brokerId: "demo-broker",
        brokerName: "Navkar Yarn Agency",
        plannedKg,
        deliveredKg,
        pendingKg: computeColourProgramPendingKg(plannedKg, deliveredKg),
        status: colourProgramStatus(plannedKg, deliveredKg),
        notes: "Dispatch on paper-tube batch",
        deliveries: [
          {
            id: "31000000-0000-4000-8000-000000000001",
            date: sampleDate,
            kg: deliveredKg,
            challanNo: "DC-101",
            notes: "First part delivery",
            byName: data.user.name,
            createdAt: sampleTimestamp,
          },
        ],
        revision: 1,
        createdAt: sampleTimestamp,
        updatedAt: sampleTimestamp,
      }),
    );
  }

  app.get("/colour-program", (c) => {
    const parsed = colourProgramQuerySchema.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const query = parsed.data;
    const words = registerWords(query.q);
    const filtered = colourProgram
      .filter((entry) => {
        if (entry.companyId !== query.company) return false;
        if (query.workerId && entry.workerId !== query.workerId) return false;
        if (
          query.deliveryPartyId &&
          entry.deliveryPartyId !== query.deliveryPartyId
        )
          return false;
        if (query.brokerId && entry.brokerId !== query.brokerId) return false;
        if (query.status === "pending" && entry.status === "delivered")
          return false;
        if (query.status === "delivered" && entry.status !== "delivered")
          return false;
        if (!words.length) return true;
        const haystack = [
          entry.date,
          entry.sendNumber,
          entry.workerName,
          entry.denier,
          entry.colorCode,
          entry.colorName,
          entry.deliveryPartyName,
          entry.brokerName,
          entry.notes,
          ...entry.deliveries.map((d) => d.challanNo),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return words.every((word) => haystack.includes(word));
      })
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          b.createdAt.localeCompare(a.createdAt),
      );
    const plannedGrams = filtered.reduce(
      (sum, item) => sum + Math.round(item.plannedKg * 1000),
      0,
    );
    const deliveredGrams = filtered.reduce(
      (sum, item) => sum + Math.round(item.deliveredKg * 1000),
      0,
    );
    const pendingGrams = filtered.reduce(
      (sum, item) => sum + Math.round(item.pendingKg * 1000),
      0,
    );
    return c.json(
      colourProgramListResponseSchema.parse({
        items: filtered,
        total: colourProgram.filter(
          (entry) => entry.companyId === query.company,
        ).length,
        summary: {
          plannedKg: roundJobKg(plannedGrams / 1000),
          deliveredKg: roundJobKg(deliveredGrams / 1000),
          pendingKg: roundJobKg(pendingGrams / 1000),
          pendingCount: filtered.filter((item) => item.status !== "delivered")
            .length,
          deliveredCount: filtered.filter((item) => item.status === "delivered")
            .length,
        },
      }),
    );
  });

  app.post("/colour-program", async (c) => {
    const parsed = colourProgramCreateSchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_job_work" }, 400);
    const input = parsed.data;
    const existing = colourProgram.find((entry) => entry.id === input.id);
    if (existing) {
      if (existing.companyId !== input.companyId)
        return c.json({ error: "job_work_conflict" }, 409);
      return c.json({ entry: existing });
    }
    const company = data.masters.find(
      (row) => row.kind === "company" && row.id === input.companyId,
    );
    if (!company || input.workerId === IN_HOUSE_PARTY_ID)
      return c.json({ error: "invalid_job_work" }, 400);
    if (input.workerId && !partyName(input.workerId))
      return c.json({ error: "invalid_job_work" }, 400);
    if (input.deliveryPartyId && !partyName(input.deliveryPartyId))
      return c.json({ error: "invalid_job_work" }, 400);
    if (input.brokerId && !partyName(input.brokerId))
      return c.json({ error: "invalid_job_work" }, 400);
    const color = input.colorId ? colorRecord(input.colorId) : null;
    if (input.colorId && color?.kind !== "color")
      return c.json({ error: "invalid_job_work" }, 400);
    const now = new Date().toISOString();
    const plannedKg = roundJobKg(input.plannedKg);
    const entry = colourProgramEntrySchema.parse({
      id: input.id,
      companyId: input.companyId,
      date: input.date,
      sendId: null,
      sendNumber: null,
      sendRowId: null,
      workerId: input.workerId ?? null,
      workerName: partyName(input.workerId ?? null),
      denier: input.denier ?? null,
      colorId: input.colorId ?? null,
      colorCode: color?.kind === "color" ? color.code : null,
      colorName: color?.kind === "color" ? color.name : null,
      deliveryPartyId: input.deliveryPartyId ?? null,
      deliveryPartyName: partyName(input.deliveryPartyId ?? null),
      brokerId: input.brokerId ?? null,
      brokerName: partyName(input.brokerId ?? null),
      plannedKg,
      deliveredKg: 0,
      pendingKg: plannedKg,
      status: "pending",
      notes: input.notes ?? null,
      deliveries: [],
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });
    colourProgram.unshift(entry);
    rememberColourProgramVersion(entry, "create", null);
    return c.json({ entry }, 201);
  });

  app.post("/colour-program/:id/deliveries", async (c) => {
    const raw = await c.req.json<unknown>().catch(() => null);
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      return c.json({ error: "invalid_job_work" }, 400);
    const parsed = colourProgramDeliveryCreateSchema.safeParse({
      ...raw,
      entryId: c.req.param("id"),
    });
    if (!parsed.success) return c.json({ error: "invalid_job_work" }, 400);
    const input = parsed.data;
    const index = colourProgram.findIndex(
      (item) => item.id === input.entryId && item.companyId === input.companyId,
    );
    const current = index >= 0 ? colourProgram[index] : undefined;
    if (!current) return c.json({ error: "not_found" }, 404);
    const existingDelivery = current.deliveries.find(
      (item) => item.id === input.id,
    );
    if (existingDelivery) return c.json({ entry: current });
    const now = new Date().toISOString();
    const deliveries = [
      ...current.deliveries,
      {
        id: input.id,
        date: input.date,
        kg: roundJobKg(input.kg),
        challanNo: input.challanNo ?? null,
        notes: input.notes ?? null,
        byName: data.user.name,
        createdAt: now,
      },
    ];
    const deliveredKg = roundJobKg(
      deliveries.reduce((sum, item) => sum + Math.round(item.kg * 1000), 0) /
        1000,
    );
    const updated = colourProgramEntrySchema.parse({
      ...current,
      deliveries,
      deliveredKg,
      pendingKg: computeColourProgramPendingKg(current.plannedKg, deliveredKg),
      status: colourProgramStatus(current.plannedKg, deliveredKg),
      revision: current.revision + 1,
      updatedAt: now,
    });
    colourProgram[index] = updated;
    return c.json({ entry: updated }, 201);
  });

  app.put("/colour-program/:id", async (c) => {
    const raw = await c.req.json<unknown>().catch(() => null);
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      return c.json({ error: "invalid_job_work" }, 400);
    const parsed = colourProgramUpdateSchema.safeParse({
      ...raw,
      id: c.req.param("id"),
    });
    if (!parsed.success) return c.json({ error: "invalid_job_work" }, 400);
    const input = parsed.data;
    const index = colourProgram.findIndex(
      (item) => item.id === input.id && item.companyId === input.companyId,
    );
    const current = index >= 0 ? colourProgram[index] : undefined;
    if (!current) return c.json({ error: "not_found" }, 404);
    if (current.sendId) return c.json({ error: "invalid_job_work" }, 400);
    if (current.revision !== input.revision)
      return c.json({ error: "colour_program_revision_conflict" }, 409);
    if (input.workerId === IN_HOUSE_PARTY_ID)
      return c.json({ error: "invalid_job_work" }, 400);
    if (input.workerId && !partyName(input.workerId))
      return c.json({ error: "invalid_job_work" }, 400);
    if (input.deliveryPartyId && !partyName(input.deliveryPartyId))
      return c.json({ error: "invalid_job_work" }, 400);
    if (input.brokerId && !partyName(input.brokerId))
      return c.json({ error: "invalid_job_work" }, 400);
    const color = input.colorId ? colorRecord(input.colorId) : null;
    if (input.colorId && color?.kind !== "color")
      return c.json({ error: "invalid_job_work" }, 400);
    const plannedKg = roundJobKg(input.plannedKg);
    const updated = colourProgramEntrySchema.parse({
      ...current,
      date: input.date,
      workerId: input.workerId,
      workerName: partyName(input.workerId),
      denier: input.denier,
      colorId: input.colorId,
      colorCode: color?.kind === "color" ? color.code : null,
      colorName: color?.kind === "color" ? color.name : null,
      deliveryPartyId: input.deliveryPartyId,
      deliveryPartyName: partyName(input.deliveryPartyId),
      brokerId: input.brokerId,
      brokerName: partyName(input.brokerId),
      plannedKg,
      pendingKg: computeColourProgramPendingKg(plannedKg, current.deliveredKg),
      status: colourProgramStatus(plannedKg, current.deliveredKg),
      notes: input.notes,
      revision: current.revision + 1,
      updatedAt: new Date().toISOString(),
    });
    colourProgram[index] = updated;
    // A send's planned group starts its history at its first correction.
    if (!colourProgramVersions.has(updated.id))
      rememberColourProgramVersion(current, "create", null);
    rememberColourProgramVersion(updated, "edit", current);
    return c.json({ entry: updated });
  });

  app.get("/colour-program/:id", (c) => {
    const id = c.req.param("id");
    const company = c.req.query("company");
    if (!company) return c.json({ error: "invalid_request" }, 400);
    const entry = colourProgram.find(
      (item) => item.id === id && item.companyId === company,
    );
    if (!entry) return c.json({ error: "not_found" }, 404);
    return c.json({ entry: colourProgramEntrySchema.parse(entry) });
  });

  app.get("/colour-program/:id/history", (c) => {
    const id = c.req.param("id");
    const entry = colourProgram.find((item) => item.id === id);
    if (!entry) return c.json({ error: "not_found" }, 404);
    // Seeded entries carry no saved versions, so their first save reads as one.
    const saved = colourProgramVersions.get(id) ?? [
      {
        version: 1,
        kind: "create" as const,
        byName: data.user.name,
        at: entry.createdAt,
        data: colourProgramSnapshot(entry),
        before: null,
      },
    ];
    return c.json(colourProgramHistoryPayloadSchema.parse({ versions: saved }));
  });

  app.delete("/colour-program/:id", (c) => {
    const id = c.req.param("id");
    const company = c.req.query("company");
    if (!company) return c.json({ error: "invalid_request" }, 400);
    const index = colourProgram.findIndex(
      (item) => item.id === id && item.companyId === company,
    );
    if (index < 0) return c.json({ error: "not_found" }, 404);
    colourProgram.splice(index, 1);
    return c.json({ ok: true });
  });

  const buildWorkerLedger = (companyId: string, workerId: string) => {
    const worker = data.masters.find(
      (row) => row.kind === "party" && row.id === workerId,
    );
    if (!worker || worker.kind !== "party") return null;
    const companySends = sends.filter(
      (send) => send.companyId === companyId && send.workerId === workerId,
    );
    const sendDenier = new Map(companySends.map((s) => [s.id, s.denier]));
    const companyArrivals = workerArrivalsApi
      .listArrivals(companyId)
      .filter((record) => record.arrival.workerId === workerId);
    const returns: { quality: string | null; netKg: number | null }[] = [];
    for (const record of companyArrivals) {
      const outputs = record.arrival.outputs;
      for (const output of outputs) {
        const kg =
          output.measurements.netKg !== null
            ? output.measurements.netKg
            : outputs.length === 1
              ? record.arrival.measurements.netKg
              : null;
        // An unweighed portion still counts on its quality, so the closing
        // figure reads unknown instead of overstated.
        if (kg === null) {
          returns.push({
            quality: output.denier?.trim()
              ? output.denier
              : output.sourceLinks[0]
                ? (sendDenier.get(output.sourceLinks[0].sendId) ?? null)
                : null,
            netKg: null,
          });
          continue;
        }
        if (kg <= 0) continue;
        if (output.denier?.trim()) {
          returns.push({ quality: output.denier, netKg: kg });
          continue;
        }
        const splitLinks = output.sourceLinks.filter((l) => l.netKg !== null);
        if (
          splitLinks.length > 0 &&
          splitLinks.length === output.sourceLinks.length
        ) {
          for (const link of splitLinks) {
            if (link.netKg !== null && link.netKg > 0) {
              returns.push({
                quality: sendDenier.get(link.sendId) ?? null,
                netKg: link.netKg,
              });
            }
          }
          continue;
        }
        returns.push({
          quality: output.sourceLinks[0]
            ? (sendDenier.get(output.sourceLinks[0].sendId) ?? null)
            : null,
          netKg: kg,
        });
      }
    }
    const openings = [...workerOpenings.entries()]
      .filter(([key]) => key.startsWith(`${companyId}\0${workerId}\0`))
      .map(([key, openingKg]) => ({
        quality: key.split("\0")[2] ?? "Unspecified",
        openingKg,
      }));
    return workerQualityLedgerResponseSchema.parse({
      companyId,
      workerId,
      workerName: worker.name,
      ...computeWorkerQualityLedger({
        openings,
        sends: companySends.map((s) => ({
          quality: s.denier,
          netKg: s.netKg,
        })),
        returns,
      }),
    });
  };

  app.get("/worker-ledger", (c) => {
    const parsed = workerQualityLedgerQuerySchema.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const ledger = buildWorkerLedger(parsed.data.company, parsed.data.workerId);
    if (!ledger) return c.json({ error: "not_found" }, 404);
    return c.json(ledger);
  });

  app.put("/worker-ledger/opening", async (c) => {
    const parsed = workerQualityOpeningUpsertSchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_job_work" }, 400);
    const input = parsed.data;
    if (input.workerId === IN_HOUSE_PARTY_ID)
      return c.json({ error: "invalid_job_work" }, 400);
    const quality = normalizeQualityKey(input.quality);
    workerOpenings.set(
      `${input.companyId}\0${input.workerId}\0${quality}`,
      roundJobKg(input.openingKg),
    );
    const ledger = buildWorkerLedger(input.companyId, input.workerId);
    if (!ledger) return c.json({ error: "not_found" }, 404);
    return c.json(ledger);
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
    setOperationAllocation: (id: string, allocatedKg: number) => {
      allocations.set(id, allocatedKg);
      advanceStockRevision(id);
    },
    hasIssuedSend: (id: string) =>
      sends.some((send) => send.sourceBatchId === id),
    balanceOf: (sendId: string) => workerArrivalsApi.balanceForSend(sendId),
    missingBalanceCount: (companyId: string) =>
      sends.filter(
        (send) =>
          send.companyId === companyId &&
          !workerArrivalsApi.balanceForSend(send.id),
      ).length,
  };
}

class DemoStockError extends Error {
  constructor(public readonly code: "stock_check_required") {
    super(code);
  }
}
