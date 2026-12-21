import { afterEach, describe, expect, test } from "bun:test";
import type { ChallanSeriesSetting } from "@kataria-syntex/shared/packing-challan-core";
import { configureCore } from "./adapter";
import {
  listChallanSeriesSettings,
  saveChallanSeriesSettings,
} from "./operation-registers";

const originalFetch = globalThis.fetch;
const stored = new Map<string, string>();

type CapturedRequest = {
  url: string;
  method: string;
  body: unknown;
};

function configure(respond: () => Response, requests: CapturedRequest[]): void {
  configureCore({
    host: "web",
    apiBaseUrl: "",
    appVersion: "1.0.0",
    storage: {
      get: (key) => stored.get(key) ?? null,
      set: (key, value) => void stored.set(key, value),
      delete: (key) => void stored.delete(key),
    },
    readToken: async () => null,
    writeToken: async () => {},
    onNetworkChange: () => () => {},
    printDocument: async () => {},
  });
  globalThis.fetch = ((input: string, init?: RequestInit) => {
    const body =
      typeof init?.body === "string"
        ? (JSON.parse(init.body) as unknown)
        : undefined;
    requests.push({
      url: String(input),
      method: init?.method ?? "GET",
      body,
    });
    return Promise.resolve(respond());
  }) as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("challan series settings API", () => {
  test("reads series settings with a null default prefix and suffix", async () => {
    const requests: CapturedRequest[] = [];
    const settings: ChallanSeriesSetting = {
      series: "JW1",
      challanType: "custom",
      label: "Job Work Challan",
      terms: "Job work terms",
      prefix: null,
      suffix: "/26",
      isCustom: false,
      resetOnFinancialYear: true,
      financialYear: "FY 2026-27",
      nextNumber: "JW1-1/26",
    };
    configure(() => Response.json({ settings: [settings] }), requests);
    const result = await listChallanSeriesSettings("company", "2026-12-21");
    expect(result.settings).toEqual([settings]);
    expect(requests[0]?.url).toBe(
      "/api/challans/series-settings?company=company&date=2026-12-21",
    );
  });

  test("saves a blank prefix, suffix and terms for the Job Work Challan series", async () => {
    const requests: CapturedRequest[] = [];
    const saved: ChallanSeriesSetting = {
      series: "JW1",
      challanType: "custom",
      label: "Job Work Challan",
      terms: "Job work terms",
      prefix: "",
      suffix: "/26",
      isCustom: false,
      resetOnFinancialYear: true,
      financialYear: "FY 2026-27",
      nextNumber: "1/26",
    };
    configure(() => Response.json({ settings: [saved] }), requests);
    const body = {
      companyId: "company",
      settings: [
        {
          series: "JW1",
          resetOnFinancialYear: true,
          label: "",
          challanType: "custom" as const,
          terms: "Job work terms",
          prefix: "",
          suffix: "/26",
        },
      ],
    };
    const result = await saveChallanSeriesSettings(body);
    expect(result.settings).toEqual([saved]);
    expect(requests[0]).toEqual({
      url: "/api/challans/series-settings",
      method: "PUT",
      body,
    });
  });
});
