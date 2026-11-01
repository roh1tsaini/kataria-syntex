import { createMiddleware } from "hono/factory";

const AUTH_BYTES = 16 * 1024;
const BUSINESS_BYTES = 128 * 1024;

function reasonableDepth(text: string): boolean {
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (const character of text) {
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') quoted = false;
    } else if (character === '"') quoted = true;
    else if (character === "{" || character === "[") {
      if (++depth > 32) return false;
    } else if (character === "}" || character === "]") {
      if (--depth < 0) return false;
    }
  }
  return depth === 0 && !quoted;
}

/** Enforce the actual stream length even when a client supplies a smaller length header. */
export const boundedJson = createMiddleware(async (c, next) => {
  const max = c.req.path.startsWith("/api/auth/") ? AUTH_BYTES : BUSINESS_BYTES;
  const length = c.req.header("content-length");
  if (
    length &&
    (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)))
  )
    return c.json({ error: "invalid_request" }, 400);
  if (length && Number(length) > max) {
    void c.req.raw.body?.cancel().catch(() => undefined);
    return c.json({ error: "invalid_request" }, 413);
  }
  if (!c.req.raw.body) return next();
  const reader = c.req.raw.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => undefined);
  }, 10_000);
  try {
    while (true) {
      const item = await reader.read();
      if (timedOut) return c.json({ error: "invalid_request" }, 408);
      if (item.done) break;
      size += item.value.byteLength;
      if (size > max) {
        void reader.cancel().catch(() => undefined);
        return c.json({ error: "invalid_request" }, 413);
      }
      chunks.push(item.value);
    }
    if (size) {
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (!reasonableDepth(text))
        return c.json({ error: "invalid_request" }, 400);
      const value: unknown = JSON.parse(text);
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
