import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  normalizeQualityKey,
  roundJobKg,
} from "@kataria-syntex/shared/job-work-core";
import { IN_HOUSE_PARTY_ID } from "@kataria-syntex/shared/master-kinds";
import {
  computeWorkerQualityLedger,
  workerQualityLedgerResponseSchema,
} from "@kataria-syntex/shared/worker-quality-ledger";
import type {
  WorkerQualityLedgerResponse,
  WorkerQualityOpeningUpsertInput,
} from "@kataria-syntex/shared/worker-quality-ledger";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import {
  batches,
  companies,
  jobSends,
  parties,
  workerArrivals,
  workerQualityOpenings,
  workerReturnOutputs,
  workerReturnSources,
} from "../db/schema";
import { toIso } from "../lib/datetime";
import type { Database } from "../lib/db";
import { generateId } from "../lib/token";
import { JobWorkError } from "./job-work-calculations";

export async function readWorkerQualityLedger(
  db: Database,
  companyId: string,
  workerId: string,
): Promise<WorkerQualityLedgerResponse> {
  // Existence first, so an unknown or cross-company worker costs only the
  // two cheap lookups and never the unbounded send and arrival reads.
  const [workerRows, companyRows] = await Promise.all([
    db
      .select({ id: parties.id, name: parties.name })
      .from(parties)
      .where(and(eq(parties.id, workerId), isNull(parties.deletedAt)))
      .limit(1),
    db
      .select({ id: companies.id })
      .from(companies)
      .where(and(eq(companies.id, companyId), isNull(companies.deletedAt)))
      .limit(1),
  ]);

  const [worker] = workerRows;
  const [company] = companyRows;
  if (!company || !worker) throw new JobWorkError("not_found");

  const [openingsRows, sendRows, arrivalOutputRows] = await Promise.all([
    db
      .select({
        quality: workerQualityOpenings.quality,
        openingKg: workerQualityOpenings.openingKg,
      })
      .from(workerQualityOpenings)
      .where(
        and(
          eq(workerQualityOpenings.companyId, companyId),
          eq(workerQualityOpenings.workerId, workerId),
        ),
      ),
    db
      .select({
        id: jobSends.id,
        // Only the quality and weight are read, so extract those scalars
        // instead of shipping the whole send document. A stored JSON null
        // denier must stay SQL null (plain `json_unquote` returns the text
        // 'null'), so the batch denier fallback below still applies.
        denier: sql<
          string | null
        >`case when json_type(json_extract(${jobSends.data}, '$.denier')) is null or json_type(json_extract(${jobSends.data}, '$.denier')) = 'NULL' then null else json_unquote(json_extract(${jobSends.data}, '$.denier')) end`,
        netKg: sql<
          number | null
        >`cast(json_extract(${jobSends.data}, '$.netKg') as double)`,
        batchDenier: batches.denier,
      })
      .from(jobSends)
      .leftJoin(batches, eq(batches.id, jobSends.sourceBatchId))
      .where(
        and(eq(jobSends.companyId, companyId), eq(jobSends.workerId, workerId)),
      ),
    db
      .select({
        arrivalId: workerArrivals.id,
        arrivalNetKg: workerArrivals.netKg,
        outputId: workerReturnOutputs.id,
        outputDenier: workerReturnOutputs.denier,
        outputNetKg: workerReturnOutputs.netKg,
      })
      .from(workerArrivals)
      .innerJoin(
        workerReturnOutputs,
        eq(workerReturnOutputs.arrivalId, workerArrivals.id),
      )
      .where(
        and(
          eq(workerArrivals.companyId, companyId),
          eq(workerArrivals.workerId, workerId),
        ),
      ),
  ]);

  const sendDenierById = new Map<string, string | null>();
  const sends: { quality: string | null; netKg: number }[] = [];
  for (const row of sendRows) {
    const parsedDenier: string | null = row.denier ?? row.batchDenier ?? null;
    const parsedNetKg =
      typeof row.netKg === "number" && Number.isFinite(row.netKg)
        ? row.netKg
        : 0;
    sendDenierById.set(row.id, parsedDenier);
    if (parsedNetKg > 0) {
      sends.push({ quality: parsedDenier, netKg: parsedNetKg });
    }
  }

  const outputIds = arrivalOutputRows.map((row) => row.outputId);
  const sourceLinks = outputIds.length
    ? await db
        .select({
          outputId: workerReturnSources.outputId,
          sendId: workerReturnSources.sendId,
          netKg: workerReturnSources.netKg,
          sendDenier: batches.denier,
        })
        .from(workerReturnSources)
        .leftJoin(batches, eq(batches.id, workerReturnSources.sourceBatchId))
        .where(inArray(workerReturnSources.outputId, outputIds))
        .orderBy(
          asc(workerReturnSources.outputId),
          asc(workerReturnSources.sendId),
        )
    : [];

  const linksByOutput = new Map<string, typeof sourceLinks>();
  for (const link of sourceLinks) {
    const group = linksByOutput.get(link.outputId) ?? [];
    group.push(link);
    linksByOutput.set(link.outputId, group);
  }

  const arrivalCount = new Map<string, number>();
  for (const row of arrivalOutputRows) {
    arrivalCount.set(row.arrivalId, (arrivalCount.get(row.arrivalId) ?? 0) + 1);
  }

  const returns: { quality: string | null; netKg: number | null }[] = [];
  for (const row of arrivalOutputRows) {
    const portionCount = arrivalCount.get(row.arrivalId) ?? 1;
    const effectiveNetKg =
      row.outputNetKg !== null
        ? row.outputNetKg
        : portionCount === 1
          ? row.arrivalNetKg
          : null;
    const links = linksByOutput.get(row.outputId) ?? [];
    const linkDenier = (link: (typeof sourceLinks)[number]) =>
      sendDenierById.get(link.sendId) ?? link.sendDenier ?? null;

    // A missing weight is neither zero nor a guess: the portion still counts
    // on its quality so the closing figure reads unknown instead of overstated.
    if (effectiveNetKg === null) {
      returns.push({
        quality: row.outputDenier?.trim()
          ? row.outputDenier
          : links[0]
            ? linkDenier(links[0])
            : null,
        netKg: null,
      });
      continue;
    }
    if (effectiveNetKg <= 0) continue;

    if (row.outputDenier?.trim()) {
      returns.push({ quality: row.outputDenier, netKg: effectiveNetKg });
      continue;
    }

    const splitLinks = links.filter((link) => link.netKg !== null);
    if (splitLinks.length > 0 && splitLinks.length === links.length) {
      for (const link of splitLinks) {
        if (link.netKg !== null && link.netKg > 0) {
          returns.push({ quality: linkDenier(link), netKg: link.netKg });
        }
      }
      continue;
    }

    if (links.length > 0) {
      // Credit only the link weights that are known. A link without a
      // weight stays unweighed: the rest of the portion is unknown, so
      // crediting the whole output to the first send would overstate it.
      for (const link of links) {
        if (link.netKg !== null) {
          if (link.netKg > 0)
            returns.push({ quality: linkDenier(link), netKg: link.netKg });
        } else {
          returns.push({ quality: linkDenier(link), netKg: null });
        }
      }
      continue;
    }

    returns.push({
      quality: null,
      netKg: effectiveNetKg,
    });
  }

  const ledger = computeWorkerQualityLedger({
    openings: openingsRows,
    sends,
    returns,
  });

  return workerQualityLedgerResponseSchema.parse({
    companyId,
    workerId: worker.id,
    workerName: worker.name,
    ...ledger,
  });
}

export async function upsertWorkerQualityOpening(
  db: Database,
  input: WorkerQualityOpeningUpsertInput,
  auth: AuthContext,
): Promise<WorkerQualityLedgerResponse> {
  if (input.workerId === IN_HOUSE_PARTY_ID)
    throw new JobWorkError("invalid_job_work");

  const quality = normalizeQualityKey(input.quality);
  const openingKg = roundJobKg(input.openingKg);

  await businessTransaction(db, auth, "job_work.manage", async (tx) => {
    const [company] = await tx
      .select({ id: companies.id })
      .from(companies)
      .where(
        and(eq(companies.id, input.companyId), isNull(companies.deletedAt)),
      );
    const [worker] = await tx
      .select({ id: parties.id })
      .from(parties)
      .where(and(eq(parties.id, input.workerId), isNull(parties.deletedAt)));
    if (!company || !worker) throw new JobWorkError("not_found");

    const now = toIso(new Date());
    await tx
      .insert(workerQualityOpenings)
      .values({
        id: generateId(),
        companyId: input.companyId,
        workerId: input.workerId,
        quality,
        openingKg,
        updatedBy: auth.userId,
        updatedAt: now,
      })
      .onDuplicateKeyUpdate({
        set: {
          openingKg,
          updatedBy: auth.userId,
          updatedAt: now,
        },
      });
  });

  return readWorkerQualityLedger(db, input.companyId, input.workerId);
}
