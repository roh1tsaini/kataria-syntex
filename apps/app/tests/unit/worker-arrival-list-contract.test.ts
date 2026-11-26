import { expect, test } from "bun:test";
import type { PlatformAdapter } from "@kataria-syntex/app-core";
import { createDemoApi } from "../../scripts/demo/api";
import { listWorkerArrivals } from "../../src/main/lib/business-api";
import { testAdapter } from "./adapter";

type TestTransport = NonNullable<PlatformAdapter["transport"]>;

/**
 * Serves the client's own list call from the demo handler, so the query a page
 * builds is checked against the demo route instead of being restated here.
 */
function demoTransport(demo: ReturnType<typeof createDemoApi>): TestTransport {
  return async (path, init) => {
    const response = await demo.request(`http://demo.local/api${path}`, {
      method: init.method,
      headers: init.headers,
      body: init.body,
    });
    return {
      status: response.status,
      body: await response.json(),
      headers: {},
    };
  };
}

function seedArrival(demo: ReturnType<typeof createDemoApi>, day: number) {
  return demo.request("/api/job-work/arrivals", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    },
    body: JSON.stringify({
      id: crypto.randomUUID(),
      companyId: "demo-company",
      workerId: "demo-worker",
      date: `2026-11-${20 + day}`,
      challanNo: `SDW-${day}`,
      notes: null,
      measurements: { grossKg: null, tareKg: null, netKg: null },
      outputs: [
        {
          id: crypto.randomUUID(),
          matchingStatus: "needs_matching",
          recovered: false,
          qcStatus: "unchecked",
          lotNo: null,
          denier: null,
          colorId: null,
          bags: null,
          cones: null,
          measurements: { grossKg: null, tareKg: null, netKg: 10 + day },
          sourceLinks: [],
        },
      ],
    }),
  });
}

test("the Receives list query is accepted by the demo API", async () => {
  const demo = createDemoApi();
  testAdapter({ transport: demoTransport(demo) });
  expect((await seedArrival(demo, 1)).status).toBe(201);
  expect((await seedArrival(demo, 2)).status).toBe(201);

  const page = await listWorkerArrivals("demo-company", undefined, {
    sort: "date",
    direction: "desc",
  });
  expect(page.arrivals.map((arrival) => arrival.challanNo)).toEqual([
    "SDW-2",
    "SDW-1",
  ]);
  expect(page.total).toBe(2);
  expect(page.nextCursor).toBeNull();
});

test("the same demo list answers the criteria-less Home call and a worker search", async () => {
  const demo = createDemoApi();
  testAdapter({ transport: demoTransport(demo) });
  expect((await seedArrival(demo, 1)).status).toBe(201);

  const home = await listWorkerArrivals("demo-company");
  expect(home.arrivals).toHaveLength(1);
  expect(home.arrivals[0]?.workerName).toBe("Surat Dye Works");

  const searched = await listWorkerArrivals("demo-company", undefined, {
    sort: "worker",
    direction: "asc",
    q: "surat dye",
  });
  expect(searched.totalMatching).toBe(1);
  expect(searched.arrivals[0]?.challanNo).toBe("SDW-1");
});
