/**
 * The print desk in Cloudflare: one SQLite-backed Durable Object for the
 * business. Lines use WebSocket hibernation and pings are answered without
 * waking it, so an idle day costs next to nothing (DEPLOY.md has the sums).
 */
import { DurableObject } from "cloudflare:workers";
import {
  LINE_PING,
  LINE_PONG,
  MAX_STATION_MESSAGE,
} from "@kataria-syntex/shared/printing";
import type {
  PrintJobRequest,
  PrintJobState,
} from "@kataria-syntex/shared/printing-core";
import type { Env } from "../env";
import { Desk, LINE_OWNER_HEADER, type DeskLine, type LineOwner } from "./desk";

/** Kept on the socket itself, so it survives hibernation. */
type LineNote = LineOwner & { openedAt: number; station: string | null };

const MESSAGES_PER_MINUTE = 120;

export class PrintDesk extends DurableObject<Env> {
  readonly #desk: Desk;
  readonly #counts = new WeakMap<WebSocket, { since: number; count: number }>();
  /** The desk tells lines apart by identity, so a socket keeps one. */
  readonly #lines = new WeakMap<WebSocket, DeskLine>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(LINE_PING, LINE_PONG),
    );
    this.#desk = new Desk({
      store: ctx.storage.kv,
      lines: () =>
        ctx
          .getWebSockets()
          .filter((socket) => socket.readyState === WebSocket.OPEN)
          .map((socket) => this.#line(socket)),
      wakeAt: (time) => {
        // Storage failures surface on the next write, never here.
        void (
          time === null ? ctx.storage.deleteAlarm() : ctx.storage.setAlarm(time)
        ).catch(() => undefined);
      },
      now: () => Date.now(),
    });
  }

  /** Opens a line for a session the Worker has just checked. Only the Worker
   *  can reach this, and it writes the whole request itself. */
  override fetch(request: Request): Response {
    const owner = JSON.parse(
      request.headers.get(LINE_OWNER_HEADER) ?? "null",
    ) as LineOwner | null;
    if (!owner) return new Response(null, { status: 400 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      ...owner,
      openedAt: Date.now(),
      station: null,
    } satisfies LineNote);
    return new Response(null, { status: 101, webSocket: client });
  }

  stations() {
    return this.#desk.stations();
  }

  send(sender: string, request: PrintJobRequest) {
    return this.#desk.send(sender, request);
  }

  waitFor(
    sender: string,
    id: string,
    after: PrintJobState | null,
    timeoutMs: number,
  ) {
    return this.#desk.wait(sender, id, after, timeoutMs);
  }

  cancel(sender: string, id: string) {
    return this.#desk.cancel(sender, id);
  }

  drop(whose: Partial<LineOwner>) {
    this.#desk.drop(whose);
  }

  override webSocketMessage(socket: WebSocket, data: string | ArrayBuffer) {
    const line = this.#line(socket);
    const tooLong =
      (typeof data === "string" ? data.length : data.byteLength) >
      MAX_STATION_MESSAGE;
    if (typeof data !== "string" || tooLong || this.#tooMany(socket)) {
      line.close(typeof data !== "string" ? 1003 : tooLong ? 1009 : 1008);
      this.#desk.closed(line);
      return;
    }
    this.#desk.message(line, data);
  }

  override webSocketClose(socket: WebSocket, code: number) {
    // An abnormal end (1006) has no close frame to answer.
    if (code !== 1006 && socket.readyState !== WebSocket.CLOSED)
      this.#line(socket).close(1000);
    this.#desk.closed(this.#line(socket));
  }

  override webSocketError(socket: WebSocket) {
    this.#desk.closed(this.#line(socket));
  }

  override alarm() {
    this.#desk.wake();
  }

  #tooMany(socket: WebSocket): boolean {
    const now = Date.now();
    const held = this.#counts.get(socket);
    const count =
      held && now - held.since < 60_000 ? held : { since: now, count: 0 };
    count.count += 1;
    this.#counts.set(socket, count);
    return count.count > MESSAGES_PER_MINUTE;
  }

  #line(socket: WebSocket): DeskLine {
    const known = this.#lines.get(socket);
    if (known) return known;
    const note = socket.deserializeAttachment() as LineNote;
    const { userId, deviceId, sessionId } = note;
    const line: DeskLine = {
      owner: { userId, deviceId, sessionId },
      station: () => note.station,
      setStation: (station) => {
        note.station = station;
        socket.serializeAttachment(note);
      },
      lastSeen: () =>
        Math.max(
          note.openedAt,
          this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? 0,
        ),
      send: (message) => {
        try {
          socket.send(JSON.stringify(message));
        } catch {
          // Gone in this very moment; its close event follows.
        }
      },
      close: (code) => {
        try {
          socket.close(code);
        } catch {
          // Already closed.
        }
      },
    };
    this.#lines.set(socket, line);
    return line;
  }
}
