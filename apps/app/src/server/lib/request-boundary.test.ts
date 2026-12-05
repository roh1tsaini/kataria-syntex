import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { boundedJson } from "./bounded-json";
import { protectCookieMutation, requestOrigin } from "./csrf";

function fixture() {
  let calls = 0;
  const router = new Hono();
  router.use("*", protectCookieMutation, boundedJson);
  router.post("*", async (c) => {
    calls++;
    const first: unknown = await c.req.json();
    const second: unknown = await c.req.json();
    return c.json({ cached: first === second });
  });
  return { router, calls: () => calls };
}
function request(
  body: BodyInit,
  path = "/api/auth/test",
  headers: Record<string, string> = {},
) {
  return new Request(`https://app.example${path}`, {
    method: "POST",
    body,
    headers: { "Content-Type": "application/json", ...headers },
    duplex: "half",
  } as RequestInit);
}

describe("bounded API parsing before database work", () => {
  test("valid JSON is parsed once, with separate auth and business bounds", async () => {
    const f = fixture();
    const body = JSON.stringify({ text: "x".repeat(20_000) });
    expect((await f.router.request(request(body))).status).toBe(413);
    const business = await f.router.request(
      request(body, "/api/masters/company"),
    );
    expect(business.status).toBe(200);
    expect(await business.json()).toEqual({ cached: true });
    expect(f.calls()).toBe(1);
  });
  test("a false small Content-Length cannot bypass actual byte limits", async () => {
    const f = fixture();
    const response = await f.router.request(
      request(JSON.stringify({ text: "x".repeat(17_000) }), undefined, {
        "Content-Length": "1",
      }),
    );
    expect(response.status).toBe(413);
    expect(f.calls()).toBe(0);
  });
  test("chunked overflow cancels the input without invoking the handler", async () => {
    const f = fixture();
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(10_000));
        controller.enqueue(new Uint8Array(10_000));
      },
      cancel() {
        cancelled = true;
      },
    });
    expect((await f.router.request(request(stream))).status).toBe(413);
    expect(cancelled).toBe(true);
    expect(f.calls()).toBe(0);
  });
  test.each([
    { body: "{" },
    { body: `${'{"x":'.repeat(33)}0${"}".repeat(33)}` },
    { body: new Uint8Array([0xff]) },
  ])(
    "malformed JSON, excessive depth and invalid UTF-8 fail before handler work",
    async ({ body }) => {
      const f = fixture();
      expect((await f.router.request(request(body))).status).toBe(400);
      expect(f.calls()).toBe(0);
    },
  );
  test("braces and escaped quotes inside strings do not count as nesting", async () => {
    const f = fixture();
    expect(
      (
        await f.router.request(
          request(JSON.stringify({ text: '[[[[[[{{{{{{"\\'.repeat(40) })),
        )
      ).status,
    ).toBe(200);
  });
  test.each(["9999999", "-1", "invalid"])(
    "invalid or excessive declared length fails before parsing: %s",
    async (length) => {
      const f = fixture();
      const response = await f.router.request(
        request("{}", undefined, { "Content-Length": length }),
      );
      expect(response.status).toBe(length === "9999999" ? 413 : 400);
      expect(f.calls()).toBe(0);
    },
  );
});

describe("cookie mutation origin protection", () => {
  test.each([
    undefined,
    "https://evil.example",
    "null",
    "https://app.example/path",
  ])("ambient cookies require the exact app origin: %s", async (origin) => {
    const f = fixture();
    const headers: Record<string, string> = {
      Cookie: "kc_session=private",
      "X-Platform": "android",
    };
    if (origin) headers.Origin = origin;
    const response = await f.router.request(request("{}", undefined, headers));
    expect(response.status).toBe(403);
    expect(f.calls()).toBe(0);
  });
  test("same-origin browser cookies pass, while bearer-only native requests need no browser origin", async () => {
    const f = fixture();
    expect(
      (
        await f.router.request(
          request("{}", undefined, {
            Cookie: "kc_session=private",
            Origin: "https://app.example",
          }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await f.router.request(
          request("{}", undefined, {
            Authorization: "Bearer private",
            Origin: "https://localhost",
          }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await f.router.request(
          request("{}", undefined, {
            Cookie: "kc_session=private",
            Origin: "https://app.example",
            "Sec-Fetch-Site": "cross-site",
          }),
        )
      ).status,
    ).toBe(403);
  });
  test("origin matching lowercases the request host like URL.origin does", () => {
    // A mixed-case Host header reaches the Worker with its case intact, while
    // `new URL(...).origin` would have lowercased it.
    expect(requestOrigin("https://APP.Example/api/auth")).toBe(
      "https://app.example",
    );
    expect(requestOrigin("https://app.example:8443/x")).toBe(
      "https://app.example:8443",
    );
    expect(requestOrigin("https://app.example")).toBe("https://app.example");
  });
});
