import { beforeEach, describe, expect, test } from "bun:test";
import type { StationMessage } from "@kataria-syntex/shared/printing";
import type { StationJob } from "@kataria-syntex/shared/printing-core";
import { GO_WITHIN_MS, JobFailure, START_WITHIN_MS, StationJobs } from "./jobs";

let now = 0;
let up = true;
let sent: StationMessage[] = [];
/** What came out of each fake printer. */
let paper: string[] = [];
let finish: Map<string, () => void>;
let jobs: StationJobs<string>;
let fail: Error | null = null;

const job = (changes: Partial<StationJob> = {}): StationJob => ({
  id: crypto.randomUUID(),
  printer: "Laser",
  company: "c1",
  kind: "challan",
  record: "r1",
  document: "challan",
  options: { copies: 1, sheet: "a5", pages: "", twoSided: null, color: null },
  ...changes,
});
const settle = () => new Promise((resolve) => setTimeout(resolve));
const results = () => sent.filter((message) => message.type === "result");

beforeEach(() => {
  now = 0;
  up = true;
  sent = [];
  paper = [];
  finish = new Map();
  fail = null;
  jobs = new StationJobs({
    send: (message) => {
      if (up) sent.push(message);
      return up;
    },
    make: async (asked) => {
      if (fail) throw fail;
      return `${asked.record} on ${asked.printer}`;
    },
    print: (asked, made) => {
      paper.push(made);
      return new Promise((resolve) => finish.set(asked.id, resolve));
    },
    now: () => now,
  });
});

async function go(...list: StationJob[]) {
  for (const next of list) {
    jobs.offer(next);
    jobs.go(next.id);
  }
  await settle();
}

describe("jobs on this PC", () => {
  test("nothing prints before go, and it prints once", async () => {
    const one = job();
    jobs.offer(one);
    jobs.offer(one);
    await settle();
    expect(sent).toEqual([{ type: "take", job: one.id }]);
    expect(paper).toEqual([]);
    jobs.go(one.id);
    jobs.go(one.id);
    await settle();
    finish.get(one.id)?.();
    await settle();
    jobs.offer(one);
    jobs.go(one.id);
    await settle();
    expect(paper).toEqual(["r1 on Laser"]);
    expect(results()).toEqual([{ type: "result", job: one.id, failure: null }]);
  });

  test("dropped before go, it never prints", async () => {
    const one = job();
    jobs.offer(one);
    jobs.drop(one.id);
    jobs.go(one.id);
    await settle();
    expect(paper).toEqual([]);
  });

  test("a printer takes one job at a time, two printers work together", async () => {
    const [first, second, other] = [
      job({ record: "1" }),
      job({ record: "2" }),
      job({ record: "3", printer: "Ink" }),
    ];
    await go(first, second, other);
    expect(paper).toEqual(["1 on Laser", "3 on Ink"]);
    finish.get(first.id)?.();
    await settle();
    expect(paper.at(-1)).toBe("2 on Laser");
  });

  test("a PC that slept in between does not print late", async () => {
    const asleep = job();
    jobs.offer(asleep);
    now += GO_WITHIN_MS + 1;
    jobs.go(asleep.id);
    const first = job();
    const behind = job();
    await go(first, behind);
    now += START_WITHIN_MS + 1;
    finish.get(first.id)?.();
    await settle();
    expect(paper).toHaveLength(1);
    expect(results().map(({ failure }) => failure)).toEqual([
      "too_late",
      null,
      "too_late",
    ]);
  });

  test("says why it could not, and goes on with the next", async () => {
    fail = new JobFailure("no_access");
    await go(job());
    fail = new Error("boom");
    await go(job());
    fail = null;
    await go(job());
    expect(results().map(({ failure }) => failure)).toEqual([
      "no_access",
      "failed",
    ]);
    expect(paper).toHaveLength(1);
  });

  test("an answer the line could not carry is sent on the next one", async () => {
    const one = job();
    await go(one);
    up = false;
    jobs.lineLost();
    expect(jobs.held()).toEqual([one.id]);
    finish.get(one.id)?.();
    await settle();
    expect(jobs.held()).toEqual([one.id]);
    up = true;
    jobs.lineReady();
    jobs.lineReady();
    expect(results()).toEqual([{ type: "result", job: one.id, failure: null }]);
    expect(jobs.held()).toEqual([]);
  });

  test("an update waits for the running job and takes no new one", async () => {
    const one = job();
    await go(one);
    let rested = false;
    const resting = jobs.rest().then(() => {
      rested = true;
    });
    const late = job();
    jobs.offer(late);
    await settle();
    expect(rested).toBe(false);
    expect(jobs.busy).toBe(true);
    expect(sent).not.toContainEqual({ type: "take", job: late.id });
    finish.get(one.id)?.();
    await resting;
    expect(jobs.busy).toBe(false);
    jobs.resume();
    jobs.offer(late);
    expect(sent).toContainEqual({ type: "take", job: late.id });
  });
});
