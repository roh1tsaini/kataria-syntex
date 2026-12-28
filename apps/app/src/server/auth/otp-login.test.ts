import { describe, expect, test } from "bun:test";
import {
  isLoginCode,
  LOGIN_CODE_ALPHABET,
  normalizeLoginCode,
} from "@kataria-syntex/shared/auth-core";
import type { Notice } from "../lib/delivery/index";
import { generateLoginCode, sha256Hex } from "../lib/token";
import type { TestTidb } from "../lib/test-tidb";
import { setupDeveloper } from "./developer-setup";
import { AuthFlowError, AuthorizationError } from "./errors";
import { claimLogin, listSignInRequests, startLogin } from "./otp-login";
import {
  appManager,
  env,
  PEOPLE,
  telegramManager,
  world,
  type Person,
} from "./test-world";
import { createUserCode, resetUser, setUserBlocked, updateUser } from "./users";

const SECRET = env.TOTP_ENCRYPTION_KEY;
const meta = (installationId = "installation-new-0001") => ({
  installationId,
  platform: "web",
  label: "Office browser",
});

async function start(t: TestTidb, identifier: string, installation?: string) {
  const request = {
    requestId: crypto.randomUUID(),
    claimSecret: "A".repeat(43),
  };
  const result = await startLogin(
    t.db,
    { ...request, identifier },
    meta(installation),
  );
  return { ...request, ...result, installation };
}
type Challenge = Awaited<ReturnType<typeof start>>;

const claim = (t: TestTidb, challenge: Challenge, code: string) =>
  claimLogin(
    t.db,
    {
      requestId: challenge.requestId,
      claimSecret: challenge.claimSecret,
      code,
      ticket: "",
    },
    meta(challenge.installation),
    SECRET,
  );

const codeOf = (notice: Notice | null) => {
  if (!notice || !("code" in notice)) throw new Error("no_code_was_sent");
  return notice.code;
};
const phone = (person: Person) => PEOPLE[person].phone;
const createCode = async (t: TestTidb, person: Person = "staff") =>
  (await createUserCode(t.db, appManager("admin"), PEOPLE[person].id, SECRET))
    .issued;
/** A code that is certainly not `code`. */
const wrong = (code: string) =>
  `${code.startsWith("A") ? "B" : "A"}${code.slice(1)}`;

describe("codes", () => {
  test("are 8 unambiguous characters, evenly drawn", () => {
    const seen = new Set<string>();
    for (let index = 0; index < 2000; index++) {
      const code = generateLoginCode();
      expect(isLoginCode(code)).toBe(true);
      for (const char of code) seen.add(char);
    }
    expect(seen.size).toBe(LOGIN_CODE_ALPHABET.length);
    expect(normalizeLoginCode(" k7mp-4xrt ")).toBe("K7MP4XRT");
  });
});

describe("a requested code", () => {
  test("is delivered with the person, role and device, and works once", async () => {
    const t = world();
    const challenge = await start(t, "9000000004");
    expect(challenge.notice).toMatchObject({
      kind: "sign-in-code",
      person: { name: "Ravi", role: "staff", phone: "+919000000004" },
      deviceLabel: "Office browser",
    });
    const code = codeOf(challenge.notice);
    expect(JSON.stringify(t.all("select * from login_codes"))).not.toContain(
      code,
    );
    const result = await claim(t, challenge, code);
    expect(result).toMatchObject({
      userId: PEOPLE.staff.id,
      newDevice: true,
      person: { name: "Ravi", role: "staff" },
    });
    expect(result?.session.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await claim(t, challenge, code)).toBeNull();
    // The same installation is no longer a new device.
    const again = await start(t, phone("staff"));
    expect(await claim(t, again, codeOf(again.notice))).toMatchObject({
      newDevice: false,
    });
  });

  test("needs its own claim secret and installation", async () => {
    const t = world();
    const challenge = await start(t, phone("staff"));
    const code = codeOf(challenge.notice);
    expect(
      await claim(t, { ...challenge, claimSecret: "B".repeat(43) }, code),
    ).toBeNull();
    expect(
      await claim(
        t,
        { ...challenge, installation: "another-device-0001" },
        code,
      ),
    ).toBeNull();
    expect(await claim(t, challenge, code)).not.toBeNull();
  });

  test("dies after five wrong guesses", async () => {
    const t = world();
    const challenge = await start(t, phone("staff"));
    const code = codeOf(challenge.notice);
    for (let guess = 0; guess < 5; guess++)
      expect(await claim(t, challenge, wrong(code))).toBeNull();
    expect(await claim(t, challenge, code)).toBeNull();
  });

  test("a repeated start sends nothing again", async () => {
    const t = world();
    const challenge = await start(t, phone("staff"));
    const repeat = await startLogin(
      t.db,
      { ...challenge, identifier: phone("staff") },
      meta(),
    );
    expect(repeat.notice).toBeNull();
    expect(repeat.expiresAt).toBe(challenge.expiresAt);
  });

  test.each(["expired", "reset", "blocked", "phone changed"] as const)(
    "is refused once %s",
    async (state) => {
      const t = world();
      const challenge = await start(t, phone("staff"));
      const code = codeOf(challenge.notice);
      const id = PEOPLE.staff.id;
      if (state === "expired")
        t.sqlite.run("update login_codes set expires_at = '2000-01-01'");
      if (state === "reset") await resetUser(t.db, appManager("admin"), id);
      if (state === "blocked")
        await setUserBlocked(t.db, appManager("admin"), id, true);
      if (state === "phone changed")
        await updateUser(t.db, appManager("admin"), id, {
          phone: "9111111111",
        });
      expect(await claim(t, challenge, code)).toBeNull();
    },
  );
});

describe("unknown and blocked identifiers", () => {
  test("look exactly like a known one and send nothing", async () => {
    const t = world();
    await setUserBlocked(t.db, appManager("admin"), PEOPLE.staff2.id, true);
    const known = await start(t, phone("staff"));
    for (const identifier of ["nobody@example.com", phone("staff2")]) {
      const other = await start(t, identifier);
      expect(other.notice).toBeNull();
      expect(Object.keys(other).sort()).toEqual(Object.keys(known).sort());
      expect(await claim(t, other, "AAAAAAAA")).toBeNull();
    }
  });

  test("a wrong guess costs the same statements as for a known one", async () => {
    const t = world();
    const shape = async (identifier: string) => {
      const challenge = await start(t, identifier);
      const from = t.queries.length;
      await claim(t, challenge, "AAAAAAAA");
      return t.queries.slice(from).map((query) => query.split(" ")[0]);
    };
    expect(await shape("nobody@example.com")).toEqual(
      await shape(phone("staff")),
    );
  });
});

describe("the per-person limit", () => {
  test("stops messages, alerts once and keeps the challenge generic", async () => {
    const t = world();
    const results: Challenge[] = [];
    for (let request = 0; request < 8; request++)
      results.push(await start(t, phone("staff")));
    expect(results.map((result) => result.notice?.kind ?? null)).toEqual([
      "sign-in-code",
      "sign-in-code",
      "sign-in-code",
      "sign-in-code",
      "sign-in-code",
      "code-limit",
      null,
      null,
    ]);
    // Another person is unaffected.
    expect((await start(t, phone("staff2"))).notice?.kind).toBe("sign-in-code");
    // An unknown identifier gets the same answers without any alert.
    for (let request = 0; request < 8; request++)
      expect((await start(t, "nobody@example.com")).notice).toBeNull();
  });

  test("never stops a created code", async () => {
    const t = world();
    let held!: Challenge;
    for (let request = 0; request < 7; request++)
      held = await start(t, phone("staff"));
    expect(held.notice).toBeNull();
    const { code } = await createCode(t);
    expect(await claim(t, held, code)).toMatchObject({
      userId: PEOPLE.staff.id,
    });
  });
});

describe("a created code", () => {
  test("works on any new sign-in of that person, once", async () => {
    const t = world();
    const { code, expiresAt } = await createCode(t);
    expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(9.9 * 60_000);
    expect(Date.parse(expiresAt) - Date.now()).toBeLessThanOrEqual(10 * 60_000);
    // Someone else cannot use it.
    expect(await claim(t, await start(t, phone("staff2")), code)).toBeNull();
    const challenge = await start(t, phone("staff"));
    expect(await claim(t, challenge, code)).toMatchObject({
      userId: PEOPLE.staff.id,
    });
    expect(await claim(t, await start(t, phone("staff")), code)).toBeNull();
  });

  test("is replaced by a new one", async () => {
    const t = world();
    const first = await createCode(t);
    const second = await createCode(t);
    expect(
      await claim(t, await start(t, phone("staff")), first.code),
    ).toBeNull();
    expect(
      await claim(t, await start(t, phone("staff")), second.code),
    ).not.toBeNull();
  });

  test("expires", async () => {
    const t = world();
    const { code } = await createCode(t);
    t.sqlite.run(
      "update login_codes set expires_at = '2000-01-01' where claim_secret_hash = ''",
    );
    expect(await claim(t, await start(t, phone("staff")), code)).toBeNull();
  });

  test.each(["blocked and unblocked", "reset", "phone changed"] as const)(
    "dies when the person is %s",
    async (state) => {
      const t = world();
      const { code } = await createCode(t);
      const id = PEOPLE.staff.id;
      if (state === "blocked and unblocked") {
        await setUserBlocked(t.db, appManager("admin"), id, true);
        await setUserBlocked(t.db, appManager("admin"), id, false);
      }
      if (state === "reset") await resetUser(t.db, appManager("admin"), id);
      if (state === "phone changed")
        await updateUser(t.db, appManager("admin"), id, {
          phone: "9111111111",
        });
      const identifier =
        state === "phone changed" ? "+919111111111" : phone("staff");
      expect(await claim(t, await start(t, identifier), code)).toBeNull();
    },
  );

  test("is bound to the authorization version", async () => {
    const t = world();
    const { code } = await createCode(t);
    t.sqlite.run("update users set auth_version = 9 where id = ?", [
      PEOPLE.staff.id,
    ]);
    expect(await claim(t, await start(t, phone("staff")), code)).toBeNull();
  });

  test("survives a handful of wrong guesses but not a hundred", async () => {
    const t = world();
    const { code } = await createCode(t);
    const guess = async (times: number) => {
      // Each challenge allows five; a fresh installation avoids no other limit.
      for (let challenge = 0; challenge < times / 5; challenge++) {
        const request = await start(t, phone("staff"));
        for (let index = 0; index < 5; index++)
          expect(await claim(t, request, wrong(code))).toBeNull();
      }
    };
    await guess(95);
    const survivor = await start(t, phone("staff"));
    expect(await claim(t, survivor, code)).not.toBeNull();

    const next = await createCode(t);
    for (let challenge = 0; challenge < 20; challenge++) {
      const request = await start(t, phone("staff"));
      for (let index = 0; index < 5; index++)
        await claim(t, request, wrong(next.code));
    }
    expect(
      await claim(t, await start(t, phone("staff")), next.code),
    ).toBeNull();
  });

  test("is stored as a keyed hash and fails closed without the key", async () => {
    const t = world();
    const { code } = await createCode(t);
    const [row] = t.all<{ id: string; otp_hash: string }>(
      "select id, otp_hash from login_codes",
    );
    expect(row.otp_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(row.otp_hash).not.toBe(
      await sha256Hex(JSON.stringify([row.id, PEOPLE.staff.id, code])),
    );
    await expect(
      createUserCode(t.db, appManager("admin"), PEOPLE.staff.id, undefined),
    ).rejects.toMatchObject({ code: "auth_not_ready" });
    expect(t.all("select id from login_codes")).toHaveLength(1);
  });

  test("is never listed as a waiting request", async () => {
    const t = world();
    await createCode(t);
    await start(t, phone("staff"));
    await start(t, phone("developer"));
    const forGroup = await listSignInRequests(t.db, {
      includeDeveloper: false,
    });
    expect(forGroup.requests.map((request) => request.name)).toEqual(["Ravi"]);
    const forDeveloper = await listSignInRequests(t.db, {
      includeDeveloper: true,
    });
    expect(forDeveloper.requests).toHaveLength(2);
  });
});

describe("/setup", () => {
  const run = async (t: TestTidb, mobile = "9000000001") =>
    setupDeveloper(t.db, await telegramManager(t, "developer"), mobile, SECRET);
  const empty = () => {
    const t = world("developer");
    for (const table of ["sessions", "devices", "users"])
      t.sqlite.run(`delete from ${table}`);
    return t;
  };

  test("makes a waiting developer whose 5-minute code activates it", async () => {
    const t = empty();
    const { user, issued } = await run(t);
    expect(user).toMatchObject({ role: "developer", status: "pending" });
    expect(Date.parse(issued.expiresAt) - Date.now()).toBeLessThanOrEqual(
      5 * 60_000,
    );
    // No code message is sent for the sign-in itself.
    const challenge = await start(t, "9000000001");
    expect(challenge.notice).toBeNull();
    expect(await claim(t, challenge, wrong(issued.code))).toBeNull();
    expect(await claim(t, challenge, issued.code)).toMatchObject({
      userId: user.id,
      person: { role: "developer" },
      newDevice: true,
    });
    expect(t.all("select status from users")).toEqual([{ status: "active" }]);
    await expect(run(t)).rejects.toBeInstanceOf(AuthFlowError);
  });

  test("re-issues only for the same number while waiting", async () => {
    const t = empty();
    const first = await run(t);
    const second = await run(t);
    await expect(run(t, "9111111111")).rejects.toMatchObject({
      code: "invalid_request",
    });
    expect(
      await claim(t, await start(t, "9000000001"), first.issued.code),
    ).toBeNull();
    expect(
      await claim(t, await start(t, "9000000001"), second.issued.code),
    ).not.toBeNull();
    expect(t.all("select id from users")).toHaveLength(1);
  });

  test("refuses a database that already has people", async () => {
    const t = world("admin");
    await expect(run(t)).rejects.toMatchObject({ code: "invalid_request" });
  });

  test("is not available to the group", async () => {
    const t = empty();
    await expect(
      setupDeveloper(
        t.db,
        await telegramManager(t, "group"),
        "9000000001",
        SECRET,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
    expect(t.all("select id from users")).toHaveLength(0);
  });
});
