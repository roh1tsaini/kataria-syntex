import { inquiries } from "../../../../schema";
import { drizzle } from "drizzle-orm/d1";

export const dynamic = "force-dynamic";

export async function handleReady(
  request: Request,
  bindings: { INQUIRY_DB?: D1Database; STATUS_PROBE_TOKEN?: string },
) {
  const headers = { "Cache-Control": "no-store" };
  try {
    const supplied = request.headers.get("authorization") ?? "";
    const expected = `Bearer ${bindings.STATUS_PROBE_TOKEN ?? ""}`;
    const encoder = new TextEncoder();
    const suppliedHash = await crypto.subtle.digest(
      "SHA-256",
      encoder.encode(supplied),
    );
    const expectedHash = await crypto.subtle.digest(
      "SHA-256",
      encoder.encode(expected),
    );
    const suppliedBytes = new Uint8Array(suppliedHash);
    const expectedBytes = new Uint8Array(expectedHash);
    let difference = 0;
    for (let i = 0; i < suppliedBytes.length; i++)
      difference |= (suppliedBytes[i] ?? 0) ^ (expectedBytes[i] ?? 0);
    if (!bindings.STATUS_PROBE_TOKEN || difference !== 0) {
      return Response.json({ error: "unauthorized" }, { status: 401, headers });
    }
    let ready = false;
    try {
      ready = Boolean(
        await Promise.race([
          bindings.INQUIRY_DB
            ? drizzle(bindings.INQUIRY_DB)
                .select({ id: inquiries.id })
                .from(inquiries)
                .limit(1)
                .all()
            : null,
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
        ]),
      );
    } catch {
      /* readiness is unavailable */
    }
    return Response.json(
      { ready, checkedAt: new Date().toISOString() },
      { status: ready ? 200 : 503, headers },
    );
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503, headers });
  }
}

export async function GET(request: Request) {
  const { env } = await import("cloudflare:workers");
  return handleReady(request, env);
}
