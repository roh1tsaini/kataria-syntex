/**
 * This PC's live line to the server: it opens by itself, notices when it is
 * dead and comes back. Pure apart from the host it is given.
 */
import {
  deskMessageSchema,
  LINE_CLOSED,
  LINE_PING,
  LINE_PONG,
  LINE_REFUSED,
  type DeskMessage,
} from "@kataria-syntex/shared/printing";

/** The server counts a PC as gone after two missed pings. */
export const PING_EVERY_MS = 15_000;
export const ANSWER_WITHIN_MS = 10_000;
export const OPEN_WITHIN_MS = 20_000;
/** A look at the computer's own network state; it asks no server. */
export const OFFLINE_CHECK_MS = 15_000;
const FIRST_RETRY_MS = 2_000;
const MAX_RETRY_MS = 5 * 60_000;
/** The server is up but still has no line to give after about ten minutes, such
 *  as past the free allowance. Each try reads the database once. */
export const UNAVAILABLE_RETRY_MS = 60 * 60_000;
const FAILURES_BEFORE_PAUSE = 9;
/** A line that held this long was a good one. */
const STEADY_MS = 60_000;

export type LineSocket = {
  send(text: string): void;
  close(code?: number): void;
};
export type LineEvents = {
  open(): void;
  message(text: string): void;
  close(code: number): void;
};

export type LineHost = {
  /** Opens a socket, or null while nobody is signed in. */
  connect(events: LineEvents): Promise<LineSocket | null>;
  online(): boolean;
  opened(): void;
  message(message: DeskMessage): void;
  lost(): void;
  /** Another PC has this station's id. */
  sameStation(): void;
  setTimer(run: () => void, delay: number): unknown;
  clearTimer(timer: unknown): void;
  now(): number;
  /** From 0 to 1, so PCs do not all come back in the same second. */
  random(): number;
};

export class StationLine {
  readonly #host: LineHost;
  #wanted = false;
  #socket: LineSocket | null = null;
  #openedAt: number | null = null;
  /** Events of an older socket are not listened to any more. */
  #turn = 0;
  #failures = 0;
  #timer: unknown = null;

  constructor(host: LineHost) {
    this.#host = host;
  }

  get open(): boolean {
    return this.#openedAt !== null;
  }

  /** Does nothing when already started: a refused line then stays quiet. */
  start(): void {
    if (this.#wanted) return;
    this.#wanted = true;
    this.again();
  }

  stop(): void {
    this.#wanted = false;
    this.#end(1000);
    this.#clear();
  }

  /** Something changed, such as the computer waking or a new sign-in. */
  again(): void {
    if (!this.#wanted) return;
    this.#failures = 0;
    this.#end(1000);
    this.#plan(() => void this.#connect(), 0);
  }

  /** Asks whether an open line still answers, else opens one now. */
  check(): void {
    if (!this.#wanted) return;
    if (this.open) this.#ping();
    else this.again();
  }

  send(message: object): boolean {
    if (!this.open || !this.#socket) return false;
    try {
      this.#socket.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  async #connect(): Promise<void> {
    if (!this.#host.online())
      return this.#plan(() => void this.#connect(), OFFLINE_CHECK_MS);
    const turn = ++this.#turn;
    const mine = (run: () => void) => {
      if (turn === this.#turn) run();
    };
    this.#plan(() => this.#closed(0), OPEN_WITHIN_MS);
    let socket: LineSocket | null;
    try {
      socket = await this.#host.connect({
        open: () =>
          mine(() => {
            this.#openedAt = this.#host.now();
            this.#rest();
            this.#host.opened();
          }),
        message: (text) => mine(() => this.#message(text)),
        close: (code) => mine(() => this.#closed(code)),
      });
    } catch {
      mine(() => this.#closed(0));
      return;
    }
    if (turn !== this.#turn) {
      socket?.close(1000);
      return;
    }
    this.#socket = socket;
    // Nobody is signed in: a sign-in calls again().
    if (!socket) this.#clear();
  }

  #message(text: string): void {
    // Any word from the server proves the line.
    this.#rest();
    if (text === LINE_PONG) return;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return;
    }
    const message = deskMessageSchema.safeParse(value).data;
    if (message) this.#host.message(message);
  }

  /** Quiet until the next ping. */
  #rest(): void {
    this.#plan(() => this.#ping(), PING_EVERY_MS);
  }

  #ping(): void {
    try {
      this.#socket?.send(LINE_PING);
    } catch {
      return this.#closed(0);
    }
    this.#plan(() => this.#closed(0), ANSWER_WITHIN_MS);
  }

  #closed(code: number): void {
    const steady =
      this.#openedAt !== null && this.#host.now() - this.#openedAt >= STEADY_MS;
    this.#end(1000);
    if (!this.#wanted) return;
    if (steady || code === LINE_CLOSED.checkAgain) this.#failures = 0;
    if (code === LINE_CLOSED.sameStation) this.#host.sameStation();
    const delay = this.#retryDelay(code);
    if (delay === null) this.#clear();
    else this.#plan(() => void this.#connect(), delay);
  }

  #retryDelay(code: number): number | null {
    const status = code - LINE_REFUSED;
    // Signed out, not allowed, or too old: asking again changes nothing until
    // someone signs in, the computer wakes or the app is updated.
    if (status === 401 || status === 403 || status === 426) return null;
    if (status === 429) return MAX_RETRY_MS;
    if (status >= 500 && this.#failures >= FAILURES_BEFORE_PAUSE)
      return UNAVAILABLE_RETRY_MS;
    const longest = Math.min(
      FIRST_RETRY_MS * 2 ** this.#failures,
      MAX_RETRY_MS,
    );
    this.#failures = Math.min(this.#failures + 1, 10);
    return longest * (0.5 + this.#host.random() / 2);
  }

  #end(code: number): void {
    this.#turn += 1;
    const socket = this.#socket;
    const wasOpen = this.open;
    this.#socket = null;
    this.#openedAt = null;
    try {
      socket?.close(code);
    } catch {
      // Already closed.
    }
    if (wasOpen) this.#host.lost();
  }

  #plan(run: () => void, delay: number): void {
    this.#clear();
    this.#timer = this.#host.setTimer(() => {
      this.#timer = null;
      run();
    }, delay);
  }

  #clear(): void {
    if (this.#timer !== null) this.#host.clearTimer(this.#timer);
    this.#timer = null;
  }
}
