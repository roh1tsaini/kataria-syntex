import { registrationsEnabled } from "./registration";
import { createQrLogin } from "./qr-login";
import { AuthFlowError } from "./errors";
import type { Database } from "../lib/db";
import type { DeviceMeta } from "./session";

/** Public enrollment creates a waiting request. Only the Super Admin can create or activate the staff account. */
export async function requestEnrollment(
  db: Database,
  phone: string,
  name: string,
  hash: string,
  meta: DeviceMeta,
) {
  return db.transaction(async (tx) => {
    if (!(await registrationsEnabled(tx, true)))
      throw new AuthFlowError("registration_closed", 403);
    return createQrLogin(
      tx,
      { type: "phone", value: phone },
      hash,
      meta,
      "staff",
      name,
    );
  });
}
