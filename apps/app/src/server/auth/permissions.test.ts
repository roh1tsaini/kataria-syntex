import { describe, expect, test } from "bun:test";
import { testFirm } from "../db/firm-fixture";
import { AuthorizationError, businessTransaction } from "./permissions";

describe("business write authority", () => {
  const write = ({ db, auth }: ReturnType<typeof testFirm>) =>
    businessTransaction(db, auth, async () => "saved");

  test("an active user, device and session can write, under one locking read", async () => {
    const firm = testFirm();
    expect(await write(firm)).toBe("saved");
    expect(firm.queries).toHaveLength(3);
    expect(firm.queries[1]).toMatch(/for update$/);
  });

  test.each([
    "update users set status = 'disabled'",
    "update users set auth_version = 2",
    "update devices set revoked_at = '2026-11-01T00:00:00.000Z'",
    "update devices set user_id = 'other'",
    "update sessions set revoked_at = '2026-11-01T00:00:00.000Z'",
    "update sessions set expires_at = '2026-11-01T00:00:00.000Z'",
  ])("refuses and rolls back after: %s", async (change) => {
    const firm = testFirm();
    firm.sqlite.exec(change);
    await expect(write(firm)).rejects.toBeInstanceOf(AuthorizationError);
    expect(firm.queries.at(-1)).toBe("ROLLBACK");
  });
});
