import { Hono } from "hono";
import { enum as zodEnum, uuid } from "zod";
import { printJobRequestSchema } from "@kataria-syntex/shared/printing";
import { requireView } from "../auth/access";
import { requireAuth } from "../auth/session";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { readJson } from "../lib/validate";
import {
  askDesk,
  mayPrint,
  printableRecordExists,
  printDesk,
} from "../print/client";
import { LINE_OWNER_HEADER, type LineOwner } from "../print/desk";
import type { AuthEnv } from "./auth-shared";

/** How long one question about a job may stay open, under every client's own
 *  limit. It replaces asking again and again. */
const WAIT_MS = 20_000;

const jobId = uuid().toLowerCase();
const jobState = zodEnum(["sent", "printing"]);

/** Printing on a PC that runs the desktop app. */
export const printRoute = new Hono<AuthEnv>();
printRoute.use("*", requireAuth, requireView("challans", "job_work"));

/** The PCs to offer. Without the live line there are simply none. */
printRoute.get("/stations", async (c) => {
  const found = await askDesk(c.env, (desk) => desk.stations());
  return c.json({ stations: found?.answer ?? [] });
});

printRoute.post("/jobs", async (c) => {
  const request = await readJson(c.req, printJobRequestSchema);
  if (!request) return apiError(c, "invalid_request", 400);
  const person = c.get("auth");
  if (!mayPrint(person, request.kind)) return apiError(c, "forbidden", 403);
  if (!(await printableRecordExists(getDb(c.env), request)))
    return apiError(c, "not_found", 404);
  const sent = await askDesk(c.env, (desk) =>
    desk.send(person.userId, request),
  );
  if (!sent) return apiError(c, "print_unavailable", 502);
  const { job, refused } = sent.answer;
  if (refused)
    return apiError(
      c,
      refused,
      refused === "rate_limited"
        ? 429
        : refused === "invalid_request"
          ? 400
          : 409,
    );
  return c.json({ job }, 201);
});

/** With `after`, answers as soon as the job has left that state. */
printRoute.get("/jobs/:id", async (c) => {
  const id = jobId.safeParse(c.req.param("id"));
  const after = jobState.nullable().safeParse(c.req.query("after") ?? null);
  if (!id.success || !after.success) return apiError(c, "invalid_request", 400);
  const found = await askDesk(c.env, (desk) =>
    desk.waitFor(c.get("auth").userId, id.data, after.data, WAIT_MS),
  );
  if (!found) return apiError(c, "print_unavailable", 502);
  return found.answer
    ? c.json({ job: found.answer })
    : apiError(c, "not_found", 404);
});

/** Stops a job no PC has taken yet; otherwise says how it stands. */
printRoute.delete("/jobs/:id", async (c) => {
  const id = jobId.safeParse(c.req.param("id"));
  if (!id.success) return apiError(c, "invalid_request", 400);
  const found = await askDesk(c.env, (desk) =>
    desk.cancel(c.get("auth").userId, id.data),
  );
  if (!found) return apiError(c, "print_unavailable", 502);
  return found.answer
    ? c.json({ job: found.answer })
    : apiError(c, "not_found", 404);
});

/**
 * A PC's own line. Only the desktop app opens one: it sends its bearer token
 * and no origin, where a web page always names its origin and can only offer a
 * cookie.
 */
printRoute.get("/line", async (c) => {
  const { userId, deviceId, sessionId } = c.get("auth");
  if (
    c.req.header("Origin") !== undefined ||
    !c.req.header("Authorization") ||
    c.get("currentDevice")?.platform !== "desktop"
  )
    return apiError(c, "forbidden", 403);
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket")
    return apiError(c, "invalid_request", 400);
  const desk = printDesk(c.env);
  if (!desk) return apiError(c, "print_unavailable", 502);
  const owner: LineOwner = { userId, deviceId, sessionId };
  const opened = await desk
    .fetch("https://desk.internal/", {
      headers: {
        Upgrade: "websocket",
        [LINE_OWNER_HEADER]: JSON.stringify(owner),
      },
    })
    .catch(() => null);
  return opened?.webSocket
    ? (new Response(null, {
        status: 101,
        webSocket: opened.webSocket,
      }) as unknown as globalThis.Response)
    : apiError(c, "print_unavailable", 502);
});
