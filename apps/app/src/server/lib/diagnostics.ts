import { and, gt, lte, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { z } from "zod";
import { APP_VERSION } from "./app-version";

// Each row groups one fixed error context for its retention period. Limits are enforced by migration triggers.
export const DIAGNOSTIC_RETENTION_MS = 30 * 86400000;
export const DIAGNOSTIC_CLEANUP_BATCH = 100;
const reports = sqliteTable("diagnostics", {
  id: text("id").primaryKey(),
  code: text("code").notNull(),
  category: text("category").notNull(),
  platform: text("platform").notNull(),
  route: text("route").notNull(),
  version: text("version").notNull(),
  correlationId: text("correlation_id").notNull(),
  firstSeen: integer("first_seen").notNull(),
  lastSeen: integer("last_seen").notNull(),
  occurrences: integer("occurrences").notNull(),
  alertAt: integer("alert_at").notNull(),
  alertToken: text("alert_token").notNull(),
  frames: text("frames").notNull(),
});
export const diagnosticInputSchema = z.strictObject({
  code: z.enum([
    "client_error",
    "request_failed",
    "save_failed",
    "server_error",
    "database_error",
  ]),
  category: z.enum(["client", "network", "save", "server", "database"]),
  platform: z.enum(["web", "desktop", "android", "server"]),
  route: z.enum([
    "unknown",
    "/raw-material",
    "/job-work",
    "/masters",
    "/auth",
    "/api/raw-material",
    "/api/job-work",
    "/api/masters",
  ]),
});
export const clientDiagnosticSchema = diagnosticInputSchema.extend({
  code: z.enum(["client_error", "request_failed", "save_failed"]),
  category: z.enum(["client", "network", "save"]),
  platform: z.enum(["web", "desktop", "android"]),
});
export type DiagnosticInput = z.infer<typeof diagnosticInputSchema>;
export type DiagnosticSummary = Pick<
  DiagnosticInput,
  "code" | "category" | "platform" | "route"
> & { correlationId: string; version: string; frames: string[] };
export type DiagnosticResult = { recorded: boolean; alert?: DiagnosticSummary };

const framePattern =
  /^(?:auth|authority|owner-login|owner-totp|staff|staff-login|qr-login|session|auth-session|auth-qr|auth-owner|auth-staff-login|masters|raw-material|job-work|history|history-counters|history-maintenance|db|index|worker)\.(?:ts|tsx|js|mjs):[0-9]{1,7}:[0-9]{1,7}$/;
const framesSchema = z.array(z.string().regex(framePattern)).max(5);

/** Only known module names and line/column numbers survive; exception text and paths never do. */
export function diagnosticFrames(error: unknown): string[] {
  try {
    if (!(error instanceof Error) || typeof error.stack !== "string") return [];
    const frames: string[] = [];
    for (const line of error.stack.slice(0, 8192).split("\n").slice(1, 15)) {
      const candidate =
        /(?:^|[/\\\s(])([a-z-]+\.(?:ts|tsx|js|mjs):[0-9]{1,7}:[0-9]{1,7})(?:\)|\s|$)/.exec(
          line,
        )?.[1];
      if (
        candidate &&
        framePattern.test(candidate) &&
        !frames.includes(candidate)
      )
        frames.push(candidate);
      if (frames.length >= 5) break;
    }
    return frames;
  } catch {
    return [];
  }
}

export async function recordDiagnostic(
  binding: D1Database | undefined,
  input: DiagnosticInput,
  now = Date.now(),
  context: { correlationId?: string; frames?: readonly string[] } = {},
): Promise<DiagnosticResult> {
  const parsed = diagnosticInputSchema.safeParse(input);
  if (!binding || !parsed.success || !Number.isSafeInteger(now) || now < 0)
    return { recorded: false };
  const data = parsed.data;
  const frames = framesSchema.safeParse(context.frames ?? []);
  if (!frames.success) return { recorded: false };
  try {
    const bytes = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(
        JSON.stringify([
          data.code,
          data.category,
          data.platform,
          data.route,
          APP_VERSION,
          frames.data,
          Math.floor(now / 3_600_000),
        ]),
      ),
    );
    const id = Array.from(new Uint8Array(bytes), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    const token = crypto.randomUUID();
    const correlationId = z.uuid().safeParse(context.correlationId).success
      ? (context.correlationId ?? crypto.randomUUID())
      : crypto.randomUUID();
    const db = drizzle(binding);
    const rows = await db
      .insert(reports)
      .values({
        id,
        ...data,
        version: APP_VERSION,
        correlationId,
        firstSeen: now,
        lastSeen: now,
        occurrences: 1,
        alertAt: now,
        alertToken: token,
        frames: JSON.stringify(frames.data),
      })
      .onConflictDoUpdate({
        target: reports.id,
        setWhere: gt(reports.firstSeen, now - DIAGNOSTIC_RETENTION_MS),
        set: {
          lastSeen: now,
          occurrences: sql`${reports.occurrences} + 1`,
          alertAt: sql`case when ${reports.alertAt} <= ${now - 3600000} then ${now} else ${reports.alertAt} end`,
          alertToken: sql`case when ${reports.alertAt} <= ${now - 3600000} then ${token} else ${reports.alertToken} end`,
        },
      })
      .returning({
        alertToken: reports.alertToken,
        correlationId: reports.correlationId,
      });
    const row = rows[0];
    if (!row) return { recorded: false };
    return row.alertToken === token
      ? {
          recorded: true,
          alert: {
            ...data,
            version: APP_VERSION,
            correlationId: row.correlationId,
            frames: frames.data,
          },
        }
      : { recorded: true };
  } catch {
    return { recorded: false };
  }
}

export async function listDiagnostics(
  binding: D1Database | undefined,
  cursor?: string,
  now = Date.now(),
) {
  if (!binding)
    return { available: false as const, items: [], nextCursor: null };
  try {
    const db = drizzle(binding);
    const rows = await db
      .select({
        id: reports.id,
        code: reports.code,
        category: reports.category,
        platform: reports.platform,
        route: reports.route,
        version: reports.version,
        correlationId: reports.correlationId,
        firstSeen: reports.firstSeen,
        lastSeen: reports.lastSeen,
        occurrences: reports.occurrences,
        frames: reports.frames,
      })
      .from(reports)
      .where(
        and(
          gt(reports.firstSeen, now - DIAGNOSTIC_RETENTION_MS),
          cursor ? gt(reports.id, cursor) : undefined,
        ),
      )
      .orderBy(reports.id)
      .limit(51);
    const items = rows
      .slice(0, 50)
      .filter(
        (row) =>
          /^[a-f0-9]{64}$/.test(row.id) &&
          diagnosticInputSchema.safeParse({
            code: row.code,
            category: row.category,
            platform: row.platform,
            route: row.route,
          }).success &&
          /^[0-9]+\.[0-9]+$/.test(row.version) &&
          /^[0-9a-f-]{36}$/.test(row.correlationId) &&
          Number.isSafeInteger(row.firstSeen) &&
          Number.isSafeInteger(row.lastSeen) &&
          Number.isSafeInteger(row.occurrences),
      )
      .flatMap((row) => {
        try {
          const frames = framesSchema.safeParse(JSON.parse(row.frames));
          return frames.success ? [{ ...row, frames: frames.data }] : [];
        } catch {
          return [];
        }
      });
    return {
      available: true as const,
      items,
      nextCursor: rows.length > 50 ? (rows[49]?.id ?? null) : null,
    };
  } catch {
    return { available: false as const, items: [], nextCursor: null };
  }
}

export async function maintainDiagnostics(
  binding: D1Database | undefined,
  now = Date.now(),
): Promise<void> {
  if (!binding) return;
  try {
    const db = drizzle(binding);
    const expired = db
      .select({ id: reports.id })
      .from(reports)
      .where(lte(reports.firstSeen, now - DIAGNOSTIC_RETENTION_MS))
      .orderBy(reports.firstSeen, reports.id)
      .limit(DIAGNOSTIC_CLEANUP_BATCH);
    await db.delete(reports).where(sql`${reports.id} in (${expired})`);
  } catch {
    /* Maintenance is optional and retried by a later scheduled run. */
  }
}
