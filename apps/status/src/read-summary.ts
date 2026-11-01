import { MAX_SUMMARY_BYTES, parseSummary, type Summary } from "./summary";

export async function readSummary(
  response: Response,
  now = Date.now(),
): Promise<Summary | null> {
  if (
    !response.ok ||
    !response.headers
      .get("content-type")
      ?.toLowerCase()
      .startsWith("application/json") ||
    Number(response.headers.get("content-length")) > MAX_SUMMARY_BYTES
  ) {
    await response.body?.cancel();
    return null;
  }
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.length;
      if (size > MAX_SUMMARY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(next.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    const value: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
    return parseSummary(value, now);
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
