import { Hono } from "hono";
import { z } from "zod";
import {
  buildWorkerMonthlyStatement,
  colorDisplayName,
  currentYearMonth,
  dyerComparisonSaveResultSchema,
  dyerComparisonUpsertSchema,
  normalizeReconciliationQualityKey,
  reconciliationMonthBounds,
  roundJobKg,
  WORKER_SHORTAGE_SETTLEMENT_SCOPE,
  workerMonthlySettlementActionSchema,
  workerMonthlySettlementResultSchema,
  workerReconciliationQuerySchema,
  workerReconciliationResponseSchema,
  type DyerComparisonUpsertInput,
  type StatementReturnRow,
  type StatementSendRow,
  type StatementWorkerSummary,
  type JobSend,
  type MasterRecord,
  type WorkerArrivalRecord,
  type WorkerMonthlySettlementEvent,
  type WorkerMonthlySettlementRecord,
  type WorkerMonthlySettlementResult,
  type WorkerSendBalanceRecord,
} from "@kataria-syntex/shared";
import { sha256Hex } from "../../src/server/lib/token.ts";
import type { createDemoRecords } from "./content/records.ts";

type DemoData = ReturnType<typeof createDemoRecords>;
type ColorMaster = Extract<MasterRecord, { kind: "color" }>;
type PartyMaster = Extract<MasterRecord, { kind: "party" }>;

type SavedDyerComparison = {
  dyerReportNo: string | null;
  dyerInvoiceNos: string | null;
  dyerOpeningKg: number | null;
  dyerOutKg: number | null;
  dyerReturnedKg: number | null;
  dyerOilKg: number | null;
  dyerGainKg: number | null;
  dyerShortageKg: number | null;
  dyerClosingKg: number | null;
  notes: string | null;
  qualityFigures: DyerComparisonUpsertInput["qualityFigures"];
  updatedBy: string;
  updatedAt: string;
};

type DemoOperationEntry = {
  createdAt: string;
  payload: string;
  result: WorkerMonthlySettlementResult;
};

export function demoWorkerReconciliationApi(
  data: DemoData,
  deps: {
    listSends: () => readonly JobSend[];
    listArrivals: (companyId: string) => readonly WorkerArrivalRecord[];
    balanceForSend: (sendId: string) => WorkerSendBalanceRecord | null;
    openings: ReadonlyMap<string, number>;
  },
) {
  const app = new Hono();
  const settlements: WorkerMonthlySettlementRecord[] = [];
  const events: WorkerMonthlySettlementEvent[] = [];
  const comparisons = new Map<string, SavedDyerComparison>();
  const operations = new Map<string, DemoOperationEntry>();

  function colorMasters(): ColorMaster[] {
    return data.masters.filter((m): m is ColorMaster => m.kind === "color");
  }

  function partyMaster(partyId: string): PartyMaster | undefined {
    return data.masters.find(
      (m): m is PartyMaster => m.kind === "party" && m.id === partyId,
    );
  }

  function colorLabel(colorId: string | null): string | null {
    if (!colorId) return null;
    const found = colorMasters().find((row) => row.id === colorId);
    if (!found) return null;
    return colorDisplayName({
      name: found.name,
      code: found.code,
      shadeSystem: found.shadeSystem,
    });
  }

  function openingsFor(companyId: string, workerId: string) {
    return [...deps.openings.entries()]
      .filter(([key]) => key.startsWith(`${companyId}\0${workerId}\0`))
      .map(([key, openingKg]) => ({
        quality: key.split("\0")[2] ?? "Unspecified",
        openingKg,
      }));
  }

  function workerMetaList(companyId: string) {
    const companySends = deps
      .listSends()
      .filter((s) => s.companyId === companyId);
    const companyArrivals = deps.listArrivals(companyId);
    const activeIds = new Set<string>();
    for (const p of data.parties) {
      if (p.tags.some((t) => t.toLowerCase() === "job worker"))
        activeIds.add(p.id);
    }
    for (const key of deps.openings.keys()) {
      const [cid, wid] = key.split("\0");
      if (cid === companyId && wid) activeIds.add(wid);
    }
    for (const send of companySends) activeIds.add(send.workerId);
    for (const arrival of companyArrivals)
      activeIds.add(arrival.arrival.workerId);
    for (const s of settlements)
      if (s.companyId === companyId) activeIds.add(s.workerId);
    for (const key of comparisons.keys()) {
      const [cid, wid] = key.split("\0");
      if (cid === companyId && wid) activeIds.add(wid);
    }
    return { activeIds, companySends, companyArrivals };
  }

  function buildResponse(
    companyId: string,
    monthInput?: string,
    requestedWorkerId?: string,
  ) {
    const month = monthInput ?? currentYearMonth();
    const {
      startDate,
      endDateExclusive,
      label: monthLabel,
    } = reconciliationMonthBounds(month);
    if (!data.companies.some((c) => c.id === companyId)) return null;

    const { activeIds, companySends, companyArrivals } =
      workerMetaList(companyId);
    if (
      requestedWorkerId &&
      !data.parties.some((p) => p.id === requestedWorkerId)
    )
      return null;
    if (requestedWorkerId) activeIds.add(requestedWorkerId);

    const sendById = new Map(companySends.map((s) => [s.id, s]));
    const workerSummaries: StatementWorkerSummary[] = [];

    for (const workerId of activeIds) {
      const party = data.parties.find((p) => p.id === workerId);
      if (!party) continue;
      const master = partyMaster(workerId);
      const wOpenings = openingsFor(companyId, workerId);
      const wSends = companySends.filter((s) => s.workerId === workerId);
      const wArrivals = companyArrivals.filter(
        (a) => a.arrival.workerId === workerId,
      );
      const wSettlements = settlements.filter(
        (s) => s.companyId === companyId && s.workerId === workerId,
      );
      const compKey = `${companyId}\0${workerId}\0${month}`;

      const flatOutputs = wArrivals.flatMap((record) =>
        record.arrival.outputs.map((output) => ({
          date: record.arrival.date,
          netKg: output.measurements.netKg,
          gainKg: output.gainKg ?? null,
        })),
      );
      const priorOut = wSends
        .filter((s) => s.date < startDate)
        .reduce((sum, s) => sum + s.netKg, 0);
      const priorRet = flatOutputs
        .filter((o) => o.date < startDate && o.netKg !== null)
        .reduce((sum, o) => sum + (o.netKg ?? 0), 0);
      const priorGain = flatOutputs
        .filter((o) => o.date < startDate && o.gainKg !== null)
        .reduce((sum, o) => sum + (o.gainKg ?? 0), 0);
      const priorShortage = wSettlements
        .filter(
          (s) =>
            s.status === "active" && s.month < month && s.kind === "shortage",
        )
        .reduce((sum, s) => sum + s.kg, 0);
      const priorSurplus = wSettlements
        .filter(
          (s) =>
            s.status === "active" && s.month < month && s.kind === "surplus",
        )
        .reduce((sum, s) => sum + s.kg, 0);
      const baseOpen = wOpenings.reduce((sum, o) => sum + o.openingKg, 0);
      const openingKg = roundJobKg(
        baseOpen +
          priorOut +
          priorGain +
          priorSurplus -
          priorRet -
          priorShortage,
      );

      const mSends = wSends.filter(
        (s) => s.date >= startDate && s.date < endDateExclusive,
      );
      const mOutputs = flatOutputs.filter(
        (o) => o.date >= startDate && o.date < endDateExclusive,
      );
      const mSettlements = wSettlements.filter(
        (s) => s.month === month && s.status === "active",
      );

      const outKg = roundJobKg(mSends.reduce((sum, s) => sum + s.netKg, 0));
      const returnedKg = roundJobKg(
        mOutputs.reduce((sum, o) => sum + (o.netKg ?? 0), 0),
      );
      const gainKg = roundJobKg(
        mOutputs.reduce((sum, o) => sum + (o.gainKg ?? 0), 0),
      );
      const shortageSettledKg = roundJobKg(
        mSettlements
          .filter((s) => s.kind === "shortage")
          .reduce((sum, s) => sum + s.kg, 0),
      );
      const surplusSettledKg = roundJobKg(
        mSettlements
          .filter((s) => s.kind === "surplus")
          .reduce((sum, s) => sum + s.kg, 0),
      );
      const closingKg = roundJobKg(
        openingKg +
          outKg +
          gainKg +
          surplusSettledKg -
          returnedKg -
          shortageSettledKg,
      );

      workerSummaries.push({
        workerId,
        workerName: party.name,
        shortCode: master?.shortCode ?? "",
        city: master?.city ?? "",
        openingKg,
        outKg,
        returnedKg,
        gainKg,
        shortageSettledKg,
        closingKg,
        sendCount: mSends.length,
        returnCount: mOutputs.length,
        settlementCount: mSettlements.length,
        hasDyerFigures: comparisons.has(compKey),
      });
    }

    workerSummaries.sort((a, b) => {
      const aActive =
        a.sendCount + a.returnCount + a.settlementCount > 0 || a.closingKg !== 0
          ? 0
          : 1;
      const bActive =
        b.sendCount + b.returnCount + b.settlementCount > 0 || b.closingKg !== 0
          ? 0
          : 1;
      return (
        aActive - bActive ||
        a.workerName.localeCompare(b.workerName, "en-IN", { numeric: true })
      );
    });

    const selectedWorkerId =
      requestedWorkerId ?? workerSummaries[0]?.workerId ?? null;
    if (!selectedWorkerId) {
      return workerReconciliationResponseSchema.parse({
        companyId,
        month,
        monthLabel,
        selectedWorkerId: null,
        workers: workerSummaries,
        statement: null,
      });
    }

    const party = data.parties.find((p) => p.id === selectedWorkerId);
    if (!party) return null;
    const master = partyMaster(selectedWorkerId);

    const wOpenings = openingsFor(companyId, selectedWorkerId);
    const wSends = companySends.filter((s) => s.workerId === selectedWorkerId);
    const wArrivals = companyArrivals.filter(
      (a) => a.arrival.workerId === selectedWorkerId,
    );
    const wSettlements = settlements.filter(
      (s) => s.companyId === companyId && s.workerId === selectedWorkerId,
    );

    const resolveOutputQuality = (
      denier: string | null,
      linkSendIds: readonly string[],
    ) => {
      if (denier?.trim()) return normalizeReconciliationQualityKey(denier);
      for (const id of linkSendIds) {
        const send = sendById.get(id);
        if (send?.denier) return normalizeReconciliationQualityKey(send.denier);
      }
      return "Unspecified";
    };

    const priorSends = wSends
      .filter((s) => s.date < startDate)
      .map((s) => ({
        quality: normalizeReconciliationQualityKey(s.denier),
        netKg: s.netKg,
      }));

    const priorReturns = wArrivals
      .filter((a) => a.arrival.date < startDate)
      .flatMap((a) =>
        a.arrival.outputs.map((o) => ({
          quality: resolveOutputQuality(
            o.denier,
            o.sourceLinks.map((l) => l.sendId),
          ),
          netKg: o.measurements.netKg,
          gainKg: o.gainKg ?? null,
        })),
      );

    const priorSettlements = wSettlements
      .filter((s) => s.month < month)
      .map((s) => ({
        quality: normalizeReconciliationQualityKey(s.quality),
        kind: s.kind,
        kg: s.kg,
        status: s.status,
      }));

    const monthSends: StatementSendRow[] = wSends
      .filter((s) => s.date >= startDate && s.date < endDateExclusive)
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          a.number.localeCompare(b.number, "en-IN", { numeric: true }),
      )
      .map((s) => {
        const balance = deps.balanceForSend(s.id);
        return {
          id: s.id,
          number: s.number,
          date: s.date,
          quality: normalizeReconciliationQualityKey(s.denier),
          denier: s.denier,
          lotNo: s.lotNo,
          material: s.material,
          netKg: s.netKg,
          allowanceKg: s.allowanceKg ?? null,
          expectedReturnKg: roundJobKg(s.netKg + (s.allowanceKg ?? 0)),
          pendingKg: balance?.quantities.pendingKg ?? s.netKg,
          closed: balance?.quantities.closed ?? false,
        };
      });

    const monthReturns: StatementReturnRow[] = wArrivals
      .filter(
        (a) => a.arrival.date >= startDate && a.arrival.date < endDateExclusive,
      )
      .sort((a, b) => a.arrival.date.localeCompare(b.arrival.date))
      .flatMap((a) =>
        a.arrival.outputs.map((o) => {
          const linkIds = o.sourceLinks.map((l) => l.sendId);
          return {
            arrivalId: a.arrival.id,
            outputId: o.id,
            date: a.arrival.date,
            challanNo: a.arrival.challanNo,
            workerInvoiceNo: a.arrival.workerInvoiceNo ?? null,
            quality: resolveOutputQuality(o.denier, linkIds),
            denier: o.denier,
            lotNo: o.lotNo,
            colorId: o.colorId,
            shadeLabel: colorLabel(o.colorId),
            netKg: o.measurements.netKg,
            gainKg: o.gainKg ?? null,
            qcStatus: o.qcStatus,
            matchingStatus: o.matchingStatus,
            recovered: o.recovered,
            sendNumbers: linkIds
              .map((sendId) => sendById.get(sendId)?.number ?? "")
              .filter(Boolean),
          };
        }),
      );

    const monthSettlements = wSettlements
      .filter((s) => s.month === month)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const settlementEvents = events
      .filter(
        (e) =>
          e.month === month &&
          wSettlements.some((s) => s.id === e.settlementId),
      )
      .sort((a, b) => b.at.localeCompare(a.at));

    const saved = comparisons.get(
      `${companyId}\0${selectedWorkerId}\0${month}`,
    );

    const statement = buildWorkerMonthlyStatement({
      companyId,
      workerId: selectedWorkerId,
      workerName: party.name,
      workerShortCode: master?.shortCode ?? "",
      workerCity: master?.city ?? "",
      workerGstin: master?.gstin ?? "",
      month,
      baseOpenings: wOpenings,
      priorSends,
      priorReturns,
      priorSettlements,
      monthSends,
      monthReturns,
      monthSettlements,
      settlementEvents,
      savedDyerComparison: saved ?? null,
    });

    return workerReconciliationResponseSchema.parse({
      companyId,
      month,
      monthLabel,
      selectedWorkerId,
      workers: workerSummaries,
      statement,
    });
  }

  app.get("/", (c) => {
    const query = workerReconciliationQuerySchema.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_request" }, 400);
    const result = buildResponse(
      query.data.company,
      query.data.month,
      query.data.workerId,
    );
    if (!result) return c.json({ error: "not_found" }, 404);
    return c.json(result);
  });

  app.put("/statement", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = dyerComparisonUpsertSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid_job_work" }, 400);
    const input = parsed.data;
    if (
      !data.companies.some((co) => co.id === input.companyId) ||
      !data.parties.some((p) => p.id === input.workerId)
    )
      return c.json({ error: "not_found" }, 404);

    const key = `${input.companyId}\0${input.workerId}\0${input.month}`;
    comparisons.set(key, {
      dyerReportNo: input.dyerReportNo ?? null,
      dyerInvoiceNos: input.dyerInvoiceNos ?? null,
      dyerOpeningKg: input.dyerOpeningKg,
      dyerOutKg: input.dyerOutKg,
      dyerReturnedKg: input.dyerReturnedKg,
      dyerOilKg: input.dyerOilKg,
      dyerGainKg: input.dyerGainKg,
      dyerShortageKg: input.dyerShortageKg,
      dyerClosingKg: input.dyerClosingKg,
      notes: input.notes ?? null,
      qualityFigures: input.qualityFigures.map((q) => ({
        ...q,
        quality: normalizeReconciliationQualityKey(q.quality),
      })),
      updatedBy: data.user.id,
      updatedAt: new Date().toISOString(),
    });

    const result = buildResponse(input.companyId, input.month, input.workerId);
    if (!result?.statement) return c.json({ error: "not_found" }, 404);
    return c.json(
      dyerComparisonSaveResultSchema.parse({ statement: result.statement }),
    );
  });

  app.post("/settlements", async (c) => {
    const operationId = c.req.header("x-operation-id")?.toLowerCase();
    const createdAt = c.req.header("x-operation-created-at");
    if (!operationId || !createdAt || !z.uuid().safeParse(operationId).success)
      return c.json({ error: "invalid_request" }, 400);

    const rawBody = await c.req.json().catch(() => null);
    const parsed = workerMonthlySettlementActionSchema.safeParse(rawBody);
    if (!parsed.success) return c.json({ error: "invalid_job_work" }, 400);
    const input = parsed.data;

    const payloadHash = await sha256Hex(JSON.stringify(input));
    const existingOp = operations.get(operationId);
    if (existingOp) {
      if (existingOp.payload !== payloadHash)
        return c.json({ error: "operation_conflict" }, 409);
      return c.json(existingOp.result, 201);
    }

    if (
      !data.companies.some((co) => co.id === input.companyId) ||
      !data.parties.some((p) => p.id === input.workerId)
    )
      return c.json({ error: "not_found" }, 404);

    const now = new Date().toISOString();

    if (input.kind === "settle") {
      if (settlements.some((s) => s.id === input.id))
        return c.json({ error: "job_work_conflict" }, 409);
      if (
        input.colorId &&
        !colorMasters().some((col) => col.id === input.colorId)
      )
        return c.json({ error: "not_found" }, 404);
      const settlement: WorkerMonthlySettlementRecord = {
        id: input.id,
        companyId: input.companyId,
        workerId: input.workerId,
        month: input.month,
        quality: normalizeReconciliationQualityKey(input.quality),
        colorId: input.colorId ?? null,
        shadeLabel: colorLabel(input.colorId ?? null),
        kind: input.settlementKind,
        kg: roundJobKg(input.kg),
        notes: input.notes ?? null,
        status: "active",
        revision: 1,
        createdBy: data.user.id,
        updatedBy: data.user.id,
        createdAt: now,
        updatedAt: now,
      };
      const event: WorkerMonthlySettlementEvent = {
        id: crypto.randomUUID(),
        settlementId: settlement.id,
        month: settlement.month,
        quality: settlement.quality,
        kind: "settle",
        settlementKind: settlement.kind,
        kg: settlement.kg,
        notes: settlement.notes,
        userId: data.user.id,
        userName: data.user.name,
        at: now,
      };
      settlements.push(settlement);
      events.push(event);
      const result = workerMonthlySettlementResultSchema.parse({
        operationId,
        settlement,
        event,
      });
      operations.set(operationId, { createdAt, payload: payloadHash, result });
      return c.json(result, 201);
    }

    const target = settlements.find(
      (s) =>
        s.id === input.settlementId &&
        s.companyId === input.companyId &&
        s.workerId === input.workerId,
    );
    if (!target) return c.json({ error: "not_found" }, 404);
    if (
      target.status !== "active" ||
      target.revision !== input.expectedRevision
    )
      return c.json({ error: "job_work_conflict" }, 409);

    target.status = "reversed";
    target.revision += 1;
    target.notes = input.notes;
    target.updatedBy = data.user.id;
    target.updatedAt = now;

    const event: WorkerMonthlySettlementEvent = {
      id: crypto.randomUUID(),
      settlementId: target.id,
      month: target.month,
      quality: target.quality,
      kind: "reverse",
      settlementKind: target.kind,
      kg: target.kg,
      notes: input.notes,
      userId: data.user.id,
      userName: data.user.name,
      at: now,
    };
    events.push(event);
    const result = workerMonthlySettlementResultSchema.parse({
      operationId,
      settlement: { ...target },
      event,
    });
    operations.set(operationId, { createdAt, payload: payloadHash, result });
    return c.json(result, 201);
  });

  app.get("/settlements/operations/:id", (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success || id.data !== id.data.toLowerCase())
      return c.json({ error: "invalid_request" }, 400);
    const found = operations.get(id.data);
    if (!found) return c.json({ status: "unknown" });
    return c.json({
      status: "committed",
      scope: WORKER_SHORTAGE_SETTLEMENT_SCOPE,
      createdAt: found.createdAt,
      result: found.result,
    });
  });

  return { app };
}
