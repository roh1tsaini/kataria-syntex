/**
 * Printing on another PC without Cloudflare: the real print desk in memory.
 * No PC is ever online by itself. A test connects its own, and a person who
 * wants to try the flow starts Dev mode with `KC_DEV_PRINTER=1`.
 */
import { Hono } from "hono";
import {
  printJobRequestSchema,
  type DeskMessage,
  type StationMessage,
} from "@kataria-syntex/shared/printing";
import type {
  PrintFailure,
  PrintJobState,
  StationJob,
  StationPrinter,
} from "@kataria-syntex/shared/printing-core";
import {
  Desk,
  type DeskLine,
  type DeskStore,
} from "../../src/server/print/desk";

const WAIT_MS = 20_000;

const SAMPLE_PRINTER: StationPrinter = {
  name: "Sample laser printer",
  label: "Sample laser printer",
  isDefault: true,
  sheets: ["a5", "a4", "letter"],
  maxCopies: 99,
  twoSided: false,
  color: null,
};

/** A PC that is not there. It does nothing with a job until it is told. */
export type DevStation = {
  jobs: StationJob[];
  take(id: string): void;
  end(id: string, failure?: PrintFailure | null): void;
  /** Its line drops without a word. */
  unplug(): void;
};

export function devPrintDesk(person: () => string) {
  const rows = new Map<string, unknown>();
  let lines: DeskLine[] = [];
  let alarm: ReturnType<typeof setTimeout> | null = null;
  const store: DeskStore = {
    get: <T>(key: string) => structuredClone(rows.get(key)) as T | undefined,
    put: (key, value) => void rows.set(key, structuredClone(value)),
    delete: (key) => rows.delete(key),
    list: <T>({ prefix }: { prefix: string }) =>
      [...rows]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => [key, structuredClone(value)] as [string, T]),
  };
  const desk = new Desk({
    store,
    lines: () => lines,
    wakeAt(time) {
      if (alarm) clearTimeout(alarm);
      alarm =
        time === null
          ? null
          : setTimeout(() => desk.wake(), Math.max(0, time - Date.now()));
      // Node would otherwise wait for it before it ends.
      if (alarm && typeof alarm === "object") alarm.unref();
    },
    now: () => Date.now(),
  });

  function connect(
    name: string,
    {
      printers = [SAMPLE_PRINTER],
      by = "pc",
      onMessage,
    }: {
      printers?: StationPrinter[];
      by?: string;
      onMessage?: (message: DeskMessage, station: DevStation) => void;
    } = {},
  ): DevStation {
    let id: string | null = null;
    const jobs: StationJob[] = [];
    const say = (message: StationMessage) =>
      desk.message(line, JSON.stringify(message));
    const station: DevStation = {
      jobs,
      take: (job) => say({ type: "take", job }),
      end: (job, failure = null) => say({ type: "result", job, failure }),
      unplug() {
        lines = lines.filter((open) => open !== line);
        desk.closed(line);
      },
    };
    const line: DeskLine = {
      owner: { userId: by, deviceId: name, sessionId: name },
      station: () => id,
      setStation: (next) => {
        id = next;
      },
      lastSeen: () => Date.now(),
      send(message) {
        if (message.type === "job") jobs.push(message.job);
        onMessage?.(message, station);
      },
      close: station.unplug,
    };
    lines = [...lines, line];
    say({
      type: "hello",
      id: crypto.randomUUID(),
      name,
      version: "0.0",
      printers,
      jobs: [],
    });
    return station;
  }

  /** Takes every job after a moment and says it printed. */
  const connectSample = () =>
    connect("SAMPLE-PC", {
      onMessage(message, station) {
        if (message.type === "job")
          setTimeout(() => station.take(message.job.id), 1_500);
        if (message.type === "go")
          setTimeout(() => station.end(message.job), 2_000);
      },
    });
  if (process.env.KC_DEV_PRINTER === "1") connectSample();

  const app = new Hono();
  app.get("/stations", (c) => c.json({ stations: desk.stations() }));
  app.post("/jobs", async (c) => {
    const request = printJobRequestSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!request.success) return c.json({ error: "invalid_request" }, 400);
    const { job, refused } = desk.send(person(), request.data);
    return refused ? c.json({ error: refused }, 409) : c.json({ job }, 201);
  });
  app.get("/jobs/:id", async (c) => {
    const job = await desk.wait(
      person(),
      c.req.param("id"),
      (c.req.query("after") ?? null) as PrintJobState | null,
      WAIT_MS,
    );
    return job ? c.json({ job }) : c.json({ error: "not_found" }, 404);
  });
  app.delete("/jobs/:id", (c) => {
    const job = desk.cancel(person(), c.req.param("id"));
    return job ? c.json({ job }) : c.json({ error: "not_found" }, 404);
  });
  return { app, connect };
}
