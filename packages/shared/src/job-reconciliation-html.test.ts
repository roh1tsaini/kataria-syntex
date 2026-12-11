import { describe, expect, test } from "bun:test";
import { jobReconciliationHtml } from "./job-reconciliation-html";
import type { WorkerMonthlyStatement } from "./worker-reconciliation";

const firm = {
  name: "Kataria Syntex",
  address: "Ring Road, Surat",
  mobile: "+91 93758 30760",
  gstin: "24BBBBB0000B1Z6",
  pan: "BBBBB0000B",
  terms: "",
};

function statement(
  overrides: Partial<WorkerMonthlyStatement> = {},
): WorkerMonthlyStatement {
  return {
    companyId: "company-1",
    workerId: "worker-1",
    workerName: "Ravi Patel",
    workerShortCode: "RP",
    workerCity: "Surat",
    workerGstin: "24AAAAA0000A1Z5",
    month: "2026-11",
    monthLabel: "November 2026",
    qualities: [],
    totals: {
      openingKg: 0,
      outKg: 0,
      allowanceKg: 0,
      returnedKg: 0,
      unweighedReturnCount: 0,
      priorUnweighedReturnCount: 0,
      gainKg: 0,
      shortageSettledKg: 0,
      surplusSettledKg: 0,
      closingKg: 0,
      sendCount: 0,
      returnCount: 0,
      settlementCount: 0,
    },
    sends: [],
    returns: [],
    detectedInvoices: [],
    detectedChallans: [],
    settlements: [],
    settlementEvents: [],
    dyerComparison: {
      dyerReportNo: null,
      dyerInvoiceNos: null,
      dyerOpeningKg: null,
      dyerOutKg: null,
      dyerReturnedKg: null,
      dyerOilKg: null,
      dyerGainKg: null,
      dyerShortageKg: null,
      dyerClosingKg: null,
      notes: null,
      qualityFigures: [],
      updatedBy: null,
      updatedAt: null,
      differences: {
        openingKg: null,
        outKg: null,
        returnedKg: null,
        gainKg: null,
        shortageKg: null,
        closingKg: null,
      },
    },
    ...overrides,
  };
}

const render = (value: WorkerMonthlyStatement) =>
  jobReconciliationHtml({
    statement: value,
    firm,
    printedAt: "2026-11-26T12:00:00.000Z",
  });

describe("job reconciliation document", () => {
  test("prints names and worker-report text as text, never as markup", () => {
    const html = render(
      statement({
        workerName: '<script>alert("worker")</script>',
        workerCity: "Surat & Sons <plot>",
        dyerComparison: {
          ...statement().dyerComparison,
          dyerReportNo: "R&D <1>",
          notes: "Use <b>clean</b> water & oil",
        },
      }),
    );
    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("Surat &amp; Sons &lt;plot&gt;");
    expect(html).toContain("R&amp;D &lt;1&gt;");
    expect(html).toContain("Use &lt;b&gt;clean&lt;/b&gt; water &amp; oil");
  });

  test("escapes the firm and the month label the whole document repeats", () => {
    const html = render(
      statement({
        monthLabel: 'Nov <2026> & "more"',
        detectedChallans: ["JW1-7 & JW1-8"],
      }),
    );
    expect(html).toContain("Month: Nov &lt;2026&gt; &amp; &quot;more&quot;");
    expect(html).toContain("Worker challans: JW1-7 &amp; JW1-8");
    expect(html).not.toContain("<2026>");
  });
});
