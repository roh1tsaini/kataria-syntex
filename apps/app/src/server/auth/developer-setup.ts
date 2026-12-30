/**
 * /setup: the developer's account, on an empty database only, with its
 * 5-minute code. A repeated /setup re-issues a code only for the same number
 * while that account is still waiting for its first sign-in.
 */
import { eq, sql } from "drizzle-orm";
import { NO_ACCESS } from "@kataria-syntex/shared/access";
import type { AuthUser } from "@kataria-syntex/shared/auth-core";
import type { IssuedCode } from "@kataria-syntex/shared/users";
import { appSettings, users } from "../db/schema";
import type { Database } from "../lib/db";
import { normalizePhone } from "../lib/phone";
import { generateId } from "../lib/token";
import { recordHistory, type HistoryRecord } from "../modules/history";
import { AuthFlowError } from "./errors";
import { managedTransaction, type Manager } from "./management";
import { issueCodeInTx, SETUP_CODE_TTL_MS } from "./sign-in-code";
import { toAuthUser } from "./users";

/** TiDB has no gap locks, so two first setups serialize on this one row. */
const SETUP_LOCK_KEY = "developer_setup";

export async function setupDeveloper(
  db: Database,
  manager: Manager & { source: "telegram" },
  mobile: string,
  secret: string | undefined,
): Promise<{ user: AuthUser; issued: IssuedCode }> {
  const phone = normalizePhone(mobile);
  if (!phone) throw new AuthFlowError("invalid_identifier");
  return managedTransaction(db, manager, null, async (tx, authority) => {
    // Only the developer's private chat passes this for a developer account.
    authority.assert({ role: "developer" }, "details");
    const at = new Date().toISOString();
    await tx
      .insert(appSettings)
      .values({ key: SETUP_LOCK_KEY, value: "", updatedAt: at })
      .onDuplicateKeyUpdate({ set: { key: sql`${appSettings.key}` } });
    await tx
      .select({ key: appSettings.key })
      .from(appSettings)
      .where(eq(appSettings.key, SETUP_LOCK_KEY))
      .limit(1)
      .for("update");
    const existing = (
      await tx
        .select({
          id: users.id,
          name: users.name,
          phone: users.phone,
          email: users.email,
          role: users.role,
          access: users.access,
          status: users.status,
          authVersion: users.authVersion,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(eq(users.role, "developer"))
        .limit(1)
        .for("update")
    )[0];
    const records: HistoryRecord[] = [];
    let row = existing;
    if (row) {
      if (row.phone !== phone || row.status !== "pending")
        throw new AuthFlowError("invalid_request");
    } else {
      const anyone = (
        await tx.select({ id: users.id }).from(users).limit(1)
      )[0];
      if (anyone) throw new AuthFlowError("invalid_request");
      row = {
        id: generateId(),
        name: manager.telegram.firstName.trim().slice(0, 100) || "Main admin",
        phone,
        email: null,
        role: "developer",
        access: JSON.stringify(NO_ACCESS),
        status: "pending",
        authVersion: 1,
        createdAt: at,
      };
      await tx.insert(users).values({ ...row, updatedAt: at });
      records.push({
        area: "users",
        action: "added",
        entityId: row.id,
        title: "Main admin account",
      });
    }
    const user = toAuthUser(row);
    const issued = await issueCodeInTx(tx, user, secret, SETUP_CODE_TTL_MS);
    records.push({
      area: "users",
      action: "added",
      entityId: user.id,
      title: `Sign-in code for ${user.name}`,
    });
    await recordHistory(tx, authority.history, records);
    return { user, issued };
  });
}
