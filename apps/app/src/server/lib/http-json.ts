/** Read provider JSON without buffering an unbounded error or HTML response. */
export async function readBoundedJson(
  response: Response,
  maxBytes = 16 * 1024,
): Promise<unknown> {
  if (!response.body) throw new Error("provider_response_empty");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error("provider_response_too_large");
      }
      text += decoder.decode(part.value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text) as unknown;
  } finally {
    reader.releaseLock();
  }
}
