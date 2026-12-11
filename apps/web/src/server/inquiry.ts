import { and, count, eq, gt, lt, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { inquiries } from "../schema";
import {
  INQUIRY_MAX_BYTES,
  inquirySchema,
} from "@kataria-syntex/shared/validation";

const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};
const failure = (status: number, error: string) =>
  Response.json({ ok: false, error }, { status, headers });

async function readBody(
  request: Request | Response,
  limit = INQUIRY_MAX_BYTES,
): Promise<unknown> {
  if (!request.body) throw new Error("missing body");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const deadline = Date.now() + 5000;
  while (true) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      void reader.cancel();
      throw new Error("body timed out");
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const { done, value } = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          void reader.cancel();
          reject(new Error("body timed out"));
        }, remaining);
      }),
    ]).finally(() => clearTimeout(timer));
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      void reader.cancel();
      throw new Error("body too large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

/**
 * POST /api/inquiry: bounded body read, honeypot, schema validation,
 * Turnstile verification and an atomic rate-limited D1 insert.
 */
export async function handleInquiry(
  request: Request,
  bindings: { INQUIRY_DB?: D1Database; TURNSTILE_SECRET_KEY?: string },
) {
  let body: unknown;
  try {
    body = await readBody(request);
  } catch {
    return failure(400, "Invalid request body.");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body))
    return failure(400, "Invalid request body.");
  if ("website" in body && body.website)
    return Response.json({ ok: true }, { headers });
  const parsed = inquirySchema.safeParse(body);
  if (!parsed.success)
    return Response.json(
      {
        ok: false,
        error: "Please review the highlighted fields.",
        fields: parsed.error.flatten().fieldErrors,
      },
      { status: 422, headers },
    );
  const token = "turnstileToken" in body ? body.turnstileToken : null;
  if (typeof token !== "string" || token.length === 0 || token.length > 2048)
    return failure(422, "Please complete the security check.");
  try {
    if (!bindings.INQUIRY_DB || !bindings.TURNSTILE_SECRET_KEY)
      return failure(503, "Could not save the inquiry. Please try again.");
    const ip = request.headers.get("cf-connecting-ip")?.trim();
    if (!ip || ip.length > 64)
      return failure(503, "Could not save the inquiry. Please try again.");
    const verify = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        body: new URLSearchParams({
          secret: bindings.TURNSTILE_SECRET_KEY,
          response: token,
          remoteip: ip,
        }),
        signal: AbortSignal.timeout(5000),
      },
    );
    const result: unknown = await readBody(verify, 8192);
    if (
      !verify.ok ||
      typeof result !== "object" ||
      result === null ||
      !("success" in result) ||
      result.success !== true ||
      !("action" in result) ||
      result.action !== "inquiry" ||
      !("hostname" in result) ||
      result.hostname !== new URL(request.url).hostname
    )
      return failure(403, "Security check failed. Please try again.");
    const data = parsed.data;
    const now = new Date();
    const id = crypto.randomUUID();
    const db = drizzle(bindings.INQUIRY_DB);
    const recent = db
      .select({ value: count().as("value") })
      .from(inquiries)
      .where(
        and(
          eq(inquiries.ip, ip),
          gt(
            inquiries.createdAt,
            new Date(now.getTime() - 900000).toISOString(),
          ),
        ),
      )
      .as("recent");
    const inserted = await db
      .insert(inquiries)
      .select(
        db
          .select({
            id: sql<string>`${id}`.as("id"),
            name: sql<string>`${data.name}`.as("name"),
            company: sql<string | null>`${data.company || null}`.as("company"),
            email: sql<string>`${data.email}`.as("email"),
            phone: sql<string | null>`${data.phone || null}`.as("phone"),
            country: sql<string | null>`${data.country || null}`.as("country"),
            product: sql<string | null>`${data.product || null}`.as("product"),
            shade: sql<string | null>`${data.shade || null}`.as("shade"),
            quantity: sql<string | null>`${data.quantity || null}`.as(
              "quantity",
            ),
            message: sql<string>`${data.message}`.as("message"),
            ip: sql<string>`${ip}`.as("ip"),
            userAgent:
              sql<string>`${(request.headers.get("user-agent") ?? "").slice(0, 512)}`.as(
                "userAgent",
              ),
            createdAt: sql<string>`${now.toISOString()}`.as("createdAt"),
          })
          .from(recent)
          .where(lt(recent.value, 5)),
      )
      .run();
    if (inserted.meta.changes !== 1)
      return failure(429, "Too many inquiries. Please try again later.");
    return Response.json({ ok: true, id }, { headers });
  } catch {
    return failure(503, "Could not save the inquiry. Please try again.");
  }
}
