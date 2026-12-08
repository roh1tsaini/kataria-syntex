import { expect, test } from "bun:test";
import { createMissingCaseState } from "@kataria-syntex/shared/worker-missing";
import { workerResponsibilityActionSchema } from "@kataria-syntex/shared/worker-responsibility";
import type { WorkerResponsibilityAction } from "@kataria-syntex/shared/worker-responsibility";
import { responsibilityFixture } from "../db/responsibility-fixture";
import {
  changeWorkerResponsibility,
  listWorkerResponsibility,
  listWorkerResponsibilityHistory,
} from "./worker-responsibility";

const caseId = "e786d494-5bee-4a61-b99e-b17a9d9b0e27";
const op = () => ({
  id: crypto.randomUUID(),
  createdAt: new Date().toISOString(),
});
const base = { companyId: "company", sendId: "send", notes: null };
function declaration(
  revision = 1,
  quantity = { netKg: 20 as number | null, cones: null as number | null },
) {
  return workerResponsibilityActionSchema.parse({
    ...base,
    kind: "declare",
    caseId,
    date: "2026-11-02",
    quantity,
    coneRelation: "unknown",
    expectedBalanceRevision: revision,
  });
}
function change(
  kind: "settle" | "reopen",
  balanceRevision: number,
  caseRevision: number,
  quantity: { netKg: number | null; cones: number | null } | "all",
) {
  return workerResponsibilityActionSchema.parse({
    ...base,
    kind,
    caseId,
    quantity,
    expectedBalanceRevision: balanceRevision,
    expectedCaseRevision: caseRevision,
  });
}
const run = (
  fixture: ReturnType<typeof responsibilityFixture>,
  input: WorkerResponsibilityAction,
  operation = op(),
) => changeWorkerResponsibility(fixture.db, input, fixture.auth, operation);

test("a declaration beyond the unaccounted weight on the send is rejected", async () => {
  const data = responsibilityFixture();
  // The fixture send is 100 kg with 80 kg known received, so 20 kg is the
  // most that can still be missing.
  await expect(
    run(data, declaration(1, { netKg: 21, cones: null })),
  ).rejects.toMatchObject({ code: "job_work_conflict" });
  expect(data.rows("worker_missing_cases")).toHaveLength(0);
  expect(data.rows("worker_responsibility_events")).toHaveLength(0);

  await run(data, declaration(1, { netKg: 20, cones: null }));
  await expect(
    run(
      data,
      workerResponsibilityActionSchema.parse({
        ...base,
        kind: "declare",
        caseId: "f786d494-5bee-4a61-b99e-b17a9d9b0e27",
        date: "2026-11-02",
        quantity: { netKg: 1, cones: null },
        coneRelation: "unknown",
        expectedBalanceRevision: 2,
      }),
    ),
  ).rejects.toMatchObject({ code: "job_work_conflict" });
  expect(data.rows("worker_missing_cases")).toHaveLength(1);
});

test("an unweighed return blocks a known missing weight even when the kg looks unaccounted", async () => {
  const data = responsibilityFixture();
  // 100 kg sent, nothing known received and one unweighed return: the real
  // shortfall is unknown, so a known 100 kg claim would count a guess.
  data.setProjection({ received_known_net_kg: 0, unknown_return_count: 1 });
  await expect(
    run(data, declaration(1, { netKg: 100, cones: null })),
  ).rejects.toMatchObject({ code: "job_work_conflict" });
  expect(data.rows("worker_missing_cases")).toHaveLength(0);
  expect(data.rows("worker_responsibility_events")).toHaveLength(0);
});

test("an open case with unknown kg stops a second case claiming the remaining weight", async () => {
  const data = responsibilityFixture();
  await run(data, declaration(1, { netKg: null, cones: 5 }));
  await expect(
    run(
      data,
      workerResponsibilityActionSchema.parse({
        ...base,
        kind: "declare",
        caseId: "f786d494-5bee-4a61-b99e-b17a9d9b0e27",
        date: "2026-11-02",
        quantity: { netKg: 20, cones: null },
        coneRelation: "unknown",
        expectedBalanceRevision: 2,
      }),
    ),
  ).rejects.toMatchObject({ code: "job_work_conflict" });
  expect(data.rows("worker_missing_cases")).toHaveLength(1);
});

test("a declaration with no known positive amount is rejected", async () => {
  const data = responsibilityFixture();
  await expect(
    run(data, declaration(1, { netKg: null, cones: null })),
  ).rejects.toMatchObject({ code: "missing_quantity_required" });
  expect(data.rows("worker_missing_cases")).toHaveLength(0);
});

test("physical completion without a missing declaration cannot bypass recording returns or missing responsibility", async () => {
  const data = responsibilityFixture();
  await expect(
    run(
      data,
      workerResponsibilityActionSchema.parse({
        ...base,
        kind: "physical_complete",
        expectedBalanceRevision: 1,
      }),
    ),
  ).rejects.toMatchObject({ code: "job_work_conflict" });
  expect(data.rows("worker_send_balances")[0]?.physical_complete_at).toBeNull();
  expect(data.rows("worker_responsibility_events")).toHaveLength(0);
});

test("a completely missing send can be settled without inventing an arrival or requiring an existing balance projection", async () => {
  const data = responsibilityFixture();
  data.clearProjection();
  let saved = await run(data, declaration(0, { netKg: 100, cones: null }));
  expect(saved.balance.quantities.receivedKg).toBe(0);
  saved = await run(
    data,
    workerResponsibilityActionSchema.parse({
      ...base,
      kind: "physical_complete",
      expectedBalanceRevision: 1,
    }),
  );
  expect(saved.balance.quantities.closed).toBe(false);
  saved = await run(data, change("settle", 2, 1, "all"));
  expect(saved.balance.quantities).toMatchObject({
    receivedKg: 0,
    pendingKg: 0,
    varianceKg: -100,
    closed: true,
  });
  expect(
    data.queries.some((query) =>
      /^(insert into|update) `worker_arrivals`/.test(query),
    ),
  ).toBe(false);
});

test("case and retained-event reads stay scoped to the original company and send", async () => {
  const data = responsibilityFixture();
  const reference = op();
  await run(data, declaration(), reference);
  const page = await listWorkerResponsibility(data.db, "company", "send");
  expect(page.cases).toHaveLength(1);
  expect(page.hasOpenCases).toBe(true);
  expect(page.nextId).toBeNull();
  const history = await listWorkerResponsibilityHistory(
    data.db,
    "company",
    "send",
  );
  expect(history.events).toHaveLength(1);
  expect(history.events[0]?.data).toMatchObject({
    reference,
    action: declaration(),
    before: null,
  });
  expect(history.events[0]?.data.payloadHash).toMatch(/^[a-f0-9]{64}$/);
  expect(
    data.queries.filter((query) =>
      query.includes("from `worker_responsibility_events`"),
    ),
  ).toEqual([expect.stringMatching(/order by .*desc.*limit 51$/)]);
  await expect(
    listWorkerResponsibilityHistory(data.db, "other-company", "send"),
  ).rejects.toMatchObject({ code: "not_found" });
});

test("declaration, physical completion and partial/final settlement keep stock and responsibility separate", async () => {
  const data = responsibilityFixture();
  let saved = await run(data, declaration());
  expect(saved.balance.quantities).toMatchObject({
    receivedKg: 80,
    pendingKg: 20,
    closed: false,
  });
  expect(saved.case?.state.open.netKg).toBe(20);
  saved = await run(
    data,
    workerResponsibilityActionSchema.parse({
      ...base,
      kind: "physical_complete",
      expectedBalanceRevision: 2,
    }),
  );
  expect(saved.balance.physicalCompleteAt).not.toBeNull();
  expect(saved.balance.quantities.closed).toBe(false);
  saved = await run(data, change("settle", 3, 1, { netKg: 10, cones: null }));
  expect(saved.case?.state.open.netKg).toBe(10);
  expect(saved.balance.quantities).toMatchObject({
    receivedKg: 80,
    pendingKg: 10,
    closed: false,
    settledMissingKnownNetKg: 10,
  });
  saved = await run(data, change("settle", 4, 2, "all"));
  expect(saved.balance.quantities).toMatchObject({
    receivedKg: 80,
    pendingKg: 0,
    closed: true,
    varianceKg: -20,
    settledMissingKnownNetKg: 20,
  });
  expect(data.rows("worker_responsibility_events")).toHaveLength(4);
  expect(
    data.queries.some((query) => /^(insert into|update) `batches`/.test(query)),
  ).toBe(false);
});
test("partial reopening preserves prior settlement evidence and keeps physical completion", async () => {
  const data = responsibilityFixture();
  await run(data, declaration());
  await run(
    data,
    workerResponsibilityActionSchema.parse({
      ...base,
      kind: "physical_complete",
      expectedBalanceRevision: 2,
    }),
  );
  const settled = await run(data, change("settle", 3, 1, "all"));
  const result = await run(
    data,
    change("reopen", 4, 2, { netKg: 10, cones: null }),
  );
  expect(result.case?.state).toMatchObject({
    open: { netKg: 10 },
    settled: { netKg: 10 },
  });
  expect(result.balance.quantities).toMatchObject({
    pendingKg: 10,
    closed: false,
    receivedKg: 80,
  });
  expect(result.balance.physicalCompleteAt).toBe(
    settled.balance.physicalCompleteAt,
  );
  expect(settled.case?.state.settled.netKg).toBe(20);
  expect(data.rows("worker_responsibility_events")).toHaveLength(4);
});
test("cone-only whole settlement closes responsibility with unknown kg and no estimated loss", async () => {
  const data = responsibilityFixture();
  await run(data, declaration(1, { netKg: null, cones: 10 }));
  const partial = await run(
    data,
    change("settle", 2, 1, { netKg: null, cones: 4 }),
  );
  expect(partial.balance.quantities).toMatchObject({
    pendingKg: null,
    unknownMissingSettlementCount: 1,
  });
  await run(
    data,
    workerResponsibilityActionSchema.parse({
      ...base,
      kind: "physical_complete",
      expectedBalanceRevision: 3,
    }),
  );
  const result = await run(data, change("settle", 4, 2, "all"));
  expect(result.case?.state.settled).toMatchObject({ netKg: null, cones: 10 });
  expect(result.balance.quantities).toMatchObject({
    closed: true,
    pendingKg: 0,
    receivedKg: 80,
    varianceKg: -20,
  });
});
test("exact replay never creates another case, event or settlement", async () => {
  const data = responsibilityFixture();
  const input = declaration(),
    reference = op();
  const first = await run(data, input, reference);
  const replay = await run(data, input, reference);
  expect(replay).toEqual(first);
  expect(data.rows("worker_missing_cases")).toHaveLength(1);
  expect(data.rows("worker_responsibility_events")).toHaveLength(1);
  await expect(
    run(data, { ...input, notes: "Changed" }, reference),
  ).rejects.toMatchObject({ code: "operation_conflict" });
});
test("stale case and balance revisions reject without changing current responsibility", async () => {
  const data = responsibilityFixture();
  await run(data, declaration());
  await expect(run(data, change("settle", 1, 1, "all"))).rejects.toMatchObject({
    code: "job_work_conflict",
  });
  await expect(run(data, change("settle", 2, 2, "all"))).rejects.toMatchObject({
    code: "job_work_conflict",
  });
  expect(
    JSON.parse(String(data.rows("worker_missing_cases")[0]?.data)).state,
  ).toEqual(createMissingCaseState({ netKg: 20, cones: null }));
  expect(data.rows("worker_responsibility_events")).toHaveLength(1);
});
test("event failure rolls back the case, projected balance and operation receipt together", async () => {
  const data = responsibilityFixture();
  data.failEvents();
  await expect(run(data, declaration())).rejects.toThrow();
  expect(data.rows("worker_missing_cases")).toHaveLength(0);
  expect(data.rows("stock_operations")).toHaveLength(0);
  expect(data.rows("worker_send_balances")[0]?.revision).toBe(1);
  expect(data.queries.at(-1)).toBe("ROLLBACK");
});
test("a job-work manager without the separate permission cannot settle", async () => {
  const data = responsibilityFixture(["job_work.manage"]);
  await run(data, declaration());
  await expect(run(data, change("settle", 2, 1, "all"))).rejects.toMatchObject({
    code: "forbidden",
  });
  expect(data.rows("worker_responsibility_events")).toHaveLength(1);
});
test("the settle-only role cannot declare or mark physical completion", async () => {
  const data = responsibilityFixture(["job_work.settle"]);
  await expect(run(data, declaration())).rejects.toMatchObject({
    code: "forbidden",
  });
  await expect(
    run(
      data,
      workerResponsibilityActionSchema.parse({
        ...base,
        kind: "physical_complete",
        expectedBalanceRevision: 1,
      }),
    ),
  ).rejects.toMatchObject({ code: "forbidden" });
  expect(data.queries.some((query) => query.includes("from `companies`"))).toBe(
    false,
  );
});
