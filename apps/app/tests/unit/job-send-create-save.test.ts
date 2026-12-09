import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import {
  JobSendCreateSaveController,
  type RawCreateSaveContext,
} from "@kataria-syntex/app-core";
import { jobSendSchema } from "@kataria-syntex/shared";
import { createDemoApi } from "../../scripts/demo/api";
import { deferred, testAdapter } from "./adapter";

const context: RawCreateSaveContext = {
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  companyId: "demo-company",
  role: "super_admin",
  permissionVersion: 1,
  workRoleVersion: 0,
};
function input() {
  return jobSendSchema.parse({
    id: crypto.randomUUID(),
    companyId: "demo-company",
    workerId: "demo-worker",
    sourceBatchId: "demo-entry-1",
    date: new Date().toISOString().slice(0, 10),
    material: "raw",
    grossKg: 100,
    manualLessKg: 0,
    cones: null,
    bags: 0,
    allMaterialMoved: false,
    tubeTareId: null,
    bagTareId: null,
    colorIds: [null],
    remarks: null,
  });
}
function fetcher(
  fn: (url: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
): typeof fetch {
  return fn as unknown as typeof fetch;
}
beforeEach(() => testAdapter());
afterEach(() => mock.restore());

test("lost acknowledgement and exact retry allocate once", async () => {
  const demo = createDemoApi();
  const before = (await (
    await demo.request("/api/job-work/stock?company=demo-company")
  ).json()) as { stock: { id: string; availableKg: number }[] };
  const bodies: string[] = [];
  const record = input();
  const controller = new JobSendCreateSaveController({
    readCurrentContext: () => context,
  });
  spyOn(globalThis, "fetch").mockImplementation(
    fetcher(async (url, init) => {
      const response = await demo.request(String(url), {
        method: init?.method,
        headers: { "Content-Type": "application/json" },
        body: init?.body,
      });
      if (init?.method === "POST") {
        bodies.push(String(init.body));
        if (bodies.length === 1) throw new Error("lost acknowledgement");
      }
      return response;
    }),
  );
  expect((await controller.submit(record)).status).toBe("uncertain");
  record.grossKg = 200;
  expect((await controller.retry()).status).toBe("committed");
  expect(bodies).toHaveLength(2);
  expect(bodies[1]).toBe(bodies[0]);
  const afterStock = (await (
    await demo.request("/api/job-work/stock?company=demo-company")
  ).json()) as { stock: { id: string; availableKg: number }[] };
  const after = (await (
    await demo.request("/api/job-work/sends?company=demo-company")
  ).json()) as { sends: { id: string }[] };
  expect(after.sends.filter((row) => row.id === record.id)).toHaveLength(1);
  expect(
    afterStock.stock.find((row) => row.id === "demo-entry-1")?.availableKg,
  ).toBe(
    (before.stock.find((row) => row.id === "demo-entry-1")?.availableKg ?? 0) -
      100,
  );
});

test("first rejection is editable, but rejection after an uncertain write remains locked", async () => {
  let calls = 0;
  spyOn(globalThis, "fetch").mockImplementation(
    fetcher(async () => {
      calls++;
      if (calls === 2) throw new Error("lost response");
      return Response.json({ error: "invalid_job_work" }, { status: 400 });
    }),
  );
  const controller = new JobSendCreateSaveController({
    readCurrentContext: () => context,
  });
  expect((await controller.submit(input())).status).toBe("rejected");
  expect((await controller.submit(input())).status).toBe("uncertain");
  expect((await controller.retry()).status).toBe("uncertain");
});

test("unknown, conflict and mismatched proof cannot clear uncertainty; scoped proof can", async () => {
  const demo = createDemoApi();
  let checks = 0;
  let original: Response | null = null;
  spyOn(globalThis, "fetch").mockImplementation(
    fetcher(async (url, init) => {
      if (init?.method === "POST") {
        original = await demo.request(String(url), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: init.body,
        });
        throw new Error("lost response");
      }
      checks++;
      if (checks === 1) return Response.json({ status: "unknown" });
      if (checks === 2) return Response.json({ status: "conflict" });
      if (checks === 3 && original)
        return Response.json({
          ...((await original.clone().json()) as object),
          userId: "other-user",
        });
      return demo.request(String(url));
    }),
  );
  const controller = new JobSendCreateSaveController({
    readCurrentContext: () => context,
  });
  expect((await controller.submit(input())).status).toBe("uncertain");
  for (let i = 0; i < 3; i++)
    expect((await controller.check()).status).toBe("uncertain");
  expect((await controller.check()).status).toBe("committed");
});

test("a response from an old account or company never commits in the new context", async () => {
  const waiting = deferred<Response>();
  let current = context;
  spyOn(globalThis, "fetch").mockImplementation(
    fetcher(async () => waiting.promise),
  );
  const controller = new JobSendCreateSaveController({
    readCurrentContext: () => current,
  });
  const saving = controller.submit(input());
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  current = { ...context, companyId: "other-company" };
  waiting.resolve(Response.json({ status: "committed" }));
  expect((await saving).status).toBe("invalidated");
});

test("a success response must prove the original scope, hash and saved record", async () => {
  for (const tamper of ["scope", "company", "hash", "record"] as const) {
    const demo = createDemoApi();
    spyOn(globalThis, "fetch").mockImplementation(
      fetcher(async (url, init) => {
        const response = await demo.request(String(url), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: init?.body,
        });
        const proof = (await response.json()) as {
          scope: string;
          companyId: string;
          requestHash: string;
          send: { sourceBatchId: string };
        };
        if (tamper === "scope") proof.scope = "worker.send.complete";
        if (tamper === "company") proof.companyId = "other-company";
        if (tamper === "hash") proof.requestHash = "f".repeat(64);
        if (tamper === "record") proof.send.sourceBatchId = "different-batch";
        return Response.json(proof, { status: 201 });
      }),
    );
    const controller = new JobSendCreateSaveController({
      readCurrentContext: () => context,
    });
    expect((await controller.submit(input())).status).toBe("uncertain");
    mock.restore();
  }
});
