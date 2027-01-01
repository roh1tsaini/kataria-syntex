import { afterEach, describe, expect, test } from "bun:test";
import type { ChallanTypeSetting } from "@kataria-syntex/shared/challan-core";
import { configureCore } from "./adapter";
import {
  deleteChallanType,
  listChallanTypes,
  saveChallanType,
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
    printPdf: async () => {},
    sharePdf: async () => "done",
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

describe("challan types API", () => {
  test("reads, adds, changes and deletes a firm's types", async () => {
    const requests: CapturedRequest[] = [];
    const type: ChallanTypeSetting = {
      id: "t1",
      name: "Outward",
      challanType: "custom",
      prefix: "KS/",
      suffix: "",
      terms: "",
      resetOnFinancialYear: true,
      nextNumber: 4,
      nextChallanNo: "KS/4",
      ready: true,
    };
    configure(() => Response.json({ types: [type], id: "t1" }), requests);
    expect((await listChallanTypes("company", "2026-12-21")).types).toEqual([
      type,
    ]);
    const body = {
      companyId: "company",
      name: "Outward",
      prefix: "",
      suffix: "/26",
      terms: "",
      resetOnFinancialYear: true,
    };
    await saveChallanType(body, null);
    await saveChallanType(body, "t1");
    await saveChallanType(body, "delivery", true);
    await deleteChallanType("company", "t1");
    expect(requests).toEqual([
      {
        url: "/api/challans/types?company=company&date=2026-12-21",
        method: "GET",
        body: undefined,
      },
      { url: "/api/challans/types", method: "POST", body },
      { url: "/api/challans/types/t1", method: "PUT", body },
      { url: "/api/challans/types/delivery", method: "POST", body },
      {
        url: "/api/challans/types/t1?company=company",
        method: "DELETE",
        body: undefined,
      },
    ]);
  });
});
