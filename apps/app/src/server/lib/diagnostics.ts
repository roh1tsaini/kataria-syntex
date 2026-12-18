import { array, enum as zEnum, strictObject, string, uuid } from "zod";
import type { z } from "zod";
import { APP_VERSION } from "./app-version";

// Each row groups one fixed error context for its retention period. Limits are enforced by migration triggers.
const DIAGNOSTIC_RETENTION_MS = 30 * 86400000;
const DIAGNOSTIC_CLEANUP_BATCH = 100;
const ALERT_INTERVAL_MS = 3_600_000;

const diagnosticInputSchema = strictObject({
  code: zEnum([
    "client_error",
    "request_failed",
    "save_failed",
    "server_error",
    "database_error",
  ]),
  category: zEnum(["client", "network", "save", "server", "database"]),
  platform: zEnum(["web", "desktop", "android", "server"]),
  route: zEnum([
    "unknown",
    "/orders",
    "/packing",
    "/challans",
    "/color-recipes",
    "/masters",
    "/auth",
    "/api/orders",
    "/api/packing",
    "/api/challans",
    "/api/color-recipes",
    "/api/masters",
  ]),
});
export const clientDiagnosticSchema = diagnosticInputSchema.extend({
  code: zEnum(["client_error", "request_failed", "save_failed"]),
  category: zEnum(["client", "network", "save"]),
  platform: zEnum(["web", "desktop", "android"]),
});
export type DiagnosticInput = z.infer<typeof diagnosticInputSchema>;
type DiagnosticSummary = Pick<
  DiagnosticInput,
  "code" | "category" | "platform" | "route"
> & { correlationId: string; version: string; frames: string[] };
type DiagnosticResult = { recorded: boolean; alert?: DiagnosticSummary };

type DiagnosticRow = {
  id: string;
  code: string;
  category: string;
  platform: string;
  route: string;
  version: string;
  correlationId: string;
  firstSeen: number;
  lastSeen: number;
  occurrences: number;
  frames: string;
};

// The three parameterised D1 statements this Worker sends. Keeping them as
// plain SQL leaves Drizzle's SQLite and D1 modules out of the Worker bundle.
const UPSERT_SQL = `insert into diagnostics (id, code, category, platform, route, version, correlation_id, first_seen, last_seen, occurrences, alert_at, alert_token, frames)
values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
on conflict (id) do update set
  last_seen = excluded.last_seen,
  occurrences = diagnostics.occurrences + 1,
  alert_at = case when diagnostics.alert_at <= ? then excluded.alert_at else diagnostics.alert_at end,
  alert_token = case when diagnostics.alert_at <= ? then excluded.alert_token else diagnostics.alert_token end
where diagnostics.first_seen > ?
returning alert_token, correlation_id`;
const LIST_COLUMNS = `id, code, category, platform, route, version, correlation_id as correlationId, first_seen as firstSeen, last_seen as lastSeen, occurrences, frames`;
const LIST_SQL = `select ${LIST_COLUMNS} from diagnostics where first_seen > ? order by id limit 51`;
const LIST_AFTER_CURSOR_SQL = `select ${LIST_COLUMNS} from diagnostics where first_seen > ? and id > ? order by id limit 51`;
const DELETE_EXPIRED_SQL = `delete from diagnostics where id in (select id from diagnostics where first_seen <= ? order by first_seen, id limit ${DIAGNOSTIC_CLEANUP_BATCH})`;

// First-party server module names that may appear in a stack frame, so a frame
// names a known module instead of leaking a path.
const FRAME_MODULE_NAMES = [
  "admission",
  "analysis",
  "api-error",
  "app-version",
  "auth",
  "auth-maintenance",
  "auth-owner",
  "auth-public",
  "auth-qr",
  "auth-session",
  "auth-shared",
  "auth-staff",
  "auth-staff-login",
  "auth-telegram-admins",
  "auth-work-roles",
  "authority",
  "bin-maintenance",
  "bounded-json",
  "case-row-values",
  "color-recipes",
  "colourtex-scraper",
  "companies",
  "csrf",
  "datetime",
  "db",
  "device-burst",
  "diagnostic-alert",
  "diagnostics",
  "dye-catalog",
  "dye-names",
  "dye-reference",
  "env",
  "errors",
  "fast-budget",
  "health",
  "history",
  "history-counters",
  "history-maintenance",
  "http-json",
  "identifier",
  "index",
  "job-work",
  "maintenance",
  "management",
  "management-events",
  "master-equality",
  "master-recipes",
  "master-register",
  "masters",
  "operation-records",
  "operation-register-rules",
  "operation-registers",
  "operation-stock",
  "orders",
  "orders-actions",
  "overview",
  "owner-login",
  "owner-setting",
  "owner-totp",
  "parties",
  "permissions",
  "phone",
  "qr-login",
  "qualities",
  "rate-limit",
  "recycle-bin",
  "register-read",
  "releases",
  "schema",
  "search",
  "session",
  "shared-documents",
  "staff",
  "staff-inputs",
  "staff-login",
  "staff-login-crypto",
  "staff-logins",
  "stock-operation",
  "stock-operation-request",
  "stock-operations",
  "tags",
  "telegram",
  "telegram-admin",
  "telegram-admins",
  "telegram-authority",
  "telegram-bot",
  "telegram-bot-actions",
  "telegram-bot-common",
  "telegram-bot-views",
  "telegram-input",
  "telegram-owner",
  "token",
  "totp",
  "validate",
  "validate-colors",
  "version-gate",
  "work-access",
  "work-roles",
  "worker",
];
const framePattern = new RegExp(
  `^(?:${FRAME_MODULE_NAMES.join("|")})\\.(?:ts|tsx|js|mjs):[0-9]{1,7}:[0-9]{1,7}$`,
);
const framesSchema = array(string().regex(framePattern)).max(5);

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
    const correlationId = uuid().safeParse(context.correlationId).success
      ? (context.correlationId ?? crypto.randomUUID())
      : crypto.randomUUID();
    const result = await binding
      .prepare(UPSERT_SQL)
      .bind(
        id,
        data.code,
        data.category,
        data.platform,
        data.route,
        APP_VERSION,
        correlationId,
        now,
        now,
        1,
        now,
        token,
        JSON.stringify(frames.data),
        now - ALERT_INTERVAL_MS,
        now - ALERT_INTERVAL_MS,
        now - DIAGNOSTIC_RETENTION_MS,
      )
      .all<{ alert_token: string; correlation_id: string }>();
    const row = result.results?.[0];
    if (!row) return { recorded: false };
    return row.alert_token === token
      ? {
          recorded: true,
          alert: {
            ...data,
            version: APP_VERSION,
            correlationId: row.correlation_id,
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
    const statement = binding
      .prepare(cursor ? LIST_AFTER_CURSOR_SQL : LIST_SQL)
      .bind(
        ...(cursor
          ? [now - DIAGNOSTIC_RETENTION_MS, cursor]
          : [now - DIAGNOSTIC_RETENTION_MS]),
      );
    const { results } = await statement.all<DiagnosticRow>();
    const rows = results ?? [];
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
    await binding
      .prepare(DELETE_EXPIRED_SQL)
      .bind(now - DIAGNOSTIC_RETENTION_MS)
      .run();
  } catch {
    /* Maintenance is optional and retried by a later scheduled run. */
  }
}
