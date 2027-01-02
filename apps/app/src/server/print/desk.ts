/**
 * The print desk: which PCs are online, and every print job on its way to one.
 * It knows nothing of Cloudflare. `print-desk.ts` runs it in a Durable Object,
 * and Dev mode and the tests run it in memory.
 *
 * A job is printed at most once. The PC may print only after `go`, `go` is sent
 * once, and only while the job is `sent`; nothing ever goes back to `sent`.
 */
import {
  isPrintJobOver,
  printerTakes,
  type PrintFailure,
  type PrintJobRequest,
  type PrintJobState,
  type PrintJobView,
  type PrintStation,
} from "@kataria-syntex/shared/printing-core";
import {
  LINE_CLOSED,
  MAX_STATION_MESSAGE,
  stationMessageSchema,
  type DeskMessage,
  type StationMessage,
} from "@kataria-syntex/shared/printing";

/** A PC that has not taken a job by then never prints it. */
export const TAKE_WITHIN_MS = 60_000;
/** A PC pings every 15 seconds; after two missed ones it counts as gone. */
export const SILENT_AFTER_MS = 35_000;
/** A line that drops in the middle of a print may come back with the answer. */
export const LOST_AFTER_MS = 30_000;
/** The PC itself gives up before this. */
export const PRINT_WITHIN_MS = 6 * 60_000;
/** Long enough for the sender's last question. */
export const KEEP_OVER_MS = 10 * 60_000;
const CHECK_PRINTING_MS = 30_000;

const MAX_STATIONS = 50;
const MAX_OPEN_JOBS = 30;
const SENDS_PER_MINUTE = 20;

/** Whose signed-in session a line belongs to. */
export type LineOwner = {
  userId: string;
  deviceId: string;
  sessionId: string;
};

/** How the Worker names the owner when it opens a line. */
export const LINE_OWNER_HEADER = "X-Line-Owner";

/** One open line to a PC. */
export type DeskLine = {
  owner: LineOwner;
  /** Set by its first message. */
  station(): string | null;
  setStation(id: string): void;
  /** When it opened or last answered. */
  lastSeen(): number;
  send(message: DeskMessage): void;
  close(code: number): void;
};

export type DeskStore = {
  get<T>(key: string): T | undefined;
  put<T>(key: string, value: T): void;
  delete(key: string): unknown;
  list<T>(options: { prefix: string }): Iterable<[string, T]>;
};

export type DeskHost = {
  store: DeskStore;
  lines(): DeskLine[];
  /** Calls `wake` once at this time; null when nothing waits. */
  wakeAt(time: number | null): void;
  now(): number;
};

type Job = {
  request: PrintJobRequest;
  sender: string;
  state: PrintJobState;
  reason: PrintFailure | null;
  sentAt: number;
  takenAt: number | null;
  /** Since when a taken job has no line. */
  lostAt: number | null;
  overAt: number | null;
};

export type SendRefusal =
  | "print_station_offline"
  | "print_printer_changed"
  | "rate_limited"
  | "invalid_request";

/** One of the two is set. */
export type SendAnswer = {
  job: PrintJobView | null;
  refused: SendRefusal | null;
};
const refuse = (refused: SendRefusal): SendAnswer => ({ job: null, refused });

const jobKey = (id: string) => `job:${id}`;
const stationKey = (id: string) => `station:${id}`;
const viewOf = ({ request, state, reason }: Job): PrintJobView => ({
  id: request.id,
  state,
  reason,
});

export class Desk {
  readonly #host: DeskHost;
  /** People waiting for a job to move on, in this process only. */
  readonly #waiting = new Map<string, Set<() => void>>();

  constructor(host: DeskHost) {
    this.#host = host;
  }

  // ── People ────────────────────────────────────────────────────────────────

  /** Every PC that answers now and has a printer. */
  stations(): PrintStation[] {
    return this.#liveLines()
      .flatMap((line) => {
        const station = this.#stationOf(line);
        return station && station.printers.length > 0 ? [station] : [];
      })
      .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  }

  send(sender: string, request: PrintJobRequest): SendAnswer {
    const known = this.#job(request.id);
    if (known)
      return known.sender === sender &&
        JSON.stringify(known.request) === JSON.stringify(request)
        ? { job: viewOf(known), refused: null }
        : refuse("invalid_request");
    const line = this.#lineTo(request.station);
    const station = line && this.#stationOf(line);
    if (!line || !station) return refuse("print_station_offline");
    const printer = station.printers.find(
      ({ name }) => name === request.printer,
    );
    if (!printer || !printerTakes(printer, request.document, request.options))
      return refuse("print_printer_changed");
    const now = this.#host.now();
    const jobs = this.#jobs();
    const open = jobs.filter(
      (job) => job.request.station === station.id && !isPrintJobOver(job.state),
    );
    const recent = jobs.filter(
      (job) => job.sender === sender && job.sentAt > now - 60_000,
    );
    if (open.length >= MAX_OPEN_JOBS || recent.length >= SENDS_PER_MINUTE)
      return refuse("rate_limited");
    const job: Job = {
      request,
      sender,
      state: "sent",
      reason: null,
      sentAt: now,
      takenAt: null,
      lostAt: null,
      overAt: null,
    };
    this.#put(job);
    this.#offer(line, job);
    this.#schedule();
    return { job: viewOf(job), refused: null };
  }

  /** Answers when the job has left `after`, or as it is once time is up. */
  async wait(
    sender: string,
    id: string,
    after: PrintJobState | null,
    timeoutMs: number,
  ): Promise<PrintJobView | null> {
    const now = this.#own(sender, id);
    if (!now || now.state !== after || isPrintJobOver(now.state))
      return now && viewOf(now);
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        const waiters = this.#waiting.get(id);
        waiters?.delete(done);
        if (waiters?.size === 0) this.#waiting.delete(id);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      const waiters = this.#waiting.get(id) ?? new Set();
      waiters.add(done);
      this.#waiting.set(id, waiters);
    });
    const later = this.#own(sender, id);
    return later && viewOf(later);
  }

  /** Only a job no PC has taken can be stopped. */
  cancel(sender: string, id: string): PrintJobView | null {
    const job = this.#own(sender, id);
    if (!job) return null;
    if (job.state === "sent") {
      this.#finish(job, "cancelled");
      this.#lineTo(job.request.station)?.send({ type: "drop", job: id });
      this.#schedule();
    }
    return viewOf(job);
  }

  /** A sign-out, a removed device or any change to a person ends the lines at
   *  once. A PC that may still print comes straight back. */
  drop(whose: Partial<LineOwner>): void {
    const keys = Object.entries(whose) as [keyof LineOwner, string][];
    if (keys.length === 0) return;
    for (const line of this.#host.lines())
      if (keys.every(([key, value]) => line.owner[key] === value)) {
        line.close(LINE_CLOSED.checkAgain);
        this.closed(line);
      }
  }

  // ── PCs ───────────────────────────────────────────────────────────────────

  /** False when the line was closed for what it sent. */
  message(line: DeskLine, text: string): boolean {
    const message = readMessage(text);
    if (!message) {
      line.close(1008);
      this.closed(line);
      return false;
    }
    if (message.type === "hello") return this.#hello(line, message);
    const station = line.station();
    const job = station === null ? null : this.#job(message.job);
    if (!job || job.request.station !== station) {
      if (message.type === "take")
        line.send({ type: "drop", job: message.job });
      return true;
    }
    if (message.type === "take") {
      this.#settle(job);
      if (job.state !== "sent") {
        line.send({ type: "drop", job: message.job });
        return true;
      }
      job.state = "printing";
      job.takenAt = this.#host.now();
      this.#put(job);
      line.send({ type: "go", job: message.job });
      this.#tell(job);
    } else if (job.state === "printing") {
      if (message.failure === null) this.#finish(job, "done");
      else this.#finish(job, "failed", message.failure);
    }
    this.#schedule();
    return true;
  }

  /** The PC's line ended. Its jobs wait a moment for it to come back. */
  closed(line: DeskLine): void {
    const station = line.station();
    if (station === null) return;
    const other = this.#host
      .lines()
      .some((open) => open !== line && open.station() === station);
    if (other) return;
    this.#host.store.delete(stationKey(station));
    for (const job of this.#jobs())
      if (job.request.station === station && job.state === "printing") {
        job.lostAt ??= this.#host.now();
        this.#put(job);
      }
    this.#schedule();
  }

  /** Ends and clears what has run out of time. */
  wake(): void {
    for (const job of this.#jobs()) this.#settle(job);
    this.#schedule();
  }

  #hello(
    line: DeskLine,
    { id, name, printers, jobs }: StationMessage & { type: "hello" },
  ): boolean {
    for (const other of this.#host.lines()) {
      if (other === line || other.station() !== id) continue;
      if (
        other.owner.deviceId !== line.owner.deviceId &&
        this.#answers(other)
      ) {
        // Two PCs made from one disk image: this one picks a new id.
        line.close(LINE_CLOSED.sameStation);
        return false;
      }
      other.close(1000);
    }
    if (line.station() === null && this.#host.lines().length > MAX_STATIONS) {
      line.close(1013);
      return false;
    }
    const first = line.station() === null;
    line.setStation(id);
    this.#host.store.put(stationKey(id), {
      id,
      name,
      printers,
    } satisfies PrintStation);
    if (!first) return true;
    line.send({ type: "ready" });
    for (const job of this.#jobs()) {
      if (job.request.station !== id) continue;
      this.#settle(job);
      if (job.state === "sent") this.#offer(line, job);
      else if (job.state === "printing") {
        if (jobs.includes(job.request.id)) {
          job.lostAt = null;
          this.#put(job);
        } else this.#finish(job, "unknown");
      }
    }
    this.#schedule();
    return true;
  }

  #offer(line: DeskLine, { request }: Job): void {
    const { station: _station, ...job } = request;
    line.send({ type: "job", job });
  }

  // ── Jobs ──────────────────────────────────────────────────────────────────

  #job(id: string): Job | null {
    return this.#host.store.get<Job>(jobKey(id)) ?? null;
  }

  #jobs(): Job[] {
    return [...this.#host.store.list<Job>({ prefix: jobKey("") })].map(
      ([, job]) => job,
    );
  }

  #own(sender: string, id: string): Job | null {
    const job = this.#job(id);
    if (job?.sender !== sender) return null;
    this.#settle(job);
    return job;
  }

  #put(job: Job): void {
    this.#host.store.put(jobKey(job.request.id), job);
  }

  #finish(
    job: Job,
    state: PrintJobState,
    reason: PrintFailure | null = null,
  ): void {
    job.state = state;
    job.reason = reason;
    job.overAt = this.#host.now();
    this.#put(job);
    this.#tell(job);
  }

  #tell(job: Job): void {
    for (const done of [...(this.#waiting.get(job.request.id) ?? [])]) done();
  }

  /** Moves one job on by the clock alone. */
  #settle(job: Job): void {
    const now = this.#host.now();
    if (job.state === "sent" && now >= job.sentAt + TAKE_WITHIN_MS) {
      this.#finish(job, "expired");
      this.#lineTo(job.request.station)?.send({
        type: "drop",
        job: job.request.id,
      });
    } else if (job.state === "printing") {
      if (now >= (job.takenAt ?? now) + PRINT_WITHIN_MS)
        this.#finish(job, "unknown");
      else if (this.#lineTo(job.request.station)) return;
      else if (job.lostAt === null) {
        job.lostAt = now;
        this.#put(job);
      } else if (now >= job.lostAt + LOST_AFTER_MS)
        this.#finish(job, "unknown");
    } else if (job.overAt !== null && now >= job.overAt + KEEP_OVER_MS)
      this.#host.store.delete(jobKey(job.request.id));
  }

  #schedule(): void {
    const now = this.#host.now();
    let next: number | null = null;
    for (const job of this.#jobs()) {
      const at =
        job.state === "sent"
          ? job.sentAt + TAKE_WITHIN_MS
          : job.state === "printing"
            ? job.lostAt === null
              ? now + CHECK_PRINTING_MS
              : job.lostAt + LOST_AFTER_MS
            : (job.overAt ?? now) + KEEP_OVER_MS;
      if (next === null || at < next) next = at;
    }
    this.#host.wakeAt(next === null ? null : Math.max(next, now + 1_000));
  }

  // ── Lines ─────────────────────────────────────────────────────────────────

  #answers(line: DeskLine): boolean {
    return line.lastSeen() > this.#host.now() - SILENT_AFTER_MS;
  }

  #liveLines(): DeskLine[] {
    return this.#host.lines().filter((line) => this.#answers(line));
  }

  #lineTo(station: string): DeskLine | null {
    return this.#liveLines().find((line) => line.station() === station) ?? null;
  }

  #stationOf(line: DeskLine): PrintStation | null {
    const id = line.station();
    return id === null
      ? null
      : (this.#host.store.get<PrintStation>(stationKey(id)) ?? null);
  }
}

function readMessage(text: string): StationMessage | null {
  if (text.length > MAX_STATION_MESSAGE) return null;
  try {
    return stationMessageSchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}
