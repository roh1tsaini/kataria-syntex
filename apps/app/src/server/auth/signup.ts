import { and, eq, gt, isNotNull, isNull, lt } from "drizzle-orm";
import { otpCodes, users } from "../db/schema";
import { changedRows, type Database } from "../lib/db";
import type { Identifier } from "../lib/identifier";
import { OTP_MAX_ATTEMPTS } from "./otp";
import { registrationsEnabled } from "./registration";

type SignupInput = {
  userId: string;
  identifier: Identifier;
  name: string;
  passwordHash: string;
  otpId: string;
  otpHash: string;
};

/** Consume the proof only when the account insert commits successfully. */
export async function createUserWithOtp(
  db: Database,
  input: SignupInput,
): Promise<"ok" | "registration_closed" | "otp_not_verified"> {
  return db.transaction(async (tx) => {
    if (!(await registrationsEnabled(tx, true))) return "registration_closed";
    const now = new Date().toISOString();
    const consumed = await tx
      .update(otpCodes)
      .set({ consumedAt: now })
      .where(
        and(
          eq(otpCodes.id, input.otpId),
          eq(otpCodes.identifier, input.identifier.value),
          eq(otpCodes.code, input.otpHash),
          isNull(otpCodes.consumedAt),
          isNotNull(otpCodes.verifiedAt),
          lt(otpCodes.attempts, OTP_MAX_ATTEMPTS),
          gt(otpCodes.expiresAt, now),
        ),
      );
    if (changedRows(consumed) !== 1) return "otp_not_verified";
    await tx.insert(users).values({
      id: input.userId,
      phone: input.identifier.type === "phone" ? input.identifier.value : null,
      email: input.identifier.type === "email" ? input.identifier.value : null,
      name: input.name,
      passwordHash: input.passwordHash,
      createdAt: now,
      updatedAt: now,
    });
    return "ok";
  });
}
