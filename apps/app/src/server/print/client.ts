/**
 * The print desk as the rest of the server calls it. Anything that wants to
 * print later calls `printDesk` with a person who may see the record. Without
 * the desk, or past its free allowance, callers get null and the app goes on.
 */
import { and, eq, isNull } from "drizzle-orm";
import { canView, type AccessHolder } from "@kataria-syntex/shared/access";
import type { PrintTarget } from "@kataria-syntex/shared/printing-core";
import { operationRecords } from "../db/schema";
import type { Env } from "../env";
import type { Database } from "../lib/db";
import type { LineOwner } from "./desk";

/** One desk for the business. */
const DESK_NAME = "main";

export function printDesk(env: Env) {
  const desks = env.PRINT_DESK;
  return desks
    ? // The factory is in India, so the desk is made in Asia.
      desks.get(desks.idFromName(DESK_NAME), { locationHint: "apac" })
    : null;
}

export type PrintDeskStub = NonNullable<ReturnType<typeof printDesk>>;

/** Runs one call; null when there is no desk or it does not answer. */
export async function askDesk<T>(
  env: Env,
  call: (desk: PrintDeskStub) => Promise<T>,
): Promise<{ answer: T } | null> {
  const desk = printDesk(env);
  if (!desk) return null;
  try {
    return { answer: await call(desk) };
  } catch {
    return null;
  }
}

/**
 * Ends the lines of a session, device or person as soon as their access has
 * gone. Called after the change is saved and never fails it: a line that stays
 * can still not read a record, because every read checks the session again.
 */
export async function dropPrintLines(
  env: Env,
  whose: Partial<LineOwner>,
): Promise<void> {
  await askDesk(env, (desk) => desk.drop(whose));
}

/** Who may see a challan may print it, here or on another PC. */
export const mayPrint = (person: AccessHolder, kind: PrintTarget["kind"]) =>
  canView(person, kind === "job_work" ? "job_work" : "challans");

export async function printableRecordExists(
  db: Database,
  { company, kind, record }: PrintTarget,
): Promise<boolean> {
  const rows = await db
    .select({ id: operationRecords.id })
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.id, record),
        eq(operationRecords.kind, kind),
        eq(operationRecords.companyId, company),
        isNull(operationRecords.deletedAt),
      ),
    )
    .limit(1);
  return rows.length > 0;
}
