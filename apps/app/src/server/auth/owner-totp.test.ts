import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  beginOwnerEnrollment,
  confirmOwnerEnrollment,
  consumeOwnerTotp,
} from "./owner-totp";
import { encryptTotpSecret, totpCode } from "./totp";

const key = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const now = 1_800_000_000_000;
const secret = "JBSWY3DPEHPK3PXP";
const expiry = new Date(now + 300_000).toISOString();
type Step = {
  query: RegExp;
  row?: Record<string, string | number | null>;
  changed?: number;
  inspect?: (body: unknown) => void;
};
const begin: Step = { query: /^BEGIN$/ };
const commit: Step = { query: /^COMMIT$/ };
const rollback: Step = { query: /^ROLLBACK$/ };
function user(role = "super_admin", status = "active"): Step {
  return {
    query: /^select .* from `users`.*for update$/,
    row: {
      id: "owner",
      name: "Owner",
      phone: null,
      email: null,
      role,
      status,
      permission_version: 1,
      approved_by: null,
      approved_at: null,
    },
  };
}
function setting(id = "owner"): Step {
  return { query: /^select .* from `app_settings`/, row: { value: id } };
}
function credential(row?: Record<string, string | number | null>): Step {
  return { query: /^select .* from `owner_authenticators`.*for update$/, row };
}
function dbFor(steps: Step[]) {
  let index = 0;
  const client = connect({
    host: "database.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async (_url, init) => {
      const body: unknown = JSON.parse(init?.body ?? "{}");
      if (
        !body ||
        typeof body !== "object" ||
        !("query" in body) ||
        typeof body.query !== "string"
      )
        throw new Error("bad request");
      const step = steps[index++];
      if (!step) throw new Error(`unexpected query ${body.query}`);
      expect(body.query).toMatch(step.query);
      if (index > 1) expect(init?.headers["TiDB-Session"]).toBe("test-session");
      step.inspect?.(body);
      const entries = Object.entries(step.row ?? {});
      return Response.json(
        {
          rows: step.row
            ? [
                entries.map(([, value]) =>
                  value === null ? null : String(value),
                ),
              ]
            : [],
          types: entries.map(([name, value]) => ({
            name,
            type: typeof value === "number" ? "INT" : "VARCHAR",
          })),
          rowsAffected: step.changed ?? 0,
        },
        { headers: { "TiDB-Session": "test-session" } },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(index).toBe(steps.length),
  };
}
function row(
  encrypted: string | null,
  pending: string | null = null,
  request: string | null = null,
  expires: string | null = null,
  counter = -1,
) {
  return {
    user_id: "owner",
    encrypted_secret: encrypted,
    last_counter: counter,
    pending_secret: pending,
    pending_request_id: request,
    pending_expires_at: expires,
    updated_at: new Date(now).toISOString(),
  };
}

describe("owner TOTP TiDB transaction contracts", () => {
  test("staging stores ciphertext only and same request returns the pending secret", async () => {
    let stored = "";
    const first = dbFor([
      begin,
      user("packer", "pending"),
      setting(),
      credential(),
      {
        query: /^insert into `owner_authenticators`/,
        changed: 1,
        inspect: (body) => {
          stored = JSON.stringify(body);
        },
      },
      commit,
    ]);
    const enrollment = await first.db.transaction((tx) =>
      beginOwnerEnrollment(tx, "owner", "request", key, now),
    );
    first.done();
    expect(stored).not.toContain(enrollment.secret);
    const envelope = await encryptTotpSecret(enrollment.secret, "owner", key);
    const second = dbFor([
      begin,
      user("packer", "pending"),
      setting(),
      credential(row(null, envelope, "request", expiry)),
      commit,
    ]);
    expect(
      await second.db.transaction((tx) =>
        beginOwnerEnrollment(tx, "owner", "request", key, now),
      ),
    ).toEqual(enrollment);
    second.done();
  });
  test("owner mismatch, disabled account and staff consume are denied", async () => {
    for (const steps of [
      [begin, user(), setting("other"), commit],
      [begin, user("super_admin", "disabled"), setting(), commit],
      [begin, user("packer"), setting(), commit],
    ]) {
      const fixture = dbFor(steps);
      expect(
        await fixture.db.transaction((tx) =>
          consumeOwnerTotp(tx, "owner", "123456", key, now),
        ),
      ).toBeNull();
      fixture.done();
    }
  });
  test("confirmation rejects wrong proof, expired or mismatched requests", async () => {
    const envelope = await encryptTotpSecret(secret, "owner", key);
    for (const [request, expires, code] of [
      ["request", expiry, "bad"],
      ["other", expiry, "bad"],
      ["request", new Date(now).toISOString(), "bad"],
    ]) {
      const fixture = dbFor([
        begin,
        user(),
        setting(),
        credential(row(null, envelope, request, expires)),
        commit,
      ]);
      expect(
        await fixture.db.transaction((tx) =>
          confirmOwnerEnrollment(tx, "owner", "request", code, key, now),
        ),
      ).toBeNull();
      fixture.done();
    }
  });
  test("replacement preserves active secret until successful conditional promotion", async () => {
    const old = await encryptTotpSecret(secret, "owner", key);
    const next = await encryptTotpSecret(
      "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
      "owner",
      key,
    );
    const code = await totpCode(
      "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
      now / 30_000,
    );
    for (const changed of [0, 1]) {
      const fixture = dbFor([
        begin,
        user(),
        setting(),
        credential(row(old, next, "request", expiry, 999)),
        {
          query:
            /^update `owner_authenticators` set .* where .*`pending_request_id`.*`pending_secret`.*`pending_expires_at`/,
          changed,
          inspect: (body) => {
            expect(JSON.stringify(body)).toContain(next);
          },
        },
        commit,
      ]);
      expect(
        await fixture.db.transaction((tx) =>
          confirmOwnerEnrollment(tx, "owner", "request", code, key, now),
        ),
      ).toBe(changed ? now / 30_000 : null);
      fixture.done();
    }
    const staging = dbFor([
      begin,
      user(),
      setting(),
      credential(row(old, null, null, null, 999)),
      {
        query: /^update `owner_authenticators` set /,
        changed: 1,
        inspect: (body) => {
          const text = JSON.stringify(body);
          expect(text).not.toContain("encrypted_secret");
          expect(text).not.toContain("last_counter");
        },
      },
      commit,
    ]);
    await staging.db.transaction((tx) =>
      beginOwnerEnrollment(tx, "owner", "new", key, now),
    );
    staging.done();
  });
  test("consume rejects replay and lost compare-and-set", async () => {
    const envelope = await encryptTotpSecret(secret, "owner", key);
    const counter = now / 30_000;
    const code = await totpCode(secret, counter);
    for (const [last, changed] of [
      [counter, 0],
      [counter - 1, 0],
      [counter - 1, 1],
    ]) {
      const steps: Step[] = [
        begin,
        user(),
        setting(),
        credential(row(envelope, null, null, null, last)),
      ];
      if (last < counter)
        steps.push({
          query:
            /^update `owner_authenticators` set .* where .*`encrypted_secret`.*`last_counter`/,
          changed,
        });
      steps.push(commit);
      const fixture = dbFor(steps);
      expect(
        await fixture.db.transaction((tx) =>
          consumeOwnerTotp(tx, "owner", code, key, now),
        ),
      ).toBe(changed ? counter : null);
      fixture.done();
    }
  });
  test("transaction rolls back after promotion if caller fails", async () => {
    const envelope = await encryptTotpSecret(secret, "owner", key);
    const code = await totpCode(secret, now / 30_000);
    const fixture = dbFor([
      begin,
      user(),
      setting(),
      credential(row(null, envelope, "request", expiry)),
      { query: /^update `owner_authenticators`/, changed: 1 },
      rollback,
    ]);
    await expect(
      fixture.db.transaction(async (tx) => {
        await confirmOwnerEnrollment(tx, "owner", "request", code, key, now);
        throw new Error("caller failure");
      }),
    ).rejects.toThrow("caller failure");
    fixture.done();
  });
  test("invalid encryption configuration is sanitized", async () => {
    const fixture = dbFor([begin, rollback]);
    await expect(
      fixture.db.transaction((tx) =>
        beginOwnerEnrollment(tx, "owner", "request", "invalid", now),
      ),
    ).rejects.toMatchObject({ code: "auth_not_ready", status: 503 });
    fixture.done();
  });
});
