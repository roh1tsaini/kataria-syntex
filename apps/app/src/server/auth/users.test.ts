import { describe, expect, test } from "bun:test";
import { AuthFlowError, AuthorizationError } from "./errors";
import type { Manager } from "./management";
import {
  access,
  actorOf,
  appManager,
  deviceOf,
  env,
  PEOPLE,
  telegramManager,
  world,
  type Person,
} from "./test-world";
import {
  createUser,
  createUserCode,
  listUsers,
  resetUser,
  revokeOwnDevice,
  revokeUserDevice,
  setUserBlocked,
  updateUser,
} from "./users";
import type { TestTidb } from "../lib/test-tidb";

const SECRET = env.TOTP_ENCRYPTION_KEY;

const userRow = (t: TestTidb, person: Person) =>
  t.all("select * from users where id = ?", PEOPLE[person].id)[0];
const liveDevices = (t: TestTidb, person: Person) =>
  t.all(
    "select id from devices where user_id = ? and revoked_at is null",
    PEOPLE[person].id,
  ).length;
const history = (t: TestTidb) =>
  t.all<{
    actor_id: string;
    actor_name: string;
    area: string;
    action: string;
    title: string;
    changes: string;
  }>("select * from change_history");
const changesOf = (t: TestTidb, index = -1) =>
  JSON.parse(history(t).at(index)?.changes ?? "[]") as {
    field: string;
    before: string | null;
    after: string | null;
  }[];

type Operation = (
  t: TestTidb,
  manager: Manager,
  target: Person,
) => Promise<unknown>;

/** Everything that can be done to an existing account. */
const DETAILS: Record<string, Operation> = {
  rename: (t, manager, target) =>
    updateUser(t.db, manager, PEOPLE[target].id, { name: "New name" }),
  phone: (t, manager, target) =>
    updateUser(t.db, manager, PEOPLE[target].id, { phone: "9111111111" }),
  reset: (t, manager, target) => resetUser(t.db, manager, PEOPLE[target].id),
  code: (t, manager, target) =>
    createUserCode(t.db, manager, PEOPLE[target].id, SECRET),
  device: (t, manager, target) =>
    revokeUserDevice(t.db, manager, PEOPLE[target].id, deviceOf(target)),
};
const AUTHORITY: Record<string, Operation> = {
  role: (t, manager, target) =>
    updateUser(t.db, manager, PEOPLE[target].id, {
      role: PEOPLE[target].role === "staff" ? "admin" : "staff",
    }),
  access: (t, manager, target) =>
    updateUser(t.db, manager, PEOPLE[target].id, {
      access: { orders: "edit" },
    }),
  block: (t, manager, target) =>
    setUserBlocked(t.db, manager, PEOPLE[target].id, true),
};
const EVERY = { ...DETAILS, ...AUTHORITY };

const TARGETS: Person[] = ["developer", "admin2", "staff2"];

describe("the app: who may change whom", () => {
  const allowed: Record<string, Person[]> = {
    developer: ["admin2", "staff2"],
    admin: ["staff2"],
    staff: [],
  };
  for (const manager of ["developer", "admin", "staff"] as const)
    for (const target of TARGETS)
      for (const [name, operation] of Object.entries(EVERY)) {
        // Access on an admin changes nothing, so there is nothing to refuse.
        if (name === "access" && PEOPLE[target].role !== "staff") continue;
        // Their own account has its own rule, tested below.
        if (manager === "developer" && target === "developer") continue;
        // An admin never makes anyone an admin.
        const ok =
          allowed[manager].includes(target) &&
          !(manager === "admin" && name === "role");
        test(`${manager} ${ok ? "may" : "may not"} ${name} ${target}`, async () => {
          const t = world();
          const before = userRow(t, target);
          const work = operation(t, appManager(manager), target);
          if (ok) await work;
          else {
            await expect(work).rejects.toBeInstanceOf(AuthorizationError);
            expect(userRow(t, target)).toEqual(before);
            expect(history(t)).toHaveLength(0);
          }
        });
      }

  test.each([
    ["admin", "admin"],
    ["admin", "self"],
  ] as const)("a %s cannot change %s", async (manager, what) => {
    const t = world();
    const target = what === "self" ? manager : "admin2";
    for (const operation of Object.values(DETAILS))
      await expect(
        operation(t, appManager(manager), target),
      ).rejects.toBeInstanceOf(AuthorizationError);
  });

  test("the developer changes only their own name, phone and email", async () => {
    for (const [name, operation] of Object.entries(EVERY)) {
      if (name === "access") continue;
      const t = world();
      const before = userRow(t, "developer");
      const work = operation(t, appManager("developer"), "developer");
      if (name === "rename" || name === "phone") {
        await work;
        expect(userRow(t, "developer")).not.toEqual(before);
        expect(history(t).at(-1)?.action).toBe("edited");
      } else {
        await expect(work).rejects.toBeInstanceOf(AuthorizationError);
        expect(userRow(t, "developer")).toEqual(before);
      }
    }
  });

  test.each([
    ["developer", "admin", true],
    ["developer", "staff", true],
    ["admin", "staff", true],
    ["admin", "admin", false],
    ["staff", "staff", false],
  ] as const)("%s adding %s", async (manager, role, ok) => {
    const t = world();
    const work = createUser(t.db, appManager(manager), {
      name: "Kiran",
      phone: "9222222222",
      email: null,
      role,
      access: access(),
    });
    if (ok) expect((await work).role).toBe(role);
    else await expect(work).rejects.toBeInstanceOf(AuthorizationError);
  });

  test("an admin whose role or access changed is rejected under the lock", async () => {
    const t = world();
    t.sqlite.run("update users set auth_version = 2 where id = ?", [
      PEOPLE.admin.id,
    ]);
    await expect(
      resetUser(t.db, appManager("admin"), PEOPLE.staff.id),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  test("the live role decides, not the one read with the request", async () => {
    const t = world();
    t.sqlite.run("update users set role = 'staff' where id = ?", [
      PEOPLE.admin.id,
    ]);
    await expect(
      resetUser(t.db, appManager("admin"), PEOPLE.staff.id),
    ).rejects.toBeInstanceOf(AuthorizationError);
    expect(actorOf("admin").role).toBe("admin");
  });
});

describe("Telegram: who may change whom", () => {
  for (const trust of ["developer", "group"] as const) {
    for (const target of ["admin", "staff"] as const)
      for (const [name, operation] of Object.entries(EVERY)) {
        if (name === "access" && target === "admin") continue;
        test(`${trust} may ${name} ${target}`, async () => {
          const t = world();
          await operation(t, await telegramManager(t, trust), target);
        });
      }
    for (const [name, operation] of Object.entries(EVERY)) {
      if (name === "access") continue;
      const ok = trust === "developer" && name in DETAILS;
      test(`${trust} ${ok ? "may" : "may not"} ${name} the developer`, async () => {
        const t = world();
        const before = userRow(t, "developer");
        const work = operation(t, await telegramManager(t, trust), "developer");
        if (ok) await work;
        else {
          await expect(work).rejects.toBeInstanceOf(AuthorizationError);
          expect(userRow(t, "developer")).toEqual(before);
        }
      });
    }
  }

  test("nobody is added before /setup made the developer", async () => {
    const t = world("admin");
    await expect(
      createUser(t.db, await telegramManager(t, "group"), {
        name: "Kiran",
        phone: "9222222222",
        email: null,
        role: "staff",
        access: access(),
      }),
    ).rejects.toMatchObject({ code: "auth_not_ready" });
  });

  test("a confirmation is single-use and survives a refused change", async () => {
    const t = world("developer", "admin");
    const manager = await telegramManager(t, "group");
    await expect(
      setUserBlocked(t.db, manager, PEOPLE.admin.id, true),
    ).rejects.toMatchObject({ code: "last_admin" });
    expect(t.all("select status from telegram_pending_actions")).toEqual([
      { status: "pending" },
    ]);
    await resetUser(t.db, manager, PEOPLE.admin.id);
    await expect(
      resetUser(t.db, manager, PEOPLE.admin.id),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });
});

describe("the last admin", () => {
  const managers = {
    app: async (_t: TestTidb) => appManager("developer"),
    telegram: (t: TestTidb) => telegramManager(t, "developer"),
  };
  for (const [source, manager] of Object.entries(managers)) {
    test(`cannot be blocked or made staff (${source})`, async () => {
      const t = world("developer", "admin", "staff");
      for (const change of [
        async () =>
          setUserBlocked(t.db, await manager(t), PEOPLE.admin.id, true),
        async () =>
          updateUser(t.db, await manager(t), PEOPLE.admin.id, {
            role: "staff",
          }),
      ])
        await expect(change()).rejects.toMatchObject({
          code: "last_admin",
          status: 409,
        });
      expect(userRow(t, "admin")).toMatchObject({
        role: "admin",
        status: "active",
      });
    });
  }

  test("a second admin frees the first, and then becomes the last", async () => {
    const t = world();
    await setUserBlocked(t.db, appManager("developer"), PEOPLE.admin.id, true);
    await expect(
      setUserBlocked(t.db, appManager("developer"), PEOPLE.admin2.id, true),
    ).rejects.toMatchObject({ code: "last_admin" });
    await setUserBlocked(t.db, appManager("developer"), PEOPLE.admin.id, false);
    await updateUser(t.db, appManager("developer"), PEOPLE.admin2.id, {
      role: "staff",
    });
    expect(userRow(t, "admin2")).toMatchObject({ role: "staff" });
  });

  test("every active admin is locked in the one read that counts them", async () => {
    const t = world();
    await setUserBlocked(t.db, appManager("developer"), PEOPLE.admin.id, true);
    const lock = t.queries.find((query) =>
      /from `users` where .* for update$/.test(query),
    );
    expect(lock).toContain("`users`.`role` = 'admin'");
    expect(lock).toContain("`users`.`status` = 'active'");
  });

  test("no admin at all is fine", async () => {
    const t = world("developer", "staff");
    await setUserBlocked(t.db, appManager("developer"), PEOPLE.staff.id, true);
  });
});

describe("what a change does", () => {
  const codeFor = async (t: TestTidb) =>
    createUserCode(t.db, appManager("admin"), PEOPLE.staff.id, SECRET);
  const openCodes = (t: TestTidb) =>
    t.all("select id from login_codes where consumed_at is null").length;

  test.each([
    ["phone", { phone: "9111111111" }],
    ["email", { email: "Ravi@Example.com" }],
  ])("a changed %s signs the person out everywhere", async (_name, patch) => {
    const t = world();
    await codeFor(t);
    await updateUser(t.db, appManager("admin"), PEOPLE.staff.id, patch);
    expect(userRow(t, "staff")).toMatchObject({ auth_version: 2 });
    expect(liveDevices(t, "staff")).toBe(0);
    expect(
      t.all("select id from sessions where revoked_at is null"),
    ).toHaveLength(4);
    expect(openCodes(t)).toBe(0);
  });

  test("a new name changes nothing about sign-in", async () => {
    const t = world();
    await codeFor(t);
    await updateUser(t.db, appManager("admin"), PEOPLE.staff.id, {
      name: "Ravi Kumar",
    });
    expect(userRow(t, "staff")).toMatchObject({
      name: "Ravi Kumar",
      auth_version: 1,
    });
    expect(liveDevices(t, "staff")).toBe(1);
    expect(openCodes(t)).toBe(1);
  });

  test("role and access apply at once without signing out", async () => {
    const t = world();
    await updateUser(t.db, appManager("developer"), PEOPLE.staff.id, {
      access: { orders: "edit", delete: true },
    });
    expect(userRow(t, "staff")).toMatchObject({ auth_version: 2 });
    expect(liveDevices(t, "staff")).toBe(1);
    expect(changesOf(t)).toEqual([
      { field: "Orders", before: "Hidden", after: "Edit" },
      { field: "Delete", before: "Off", after: "On" },
    ]);
    await updateUser(t.db, await telegramManager(t, "group"), PEOPLE.staff.id, {
      role: "admin",
    });
    expect(userRow(t, "staff")).toMatchObject({
      role: "admin",
      auth_version: 3,
    });
    expect(liveDevices(t, "staff")).toBe(1);
    // An admin has everything, so no access lines.
    expect(changesOf(t)).toEqual([
      { field: "Role", before: "Staff", after: "Admin" },
    ]);
  });

  test("an admin made staff sees nothing", async () => {
    const t = world();
    const user = await updateUser(
      t.db,
      appManager("developer"),
      PEOPLE.admin.id,
      { role: "staff" },
    );
    expect(user.access).toEqual(access());
  });

  test("block, unblock and reset", async () => {
    const t = world();
    await codeFor(t);
    await setUserBlocked(t.db, appManager("admin"), PEOPLE.staff.id, true);
    expect(userRow(t, "staff")).toMatchObject({
      status: "disabled",
      auth_version: 2,
    });
    expect(liveDevices(t, "staff")).toBe(0);
    expect(openCodes(t)).toBe(0);
    await expect(codeFor(t)).rejects.toMatchObject({ code: "user_blocked" });
    await setUserBlocked(t.db, appManager("admin"), PEOPLE.staff.id, false);
    expect(userRow(t, "staff")).toMatchObject({
      status: "active",
      auth_version: 2,
    });
    await resetUser(t.db, appManager("admin"), PEOPLE.staff2.id);
    expect(liveDevices(t, "staff2")).toBe(0);
    expect(history(t).map((row) => row.title)).toEqual([
      "Sign-in code for Ravi",
      "User Ravi",
      "User Ravi",
      "User Sita",
    ]);
  });

  test("repeating a block or an unchanged edit writes nothing", async () => {
    const t = world();
    await setUserBlocked(t.db, appManager("admin"), PEOPLE.staff.id, false);
    await updateUser(t.db, appManager("admin"), PEOPLE.staff.id, {
      name: "Ravi",
    });
    expect(history(t)).toHaveLength(0);
  });

  test("the person's own name and Telegram identify who did it", async () => {
    const t = world();
    await resetUser(t.db, await telegramManager(t, "group"), PEOPLE.staff.id);
    await resetUser(t.db, appManager("admin"), PEOPLE.staff.id);
    expect(
      history(t).map((row) => [row.actor_id, row.actor_name, row.area]),
    ).toEqual([
      ["telegram:777", "Meena (Telegram)", "users"],
      [PEOPLE.admin.id, "Asha", "users"],
    ]);
  });

  test("adding records what was set and never a code or hash", async () => {
    const t = world();
    const user = await createUser(t.db, appManager("admin"), {
      name: " Kiran\nKumar ",
      phone: "92222 22222",
      email: null,
      role: "staff",
      access: access({ tracker: "view" }),
    });
    expect(user).toMatchObject({ name: "Kiran Kumar", phone: "+919222222222" });
    expect(changesOf(t)).toEqual([
      { field: "Name", before: null, after: "Kiran Kumar" },
      { field: "Phone", before: null, after: "+91 92222 22222" },
      { field: "Role", before: null, after: "Staff" },
      { field: "Tracker", before: "Hidden", after: "View" },
    ]);
    const { issued } = await createUserCode(
      t.db,
      appManager("admin"),
      user.id,
      SECRET,
    );
    expect(JSON.stringify(history(t))).not.toContain(issued.code);
    expect(JSON.stringify(t.all("select * from login_codes"))).not.toContain(
      issued.code,
    );
  });

  test("duplicates and unusable identifiers are refused clearly", async () => {
    const t = world();
    const base = {
      name: "Kiran",
      email: null,
      role: "staff" as const,
      access: access(),
    };
    await expect(
      createUser(t.db, appManager("admin"), {
        ...base,
        phone: PEOPLE.staff.phone,
      }),
    ).rejects.toMatchObject({ code: "user_identifier_taken", status: 409 });
    await expect(
      updateUser(t.db, appManager("admin"), PEOPLE.staff2.id, {
        phone: PEOPLE.staff.phone,
      }),
    ).rejects.toMatchObject({ code: "user_identifier_taken" });
    await expect(
      createUser(t.db, appManager("admin"), { ...base, phone: "call me" }),
    ).rejects.toMatchObject({ code: "invalid_identifier" });
    await expect(
      createUser(t.db, appManager("admin"), { ...base, phone: null }),
    ).rejects.toBeInstanceOf(AuthFlowError);
    await expect(
      updateUser(t.db, appManager("admin"), PEOPLE.staff.id, { phone: null }),
    ).rejects.toMatchObject({ code: "invalid_request" });
  });

  test("an email can replace the phone", async () => {
    const t = world();
    const user = await updateUser(t.db, appManager("admin"), PEOPLE.staff.id, {
      phone: null,
      email: "ravi@example.com",
    });
    expect(user).toMatchObject({ phone: null, email: "ravi@example.com" });
  });

  test("listing keeps the asked roles only", async () => {
    const t = world();
    expect((await listUsers(t.db, ["staff"])).map((user) => user.name)).toEqual(
      ["Ravi", "Sita"],
    );
  });
});

describe("own devices", () => {
  test("anyone active may revoke their own device only", async () => {
    const t = world();
    await expect(
      revokeOwnDevice(t.db, actorOf("staff"), deviceOf("staff2")),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(
      await revokeOwnDevice(t.db, actorOf("staff"), deviceOf("staff")),
    ).toEqual({ ok: true, revokedCurrent: true });
    expect(liveDevices(t, "staff")).toBe(0);
    expect(liveDevices(t, "staff2")).toBe(1);
  });
});
