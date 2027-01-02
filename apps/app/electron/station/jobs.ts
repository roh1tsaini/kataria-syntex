/**
 * The jobs this PC was given. One prints only after the server said go, only
 * once, and only while it is fresh: a computer that slept in between does not
 * print an old challan when it wakes. One job at a time for each printer.
 */
import type { StationMessage } from "@kataria-syntex/shared/printing";
import type {
  PrintFailure,
  StationJob,
} from "@kataria-syntex/shared/printing-core";

/** From the offer to go, by this PC's own clock. */
export const GO_WITHIN_MS = 90_000;
/** From the offer to the printer, behind other jobs of that printer. */
export const START_WITHIN_MS = 3 * 60_000;
const REMEMBERED = 500;

export class JobFailure extends Error {
  constructor(readonly reason: PrintFailure) {
    super(reason);
  }
}

type JobHost<Made> = {
  /** False when the line is down. */
  send(message: StationMessage): boolean;
  /** Reads the record with this PC's own sign-in and makes the PDF. */
  make(job: StationJob): Promise<Made>;
  /** Settles once the printer has taken it. */
  print(job: StationJob, made: Made): Promise<void>;
  now(): number;
};

export class StationJobs<Made> {
  readonly #host: JobHost<Made>;
  readonly #asked = new Map<string, { job: StationJob; at: number }>();
  /** Every job that was ever allowed here, so none is taken twice. */
  readonly #taken = new Set<string>();
  readonly #running = new Set<string>();
  readonly #results = new Map<string, PrintFailure | null>();
  readonly #printers = new Map<string, Promise<void>>();
  #resting: (() => void)[] = [];
  #accepting = true;

  constructor(host: JobHost<Made>) {
    this.#host = host;
  }

  get busy(): boolean {
    return this.#running.size > 0;
  }

  /** What the server should still wait for after a dropped line. */
  held(): string[] {
    return [...this.#running, ...this.#results.keys()].slice(-50);
  }

  offer(job: StationJob): void {
    if (!this.#accepting || this.#taken.has(job.id) || this.#asked.has(job.id))
      return;
    this.#asked.set(job.id, { job, at: this.#host.now() });
    this.#host.send({ type: "take", job: job.id });
  }

  go(id: string): void {
    const asked = this.#asked.get(id);
    if (!asked) return;
    this.#asked.delete(id);
    this.#taken.add(id);
    const [oldest] = this.#taken;
    if (this.#taken.size > REMEMBERED && oldest) this.#taken.delete(oldest);
    if (this.#host.now() - asked.at > GO_WITHIN_MS)
      return this.#report(id, "too_late");
    this.#running.add(id);
    const { printer } = asked.job;
    const before = this.#printers.get(printer) ?? Promise.resolve();
    const mine = before.then(() => this.#run(asked.job, asked.at));
    this.#printers.set(printer, mine);
    void mine.then(() => {
      if (this.#printers.get(printer) === mine) this.#printers.delete(printer);
    });
  }

  drop(id: string): void {
    this.#asked.delete(id);
  }

  /** An offer that was not answered is made again on the next line. */
  lineLost(): void {
    this.#asked.clear();
  }

  /** After the first message of a new line: what ended while it was down. */
  lineReady(): void {
    for (const [id, failure] of this.#results)
      if (this.#host.send({ type: "result", job: id, failure }))
        this.#results.delete(id);
  }

  /** For a restart: takes nothing new and settles when the last job ends. */
  async rest(): Promise<void> {
    this.#accepting = false;
    if (this.busy)
      await new Promise<void>((resolve) => this.#resting.push(resolve));
  }

  resume(): void {
    this.#accepting = true;
  }

  async #run(job: StationJob, at: number): Promise<void> {
    let failure: PrintFailure | null = null;
    const fresh = () => {
      if (this.#host.now() - at > START_WITHIN_MS)
        throw new JobFailure("too_late");
    };
    try {
      fresh();
      const made = await this.#host.make(job);
      fresh();
      await this.#host.print(job, made);
    } catch (error) {
      failure = error instanceof JobFailure ? error.reason : "failed";
    }
    this.#running.delete(job.id);
    this.#report(job.id, failure);
    if (this.busy) return;
    for (const done of this.#resting) done();
    this.#resting = [];
  }

  #report(id: string, failure: PrintFailure | null): void {
    if (!this.#host.send({ type: "result", job: id, failure }))
      this.#results.set(id, failure);
  }
}
