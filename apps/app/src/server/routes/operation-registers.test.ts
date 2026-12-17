import { describe, expect, test } from "bun:test";
import type { Env } from "../env";
import { jobWorkRoute } from "./job-work";
import { operationRegisterRoute } from "./operation-registers";

// Auth rejects before any binding is read, so an empty env is enough here.
const env = {} as Env;

const guarded = [
  ["GET", "/sends"],
  ["GET", "/sends/next-number"],
  ["GET", "/sends/stock"],
  ["GET", "/receives"],
  ["GET", "/receives/stock"],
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

  test("packing and challan routes keep their session gate", async () => {
    for (const kind of ["packing", "challan"] as const) {
      const response = await operationRegisterRoute(kind).request(
        "/",
        { method: "GET" },
        env,
      );
      expect(response.status).toBe(401);
    }
  });
});
