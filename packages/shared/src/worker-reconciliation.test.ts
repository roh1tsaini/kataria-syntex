import { expect, test } from "bun:test";
import { buildWorkerMonthlyStatement } from "./worker-reconciliation";

const base = {
  companyId: "c1",
  workerId: "w1",
  workerName: "Surat Dye Works",
  workerShortCode: "SDW",
  workerCity: "Surat",
  workerGstin: "24AAAAA0000A1Z5",
  month: "2026-11",
  baseOpenings: [],
  priorSends: [],
  priorSettlements: [],
  monthSends: [],
  monthSettlements: [],
  settlementEvents: [],
  savedDyerComparison: null,
};

test("quality spellings fold to one row and prior unweighed returns are carried", () => {
  const statement = buildWorkerMonthlyStatement({
    ...base,
    priorReturns: [{ quality: "300DS", netKg: null, gainKg: null }],
    monthReturns: [
      {
        arrivalId: "arr-1",
        outputId: "out-1",
        date: "2026-11-10",
        challanNo: null,
        workerInvoiceNo: null,
        quality: "300ds",
        denier: null,
        lotNo: null,
        colorId: null,
        shadeLabel: null,
        netKg: null,
        gainKg: null,
        qcStatus: "unchecked",
        matchingStatus: "needs_matching",
        recovered: false,
        sendNumbers: [],
      },
    ],
  });

  expect(statement.qualities).toHaveLength(1);
  expect(statement.qualities[0]).toMatchObject({
    quality: "300DS",
    priorUnweighedReturnCount: 1,
    unweighedReturnCount: 1,
  });
  expect(statement.totals.priorUnweighedReturnCount).toBe(1);
});
