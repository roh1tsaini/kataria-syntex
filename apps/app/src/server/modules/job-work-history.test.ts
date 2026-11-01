import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { jobSendRecordSchema, type JobSend } from "@kataria-syntex/shared";
import { type Database } from "../lib/db";
import { historyCutoff } from "../lib/history";
import { jobHistory } from "./job-work";
import { createDemoApi } from "../../../scripts/demo/api";

type Row = Record<string, string | number | null>;
type Step = {
  query: RegExp;
  rows?: Row[];
  inspect?: (query: string, body: string) => void;
};

function database(steps: Step[]) {
  let cursor = 0;
  const client = connect({
    host: "job-history.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async (_url, init) => {
      const raw: unknown = JSON.parse(init?.body ?? "{}");
      if (
        typeof raw !== "object" ||
        raw === null ||
        !("query" in raw) ||
        typeof raw.query !== "string"
      )
        throw new Error("invalid_test_request");
      const body = raw.query;
      const step = steps[cursor++];
      if (!step) throw new Error(`Unexpected query: ${body}`);
      expect(body).toMatch(step.query);
      step.inspect?.(body, JSON.stringify(raw));
      const fields =
        /select (.+?) from /i
          .exec(body)?.[1]
          ?.split(", ")
          .map(
            (field) => [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field,
          ) ?? [];
      return Response.json(
        {
          rows: (step.rows ?? []).map((row) =>
            fields.map((field) =>
              row[field] === undefined || row[field] === null
                ? null
                : String(row[field]),
            ),
          ),
          types: fields.map((name) => ({
            name,
            type:
              typeof (step.rows ?? [])[0]?.[name] === "number"
                ? "INT"
                : "VARCHAR",
          })),
          rowsAffected: 0,
        },
        { headers: { "TiDB-Session": "job-history-session" } },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(cursor).toBe(steps.length),
  };
}

async function sendFixture(): Promise<JobSend> {
  const response = await createDemoApi().request(
    "http://demo/api/job-work?company=demo-company",
  );
  const raw: unknown = await response.json();
  if (
    !raw ||
    typeof raw !== "object" ||
    !("sends" in raw) ||
    !Array.isArray(raw.sends)
  )
    throw new Error("missing_fixture");
  return jobSendRecordSchema.parse(raw.sends[0]);
}

function versionRow(
  send: JobSend,
  version: number,
  beforeData: string | null,
): Row {
  return {
    version,
    kind: version === 1 ? "create" : "edit",
    name: "User",
    at: "2026-10-29T12:00:00.000Z",
    data: JSON.stringify(send),
    before_data: beforeData,
  };
}

const found = (send: JobSend): Step => ({
  query: /^select .* from `job_sends`/,
  rows: [{ id: send.id }],
});

describe("job send history before evidence", () => {
  test("a stored before snapshot is exposed exactly as the version row saved it", async () => {
    const send = await sendFixture();
    const before: JobSend = structuredClone(send);
    before.remarks = "Earlier remark";
    before.rows = before.rows.map((row) => ({ ...row, coveredKg: 0 }));
    const { db, done } = database([
      found(send),
      {
        query: /^select .* from `history`/,
        rows: [versionRow(send, 2, JSON.stringify(before))],
      },
    ]);
    const [version] = await jobHistory(db, send.companyId, send.id);
    expect(version?.version).toBe(2);
    expect(version?.before).toEqual(before);
    done();
  });

  test("a SQL null before_data stays an omitted legacy gap, not an empty snapshot", async () => {
    const send = await sendFixture();
    const { db, done } = database([
      found(send),
      {
        query: /^select .* from `history`/,
        rows: [versionRow(send, 3, null)],
      },
    ]);
    const [version] = await jobHistory(db, send.companyId, send.id);
    expect(version?.before).toBeUndefined();
    done();
  });

  test("a serialized null before_data is the explicit creation state", async () => {
    const send = await sendFixture();
    const { db, done } = database([
      found(send),
      {
        query: /^select .* from `history`/,
        rows: [versionRow(send, 1, "null")],
      },
    ]);
    const [version] = await jobHistory(db, send.companyId, send.id);
    expect(version?.before).toBeNull();
    done();
  });

  test("malformed before evidence is rejected instead of rebuilt from neighbours", async () => {
    const send = await sendFixture();
    const previous = versionRow(send, 1, "null");
    const { db, done } = database([
      found(send),
      {
        query: /^select .* from `history`/,
        rows: [
          versionRow(send, 2, JSON.stringify({ ...send, grossKg: "heavy" })),
          previous,
        ],
      },
    ]);
    await expect(jobHistory(db, send.companyId, send.id)).rejects.toThrow();
    done();
  });

  test("the record lookup and list stay company- and record-scoped", async () => {
    const send = await sendFixture();
    const { db, done } = database([
      {
        query: /^select .* from `job_sends`/,
        rows: [{ id: send.id }],
        inspect: (_query, body) => {
          expect(body).toContain(send.companyId);
          expect(body).toContain(send.id);
          expect(body).toContain("company_id");
        },
      },
      {
        query: /^select .* from `history`/,
        rows: [],
        inspect: (_query, body) => {
          expect(body).toContain("job_send");
          expect(body).toContain(send.id);
        },
      },
    ]);
    expect(await jobHistory(db, send.companyId, send.id)).toEqual([]);
    done();
  });

  test("the 30-day cutoff and version limit stay in the generated list SQL", async () => {
    const send = await sendFixture();
    let cutoff: string | undefined;
    const { db, done } = database([
      found(send),
      {
        query: /^select .* from `history`/,
        rows: [],
        inspect: (query, body) => {
          expect(query).toMatch(/`history`\.`at` >/);
          expect(query).toMatch(/order by `history`\.`version` desc/);
          expect(query).toMatch(/limit/);
          const now = Date.now();
          const match = body.match(
            /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)/,
          );
          cutoff = match?.[1];
          expect(cutoff).toBeDefined();
          if (cutoff === undefined) return;
          expect(
            Math.abs(
              Date.parse(cutoff) - Date.parse(historyCutoff(new Date(now))),
            ),
          ).toBeLessThan(60_000);
        },
      },
    ]);
    await jobHistory(db, send.companyId, send.id);
    expect(cutoff).toBeDefined();
    done();
  });
});
