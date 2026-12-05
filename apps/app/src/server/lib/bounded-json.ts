import { createMiddleware } from "hono/factory";

const AUTH_BYTES = 16 * 1024;
const BUSINESS_BYTES = 128 * 1024;
const DIAGNOSTICS_BYTES = 1024;
const MAX_DEPTH = 32;
const READ_TIMEOUT_MS = 10_000;

/**
 * Depth is measured on the parsed value, not on the raw text: `JSON.parse` has
 * already proved the brackets balance, so one iterative walk replaces a
 * character-by-character scan and cannot overflow the stack on deep input.
 */
function tooDeep(value: unknown): boolean {
  const pending: { value: unknown; depth: number }[] = [{ value, depth: 0 }];
  while (pending.length) {
    const item = pending.pop();
    if (!item) break;
    const current = item.value;
    if (typeof current !== "object" || current === null) continue;
    const depth = item.depth + 1;
    if (depth > MAX_DEPTH) return true;
    for (const entry of Array.isArray(current)
      ? current
      : Object.values(current))
      pending.push({ value: entry, depth });
  }
  return false;
}

/** Enforce the actual stream length even when a client supplies a smaller length header. */
export const boundedJson = createMiddleware(async (c, next) => {
  const diagnostics =
    c.req.method === "POST" && /^\/api\/diagnostics\/?$/.test(c.req.path);
  const max = diagnostics
    ? DIAGNOSTICS_BYTES
    : c.req.path.startsWith("/api/auth/")
      ? AUTH_BYTES
      : BUSINESS_BYTES;
  const oversizeStatus = diagnostics ? 400 : 413;
  const length = c.req.header("content-length");
  if (
    length &&
    (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)))
  )
    return c.json({ error: "invalid_request" }, 400);
  if (length && Number(length) > max) {
    void c.req.raw.body?.cancel().catch(() => undefined);
    return c.json({ error: "invalid_request" }, oversizeStatus);
  }
  if (!c.req.raw.body) return next();
  const reader = c.req.raw.body.getReader();
  // One decoder for the whole body: each chunk is decoded in place, so the
  // bytes are never copied into a second buffer.
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let size = 0;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => undefined);
  }, READ_TIMEOUT_MS);
  try {
    while (true) {
      const item = await reader.read();
      if (timedOut) return c.json({ error: "invalid_request" }, 408);
      if (item.done) break;
      size += item.value.byteLength;
      if (size > max) {
        void reader.cancel().catch(() => undefined);
        return c.json({ error: "invalid_request" }, oversizeStatus);
      }
      text += decoder.decode(item.value, { stream: true });
    }
    if (size) {
      text += decoder.decode();
      const value: unknown = JSON.parse(text);
      if (tooDeep(value)) return c.json({ error: "invalid_request" }, 400);
      // Hono exposes this cache; every route sees the same validated, bounded parse.
      c.req.bodyCache.json = Promise.resolve(value);
      c.req.json = <T>() => Promise.resolve(value as T);
    }
  } catch {
    return c.json({ error: "invalid_request" }, 400);
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
  await next();
});
