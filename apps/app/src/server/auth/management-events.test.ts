import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { AuthFlowError } from "./errors";
import { listManagementEvents } from "./management-events";
import {
  createTelegramActor,
  type TelegramAuthorityEnvironment,
} from "./telegram-authority";

type Row = Record<string, string | number | null>;
type Step = {
  query: RegExp;
  rows?: Row[];
  row?: Row;
  inspect?: (query: string, body: unknown) => void;
};

function database(steps: Step[]) {
  let position = 0;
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
      ) {
        throw new Error("invalid_management_events_fixture");
      }
      const step = steps[position++];
      if (!step) throw new Error(`Unexpected query: ${body.query}`);
      expect(body.query).toMatch(step.query);
      step.inspect?.(body.query, body);
      const fields =
        /^select (.+?) from /i
          .exec(body.query)?.[1]
          ?.split(", ")
          .map(
            (field) => [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field,
          ) ?? [];
      const rows = step.rows ?? (step.row ? [step.row] : []);
      return Response.json(
        {
          rows: rows.map((row) =>
            fields.map((field) =>
              row[field] === null || row[field] === undefined
                ? null
                : String(row[field]),
            ),
          ),
          types: fields.map((name) => ({
            name,
            type: typeof rows[0]?.[name] === "number" ? "INT" : "VARCHAR",
          })),
          rowsAffected: 0,
        },
        { headers: { "TiDB-Session": "management-events-test" } },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(position).toBe(steps.length),
  };
}

const env: TelegramAuthorityEnvironment = {
  TELEGRAM_ADMIN_ID: "12345",
  TELEGRAM_WEBHOOK_SECRET: "management-events-test-secret".padEnd(32, "x"),
};
const actor = createTelegramActor(env, env.TELEGRAM_WEBHOOK_SECRET, {
  updateId: 55,
  actorId: 12345,
  chatId: 12345,
  chatType: "private",
  messageTimestamp: Math.floor(Date.now() / 1000),
});
if (!actor) throw new Error("test_telegram_actor_failed");
const managementActor = { source: "telegram" as const, env, telegram: actor };

const begin: Step = { query: /^BEGIN$/ };
const commit: Step = { query: /^COMMIT$/ };

function eventRow(id: string, at: string, action = "user.update"): Row {
  return {
    id,
    actor_id: "12345",
    action,
    subject_id: "00000000-0000-4000-8000-000000000002",
    at,
  };
}

describe("management event reads", () => {
  test("uses descending (at, id) keyset pagination and returns only validated event columns", async () => {
    const at = "2026-10-20T10:00:00.000Z";
    const olderAt = "2026-10-20T09:59:59.000Z";
    const fixture = database([
      begin,
      {
        query:
          /^select .* from `management_events`.*order by .*desc.*limit 3$/i,
        rows: [
          eventRow("00000000-0000-4000-8000-000000000003", at),
          eventRow("00000000-0000-4000-8000-000000000002", at, "staff.update"),
          eventRow("00000000-0000-4000-8000-000000000001", olderAt),
        ],
        inspect: (query) => {
          expect(query).toContain("`management_events`.`at` desc");
          expect(query).toContain("`management_events`.`id` desc");
          expect(query).not.toContain("payload");
        },
      },
      commit,
    ]);
    const firstPage = await listManagementEvents(
      fixture.db,
      managementActor,
      undefined,
      2,
    );
    expect(firstPage.items.map((event) => event.id)).toEqual([
      "00000000-0000-4000-8000-000000000003",
      "00000000-0000-4000-8000-000000000002",
    ]);
    expect(firstPage.items[0]).toEqual({
      id: "00000000-0000-4000-8000-000000000003",
      actorId: "12345",
      action: "user.update",
      subjectId: "00000000-0000-4000-8000-000000000002",
      at,
    });
    expect(firstPage.items[1]?.action).toBe("user.update");
    expect(firstPage.nextCursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(
      new TextEncoder().encode(`events:${firstPage.nextCursor}`).byteLength,
    ).toBeLessThanOrEqual(64);
    fixture.done();

    const nextFixture = database([
      begin,
      {
        query:
          /^select .* from `management_events`.*where .*order by .*desc.*limit 3$/i,
        rows: [eventRow("00000000-0000-4000-8000-000000000001", olderAt)],
        inspect: (query) => {
          expect(query).toContain(at);
          expect(query).toContain("00000000-0000-4000-8000-000000000002");
        },
      },
      commit,
    ]);
    const nextPage = await listManagementEvents(
      nextFixture.db,
      managementActor,
      firstPage.nextCursor ?? undefined,
      2,
    );
    expect(nextPage.items.map((event) => event.id)).toEqual([
      "00000000-0000-4000-8000-000000000001",
    ]);
    expect(nextPage.nextCursor).toBeNull();
    nextFixture.done();
  });

  test("rejects malformed opaque cursors and out-of-range page sizes before opening a transaction", async () => {
    const fixture = database([]);
    await expect(
      listManagementEvents(fixture.db, managementActor, "not-base64!", 10),
    ).rejects.toBeInstanceOf(AuthFlowError);
    await expect(
      listManagementEvents(fixture.db, managementActor, undefined, 51),
    ).rejects.toBeInstanceOf(AuthFlowError);
    fixture.done();
  });
});
