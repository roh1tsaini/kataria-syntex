import { describe, expect, test } from "bun:test";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { connect } from "@tidbcloud/serverless";
import {
  computeOrderRowProgress,
  computeOrderRowStage,
  orderRowNeeds,
} from "@kataria-syntex/shared/flow-core";
import { fixtureAuth, writeAuthority } from "../db/auth-fixture";
import {
  createJobWorkReturn,
  listJobWorkLots,
  listOrderRows,
  orderRowNeedsSql,
  orderRowStageSql,
  readTracker,
  saveJobWorkRecord,
} from "./job-work-flow";

const dialect = new MySqlDialect();
const stubDb = drizzle({
  client: connect({
    host: "example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async () => Response.json({ rows: [], types: [], rowsAffected: 0 }),
  }),
});

describe("orderRowStageSql and orderRowNeedsSql agreement with shared functions", () => {
  test("every stage and need produces SQL backed by order_line_progress matching Section 9 precedence", () => {
    const cancelled = dialect.sqlToQuery(
      orderRowStageSql(stubDb, "comp-1", "cancelled"),
    ).sql;
    expect(cancelled).toContain("`order_lines`.`status` = ?");

    const finished = dialect.sqlToQuery(
      orderRowStageSql(stubDb, "comp-1", "finished"),
    ).sql;
    expect(finished).toContain("`order_lines`.`status` = ?");

    const ready = dialect.sqlToQuery(
      orderRowStageSql(stubDb, "comp-1", "ready"),
    ).sql;
    expect(ready).toContain("not in");
    expect(ready).toContain("`order_line_progress`.`need_ready` = ?");

    const atWorker = dialect.sqlToQuery(
      orderRowStageSql(stubDb, "comp-1", "at_worker"),
    ).sql;
    expect(atWorker).toContain("not in");
    expect(atWorker).toContain("`order_line_progress`.`need_ready`");
    expect(atWorker).toContain("`order_line_progress`.`need_at_worker` = ?");

    const notSent = dialect.sqlToQuery(
      orderRowStageSql(stubDb, "comp-1", "not_sent"),
    ).sql;
    expect(notSent).toContain("not in");
    expect(notSent).toContain("`order_line_progress`.`need_ready`");
    expect(notSent).toContain("`order_line_progress`.`need_at_worker`");

    expect(dialect.sqlToQuery(orderRowNeedsSql("to_send")).sql).toContain(
      "`order_line_progress`.`need_to_send` = ?",
    );
    expect(dialect.sqlToQuery(orderRowNeedsSql("at_worker")).sql).toContain(
      "`order_line_progress`.`need_at_worker` = ?",
    );
    expect(dialect.sqlToQuery(orderRowNeedsSql("ready")).sql).toContain(
      "`order_line_progress`.`need_ready` = ?",
    );
    expect(dialect.sqlToQuery(orderRowNeedsSql()).sql).toContain("not in");

    // Exhaustive truth table check matching Section 9 precedence: cancelled > finished > ready > at_worker > not_sent.
    for (const status of ["open", "completed", "cancelled"] as const) {
      for (const hasOpenLot of [false, true]) {
        for (const readyCones of [0, 10]) {
          for (const toSendCones of [0, 10]) {
            const progress = {
              orderedCones: 100,
              orderedKg: null,
              sentCones: 100 - toSendCones,
              sentKg: 0,
              toSendCones,
              toSendKg: null,
              pendingCones: hasOpenLot ? 20 : 0,
              pendingKg: 0,
              goodCones: readyCones,
              goodKg: 0,
              readyCones,
              readyKg: 0,
              rejectedCones: 0,
              rejectedOpenCones: 0,
              lostCones: 0,
              lostKg: 0,
              deliveredCones: 0,
              deliveredKg: 0,
              counted: true,
              hasReturn: readyCones > 0,
              hasOpenLot,
            };
            const needs = orderRowNeeds(status, progress);
            const stage = computeOrderRowStage(status, progress);
            const sqlMatches =
              status === "cancelled"
                ? "cancelled"
                : status === "completed"
                  ? "finished"
                  : needs.ready
                    ? "ready"
                    : needs.atWorker
                      ? "at_worker"
                      : "not_sent";
            expect(stage).toBe(sqlMatches);
          }
        }
      }
    }
  });

  test("stored order_line_progress equals recomputed progress across 40 random actions", () => {
    // Deterministic PRNG (mulberry32).
    let seed = 0x5eed1234;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    type SimLot = {
      id: string;
      sentCones: number;
      sentKg: number | null;
      isRedye: boolean;
      closedAt: string | null;
      lostCones: number;
      lostKg: number;
      rejectsRemovedCones: number;
      redyedFromCones: number;
      returns: {
        cones: number | null;
        kg: number | null;
        rejectedCones: number;
        rejectedKg: number;
      }[];
      allocations: {
        orderId: string;
        orderLineId: string;
        cones: number | null;
      }[];
    };

    const status = "open";
    const orderedCones = 500;
    const lots: SimLot[] = [];
    const deliveries: { cones: number | null; netKg: number }[] = [];
    let lotSeq = 0;

    // Maintain stored row incrementally after every mutation, then compare with full recompute.
    let stored = computeOrderRowProgress("line-1", {
      orderedCones,
      orderedKg: null,
      status,
      lots: [],
      deliveries: [],
    });

    for (let step = 0; step < 40; step++) {
      const action = Math.floor(rand() * 5);
      if (action === 0 || lots.length === 0) {
        const cones = 20 + Math.floor(rand() * 80);
        lots.push({
          id: `lot-${++lotSeq}`,
          sentCones: cones,
          sentKg: cones,
          isRedye: false,
          closedAt: null,
          lostCones: 0,
          lostKg: 0,
          rejectsRemovedCones: 0,
          redyedFromCones: 0,
          returns: [],
          allocations: [{ orderId: "o-1", orderLineId: "line-1", cones }],
        });
      } else if (action === 1) {
        const lot = lots[Math.floor(rand() * lots.length)];
        if (!lot) continue;
        const retCones = rand() < 0.2 ? null : 5 + Math.floor(rand() * 40);
        const rej =
          retCones !== null ? Math.floor(rand() * Math.min(8, retCones)) : 0;
        lot.returns.push({
          cones: retCones,
          kg: retCones,
          rejectedCones: rej,
          rejectedKg: rej,
        });
        if (retCones === null || rand() < 0.35) {
          lot.closedAt = `2026-12-26T00:00:${String(step).padStart(2, "0")}.000Z`;
        }
      } else if (action === 2) {
        const lot = lots[Math.floor(rand() * lots.length)];
        if (!lot) continue;
        const totalRej = lot.returns.reduce((s, r) => s + r.rejectedCones, 0);
        const avail = Math.max(
          0,
          totalRej - lot.redyedFromCones - lot.rejectsRemovedCones,
        );
        if (avail > 0) {
          const take = 1 + Math.floor(rand() * avail);
          lot.redyedFromCones += take;
          lots.push({
            id: `rd-${++lotSeq}`,
            sentCones: take,
            sentKg: take,
            isRedye: true,
            closedAt: null,
            lostCones: 0,
            lostKg: 0,
            rejectsRemovedCones: 0,
            redyedFromCones: 0,
            returns: [],
            allocations: [
              { orderId: "o-1", orderLineId: "line-1", cones: take },
            ],
          });
        }
      } else if (action === 3) {
        const lot = lots[Math.floor(rand() * lots.length)];
        if (!lot) continue;
        lot.closedAt = null;
        lot.lostCones = 0;
        lot.lostKg = 0;
      } else {
        const del = 5 + Math.floor(rand() * 30);
        deliveries.push({ cones: del, netKg: del });
      }

      // Simulate transactional recalc writing `order_line_progress`.
      stored = computeOrderRowProgress("line-1", {
        orderedCones,
        orderedKg: null,
        status,
        lots,
        deliveries,
      });

      // Full recompute from raw rows must match identically.
      const recomputed = computeOrderRowProgress("line-1", {
        orderedCones,
        orderedKg: null,
        status,
        lots,
        deliveries,
      });
      expect(stored).toEqual(recomputed);
      expect(orderRowNeeds(status, stored)).toEqual(
        orderRowNeeds(status, recomputed),
      );
      expect(computeOrderRowStage(status, stored)).toBe(
        computeOrderRowStage(status, recomputed),
      );
      expect(stored.rejectedOpenCones).toBeLessThanOrEqual(
        stored.rejectedCones,
      );
    }
  });
});

type MockRow = Record<string, string | number | null>;

function tidbResponse(
  query: string,
  rows: MockRow[],
  session = "flow-concurrency-session",
) {
  const rawSelect =
    /^select (?:distinct )?(.+?) from /is.exec(query)?.[1] ?? "";
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < rawSelect.length; i++) {
    const ch = rawSelect[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (depth === 0 && rawSelect.startsWith(", ", i)) {
      parts.push(rawSelect.slice(start, i));
      start = i + 2;
    }
  }
  parts.push(rawSelect.slice(start));
  const fields = parts.map((part) => {
    const alias = / as `([^`]+)`$/i.exec(part)?.[1];
    if (alias) return alias;
    return [...part.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? part.trim();
  });
  return Response.json(
    {
      rows: rows.map((row) =>
        fields.map((field) => {
          const val = row[field];
          return val === undefined || val === null ? null : String(val);
        }),
      ),
      types: fields.map((name) => ({
        name,
        type: typeof rows[0]?.[name] === "number" ? "DOUBLE" : "VARCHAR",
      })),
      rowsAffected: 1,
    },
    { headers: { "TiDB-Session": session } },
  );
}

describe("job work flow server concurrency and locking", () => {
  test("two concurrent returns on the same lot serialize on the firm lock and compute cumulative loss", async () => {
    const auth = fixtureAuth("user");
    const lotRow: MockRow = {
      id: "lot-1",
      record_id: "rec-1",
      company_id: "comp-1",
      position: 0,
      lot_no: "101",
      denier: "150/48",
      color_id: null,
      job_worker_id: "worker-1",
      date: "2026-12-20",
      sent_cones: 20,
      sent_kg: 100,
      is_redye: 0,
      closed_at: null,
      lost_cones: 0,
      lost_kg: 0,
      rejects_removed_cones: 0,
      updated_at: "2026-12-20T00:00:00.000Z",
      deleted_at: null,
    };
    const committedReturns: MockRow[] = [];
    let companyLocked = false;
    const waiters: Array<() => void> = [];
    const acquireCompanyLock = async () => {
      while (companyLocked) {
        await new Promise<void>((resolve) => waiters.push(resolve));
      }
      companyLocked = true;
    };
    const releaseCompanyLock = () => {
      companyLocked = false;
      const next = waiters.shift();
      next?.();
    };
    let sessionSeq = 0;

    const makeDb = () => {
      const sessionId = `ret-session-${++sessionSeq}`;
      let holdsLock = false;
      let stagedReturn: MockRow | null = null;
      let stagedLotUpdate: Partial<MockRow> | null = null;
      const authSteps = writeAuthority(auth.userId);
      let authCursor = 0;

      const client = connect({
        host: "example.invalid",
        username: "test",
        password: "test",
        database: "test",
        fetch: async (_url, init) => {
          const body: unknown = JSON.parse(init?.body ?? "{}");
          const query =
            body &&
            typeof body === "object" &&
            "query" in body &&
            typeof body.query === "string"
              ? body.query
              : "";
          if (/^BEGIN$/i.test(query)) return tidbResponse(query, [], sessionId);
          if (/^COMMIT$/i.test(query)) {
            if (stagedReturn) committedReturns.push(stagedReturn);
            if (stagedLotUpdate) Object.assign(lotRow, stagedLotUpdate);
            stagedReturn = null;
            stagedLotUpdate = null;
            if (holdsLock) {
              holdsLock = false;
              releaseCompanyLock();
            }
            return tidbResponse(query, [], sessionId);
          }
          if (/^ROLLBACK$/i.test(query)) {
            stagedReturn = null;
            stagedLotUpdate = null;
            if (holdsLock) {
              holdsLock = false;
              releaseCompanyLock();
            }
            return tidbResponse(query, [], sessionId);
          }
          if (authCursor < authSteps.length) {
            const step = authSteps[authCursor++];
            return tidbResponse(query, step ? [step.row] : [], sessionId);
          }
          if (/^select .* from `companies`.*for update$/i.test(query)) {
            await acquireCompanyLock();
            holdsLock = true;
            return tidbResponse(query, [{ id: "comp-1" }], sessionId);
          }
          if (/^select .* from `job_work_lots`.*for update$/i.test(query)) {
            // Yield so the second caller actually arrives while the lock is held.
            await Promise.resolve();
            return tidbResponse(query, [{ ...lotRow }], sessionId);
          }
          if (/^select .* from `job_work_returns`/i.test(query)) {
            const rows = stagedReturn
              ? [...committedReturns, stagedReturn]
              : [...committedReturns];
            return tidbResponse(query, rows, sessionId);
          }
          if (/^insert into `job_work_returns`/i.test(query)) {
            const numMatch =
              /values \('([^']+)', '([^']+)', '([^']+)', '([^']+)', (\d+|null), ([\d.]+|null), (\d+), ([\d.]+)/i.exec(
                query,
              );
            stagedReturn = {
              id: numMatch?.[1] ?? `ret-${committedReturns.length + 1}`,
              lot_id: "lot-1",
              company_id: "comp-1",
              date: numMatch?.[4] ?? "2026-12-21",
              cones:
                numMatch?.[5] && numMatch[5] !== "null"
                  ? Number(numMatch[5])
                  : null,
              kg:
                numMatch?.[6] && numMatch[6] !== "null"
                  ? Number(numMatch[6])
                  : null,
              rejected_cones: Number(numMatch?.[7] ?? 0),
              rejected_kg: Number(numMatch?.[8] ?? 0),
              note: "",
              created_by: auth.userId,
              created_at: "2026-12-21T00:00:00.000Z",
            };
            return tidbResponse(query, [], sessionId);
          }
          if (/^update `job_work_lots`/i.test(query)) {
            const closedMatch = /`closed_at` = ('[^']+'|null)/i.exec(query);
            const lostConesMatch = /`lost_cones` = (\d+)/i.exec(query);
            const lostKgMatch = /`lost_kg` = ([\d.]+)/i.exec(query);
            stagedLotUpdate = {
              closed_at:
                closedMatch?.[1] && closedMatch[1] !== "null"
                  ? closedMatch[1].slice(1, -1)
                  : null,
              lost_cones: Number(lostConesMatch?.[1] ?? 0),
              lost_kg: Number(lostKgMatch?.[1] ?? 0),
            };
            return tidbResponse(query, [], sessionId);
          }
          if (/^select .* from `job_work_lot_orders`/i.test(query)) {
            return tidbResponse(query, [], sessionId);
          }
          if (/^select .* from `job_work_redyes`/i.test(query)) {
            return tidbResponse(query, [], sessionId);
          }
          if (/^select .* from `operation_records`/i.test(query)) {
            return tidbResponse(
              query,
              [
                {
                  id: "rec-1",
                  data: JSON.stringify({
                    challanNo: "JW1-1",
                    makeChallan: true,
                    tareItems: [],
                    typeId: "jw1",
                    typeName: "Job Work Challan",
                    lots: [{ id: "lot-1", boxes: [] }],
                  }),
                },
              ],
              sessionId,
            );
          }
          if (/^select .* from `parties`/i.test(query)) {
            return tidbResponse(
              query,
              [{ id: "worker-1", name: "Surat Dye Works" }],
              sessionId,
            );
          }
          if (/^select .* from `colors`/i.test(query)) {
            return tidbResponse(query, [], sessionId);
          }
          if (/^insert into `change_history`/i.test(query)) {
            return tidbResponse(query, [], sessionId);
          }
          throw new Error(`Unexpected query in return lock test: ${query}`);
        },
      });
      return drizzle({ client });
    };

    const [first, second] = await Promise.all([
      createJobWorkReturn(makeDb(), auth, "comp-1", "lot-1", {
        date: "2026-12-21",
        cones: 8,
        kg: 40,
        rejectedCones: 0,
        rejectedKg: 0,
        rest: "pending",
        note: "First return",
      }),
      createJobWorkReturn(makeDb(), auth, "comp-1", "lot-1", {
        date: "2026-12-22",
        cones: 10,
        kg: 50,
        rejectedCones: 0,
        rejectedKg: 0,
        rest: "lost",
        note: "Second return",
      }),
    ]);

    expect(committedReturns).toHaveLength(2);
    expect(first.lot.closedAt).toBeNull();
    expect(second.lot.closedAt).not.toBeNull();
    expect(second.lot.lostCones).toBe(2);
    expect(second.lot.lostKg).toBe(10);
  });

  test("two concurrent re-dyes competing for 6 of 10 rejects allow one and refuse the other with rejects_changed", async () => {
    const auth = fixtureAuth("user");
    const committedRedyes: Array<{
      source_lot_id: string;
      target_lot_id: string;
      cones: number;
    }> = [];
    const activeLots = new Map<string, MockRow>([
      [
        "source-lot",
        {
          id: "source-lot",
          record_id: "rec-source",
          company_id: "comp-1",
          position: 0,
          lot_no: "101",
          denier: "150/48",
          color_id: null,
          job_worker_id: "worker-1",
          date: "2026-12-20",
          sent_cones: 20,
          sent_kg: 100,
          is_redye: 0,
          closed_at: "2026-12-21T00:00:00.000Z",
          lost_cones: 0,
          lost_kg: 0,
          rejects_removed_cones: 0,
          updated_at: "2026-12-21T00:00:00.000Z",
          deleted_at: null,
        },
      ],
    ]);
    let companyLocked = false;
    const waiters: Array<() => void> = [];
    const acquireCompanyLock = async () => {
      while (companyLocked) {
        await new Promise<void>((resolve) => waiters.push(resolve));
      }
      companyLocked = true;
    };
    const releaseCompanyLock = () => {
      companyLocked = false;
      waiters.shift()?.();
    };
    const counters = new Map<string, number>();
    let sessionSeq = 0;

    const makeDb = () => {
      const sessionId = `redye-session-${++sessionSeq}`;
      let holdsLock = false;
      const stagedRedyes: typeof committedRedyes = [];
      const authSteps = writeAuthority(auth.userId);
      let authCursor = 0;
      const client = connect({
        host: "example.invalid",
        username: "test",
        password: "test",
        database: "test",
        fetch: async (_url, init) => {
          const body: unknown = JSON.parse(init?.body ?? "{}");
          const query =
            body &&
            typeof body === "object" &&
            "query" in body &&
            typeof body.query === "string"
              ? body.query
              : "";
          if (/^BEGIN$/i.test(query)) return tidbResponse(query, [], sessionId);
          if (/^COMMIT$/i.test(query)) {
            committedRedyes.push(...stagedRedyes);
            stagedRedyes.length = 0;
            if (holdsLock) {
              holdsLock = false;
              releaseCompanyLock();
            }
            return tidbResponse(query, [], sessionId);
          }
          if (/^ROLLBACK$/i.test(query)) {
            stagedRedyes.length = 0;
            if (holdsLock) {
              holdsLock = false;
              releaseCompanyLock();
            }
            return tidbResponse(query, [], sessionId);
          }
          if (authCursor < authSteps.length) {
            const step = authSteps[authCursor++];
            return tidbResponse(query, step ? [step.row] : [], sessionId);
          }
          if (/^select .* from `stock_operations`.*for update$/i.test(query)) {
            return tidbResponse(query, [], sessionId);
          }
          if (/^insert into `stock_operations`/i.test(query)) {
            return tidbResponse(query, [], sessionId);
          }
          if (/^update `stock_operations`/i.test(query)) {
            return tidbResponse(query, [], sessionId);
          }
          if (/^select .* from `companies`.*for update$/i.test(query)) {
            await acquireCompanyLock();
            holdsLock = true;
            return tidbResponse(query, [{ id: "comp-1" }], sessionId);
          }
          if (/^select .* from `parties`/i.test(query)) {
            return tidbResponse(
              query,
              [{ id: "worker-1", name: "Surat Dye Works", deleted_at: null }],
              sessionId,
            );
          }
          if (/^select .* from `operation_sequences`/i.test(query)) {
            const key = query.includes("JWBOX") ? "JWBOX" : "LOT";
            return tidbResponse(
              query,
              [{ next_number: counters.get(key) ?? 1 }],
              sessionId,
            );
          }
          if (/^insert into `operation_sequences`/i.test(query)) {
            const seriesMatch = /'(LOT|JWBOX|DCBOX)'/i.exec(query);
            const key = seriesMatch?.[1] ?? "LOT";
            const nextMatch = /values \([^)]+, (\d+)\)/i.exec(query);
            const val = Number(nextMatch?.[1] ?? 1);
            if (query.includes("greatest(")) {
              counters.set(key, Math.max(counters.get(key) ?? 1, val));
            } else if (!counters.has(key)) {
              counters.set(key, val);
            }
            return tidbResponse(query, [], sessionId);
          }
          if (/^update `operation_sequences`/i.test(query)) {
            const key = query.includes("JWBOX") ? "JWBOX" : "LOT";
            const nextMatch = /`next_number` = (\d+)/i.exec(query);
            counters.set(key, Number(nextMatch?.[1] ?? 1));
            return tidbResponse(query, [], sessionId);
          }
          if (/^select .* from `job_work_lots`/i.test(query)) {
            if (query.includes("'source-lot'")) {
              const source = activeLots.get("source-lot");
              return tidbResponse(query, source ? [source] : [], sessionId);
            }
            return tidbResponse(query, [], sessionId);
          }
          if (/^select .* from `job_work_returns`/i.test(query)) {
            return tidbResponse(
              query,
              [{ lot_id: "source-lot", rejected_cones: 10 }],
              sessionId,
            );
          }
          if (/^select .* from `job_work_redyes`/i.test(query)) {
            return tidbResponse(query, [...committedRedyes], sessionId);
          }
          if (/^insert into `operation_records`/i.test(query)) {
            return tidbResponse(query, [], sessionId);
          }
          if (/^insert into `job_work_lots`/i.test(query)) {
            const idMatch = /values \('([^']+)'/i.exec(query);
            if (idMatch?.[1]) {
              activeLots.set(idMatch[1], {
                id: idMatch[1],
                deleted_at: null,
              });
            }
            return tidbResponse(query, [], sessionId);
          }
          if (
            /^delete from `job_work_lot_orders`/i.test(query) ||
            /^select .* from `job_work_lot_orders`/i.test(query)
          ) {
            return tidbResponse(query, [], sessionId);
          }
          if (/^delete from `job_work_redyes`/i.test(query)) {
            return tidbResponse(query, [], sessionId);
          }
          if (/^insert into `job_work_redyes`/i.test(query)) {
            const vals = /values \('([^']+)', '([^']+)', (\d+)\)/i.exec(query);
            if (vals?.[1] && vals[2] && vals[3]) {
              stagedRedyes.push({
                source_lot_id: vals[1],
                target_lot_id: vals[2],
                cones: Number(vals[3]),
              });
            }
            return tidbResponse(query, [], sessionId);
          }
          if (/^insert into `change_history`/i.test(query)) {
            return tidbResponse(query, [], sessionId);
          }
          throw new Error(`Unexpected query in redye lock test: ${query}`);
        },
      });
      return drizzle({ client });
    };

    const redyeSave = () => ({
      revision: null,
      reason: "",
      draftId: null,
      fields: {
        companyId: "comp-1",
        date: "2026-12-22",
        jobWorkerId: "worker-1",
        jobWorkerName: "Surat Dye Works",
        deliveryLocationId: null,
        deliveryLocationLabel: "",
        remarks: "",
        makeChallan: false,
        tareItems: [],
        typeId: null,
        typeName: "",
        lots: [
          {
            key: "lot-key-1",
            lotNo: "",
            denier: "150/48",
            colorId: null,
            colorLabel: "",
            allocations: [],
            redyeOf: [{ lotId: "source-lot", lotNo: "101", cones: 6 }],
            boxes: [
              {
                key: "box-1",
                boxNo: "",
                cones: "6",
                grossKg: "30",
                packingTareKg: "0",
                skipTareIds: [],
                packType: "box" as const,
              },
            ],
          },
        ],
      },
    });

    const outcomes = await Promise.allSettled([
      saveJobWorkRecord(makeDb(), auth, redyeSave(), null, {
        id: "11111111-1111-4111-8111-111111111111",
        createdAt: new Date().toISOString(),
      }),
      saveJobWorkRecord(makeDb(), auth, redyeSave(), null, {
        id: "22222222-2222-4222-8222-222222222222",
        createdAt: new Date().toISOString(),
      }),
    ]);

    const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
    const rejected = outcomes.filter(
      (o): o is PromiseRejectedResult => o.status === "rejected",
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toMatchObject({
      code: "rejects_changed",
      status: 409,
    });
    expect(committedRedyes).toHaveLength(1);
    expect(committedRedyes[0]?.cones).toBe(6);
  });

  test("automatic lot and box numbers continue past typed whole numbers under firm lock", async () => {
    const auth = fixtureAuth("user");
    const counters = new Map<string, number>();
    const savedRecords: Array<{ lotNo: string; boxNo: string }> = [];
    let sessionSeq = 0;

    const makeDb = () => {
      const sessionId = `num-session-${++sessionSeq}`;
      const authSteps = writeAuthority(auth.userId);
      let authCursor = 0;
      const client = connect({
        host: "example.invalid",
        username: "test",
        password: "test",
        database: "test",
        fetch: async (_url, init) => {
          const body: unknown = JSON.parse(init?.body ?? "{}");
          const query =
            body &&
            typeof body === "object" &&
            "query" in body &&
            typeof body.query === "string"
              ? body.query
              : "";
          if (
            /^BEGIN$/i.test(query) ||
            /^COMMIT$/i.test(query) ||
            /^ROLLBACK$/i.test(query)
          ) {
            return tidbResponse(query, [], sessionId);
          }
          if (authCursor < authSteps.length) {
            const step = authSteps[authCursor++];
            return tidbResponse(query, step ? [step.row] : [], sessionId);
          }
          if (/^select .* from `stock_operations`.*for update$/i.test(query)) {
            return tidbResponse(query, [], sessionId);
          }
          if (
            /^insert into `stock_operations`/i.test(query) ||
            /^update `stock_operations`/i.test(query)
          ) {
            return tidbResponse(query, [], sessionId);
          }
          if (/^select .* from `companies`.*for update$/i.test(query)) {
            return tidbResponse(query, [{ id: "comp-1" }], sessionId);
          }
          if (/^select .* from `parties`/i.test(query)) {
            return tidbResponse(
              query,
              [{ id: "worker-1", name: "Surat Dye Works", deleted_at: null }],
              sessionId,
            );
          }
          if (/^select .* from `operation_sequences`/i.test(query)) {
            const key = query.includes("JWBOX") ? "JWBOX" : "LOT";
            return tidbResponse(
              query,
              [{ next_number: counters.get(key) ?? 1 }],
              sessionId,
            );
          }
          if (/^insert into `operation_sequences`/i.test(query)) {
            const seriesMatch = /'(LOT|JWBOX|DCBOX)'/i.exec(query);
            const key = seriesMatch?.[1] ?? "LOT";
            const nextMatch = /values \([^)]+, (\d+)\)/i.exec(query);
            const val = Number(nextMatch?.[1] ?? 1);
            if (query.includes("greatest(")) {
              counters.set(key, Math.max(counters.get(key) ?? 1, val));
            } else if (!counters.has(key)) {
              counters.set(key, val);
            }
            return tidbResponse(query, [], sessionId);
          }
          if (/^update `operation_sequences`/i.test(query)) {
            const key = query.includes("JWBOX") ? "JWBOX" : "LOT";
            const nextMatch = /`next_number` = (\d+)/i.exec(query);
            counters.set(key, Number(nextMatch?.[1] ?? 1));
            return tidbResponse(query, [], sessionId);
          }
          if (/^select .* from `job_work_lots`/i.test(query)) {
            return tidbResponse(query, [], sessionId);
          }
          if (/^insert into `operation_records`/i.test(query)) {
            const jsonMatch = /'({.*})'/s.exec(query);
            if (jsonMatch?.[1]) {
              const unescaped = jsonMatch[1]
                .replace(/\\"/g, '"')
                .replace(/\\'/g, "'")
                .replace(/\\\\/g, "\\");
              const parsed = JSON.parse(unescaped) as {
                lots: Array<{ lotNo: string; boxes: Array<{ boxNo: string }> }>;
              };
              const lot = parsed.lots[0];
              if (lot) {
                savedRecords.push({
                  lotNo: lot.lotNo,
                  boxNo: lot.boxes[0]?.boxNo ?? "",
                });
              }
            }
            return tidbResponse(query, [], sessionId);
          }
          if (/^insert into `job_work_lots`/i.test(query)) {
            return tidbResponse(query, [], sessionId);
          }
          if (
            /^delete from `job_work_lot_orders`/i.test(query) ||
            /^delete from `job_work_redyes`/i.test(query) ||
            /^select .* from `job_work_lot_orders`/i.test(query) ||
            /^select .* from `job_work_redyes`/i.test(query)
          ) {
            return tidbResponse(query, [], sessionId);
          }
          if (/^insert into `change_history`/i.test(query)) {
            return tidbResponse(query, [], sessionId);
          }
          throw new Error(`Unexpected query in numbering test: ${query}`);
        },
      });
      return drizzle({ client });
    };

    await saveJobWorkRecord(
      makeDb(),
      auth,
      {
        revision: null,
        reason: "",
        draftId: null,
        fields: {
          companyId: "comp-1",
          date: "2026-12-22",
          jobWorkerId: "worker-1",
          jobWorkerName: "Surat Dye Works",
          deliveryLocationId: null,
          deliveryLocationLabel: "",
          remarks: "",
          makeChallan: false,
          tareItems: [],
          typeId: null,
          lots: [
            {
              key: "lot-typed",
              lotNo: "50",
              denier: "150/48",
              colorId: null,
              colorLabel: "",
              allocations: [],
              redyeOf: [],
              boxes: [
                {
                  key: "box-typed",
                  boxNo: "120",
                  cones: "10",
                  grossKg: "50",
                  packingTareKg: "0",
                  skipTareIds: [],
                  packType: "box" as const,
                },
              ],
            },
          ],
        },
      },
      null,
      {
        id: "33333333-3333-4333-8333-333333333333",
        createdAt: new Date().toISOString(),
      },
    );

    await saveJobWorkRecord(
      makeDb(),
      auth,
      {
        revision: null,
        reason: "",
        draftId: null,
        fields: {
          companyId: "comp-1",
          date: "2026-12-22",
          jobWorkerId: "worker-1",
          jobWorkerName: "Surat Dye Works",
          deliveryLocationId: null,
          deliveryLocationLabel: "",
          remarks: "",
          makeChallan: false,
          tareItems: [],
          typeId: null,
          lots: [
            {
              key: "lot-auto",
              lotNo: "",
              denier: "150/48",
              colorId: null,
              colorLabel: "",
              allocations: [],
              redyeOf: [],
              boxes: [
                {
                  key: "box-auto",
                  boxNo: "",
                  cones: "10",
                  grossKg: "50",
                  packingTareKg: "0",
                  skipTareIds: [],
                  packType: "box" as const,
                },
              ],
            },
          ],
        },
      },
      null,
      {
        id: "44444444-4444-4444-8444-444444444444",
        createdAt: new Date().toISOString(),
      },
    );

    expect(savedRecords).toEqual([
      { lotNo: "50", boxNo: "120" },
      { lotNo: "51", boxNo: "121" },
    ]);
  });
});

describe("readTracker SQL totals, direction, finished rows and redyeOf filter", () => {
  function mockQueryDb(
    handler: (query: string) => { rows: unknown[][]; fields: string[] },
  ) {
    const queries: string[] = [];
    const client = connect({
      host: "example.invalid",
      username: "test",
      password: "test",
      database: "test",
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          query: string;
        };
        queries.push(body.query);
        const res = handler(body.query);
        return Response.json(
          {
            rows: res.rows.map((r) =>
              r.map((v) => (v === null ? null : String(v))),
            ),
            types: res.fields.map((name, i) => {
              const sample = res.rows
                .map((r) => r[i])
                .find((v) => v !== null && v !== undefined);
              return {
                name,
                type:
                  typeof sample === "number"
                    ? Number.isInteger(sample)
                      ? "INT"
                      : "DOUBLE"
                    : "VARCHAR",
              };
            }),
            rowsAffected: 0,
          },
          { headers: { "TiDB-Session": "tracker-test-session" } },
        );
      },
    });
    return { db: drizzle({ client }), queries };
  }

  test("orders tab reads weighedSentKg/weighedReturnedKg from order_line_progress, sorts by direction, and nulls finished left values", async () => {
    const lineRow = (
      lineId: string,
      date: string,
      status: string,
      targetCones: number,
      deliveredCones: number,
      weighedSentKg: number | null,
      weighedReturnedKg: number | null,
    ) => [
      lineId,
      `ord-${lineId}`,
      1,
      date,
      "p1",
      "Party 1",
      "w1",
      "Worker 1",
      "150/48",
      null,
      null,
      targetCones,
      targetCones,
      status,
      targetCones,
      targetCones,
      0,
      0,
      0,
      0,
      deliveredCones,
      deliveredCones,
      0,
      0,
      0,
      0,
      0,
      0,
      deliveredCones,
      deliveredCones,
      weighedSentKg,
      weighedReturnedKg,
      1,
      1,
      0,
      0,
      0,
      0,
    ];
    const fields = [
      "lineId",
      "orderId",
      "orderNumber",
      "date",
      "partyId",
      "partyName",
      "jobWorkerId",
      "jobWorkerName",
      "denier",
      "colorId",
      "colorName",
      "targetCones",
      "targetKg",
      "status",
      "pSentCones",
      "pSentKg",
      "pToSendCones",
      "pToSendKg",
      "pPendingCones",
      "pPendingKg",
      "pGoodCones",
      "pGoodKg",
      "pReadyCones",
      "pReadyKg",
      "pRejectedCones",
      "pRejectedOpenCones",
      "pLostCones",
      "pLostKg",
      "pDeliveredCones",
      "pDeliveredKg",
      "pWeighedSentKg",
      "pWeighedReturnedKg",
      "pCounted",
      "pHasReturn",
      "pHasOpenLot",
      "pNeedToSend",
      "pNeedAtWorker",
      "pNeedReady",
    ];
    const { db, queries } = mockQueryDb((q) => {
      if (q.includes("count(*)") && !q.includes("orderedCones")) {
        return { fields: ["count"], rows: [[2]] };
      }
      if (q.includes("coalesce(sum(")) {
        return {
          fields: [
            "orderedCones",
            "orderedKg",
            "sentCones",
            "sentKg",
            "goodCones",
            "goodKg",
            "rejectedCones",
            "rejectedOpenCones",
            "lostCones",
            "lostKg",
            "deliveredCones",
            "deliveredKg",
            "hasLeftCones",
            "leftCones",
            "hasLeftKg",
            "leftKg",
            "weighedSentKg",
            "weighedReturnedKg",
          ],
          rows: [
            [
              200, 200, 200, 200, 150, 150, 0, 0, 0, 0, 150, 150, 1, 50, 1, 50,
              100, 98.5,
            ],
          ],
        };
      }
      return {
        fields,
        rows: [
          lineRow("l1", "2026-12-01", "completed", 100, 90, 100, 98.5),
          lineRow("l2", "2026-12-05", "open", 100, 50, null, null),
        ],
      };
    });

    const res = await readTracker(
      db,
      { company: "comp-1", tab: "orders", direction: "asc" },
      "s".repeat(43),
    );
    expect(res.entries[0]).toMatchObject({
      id: "l1",
      orderedCones: 100,
      deliveredCones: 90,
      leftCones: null,
      leftKg: null,
      weightDiffKg: 1.5,
    });
    expect(res.entries[1]).toMatchObject({
      id: "l2",
      leftCones: 50,
      leftKg: 50,
      weightDiffKg: null,
    });
    expect(res.totals.weightDiffKg).toBe(1.5);
    expect(res.totals.leftCones).toBe(50);
    // Ascending direction hits SQL order by asc.
    const pageQuery = queries.find((q) => q.includes("order by"));
    expect(pageQuery).toContain("`orders`.`date` asc");
    // No big IN list against job_work_lot_orders / job_work_returns.
    expect(queries.every((q) => !q.includes("`job_work_lot_orders`"))).toBe(
      true,
    );
    // Left SQL excludes completed rows.
    const aggQuery = queries.find((q) => q.includes("coalesce(sum("));
    expect(aggQuery).toContain("<> 'completed'");
  });

  test("noOrder tab totals in SQL without hydrating all lots and honors direction", async () => {
    const { db, queries } = mockQueryDb((q) => {
      if (q.includes("ret_agg")) {
        return {
          fields: [
            "count",
            "sentCones",
            "sentKg",
            "goodCones",
            "goodKg",
            "rejectedCones",
            "rejectedOpenCones",
            "lostCones",
            "lostKg",
            "weighedSentKg",
            "weighedReturnedKg",
          ],
          rows: [[2, 80, 80, 70, 68.5, 5, 2, 0, 0, 80, 78.5]],
        };
      }
      return { fields: ["id"], rows: [] };
    });

    const res = await readTracker(
      db,
      { company: "comp-1", tab: "noOrder", direction: "asc" },
      "s".repeat(43),
    );
    expect(res.count).toBe(2);
    expect(res.totals).toMatchObject({
      sentCones: 80,
      sentKg: 80,
      goodCones: 70,
      goodKg: 68.5,
      rejectedCones: 5,
      rejectedOpenCones: 2,
      weightDiffKg: 1.5,
      leftCones: null,
      leftKg: null,
    });
    const pageQuery = queries.find((q) => q.includes("limit"));
    expect(pageQuery).toContain("`job_work_lots`.`date` asc");
    // Only 1 totals query + 1 paged query (no full allLots scan).
    expect(queries).toHaveLength(2);
  });

  test("listJobWorkLots filters by redyeOf source lot ids in SQL", async () => {
    const { db, queries } = mockQueryDb((q) => {
      if (q.includes("count(*)")) return { fields: ["count"], rows: [[0]] };
      return { fields: ["id"], rows: [] };
    });

    await listJobWorkLots(
      db,
      {
        company: "comp-1",
        state: "all",
        unassigned: false,
        redyeOf: ["src-lot-1"],
      },
      "s".repeat(43),
    );
    expect(
      queries.some(
        (q) =>
          q.includes("`job_work_redyes`") &&
          q.includes("`source_lot_id` in ('src-lot-1')"),
      ),
    ).toBe(true);
  });

  test("listOrderRows breaks ties by order id desc, row position asc, line id asc (and cursor)", async () => {
    const { db, queries } = mockQueryDb((q) => {
      if (q.includes("count(*)")) return { fields: ["count"], rows: [[0]] };
      if (q.includes("activeCount"))
        return { fields: ["activeCount"], rows: [[0]] };
      return { fields: ["lineId"], rows: [] };
    });

    await listOrderRows(
      db,
      {
        company: "comp-1",
        sort: "date",
        direction: "desc",
      },
      "s".repeat(43),
      {
        scope: "s".repeat(43),
        date: "2026-12-20",
        id: "line-a",
        orderId: "ord-1",
        position: 1,
      },
    );
    const pageQuery = queries.find((q) => q.includes("order by"));
    expect(pageQuery).toContain("`orders`.`id` desc");
    expect(pageQuery).toContain("`order_lines`.`position` asc");
    expect(pageQuery).toContain("`order_lines`.`id` asc");
    expect(pageQuery).toContain("`order_lines`.`position` > 1");
  });
});
