import { describe, expect, test } from "bun:test";
import type { Env } from "../env";
import { jobWorkRoute } from "./job-work";
import { operationRegisterRoute } from "./operation-registers";

// Auth rejects before any binding is read, so an empty env is enough here.
const env = {} as Env;

const guarded = [
  ["GET", "/sends"],
  ["GET", "/receives"],
  ["POST", "/sends"],
  ["PUT", "/sends/send-1"],
  ["DELETE", "/sends/send-1"],
  ["POST", "/sends/send-1/close"],
  ["POST", "/receives"],
  ["PUT", "/receives/receive-1"],
  ["DELETE", "/receives/receive-1"],
] as const;

describe("operation routes", () => {
  test("job work reads and writes require a session first", async () => {
    for (const [method, path] of guarded) {
      const response = await jobWorkRoute.request(path, { method }, env);
      expect(response.status, `${method} ${path}`).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthorized" });
    }
  });

  test("removed next-number and draft convert routes are absent", () => {
    const challan = operationRegisterRoute("challan");
    expect(challan.routes.some((route) => route.path === "/next-number")).toBe(
      false,
    );
    expect(
      challan.routes.some((route) => route.path === "/drafts/:id/convert"),
    ).toBe(false);
    expect(
      jobWorkRoute.routes.some((route) => route.path === "/sends/next-number"),
    ).toBe(false);
  });

  test("challan and draft routes keep their session gate", async () => {
    for (const [method, path] of [
      ["GET", "/"],
      ["GET", "/drafts?company=c1"],
      ["POST", "/drafts"],
      ["PUT", "/drafts/draft-1?company=c1"],
      ["DELETE", "/drafts/draft-1?company=c1"],
    ] as const) {
      const response = await operationRegisterRoute("challan").request(
        path,
        { method },
        env,
      );
      expect(response.status, `${method} ${path}`).toBe(401);
    }
  });
});
