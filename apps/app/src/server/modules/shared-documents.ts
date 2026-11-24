import { and, eq, isNull } from "drizzle-orm";
import {
  SHARED_LINK_CODE_PATTERN,
  type JobSend,
  type SharedChallan,
} from "@kataria-syntex/shared";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import { jobSends, sharedDocumentLinks } from "../db/schema";
import { toIso } from "../lib/datetime";
import type { Database, Db, Transaction } from "../lib/db";
import { generateId, generateToken } from "../lib/token";
import { JobWorkError } from "./job-work-calculations";
import { readJobSend } from "./job-work";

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
 * The send is re-read every time, so an amended challan shows as it is now.
 */
export async function readSharedChallan(
  db: Db,
  code: string,
): Promise<SharedChallan | null> {
  if (!SHARED_LINK_CODE_PATTERN.test(code)) return null;
  try {
    const [link] = await db
      .select({
        jobSendId: sharedDocumentLinks.jobSendId,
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
    const send = await readJobSend(db, link.companyId, link.jobSendId);
    return send ? toSharedChallan(send) : null;
  } catch {
    throw new SharedDocumentReadError();
  }
}
