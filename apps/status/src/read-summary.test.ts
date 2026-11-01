import { expect, test } from "bun:test";
import { readSummary } from "./read-summary";
import { components, MAX_SUMMARY_BYTES } from "./summary";

const now = Date.parse("2026-10-29T12:00:00.000Z");
const valid = {
  generatedAt: new Date(now).toISOString(),
  monitorStart: null,
  components: components.map((id) => ({
    id,
    lastCheck: null,
    healthy: null,
    days: [],
  })),
  incidents: [],
};

test("browser validates bounded JSON instead of trusting a response type assertion", async () => {
  expect(await readSummary(Response.json(valid), now)).toEqual(valid);
  expect(
    await readSummary(Response.json({ secret: "private-error" }), now),
  ).toBeNull();
  expect(
    await readSummary(
      new Response("<html>outage</html>", {
        headers: { "Content-Type": "text/html" },
      }),
      now,
    ),
  ).toBeNull();
  expect(
    await readSummary(new Response(null, { status: 503 }), now),
  ).toBeNull();
});
test("browser cancels an oversized chunked response", async () => {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(MAX_SUMMARY_BYTES + 1));
    },
    cancel() {
      cancelled = true;
    },
  });
  expect(
    await readSummary(
      new Response(stream, { headers: { "Content-Type": "application/json" } }),
      now,
    ),
  ).toBeNull();
  expect(cancelled).toBe(true);
});
test("declared oversize and malformed UTF-8 fail closed", async () => {
  expect(
    await readSummary(
      new Response("{}", {
        headers: {
          "Content-Type": "application/json",
          "Content-Length": "999999",
        },
      }),
      now,
    ),
  ).toBeNull();
  expect(
    await readSummary(
      new Response(new Uint8Array([0xff]), {
        headers: { "Content-Type": "application/json" },
      }),
      now,
    ),
  ).toBeNull();
});
