import { and, eq, isNull } from "drizzle-orm";
import {
  colorMap,
  deliveryChallanView,
} from "@kataria-syntex/shared/challan-view";
import type { JobSend } from "@kataria-syntex/shared/job-work";
import { SHARED_LINK_CODE_PATTERN } from "@kataria-syntex/shared/shared-documents";
import { challanRecordSchema } from "@kataria-syntex/shared/packing-challan";
import type {
  SharedChallan,
  SharedDeliveryChallan,
} from "@kataria-syntex/shared/shared-documents";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import { jobSends, operationRecords, sharedDocumentLinks } from "../db/schema";
import { toIso } from "../lib/datetime";
import type { Database, Transaction } from "../lib/db";
import { generateId, generateToken } from "../lib/token";
import { JobWorkError } from "./job-work-calculations";
import { readJobSend } from "./job-work";
import { listMasters, listPartyMasters } from "./masters";
import { RegisterError } from "./operation-register-rules";

/** The printed challan fields, copied one by one so nothing else can leave. */
function toSharedChallan(send: JobSend): SharedChallan {
  return {
    number: send.number,
    date: send.date,
    companyName: send.companyName,
    companyAddress: send.companyAddress,
    companyGstin: send.companyGstin,
    companyPan: send.companyPan,
    companyMobile: send.companyMobile,
    companyTerms: send.companyTerms,
    workerName: send.workerName,
    workerAddress: send.workerAddress,
    workerGstin: send.workerGstin,
    ownerName: send.ownerName,
    bags: send.bags,
    cones: send.cones,
    grossKg: send.grossKg,
    lessKg: send.lessKg,
    netKg: send.netKg,
    ...(send.allowanceKg != null ? { allowanceKg: send.allowanceKg } : {}),
    denier: send.denier,
    lotNo: send.lotNo,
    tubeTare: send.tubeTare,
    bagTare: send.bagTare,
    manualLess: send.manualLess,
    remarks: send.remarks,
    byName: send.byName,
    rows: send.rows.map((row) => ({
      cones: row.cones,
      colorName: row.colorName,
      ...(row.plannedKg != null ? { plannedKg: row.plannedKg } : {}),
      ...(row.deliveryPartyName
        ? { deliveryPartyName: row.deliveryPartyName }
        : {}),
    })),
  };
}

/**
 * Lock the send before touching its links: the send row and each link row are
 * read `for update`, so two staff printing at once cannot leave two active
 * codes, and a revoke cannot race a fresh link.
 */
async function lockSend(tx: Transaction, sendId: string) {
  const [row] = await tx
    .select({ id: jobSends.id, companyId: jobSends.companyId })
    .from(jobSends)
    .where(eq(jobSends.id, sendId))
    .for("update");
  if (!row) throw new JobWorkError("not_found");
  return row;
}

/** One active code per send: the same code comes back until it is turned off. */
export async function getOrCreateChallanLink(
  db: Database,
  auth: AuthContext,
  sendId: string,
): Promise<string> {
  return businessTransaction(db, auth, "job_work.manage", async (tx) => {
    const send = await lockSend(tx, sendId);
    const [active] = await tx
      .select({ code: sharedDocumentLinks.code })
      .from(sharedDocumentLinks)
      .where(
        and(
          eq(sharedDocumentLinks.jobSendId, send.id),
          isNull(sharedDocumentLinks.revokedAt),
        ),
      )
      .for("update");
    if (active) return active.code;
    // 32 random bytes as base64url: the link code carries 256 bits of guess space.
    const code = generateToken();
    await tx.insert(sharedDocumentLinks).values({
      id: generateId(),
      companyId: send.companyId,
      jobSendId: send.id,
      code,
      createdBy: auth.userId,
      createdAt: toIso(new Date()),
    });
    return code;
  });
}

/** Turning the link off is idempotent; the next print or copy makes a new code. */
export async function revokeChallanLink(
  db: Database,
  auth: AuthContext,
  sendId: string,
): Promise<void> {
  await businessTransaction(db, auth, "job_work.manage", async (tx) => {
    const send = await lockSend(tx, sendId);
    await tx
      .update(sharedDocumentLinks)
      .set({ revokedAt: toIso(new Date()), revokedBy: auth.userId })
      .where(
        and(
          eq(sharedDocumentLinks.jobSendId, send.id),
          isNull(sharedDocumentLinks.revokedAt),
        ),
      );
  });
}

async function lockOperationChallan(tx: Transaction, challanId: string) {
  const [row] = await tx
    .select({ id: operationRecords.id, companyId: operationRecords.companyId })
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.id, challanId),
        eq(operationRecords.kind, "challan"),
        isNull(operationRecords.deletedAt),
      ),
    )
    .for("update");
  if (!row?.companyId) throw new RegisterError("not_found", 404);
  return { id: row.id, companyId: row.companyId };
}

/** One active code per saved challan: the same code comes back until turned off. */
export async function getOrCreateOperationChallanLink(
  db: Database,
  auth: AuthContext,
  challanId: string,
): Promise<string> {
  return businessTransaction(db, auth, "challans.manage", async (tx) => {
    const challan = await lockOperationChallan(tx, challanId);
    const [active] = await tx
      .select({ code: sharedDocumentLinks.code })
      .from(sharedDocumentLinks)
      .where(
        and(
          eq(sharedDocumentLinks.challanId, challan.id),
          isNull(sharedDocumentLinks.revokedAt),
        ),
      )
      .for("update");
    if (active) return active.code;
    const code = generateToken();
    await tx.insert(sharedDocumentLinks).values({
      id: generateId(),
      companyId: challan.companyId,
      challanId: challan.id,
      code,
      createdBy: auth.userId,
      createdAt: toIso(new Date()),
    });
    return code;
  });
}

/** Turning an operation challan's link off is idempotent. */
export async function revokeOperationChallanLink(
  db: Database,
  auth: AuthContext,
  challanId: string,
): Promise<void> {
  await businessTransaction(db, auth, "challans.manage", async (tx) => {
    const challan = await lockOperationChallan(tx, challanId);
    await tx
      .update(sharedDocumentLinks)
      .set({ revokedAt: toIso(new Date()), revokedBy: auth.userId })
      .where(
        and(
          eq(sharedDocumentLinks.challanId, challan.id),
          isNull(sharedDocumentLinks.revokedAt),
        ),
      );
  });
}

async function readSharedOperationChallan(
  db: Database,
  companyId: string,
  challanId: string,
): Promise<SharedDeliveryChallan | null> {
  const [row] = await db
    .select({ data: operationRecords.data })
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.id, challanId),
        eq(operationRecords.kind, "challan"),
        eq(operationRecords.companyId, companyId),
        isNull(operationRecords.deletedAt),
      ),
    )
    .limit(1);
  if (!row) return null;
  const record = challanRecordSchema.parse(JSON.parse(row.data));
  const partyIds = [
    ...new Set(
      [
        record.partyId,
        record.consigneePartyId,
        record.throughPartyId,
        record.brokerId,
      ].filter((value): value is string => Boolean(value)),
    ),
  ];
  const colorIds = [
    ...new Set(
      record.rows
        .map((item) => item.colorId)
        .filter((value): value is string => Boolean(value)),
    ),
  ];
  // The company, the parties and the colors are independent reads on one
  // top-level request. Party masters read their locations and worker settings
  // together, and the printed view only reads a color's name, code and shade
  // system, so the large recipe JSON never leaves the database.
  const [companyRows, partyList, colorList] = await Promise.all([
    listMasters(db, "company", companyId),
    partyIds.length ? listPartyMasters(db, partyIds) : [],
    colorIds.length
      ? listMasters(db, "color", colorIds, { includeRecipes: false })
      : [],
  ]);
  const [company] = companyRows;
  const partyById = new Map(partyList.map((item) => [item.id, item]));
  const view = deliveryChallanView(record, {
    company: company ?? null,
    companyName: company?.name ?? "",
    party: partyById.get(record.partyId) ?? null,
    consignee: record.consigneePartyId
      ? (partyById.get(record.consigneePartyId) ?? null)
      : null,
    through: record.throughPartyId
      ? (partyById.get(record.throughPartyId) ?? null)
      : null,
    broker: record.brokerId ? (partyById.get(record.brokerId) ?? null) : null,
    colors: colorMap(colorList),
  });
  return {
    kind: "challan",
    title: view.title,
    number: view.number,
    date: view.date,
    financialYear: view.financialYear,
    firm: view.firm,
    party: view.party.printName
      ? view.party
      : { name: "", address: "", mobile: "", gstin: "", printName: false },
    deliveryAt: view.deliveryAt,
    vehicleNo: view.vehicleNo,
    driver: view.driver,
    ewayBillNo: view.ewayBillNo,
    hsnCode: view.hsnCode,
    remarks: view.remarks,
    through: view.through,
    ppRrMrNo: view.ppRrMrNo,
    lrNo: view.lrNo,
    broker: view.broker,
    buyersOrderNo: view.buyersOrderNo,
    invoiceNo: view.invoiceNo,
    rows: view.rows,
  };
}

/**
 * Thrown in place of any database failure while reading a shared challan.
 * Driver errors quote the SQL with its values, which here include the link
 * code; this error carries no message detail and no cause, so nothing that
 * logs or forwards it can reveal the code.
 */
export class SharedDocumentReadError extends Error {
  constructor() {
    super("shared_document_read_failed");
    this.name = "SharedDocumentReadError";
  }
}

/**
 * The document Worker's only read: live printed-challan fields, or the single
 * "not available" answer shared by bad, unknown, revoked and missing links.
 * The record is re-read every time, so an amended challan shows as it is now.
 */
export async function readSharedChallan(
  db: Database,
  code: string,
): Promise<SharedChallan | null> {
  if (!SHARED_LINK_CODE_PATTERN.test(code)) return null;
  try {
    const [link] = await db
      .select({
        jobSendId: sharedDocumentLinks.jobSendId,
        challanId: sharedDocumentLinks.challanId,
        companyId: sharedDocumentLinks.companyId,
      })
      .from(sharedDocumentLinks)
      .where(
        and(
          eq(sharedDocumentLinks.code, code),
          isNull(sharedDocumentLinks.revokedAt),
        ),
      );
    if (!link) return null;
    if (link.jobSendId) {
      const send = await readJobSend(db, link.companyId, link.jobSendId);
      return send ? toSharedChallan(send) : null;
    }
    if (link.challanId) {
      return readSharedOperationChallan(db, link.companyId, link.challanId);
    }
    return null;
  } catch {
    throw new SharedDocumentReadError();
  }
}
