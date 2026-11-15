import { expect, test } from "bun:test";
import {
  fmtKg,
  jobChallanHtml,
  resolveWorkerBalance,
  type JobSend,
  type WorkerSendBalanceRecord,
} from "@kataria-syntex/shared";
import { selectJobSends } from "./job-work";

function send(id: string): JobSend {
  return {
    id,
    companyId: "company",
    number: id,
    date: "2026-11-01",
    workerId: "worker",
    workerName: "Worker",
    workerAddress: null,
    workerGstin: null,
    companyName: "Company",
    companyAddress: null,
    companyGstin: null,
    companyPan: null,
    companyMobile: null,
    companyTerms: null,
    ownerId: "company",
    ownerType: "company",
    ownerName: "Company",
    sourceBatchId: "source",
    lotNo: "LOT-1",
    denier: "150/48",
    material: "soft",
    grossKg: 100,
    lessKg: 2,
    netKg: 98,
    allMaterialMoved: false,
    bags: 3,
    cones: 100,
    capacityCones: 80,
    alertDays: null,
    tubeTare: null,
    bagTare: null,
    manualLess: true,
    remarks: null,
    byName: "User",
    createdAt: "2026-11-01T00:00:00.000Z",
    rows: [
      { id: "group-a", cones: 80, colorId: "blue", colorName: "Blue" },
      { id: "group-b", cones: 20, colorId: "black", colorName: "Black" },
    ],
  };
}

function balance(
  id: string,
  received: number,
  unknownReturnCount = 0,
  closed = false,
): WorkerSendBalanceRecord {
  const at = "2026-11-01T01:00:00.000Z";
  return {
    sendId: id,
    revision: 1,
    quantities: resolveWorkerBalance({
      sentNetKg: 98,
      receivedKnownNetKg: received,
      unknownReturnCount,
      settledMissingKnownNetKg: 0,
      unknownMissingSettlementCount: 0,
      closed,
    }),
    coneBalance: { comparable: false, pendingCones: null },
    physicalCompleteAt: closed ? at : null,
    closedAt: closed ? at : null,
  };
}

test("send filters use explicit responsibility closure, including weight gains", () => {
  const sends = [send("gain"), send("closed"), send("unknown")];
  const balances = {
    gain: balance("gain", 99),
    closed: balance("closed", 96, 0, true),
    unknown: balance("unknown", 40, 1),
  };
  const sorted = { key: "date", direction: "desc" } as const;
  expect(
    selectJobSends(
      sends,
      "",
      { workerId: "", status: "pending" },
      sorted,
      balances,
    ).map((row) => row.id),
  ).toEqual(["gain", "unknown"]);
  expect(
    selectJobSends(
      sends,
      "",
      { workerId: "", status: "completed" },
      sorted,
      balances,
    ).map((row) => row.id),
  ).toEqual(["closed"]);
});

test("unknown pending weights sort after known balances in either direction", () => {
  const sends = [send("unknown"), send("small"), send("large")];
  const balances = {
    unknown: balance("unknown", 0, 1),
    small: balance("small", 90),
    large: balance("large", 40),
  };
  const filters = { workerId: "", status: "all" } as const;
  for (const direction of ["asc", "desc"] as const) {
    expect(
      selectJobSends(
        sends,
        "",
        filters,
        { key: "pendingKg", direction },
        balances,
      ).map((row) => row.id),
    ).toEqual(
      direction === "asc"
        ? ["small", "large", "unknown"]
        : ["large", "small", "unknown"],
    );
  }
});

test("challans print whole-send weights and unweighed cone plans without proportional allocations", () => {
  const item = send("JW-1");
  const html = jobChallanHtml(item, true);
  const plans = [
    ...html.matchAll(
      /<table><caption>Planned cone groups<\/caption>(.*?)<\/table>/g,
    ),
  ];
  expect(plans).toHaveLength(2);
  for (const plan of plans) {
    expect(plan[1]).toContain("80");
    expect(plan[1]).toContain("20");
    expect(plan[1]).toContain("Black");
    expect(plan[1]).not.toContain("kg");
    expect(plan[1]).not.toContain("bags");
  }
  expect(html).toContain(`<td>${fmtKg(98)}</td>`);
  expect(html).not.toContain(`<td>${fmtKg(78.4)}</td>`);
  expect(html).not.toContain(`<td>${fmtKg(19.6)}</td>`);
  expect(jobChallanHtml(item, false)).not.toContain("Planned cone groups");
});

test("challan plan and receipt references remain escaped and script-free", () => {
  const item = send("JW-1");
  item.lotNo = '<script>alert("lot")</script>';
  item.rows[0] = {
    id: "group-a",
    cones: 80,
    colorId: "blue",
    colorName: '<img src=x onerror="alert(1)">',
  };
  const html = jobChallanHtml(item, true);
  expect(html).not.toContain("<script>");
  expect(html).not.toContain("<img");
  expect(html).toContain("&lt;script&gt;");
  expect(html).toContain("&lt;img");
});
