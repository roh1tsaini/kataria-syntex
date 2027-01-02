import { beforeEach, describe, expect, test } from "bun:test";
import {
  ANSWER_WITHIN_MS,
  OFFLINE_CHECK_MS,
  OPEN_WITHIN_MS,
  PING_EVERY_MS,
  StationLine,
  UNAVAILABLE_RETRY_MS,
  type LineEvents,
} from "./line";

let now = 0;
let online = true;
let signedIn = true;
let timer: { run: () => void; at: number } | null = null;
let sockets: { events: LineEvents; sent: string[]; closed: boolean }[] = [];
let log: string[] = [];
let line: StationLine;

const settle = () => new Promise((resolve) => setTimeout(resolve));
async function pass(ms: number) {
  const until = now + ms;
  await settle();
  while (timer && timer.at <= until) {
    const { run, at } = timer;
    timer = null;
    now = at;
    run();
    await settle();
  }
  now = until;
}
const last = () => {
  const socket = sockets.at(-1);
  if (!socket) throw new Error("No socket yet.");
  return socket;
};
async function opened() {
  line.start();
  await pass(0);
  last().events.open();
}

beforeEach(() => {
  now = 0;
  online = true;
  signedIn = true;
  timer = null;
  sockets = [];
  log = [];
  line = new StationLine({
    connect: (events) => {
      if (!signedIn) return Promise.resolve(null);
      const socket = { events, sent: [] as string[], closed: false };
      sockets.push(socket);
      return Promise.resolve({
        send: (text: string) => void socket.sent.push(text),
        close: () => {
          socket.closed = true;
        },
      });
    },
    online: () => online,
    opened: () => log.push("opened"),
    message: ({ type }) => log.push(type),
    lost: () => log.push("lost"),
    sameStation: () => log.push("same"),
    setTimer: (run, delay) => (timer = { run, at: now + delay }),
    clearTimer: (held) => {
      if (timer === held) timer = null;
    },
    now: () => now,
    random: () => 1,
  });
});

describe("the line", () => {
  test("pings while quiet and is dead without an answer", async () => {
    await opened();
    await pass(PING_EVERY_MS);
    expect(last().sent).toEqual(["ping"]);
    last().events.message("pong");
    await pass(PING_EVERY_MS);
    expect(last().sent).toEqual(["ping", "ping"]);
    await pass(ANSWER_WITHIN_MS);
    expect(log).toEqual(["opened", "lost"]);
    expect(last().closed).toBe(true);
    await pass(2_000);
    expect(sockets).toHaveLength(2);
  });

  test("waits longer after each failure, five minutes at most", async () => {
    line.start();
    await pass(0);
    const gaps: number[] = [];
    for (let index = 0; index < 11; index += 1) {
      last().events.close(1006);
      const before = now;
      gaps.push((timer?.at ?? before) - before);
      await pass(gaps.at(-1) ?? 0);
    }
    expect(gaps.slice(0, 4)).toEqual([2_000, 4_000, 8_000, 16_000]);
    expect(Math.max(...gaps)).toBe(300_000);
  });

  test("a socket that never opens is given up", async () => {
    line.start();
    await pass(OPEN_WITHIN_MS + 2_000);
    expect(sockets).toHaveLength(2);
  });

  // Each try reads the session from the database.
  test.each([4401, 4403, 4426])(
    "refused with %d it asks no more until something changes",
    async (code) => {
      await opened();
      last().events.close(code);
      line.start();
      await pass(24 * 60 * 60_000);
      expect(sockets).toHaveLength(1);
      line.again();
      await pass(0);
      expect(sockets).toHaveLength(2);
    },
  );

  test("asked to come back, it does so at once", async () => {
    await opened();
    last().events.close(4000);
    await pass(2_000);
    expect(sockets).toHaveLength(2);
  });

  test("no line to be had means one try an hour in the end", async () => {
    line.start();
    await pass(0);
    for (let index = 0; index < 9; index += 1) {
      last().events.close(4502);
      await pass((timer?.at ?? now) - now);
    }
    const tries = sockets.length;
    last().events.close(4502);
    await pass(UNAVAILABLE_RETRY_MS - 1);
    expect(sockets).toHaveLength(tries);
    await pass(1);
    expect(sockets).toHaveLength(tries + 1);
  });

  test("another PC with its id makes it take a new one", async () => {
    await opened();
    last().events.close(4409);
    await pass(2_000);
    expect(log).toEqual(["opened", "lost", "same"]);
    expect(sockets).toHaveLength(2);
  });

  test("offline it opens nothing, and comes back with the network", async () => {
    online = false;
    line.start();
    await pass(60_000);
    expect(sockets).toHaveLength(0);
    online = true;
    await pass(OFFLINE_CHECK_MS);
    expect(sockets).toHaveLength(1);
  });

  test("signed out it waits for a sign-in", async () => {
    signedIn = false;
    line.start();
    await pass(3_600_000);
    expect(sockets).toHaveLength(0);
    signedIn = true;
    line.again();
    await pass(0);
    expect(sockets).toHaveLength(1);
  });

  test("a closed line or an old socket says nothing more", async () => {
    await opened();
    const old = last();
    line.stop();
    expect(line.send({ type: "take" })).toBe(false);
    old.events.message('{"type":"ready"}');
    old.events.close(1006);
    await pass(3_600_000);
    expect(log).toEqual(["opened", "lost"]);
    expect(sockets).toHaveLength(1);
  });

  test("words it does not know are ignored", async () => {
    await opened();
    for (const text of ["x", "{}", '{"type":"print","file":"C:\\\\a"}'])
      last().events.message(text);
    last().events.message('{"type":"ready"}');
    expect(log).toEqual(["opened", "ready"]);
  });
});
