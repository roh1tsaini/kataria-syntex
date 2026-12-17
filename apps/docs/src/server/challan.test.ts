import { describe, expect, test } from "bun:test";
import type { SharedChallan } from "@kataria-syntex/shared/shared-documents";
import worker, { type Bindings } from "../worker";
import {
  API_HEADERS,
  handleChallan,
  MAX_BODY_BYTES,
  type SharedDocumentsEntrypoint,
} from "./challan";

const CODE = "A".repeat(43);
const ORIGIN = "https://docs.katariasyntex.workers.dev";

const challan: SharedChallan = {
  kind: "challan",
  title: "Delivery Challan",
  number: "DC1-12",
  date: "2026-11-22",
  financialYear: "FY 2026-27",
  firm: {
    name: "Kataria Syntex",
    address: "Ring Road, Surat, Gujarat",
    mobile: "+91 93758 30760",
    gstin: "24AAAAA0000A1Z5",
    pan: "AAAAA0000A",
    terms: "Interest at 18% after 30 days.",
  },
  party: {
    name: "Shree Textiles",
    address: "Pandesara, Surat",
    mobile: "",
    gstin: "24BBBBB0000B1Z5",
    printName: true,
  },
  deliveryAt: null,
  vehicleNo: "",
  driver: "",
  ewayBillNo: "",
  hsnCode: "5402",
  remarks: "",
  rows: [
    {
      boxNo: "1",
      bags: null,
      cheese: 24,
      grossKg: 512.4,
      lessKg: 12.4,
      netKg: 500,
      denier: "75/36",
      color: "Indigo",
      lotNo: "LOT-8842",
    },
  ],
};

const NOT_AVAILABLE = '{"error":"not_available"}';

/** What a browser sends with the viewer's own fetch. */
const BROWSER_HEADERS = {
  origin: ORIGIN,
  "sec-fetch-site": "same-origin",
  "sec-fetch-mode": "cors",
};

const validBody = JSON.stringify({ code: CODE });

function appEnv(
  read: (code: string) => Promise<SharedChallan | null> = async () => null,
): { APP: SharedDocumentsEntrypoint } {
  return { APP: { readChallan: read } };
}

/** An app Worker stand-in that records whether it was asked at all. */
function watchedEnv(answer: SharedChallan | null = challan) {
  const calls: string[] = [];
  return {
    calls,
    env: appEnv(async (code) => {
      calls.push(code);
      return answer;
    }),
  };
}

function apiRequest(
  body?: BodyInit,
  init: { method?: string; headers?: Record<string, string> } = {},
): Request {
  return new Request(`${ORIGIN}/api/challan`, {
    method: init.method ?? "POST",
    headers: { "content-type": "application/json", ...init.headers },
    body,
  });
}

/** A body that arrives in pieces with no declared length. */
function streamed(parts: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part));
      controller.close();
    },
  });
}

/** Every header the API promises, with its exact value, and no CORS grant. */
function expectApiHeaders(response: Response) {
  for (const [name, value] of Object.entries(API_HEADERS))
    expect(response.headers.get(name)).toBe(value);
  expect(response.headers.get("access-control-allow-origin")).toBeNull();
  expect(response.headers.get("access-control-allow-methods")).toBeNull();
  expect(response.headers.get("access-control-allow-headers")).toBeNull();
}

describe("POST /api/challan", () => {
  test("returns the challan for a valid code", async () => {
    const { calls, env } = watchedEnv();
    const response = await handleChallan(apiRequest(validBody), env);

    expect(calls).toEqual([CODE]);
    expect(response.status).toBe(200);
    expectApiHeaders(response);
    expect(await response.json()).toEqual({ challan });
  });

  test("accepts the viewer's same-origin browser request", async () => {
    const response = await handleChallan(
      apiRequest(validBody, {
        headers: {
          ...BROWSER_HEADERS,
          "content-type": "Application/JSON; charset=UTF-8",
        },
      }),
      appEnv(async () => challan),
    );
    expect(response.status).toBe(200);
  });

  test("answers every failure with the same status, headers and body", async () => {
    const throwing = appEnv(async (code) => {
      throw new Error(`binding unavailable for ${code}`);
    });
    const failures = [
      await handleChallan(
        apiRequest(validBody),
        appEnv(async () => null),
      ),
      await handleChallan(apiRequest(validBody), throwing),
      ...(await Promise.all(
        [
          JSON.stringify({ code: "short" }),
          JSON.stringify({ code: 12 }),
          JSON.stringify({ code: "A".repeat(2048) }),
          JSON.stringify({ code: `${CODE}\n` }),
          JSON.stringify({ code: `${CODE.slice(1)}=` }),
          JSON.stringify([CODE]),
          JSON.stringify({}),
          "null",
          "{not json",
          "",
        ].map((body) =>
          handleChallan(
            apiRequest(body),
            appEnv(async () => challan),
          ),
        ),
      )),
      await handleChallan(
        apiRequest(validBody, { headers: { origin: "https://evil.example" } }),
        appEnv(async () => challan),
      ),
    ];

    const statuses = new Set<number>();
    const bodies = new Set<string>();
    for (const response of failures) {
      expectApiHeaders(response);
      statuses.add(response.status);
      bodies.add(await response.text());
    }
    expect([...statuses]).toEqual([404]);
    expect([...bodies]).toEqual([NOT_AVAILABLE]);
  });

  test("does not ask the app Worker for a code that cannot match", async () => {
    const { calls, env } = watchedEnv(null);
    const response = await handleChallan(
      apiRequest(JSON.stringify({ code: "A".repeat(42) })),
      env,
    );
    expect(calls).toEqual([]);
    expect(response.status).toBe(404);
  });

  test("refuses cross-site and non-JSON requests before reading the body", async () => {
    const refused: Record<string, string>[] = [
      { ...BROWSER_HEADERS, "sec-fetch-site": "cross-site" },
      { ...BROWSER_HEADERS, "sec-fetch-site": "same-site" },
      { ...BROWSER_HEADERS, "sec-fetch-site": "none" },
      { "sec-fetch-site": "same-origin", origin: "https://evil.example" },
      { origin: "https://evil.example" },
      { origin: "null" },
      { origin: "http://docs.katariasyntex.workers.dev" },
      { ...BROWSER_HEADERS, "content-type": "text/plain" },
      {
        ...BROWSER_HEADERS,
        "content-type": "application/x-www-form-urlencoded",
      },
      { ...BROWSER_HEADERS, "content-type": "multipart/form-data; boundary=x" },
      { ...BROWSER_HEADERS, "content-type": "application/jsonp" },
    ];
    for (const headers of refused) {
      const { calls, env } = watchedEnv();
      const request = apiRequest(validBody, { headers });
      const response = await handleChallan(request, env);
      expect(calls).toEqual([]);
      expect(request.bodyUsed).toBe(false);
      expect(response.status).toBe(404);
      expectApiHeaders(response);
      expect(await response.text()).toBe(NOT_AVAILABLE);
    }
  });

  test("refuses a body with no content type", async () => {
    const request = new Request(`${ORIGIN}/api/challan`, {
      method: "POST",
      body: new TextEncoder().encode(validBody),
    });
    expect(request.headers.get("content-type")).toBeNull();
    const { calls, env } = watchedEnv();
    const response = await handleChallan(request, env);
    expect(calls).toEqual([]);
    expect(await response.text()).toBe(NOT_AVAILABLE);
  });

  test("caps the body at 1 KB, whether declared or streamed", async () => {
    const padded = (size: number) =>
      JSON.stringify({ code: CODE, pad: "x".repeat(size) });
    const overhead = padded(0).length;
    const atLimit = padded(MAX_BODY_BYTES - overhead);
    const overLimit = padded(MAX_BODY_BYTES - overhead + 1);
    expect(atLimit.length).toBe(MAX_BODY_BYTES);

    const accepted = await handleChallan(
      apiRequest(atLimit),
      appEnv(async () => challan),
    );
    expect(accepted.status).toBe(200);

    for (const request of [
      apiRequest(overLimit),
      apiRequest(validBody, {
        headers: { "content-length": String(MAX_BODY_BYTES + 1) },
      }),
      apiRequest(streamed([overLimit.slice(0, 600), overLimit.slice(600)])),
      apiRequest(streamed(Array.from({ length: 64 }, () => "x".repeat(1024)))),
    ]) {
      const { calls, env } = watchedEnv();
      const response = await handleChallan(request, env);
      expect(calls).toEqual([]);
      expect(await response.text()).toBe(NOT_AVAILABLE);
    }
  });

  test("a body that fails mid-read gets the same answer", async () => {
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error("connection reset"));
      },
    });
    const response = await handleChallan(
      apiRequest(broken),
      appEnv(async () => challan),
    );
    expect(response.status).toBe(404);
    expect(await response.text()).toBe(NOT_AVAILABLE);
  });

  test("refuses any method but POST and never grants CORS", async () => {
    for (const method of ["GET", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]) {
      const { calls, env } = watchedEnv();
      const response = await handleChallan(
        new Request(`${ORIGIN}/api/challan`, {
          method,
          headers: {
            origin: "https://evil.example",
            "access-control-request-method": "POST",
            "access-control-request-headers": "content-type",
          },
        }),
        env,
      );
      expect(calls).toEqual([]);
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST");
      expectApiHeaders(response);
    }
  });
});

describe("worker routing", () => {
  const assets = {
    fetch: async () => new Response("asset"),
  } as unknown as Fetcher;

  function env(read?: (code: string) => Promise<SharedChallan | null>) {
    return { ...appEnv(read), ASSETS: assets } satisfies Bindings;
  }

  test("sends /api/challan to the challan handler", async () => {
    const response = await worker.fetch(
      apiRequest(validBody, { headers: BROWSER_HEADERS }),
      env(async () => challan),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("DC1-12");
  });

  test("answers unknown /api paths with JSON, never assets", async () => {
    for (const path of ["/api", "/api/", "/api/health", "/api/challan/x"]) {
      const response = await worker.fetch(
        new Request(`${ORIGIN}${path}`),
        env(),
      );
      expect(response.status).toBe(404);
      expectApiHeaders(response);
      expect(await response.text()).toBe('{"error":"not_found"}');
    }
  });

  test("serves every other path from the static export", async () => {
    const response = await worker.fetch(new Request(`${ORIGIN}/`), env());
    expect(await response.text()).toBe("asset");
  });

  test("returns delivery challan payloads over /api/challan", async () => {
    const delivery: SharedChallan = {
      kind: "challan",
      title: "Delivery Challan",
      number: "DC1-1",
      date: "2026-11-26",
      financialYear: "FY 2026-27",
      firm: {
        name: "Kataria Syntex",
        address: "Ring Road, Surat",
        mobile: "+91 93758 30760",
        gstin: "24ABCDE1234F1Z5",
        pan: "ABCDE1234F",
        terms: "",
      },
      party: {
        name: "Shree Textiles",
        address: "Surat",
        mobile: "",
        gstin: "",
        printName: true,
      },
      deliveryAt: null,
      through: "Ratan Transport",
      ppRrMrNo: "PP-1",
      lrNo: "LR-2",
      vehicleNo: "GJ-05-AB-1234",
      driver: "",
      ewayBillNo: "",
      broker: "Mehta Agency",
      buyersOrderNo: "PO-7",
      invoiceNo: "G-12",
      hsnCode: "5402",
      remarks: "",
      rows: [
        {
          boxNo: "1",
          bags: null,
          cheese: 10,
          grossKg: 20,
          lessKg: 1.5,
          netKg: 18.5,
          denier: "300 LICHI",
          color: "COFFEE",
          lotNo: "KS-1",
        },
      ],
    };
    const response = await worker.fetch(
      apiRequest(validBody, { headers: BROWSER_HEADERS }),
      env(async () => delivery),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { challan: SharedChallan };
    expect("kind" in body.challan && body.challan.kind).toBe("challan");
    expect(body.challan.number).toBe("DC1-1");
  });
});
