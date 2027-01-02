import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  convertV4MiniflareOptions,
  Miniflare,
  type WebSocket as LineSocket,
} from "miniflare";
import type {
  PrintJobRequest,
  StationPrinter,
} from "@kataria-syntex/shared/printing-core";
import { APP_VERSION } from "../../src/server/lib/app-version";
import { databaseEnv, headers, sessionReply } from "./session-fixture";

/**
 * The print desk in Cloudflare's own local runtime: the real Worker, Durable
 * Object, sockets and storage, with only the database's answers made up.
 */

const ORIGIN = "https://app.test";
const STATION = "11111111-1111-4111-8111-111111111111";
const LASER: StationPrinter = {
  name: "Office laser",
  label: "Office laser",
  isDefault: true,
  sheets: ["a5", "a4"],
  maxCopies: 99,
  twoSided: false,
  color: null,
};

let worker: Miniflare;
let address = "";
/** What the database says about the session that asks. */
let session: Parameters<typeof sessionReply>[0] = {};
let recordFound = true;

beforeAll(async () => {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "../../src/server/worker.ts")],
    target: "browser",
    format: "esm",
    external: ["cloudflare:workers"],
    conditions: ["workerd", "worker", "browser"],
    splitting: false,
  });
  const [code] = built.outputs;
  if (!built.success || !code) throw new Error("The Worker did not build.");
  worker = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: await code.text(),
      compatibilityDate: "2026-08-30",
      durableObjects: {
        PRINT_DESK: { className: "PrintDesk", useSQLite: true },
      },
      bindings: { DATABASE_URL: databaseEnv.DATABASE_URL },
      outboundService: async (request: Request) => {
        const { query } = (await request.json()) as { query: string };
        const answer = query.includes("operation_records")
          ? Response.json(
              {
                types: [{ name: "id", type: "VARCHAR" }],
                rows: recordFound ? [["r1"]] : [],
                rowsAffected: 0,
              },
              { headers: { "TiDB-Session": "test-session" } },
            )
          : query.startsWith("select")
            ? sessionReply(session)
            : Response.json(
                { types: [], rows: [], rowsAffected: 1 },
                { headers: { "TiDB-Session": "test-session" } },
              );
        return new Response(await answer.text(), answer) as never;
      },
    }),
  );
  // Bun's own fetch ignores the dispatcher `dispatchFetch` relies on.
  address = (await worker.ready).origin;
}, 60_000);

afterAll(() => worker.dispose());

const call = (path: string, init: RequestInit = {}) =>
  fetch(`${address}/api/print${path}`, {
    ...init,
    headers: { ...headers, "Content-Type": "application/json" },
  });

type Line = {
  socket: LineSocket;
  next(): Promise<unknown>;
  closed: Promise<number>;
};

async function openLine(
  extra: Record<string, string> = {},
  who: typeof session = { devicePlatform: "desktop" },
): Promise<Line> {
  const before = session;
  session = who;
  const answer = await worker.dispatchFetch(`${ORIGIN}/api/print/line`, {
    headers: { ...headers, Upgrade: "websocket", ...extra },
  });
  session = before;
  const socket = answer.webSocket;
  if (!socket) throw new Error(`No line: ${answer.status}`);
  const queue: unknown[] = [];
  const waiting: ((value: unknown) => void)[] = [];
  socket.addEventListener("message", ({ data }) => {
    const value: unknown = data === "pong" ? data : JSON.parse(String(data));
    const first = waiting.shift();
    if (first) first(value);
    else queue.push(value);
  });
  const closed = new Promise<number>((resolve) =>
    socket.addEventListener("close", ({ code }) => resolve(code)),
  );
  socket.accept();
  return {
    socket,
    closed,
    next: () =>
      queue.length > 0
        ? Promise.resolve(queue.shift())
        : new Promise((resolve) => waiting.push(resolve)),
  };
}

const hello = (line: Line, changes: Record<string, unknown> = {}) =>
  line.socket.send(
    JSON.stringify({
      type: "hello",
      id: STATION,
      name: "OFFICE-PC",
      version: APP_VERSION,
      printers: [LASER],
      jobs: [],
      ...changes,
    }),
  );

const jobRequest = (): PrintJobRequest => ({
  id: crypto.randomUUID(),
  station: STATION,
  printer: LASER.name,
  company: "c1",
  kind: "challan",
  record: "r1",
  document: "challan",
  options: { copies: 1, sheet: "a5", pages: "", twoSided: null, color: null },
});

const sendJob = (request: PrintJobRequest) =>
  call("/jobs", { method: "POST", body: JSON.stringify(request) });

describe("print desk in the Workers runtime", () => {
  test("a PC comes online, prints one job once, and goes", async () => {
    expect(await (await call("/stations")).json()).toEqual({ stations: [] });
    const line = await openLine();
    hello(line);
    expect(await line.next()).toEqual({ type: "ready" });
    line.socket.send("ping");
    expect(await line.next()).toBe("pong");
    expect(await (await call("/stations")).json()).toEqual({
      stations: [{ id: STATION, name: "OFFICE-PC", printers: [LASER] }],
    });

    const request = jobRequest();
    const sent = await sendJob(request);
    expect(sent.status).toBe(201);
    expect(await sent.json()).toEqual({
      job: { id: request.id, state: "sent", reason: null },
    });
    const { station: _station, ...job } = request;
    expect(await line.next()).toEqual({ type: "job", job });

    const waiting = call(`/jobs/${request.id}?after=sent`);
    line.socket.send(JSON.stringify({ type: "take", job: request.id }));
    expect(await line.next()).toEqual({ type: "go", job: request.id });
    expect(await (await waiting).json()).toMatchObject({
      job: { state: "printing" },
    });
    // Asking or sending again never makes a second print.
    line.socket.send(JSON.stringify({ type: "take", job: request.id }));
    expect(await line.next()).toEqual({ type: "drop", job: request.id });
    expect(await (await sendJob(request)).json()).toMatchObject({
      job: { state: "printing" },
    });
    line.socket.send(
      JSON.stringify({ type: "result", job: request.id, failure: null }),
    );
    expect(
      await (await call(`/jobs/${request.id}?after=printing`)).json(),
    ).toMatchObject({ job: { state: "done" } });

    line.socket.close(1000);
    await line.closed;
    expect(await (await call("/stations")).json()).toEqual({ stations: [] });
    const late = await sendJob(jobRequest());
    expect(late.status).toBe(409);
    expect(await late.json()).toEqual({ error: "print_station_offline" });
  }, 20_000);

  test("a renamed PC or a changed printer keeps its line and its job", async () => {
    const line = await openLine();
    let gone: number | null = null;
    void line.closed.then((code) => {
      gone = code;
    });
    hello(line);
    expect(await line.next()).toEqual({ type: "ready" });
    const request = jobRequest();
    await sendJob(request);
    await line.next();
    line.socket.send(JSON.stringify({ type: "take", job: request.id }));
    expect(await line.next()).toEqual({ type: "go", job: request.id });

    const added = { ...LASER, name: "Labels", label: "Labels" };
    hello(line, {
      name: "Front desk",
      printers: [LASER, added],
      jobs: [request.id],
    });
    line.socket.send("ping");
    expect(await line.next()).toBe("pong");
    expect(await (await call("/stations")).json()).toEqual({
      stations: [{ id: STATION, name: "Front desk", printers: [LASER, added] }],
    });
    expect(gone).toBeNull();
    line.socket.send(
      JSON.stringify({ type: "result", job: request.id, failure: null }),
    );
    expect(
      await (await call(`/jobs/${request.id}?after=printing`)).json(),
    ).toMatchObject({ job: { state: "done" } });
    line.socket.close(1000);
    await line.closed;
  }, 20_000);

  test("signing out closes the line of that session at once", async () => {
    const mine = { devicePlatform: "desktop", sessionId: "s-out" };
    const line = await openLine({}, mine);
    hello(line);
    await line.next();
    session = mine;
    const out = await fetch(`${address}/api/auth/logout`, {
      method: "POST",
      headers,
    });
    session = {};
    expect(out.status).toBe(200);
    expect(await line.closed).toBe(4000);
    expect(await (await call("/stations")).json()).toEqual({ stations: [] });
  }, 20_000);

  test.each([
    ["a dead session", {}, { status: "blocked" }, 4401],
    ["a web page", { Origin: ORIGIN }, { devicePlatform: "desktop" }, 4403],
    ["a browser's session", {}, { devicePlatform: "web" }, 4403],
    [
      "staff without challans",
      {},
      { role: "staff", devicePlatform: "desktop" },
      4403,
    ],
    [
      "an outdated app",
      { "X-App-Version": "0.1" },
      { devicePlatform: "desktop" },
      4426,
    ],
  ] as const)("refuses the line of %s and says why", async (...row) => {
    const [, extra, who, code] = row;
    expect(await (await openLine(extra, { ...who })).closed).toBe(code);
  });

  test("closes a line that sends something else", async () => {
    for (const [data, code] of [
      ["not json", 1008],
      [JSON.stringify({ type: "hello", id: STATION }), 1008],
      ["x".repeat(70_000), 1009],
      [new Uint8Array([1, 2]), 1003],
    ] as const) {
      const line = await openLine();
      line.socket.send(data as string);
      expect(await line.closed).toBe(code);
    }
  });

  test("nobody prints a record they may not see", async () => {
    session = { role: "staff" };
    expect((await call("/stations")).status).toBe(403);
    expect((await sendJob(jobRequest())).status).toBe(403);
    session = {};
    recordFound = false;
    expect((await sendJob(jobRequest())).status).toBe(404);
    recordFound = true;
  });
});
