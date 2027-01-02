import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The whole station with a made-up computer: its printers and its line. */

const ID = "11111111-1111-4111-8111-111111111111";
let directory = "";
let printers: { name: string; displayName: string }[] = [];
/** Holds back the answer of the computer about its printers. */
let asked: (() => Promise<void>) | null = null;
const sockets: FakeSocket[] = [];
const original = { WebSocket, origin: process.env.KC_API_ORIGIN };

class FakeSocket extends EventTarget {
  sent: unknown[] = [];
  closed = false;
  constructor() {
    super();
    sockets.push(this);
    setTimeout(() => this.dispatchEvent(new Event("open")));
  }
  send(text: string) {
    this.sent.push(text === "ping" ? text : JSON.parse(text));
  }
  close() {
    this.closed = true;
  }
  say(message: object) {
    this.dispatchEvent(
      new MessageEvent("message", { data: JSON.stringify(message) }),
    );
  }
}
const online = () => sockets.filter((socket) => !socket.closed);

async function until(done: () => boolean) {
  for (let turn = 0; turn < 200 && !done(); turn++) await Bun.sleep(5);
  expect(done()).toBe(true);
}

const contents = {
  isDestroyed: () => false,
  setBackgroundThrottling() {},
  getPrintersAsync: async () => {
    const now = printers;
    await asked?.();
    return now;
  },
  send(_channel: string, job: { id: string }) {
    station.pageMade(job.id, {
      title: "Challan 1",
      bytes: new TextEncoder().encode("%PDF-1.7"),
    });
  },
};
const win = { isDestroyed: () => false, webContents: contents };
let station: typeof import("./station");

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "kc-station-"));
  await writeFile(
    join(directory, "print-station.json"),
    JSON.stringify({ id: ID, name: "OFFICE-PC", on: true }),
  );
  await writeFile(join(directory, "session.token"), "token");
  process.env.KC_API_ORIGIN = "https://app.test";
  globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
  mock.module("electron", () => ({
    app: {
      isPackaged: false,
      getPath: () => directory,
      getAppPath: () => directory,
      getVersion: () => "2.58.0",
    },
    BrowserWindow: class {},
    // A module keeps the names it was first made with, so those the WhatsApp
    // test needs are here too, whichever file runs first.
    Menu: {},
    WebContentsView: class {},
    clipboard: {},
    dialog: {},
    net: { isOnline: () => true },
    powerMonitor: { on() {} },
    safeStorage: { isAsyncEncryptionAvailable: async () => false },
    screen: {},
    session: {},
    shell: {},
  }));
  station = await import("./station");
  printers = [{ name: "Laser", displayName: "Laser" }];
  station.startStation(() => win as unknown as Electron.BrowserWindow);
  await until(() => online()[0]?.sent.length === 1);
});

afterAll(async () => {
  station.closeStation();
  globalThis.WebSocket = original.WebSocket;
  if (original.origin === undefined) delete process.env.KC_API_ORIGIN;
  else process.env.KC_API_ORIGIN = original.origin;
  await rm(directory, { recursive: true, force: true });
});

test("a printer that was removed leaves the list with the job that missed it", async () => {
  const [line] = online();
  if (!line) throw new Error("No line.");
  line.say({ type: "ready" });
  printers = [{ name: "Labels", displayName: "Labels" }];
  const id = crypto.randomUUID();
  line.say({
    type: "job",
    job: {
      id,
      company: "c1",
      kind: "challan",
      record: "r1",
      document: "challan",
      printer: "Laser",
      options: {
        copies: 1,
        sheet: "a5",
        pages: "",
        twoSided: null,
        color: null,
      },
    },
  });
  line.say({ type: "go", job: id });
  await until(() => line.sent.length === 4);
  expect(line.sent.slice(1)).toMatchObject([
    { type: "take", job: id },
    { type: "result", job: id, failure: "printer_missing" },
    { type: "hello", printers: [{ name: "Labels" }] },
  ]);
  expect(line.closed).toBe(false);
});

test("turned off while the printers are still being read, it stays off", async () => {
  const waiting: (() => void)[] = [];
  asked = () => new Promise((resolve) => waiting.push(resolve));
  const status = station.stationStatus();
  await until(() => waiting.length === 1);
  asked = null;
  expect(await station.setStation({ on: false })).toMatchObject({ on: false });
  expect(online()).toHaveLength(0);
  waiting[0]?.();
  expect(await status).toMatchObject({ on: false });
  await Bun.sleep(30);
  expect(online()).toHaveLength(0);
  await station.setStation({ on: true });
  await until(() => online().length === 1);
});
