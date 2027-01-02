import { beforeEach, describe, expect, test } from "bun:test";
import type { DeskMessage } from "@kataria-syntex/shared/printing";
import type {
  PrintJobRequest,
  StationPrinter,
} from "@kataria-syntex/shared/printing-core";
import {
  Desk,
  KEEP_OVER_MS,
  LOST_AFTER_MS,
  PRINT_WITHIN_MS,
  SILENT_AFTER_MS,
  TAKE_WITHIN_MS,
  type DeskLine,
  type DeskStore,
} from "./desk";

const OFFICE = "11111111-1111-4111-8111-111111111111";
const STORE_ROOM = "22222222-2222-4222-8222-222222222222";
const LASER: StationPrinter = {
  name: "Laser",
  label: "Laser",
  isDefault: true,
  sheets: ["a5", "a4"],
  maxCopies: 5,
  twoSided: null,
  color: null,
};

let now = 0;
let alarm: number | null = null;
let rows: Map<string, unknown>;
let lines: FakeLine[];
let desk: Desk;

class FakeLine implements DeskLine {
  sent: DeskMessage[] = [];
  closedWith: number | null = null;
  answeredAt = now;
  #station: string | null = null;
  readonly owner;
  constructor(device = "device", user = "user") {
    this.owner = { userId: user, deviceId: device, sessionId: `s-${device}` };
    lines.push(this);
  }
  station() {
    return this.#station;
  }
  setStation(id: string) {
    this.#station = id;
  }
  lastSeen() {
    return this.answeredAt;
  }
  send(message: DeskMessage) {
    this.sent.push(message);
  }
  close(code: number) {
    this.closedWith = code;
    lines = lines.filter((line) => line !== this);
  }
  /** The network took it: no close reached the PC. */
  lose() {
    lines = lines.filter((line) => line !== this);
    desk.closed(this);
  }
  say(message: object) {
    desk.message(this, JSON.stringify(message));
  }
  hello(id = OFFICE, changes: object = {}) {
    this.say({
      type: "hello",
      id,
      name: id === OFFICE ? "OFFICE-PC" : "STORE-PC",
      version: "2.57",
      printers: [LASER],
      jobs: [],
      ...changes,
    });
    return this;
  }
  jobsOffered() {
    return this.sent.flatMap((message) =>
      message.type === "job" ? [message.job.id] : [],
    );
  }
  goes() {
    return this.sent.filter((message) => message.type === "go").length;
  }
}

/** The clock moves and the alarm rings as the host would ring it. */
function pass(ms: number, answering: FakeLine[] = []) {
  const until = now + ms;
  while (alarm !== null && alarm <= until) {
    now = Math.max(now, alarm);
    for (const line of answering) line.answeredAt = now;
    alarm = null;
    desk.wake();
  }
  now = until;
  for (const line of answering) line.answeredAt = now;
}

const request = (changes: Partial<PrintJobRequest> = {}): PrintJobRequest => ({
  id: crypto.randomUUID(),
  station: OFFICE,
  printer: "Laser",
  company: "c1",
  kind: "challan",
  record: "r1",
  document: "challan",
  options: { copies: 1, sheet: "a5", pages: "", twoSided: null, color: null },
  ...changes,
});
const sent = (job = request(), sender = "user") => {
  const answer = desk.send(sender, job);
  expect(answer).toMatchObject({ refused: null });
  return job.id;
};
const state = async (id: string, sender = "user") =>
  (await desk.wait(sender, id, null, 0))?.state ?? null;

beforeEach(() => {
  now = 1_000_000;
  alarm = null;
  rows = new Map();
  lines = [];
  const store: DeskStore = {
    // Copies, as real storage hands out.
    get: <T>(key: string) => structuredClone(rows.get(key)) as T | undefined,
    put: (key, value) => void rows.set(key, structuredClone(value)),
    delete: (key) => rows.delete(key),
    list: <T>({ prefix }: { prefix: string }) =>
      [...rows]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => [key, structuredClone(value)] as [string, T]),
  };
  desk = new Desk({
    store,
    lines: () => lines,
    wakeAt: (time) => {
      alarm = time;
    },
    now: () => now,
  });
});

describe("PCs online", () => {
  test("lists each PC that answers, by name, and drops a silent one", () => {
    const store = new FakeLine("b").hello(STORE_ROOM);
    new FakeLine("a").hello();
    expect(desk.stations().map(({ name }) => name)).toEqual([
      "OFFICE-PC",
      "STORE-PC",
    ]);
    pass(SILENT_AFTER_MS, [store]);
    expect(desk.stations().map(({ name }) => name)).toEqual(["STORE-PC"]);
  });

  test("a PC without a printer, or before its first message, is not offered", () => {
    new FakeLine("a");
    new FakeLine("b").hello(STORE_ROOM, { printers: [] });
    expect(desk.stations()).toEqual([]);
  });

  test("a PC that connects again replaces its old line", () => {
    const old = new FakeLine().hello();
    new FakeLine().hello();
    expect(old.closedWith).toBe(1000);
    expect(desk.stations()).toHaveLength(1);
  });

  test("a copied PC must take a new id while the first is online", () => {
    const first = new FakeLine("a").hello();
    const copy = new FakeLine("b").hello();
    expect(copy.closedWith).toBe(4409);
    expect(first.closedWith).toBeNull();
  });

  test("only the lines of the person, device or session end", () => {
    const mine = new FakeLine("a", "asha").hello();
    const other = new FakeLine("b", "ravi").hello(STORE_ROOM);
    desk.drop({ userId: "asha" });
    desk.drop({});
    expect(mine.closedWith).toBe(4000);
    expect(other.closedWith).toBeNull();
    expect(desk.stations().map(({ name }) => name)).toEqual(["STORE-PC"]);
  });
});

describe("a job", () => {
  test("goes to the chosen PC only and ends as done", async () => {
    const office = new FakeLine("a").hello();
    const store = new FakeLine("b").hello(STORE_ROOM);
    const id = sent(request({ station: STORE_ROOM }));
    expect(office.jobsOffered()).toEqual([]);
    expect(store.jobsOffered()).toEqual([id]);
    office.say({ type: "take", job: id });
    expect(office.goes()).toBe(0);
    expect(await state(id)).toBe("sent");
    store.say({ type: "take", job: id });
    expect(await state(id)).toBe("printing");
    store.say({ type: "result", job: id, failure: null });
    expect(await state(id)).toBe("done");
  });

  test("gets one go, however often it is sent or taken", async () => {
    const line = new FakeLine().hello();
    const job = request();
    sent(job);
    sent(job);
    expect(line.jobsOffered()).toEqual([job.id]);
    line.say({ type: "take", job: job.id });
    line.say({ type: "take", job: job.id });
    const again = new FakeLine().hello(OFFICE, { jobs: [job.id] });
    expect(again.jobsOffered()).toEqual([]);
    again.say({ type: "take", job: job.id });
    again.say({ type: "result", job: job.id, failure: null });
    sent(job);
    again.say({ type: "take", job: job.id });
    expect(line.goes() + again.goes()).toBe(1);
    expect(await state(job.id)).toBe("done");
  });

  test("with the same id but other details, or from someone else, is refused", () => {
    new FakeLine().hello();
    const job = request();
    sent(job);
    for (const answer of [
      desk.send("user", { ...job, record: "r2" }),
      desk.send("other", job),
    ])
      expect(answer.refused).toBe("invalid_request");
  });

  test("nobody took in a minute expires and can never print after", async () => {
    const line = new FakeLine().hello();
    const id = sent();
    pass(TAKE_WITHIN_MS, [line]);
    expect(await state(id)).toBe("expired");
    line.say({ type: "take", job: id });
    expect(line.goes()).toBe(0);
    expect(line.sent.at(-1)).toEqual({ type: "drop", job: id });
  });

  test("expires even when the alarm is late", () => {
    const line = new FakeLine().hello();
    const id = sent();
    now += TAKE_WITHIN_MS;
    line.say({ type: "take", job: id });
    expect(line.goes()).toBe(0);
  });

  test("not taken yet is offered again to the PC that came back", () => {
    new FakeLine().hello().lose();
    expect(desk.send("user", request()).refused).toBe("print_station_offline");
    const line = new FakeLine().hello();
    const id = sent();
    line.lose();
    expect(new FakeLine().hello().jobsOffered()).toEqual([id]);
  });

  test("can be cancelled until the PC takes it", async () => {
    const line = new FakeLine().hello();
    const first = sent();
    expect(desk.cancel("other", first)).toBeNull();
    expect(desk.cancel("user", first)?.state).toBe("cancelled");
    line.say({ type: "take", job: first });
    expect(line.goes()).toBe(0);
    const second = sent();
    line.say({ type: "take", job: second });
    expect(desk.cancel("user", second)?.state).toBe("printing");
  });

  test("whose line drops waits for the answer, then is unknown", async () => {
    const line = new FakeLine().hello();
    const [back, gone] = [sent(), sent()];
    for (const job of [back, gone]) line.say({ type: "take", job });
    line.lose();
    pass(LOST_AFTER_MS - 1);
    expect(await state(back)).toBe("printing");
    const again = new FakeLine().hello(OFFICE, { jobs: [back] });
    again.say({ type: "result", job: back, failure: null });
    expect(await state(back)).toBe("done");
    // The PC no longer knows this one, such as after a crash.
    expect(await state(gone)).toBe("unknown");
  });

  test("of a PC that falls silent or never answers is unknown", async () => {
    const line = new FakeLine().hello();
    const silent = sent();
    line.say({ type: "take", job: silent });
    pass(SILENT_AFTER_MS + LOST_AFTER_MS + 30_000);
    expect(await state(silent)).toBe("unknown");
    line.answeredAt = now;
    const stuck = sent();
    line.say({ type: "take", job: stuck });
    pass(PRINT_WITHIN_MS - 1, [line]);
    expect(await state(stuck)).toBe("printing");
    pass(1, [line]);
    expect(await state(stuck)).toBe("unknown");
  });

  test("says why it failed, and is gone a while after", async () => {
    const line = new FakeLine().hello();
    const id = sent();
    line.say({ type: "take", job: id });
    line.say({ type: "result", job: id, failure: "no_access" });
    expect(await desk.wait("user", id, null, 0)).toEqual({
      id,
      state: "failed",
      reason: "no_access",
    });
    expect(await state(id, "other")).toBeNull();
    pass(KEEP_OVER_MS, [line]);
    expect(await state(id)).toBeNull();
    expect(alarm).toBeNull();
  });

  test("the printer cannot do is refused", () => {
    new FakeLine().hello();
    const options = request().options;
    for (const changes of [
      { printer: "Gone" },
      { options: { ...options, sheet: "a3" as const } },
      { options: { ...options, copies: 6 } },
      { options: { ...options, color: true } },
    ])
      expect(desk.send("user", request(changes)).refused).toBe(
        "print_printer_changed",
      );
  });

  test("twenty in a minute is the most one person can send", () => {
    new FakeLine().hello();
    for (let index = 0; index < 20; index += 1) sent();
    expect(desk.send("user", request()).refused).toBe("rate_limited");
    expect(desk.send("other", request()).refused).toBeNull();
  });
});

test("waiting answers the moment the job moves, not before", async () => {
  const line = new FakeLine().hello();
  const id = sent();
  let answer: string | undefined;
  const waiting = desk.wait("user", id, "sent", 5_000).then((job) => {
    answer = job?.state;
  });
  await Promise.resolve();
  expect(answer).toBeUndefined();
  line.say({ type: "take", job: id });
  const started = performance.now();
  await waiting;
  expect(performance.now() - started).toBeLessThan(1_000);
  expect(answer).toBe("printing");
});
