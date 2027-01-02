import { LINE_REFUSED } from "@kataria-syntex/shared/printing";

/**
 * A socket that is refused before it opens tells the PC nothing but "failed",
 * and a PC that cannot tell a dead session from a lost network would knock all
 * day. So a refusal opens the line and closes it with the reason.
 */
export function refuseLine(status: number): Response {
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.close(LINE_REFUSED + status);
  return new Response(null, { status: 101, webSocket: client });
}
