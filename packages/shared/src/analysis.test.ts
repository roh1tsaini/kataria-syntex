import { describe, expect, test } from "bun:test";
import {
  ANALYSIS_TABS,
  analysisQuerySchema,
  analysisResponseSchema,
} from "./analysis";

const totals = {
  sentKg: 0,
  receivedKg: 0,
  pendingKg: 0,
  packedKg: 0,
  dispatchedKg: 0,
};

describe("match and analysis contracts", () => {
  test("has one tab per approved sub-view", () => {
    expect(ANALYSIS_TABS).toEqual([
      "job_worker",
      "order_flow",
      "packing_godown",
    ]);
  });

  test("accepts each tab in a query and rejects others", () => {
    for (const tab of ANALYSIS_TABS)
      expect(analysisQuerySchema.parse({ company: "company", tab }).tab).toBe(
        tab,
      );
    expect(
      analysisQuerySchema.safeParse({ company: "company", tab: "money" })
        .success,
    ).toBe(false);
  });

  test("parses an empty response for each tab", () => {
    for (const tab of ANALYSIS_TABS) {
      const response = {
        tab,
        jobWorkerRows: [],
        orderFlowRows: [],
        packingRows: [],
        alerts: [],
        totals,
      };
      expect(analysisResponseSchema.parse(response)).toEqual(response);
    }
    expect(
      analysisResponseSchema.safeParse({
        tab: "job_worker",
        jobWorkerRows: [],
        orderFlowRows: [],
        packingRows: [],
        alerts: [],
      }).success,
    ).toBe(false);
  });

  test("validates one job worker balance row", () => {
    const response = {
      tab: "job_worker" as const,
      jobWorkerRows: [
        {
          jobWorkerId: "worker",
          jobWorkerName: "Shree Dyers",
          lotNo: "L1",
          denier: "30",
          colorId: null,
          colorLabel: "",
          sentCones: 10,
          receivedCones: 9,
          pendingCones: 1,
          sentKg: 20,
          receivedKg: 19.5,
          pendingKg: 0.5,
          daysPending: 4,
          lossGainKg: -0.5,
          lossGainPercent: -2.5,
          rejectKg: 0,
          rejectCones: 0,
        },
      ],
      orderFlowRows: [],
      packingRows: [],
      alerts: [],
      totals,
    };
    expect(analysisResponseSchema.safeParse(response).success).toBe(true);
    expect(
      analysisResponseSchema.safeParse({
        ...response,
        jobWorkerRows: [{ ...response.jobWorkerRows[0], daysPending: -1 }],
      }).success,
    ).toBe(false);
  });
});
