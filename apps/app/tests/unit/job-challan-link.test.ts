import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import {
  SHARED_DOCS_ORIGIN,
  SHARED_LINK_CODE_PATTERN,
  sharedChallanUrl,
} from "@kataria-syntex/shared";
import { testAdapter } from "./adapter";
import {
  createJobChallanLink,
  revokeJobChallanLink,
  verifyChallanLink,
} from "../../src/main/lib/business-api";

const sendId = "6d1f0a4e-6b0b-4a3f-9a1c-7b5d9e2c1a10";
const code = "Ab8_c-".repeat(7) + "A";
const link = sharedChallanUrl(code);

beforeEach(() => {
  testAdapter();
});
afterEach(() => {
  mock.restore();
});

describe("challan share link answers", () => {
  test("accepts the document site with a full-strength code", () => {
    expect(SHARED_LINK_CODE_PATTERN.test(code)).toBe(true);
    expect(verifyChallanLink(link)).toBe(link);
  });

  test("refuses every other answer", () => {
    for (const url of [
      "",
      "https://app.example.invalid/#" + code,
      `${SHARED_DOCS_ORIGIN}/#${code.slice(0, 8)}`,
      `${SHARED_DOCS_ORIGIN}/?${code}`,
      `${SHARED_DOCS_ORIGIN}/#${code}/extra`,
      `${SHARED_DOCS_ORIGIN}/#${code.slice(0, -1)}!`,
    ])
      expect(() => verifyChallanLink(url)).toThrow();
  });
});

describe("challan share link calls", () => {
  test("makes or reuses the one active link", async () => {
    const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ url: link }),
    );
    expect(await createJobChallanLink(sendId)).toBe(link);
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(url).toBe(
      `https://app.example.invalid/api/job-work/sends/${sendId}/share-link`,
    );
    expect(init?.method).toBe("POST");
    expect(init?.body).toBeUndefined();
  });

  test("a link answer off the document site is never used", async () => {
    spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ url: "https://example.invalid/#" + code }),
    );
    await expect(createJobChallanLink(sendId)).rejects.toThrow();
  });

  test("an answer without a link is never used", async () => {
    spyOn(globalThis, "fetch").mockResolvedValue(Response.json({}));
    await expect(createJobChallanLink(sendId)).rejects.toThrow();
  });

  test("turns the link off", async () => {
    const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ ok: true }),
    );
    await revokeJobChallanLink(sendId);
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(url).toBe(
      `https://app.example.invalid/api/job-work/sends/${sendId}/share-link`,
    );
    expect(init?.method).toBe("DELETE");
  });

  test("does not report a link as turned off on a different answer", async () => {
    spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: false }));
    await expect(revokeJobChallanLink(sendId)).rejects.toThrow();
  });
});
