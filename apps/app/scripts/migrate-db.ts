import { createConnection } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { fileURLToPath } from "node:url";

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

function safeProperty(value: unknown, maxLength = 120): string | null {
  return typeof value === "string" || typeof value === "number"
    ? String(value).slice(0, maxLength)
    : null;
}

function sanitizeMessage(message: string): string {
  return message
    .replace(/[a-z][a-z0-9+.-]*:\/\/[^\s"'`<>)\]}]+/gi, "[url-redacted]")
    .replace(/\bDATABASE_URL\b/gi, "[env-redacted]")
    .replace(
      /\b(password|passwd|pwd|token|secret|api[_-]?key|authorization)\b\s*[:=]\s*\S+/gi,
      "$1=[redacted]",
    )
    .replace(/[^\s@:/]+:[^\s@:/]+@[^\s/]+/g, "[credentials-redacted]")
    .replace(/[^\s@]+@[^\s@]+/g, "[credentials-redacted]")
    .slice(0, 300);
}

function describeError(error: unknown): string {
  const record = asRecord(error);
  if (!record) return "unrecognized error value";
  const parts: string[] = [];
  const code = safeProperty(record.code);
  const errno = safeProperty(record.errno);
  const sqlState = safeProperty(record.sqlState);
  if (code) parts.push(`code=${code}`);
  if (errno) parts.push(`errno=${errno}`);
  if (sqlState) parts.push(`sqlState=${sqlState}`);
  const cause = asRecord(record.cause);
  if (cause) {
    const causeCode = safeProperty(cause.code);
    const causeErrno = safeProperty(cause.errno);
    const causeSqlState = safeProperty(cause.sqlState);
    if (causeCode) parts.push(`cause.code=${causeCode}`);
    if (causeErrno) parts.push(`cause.errno=${causeErrno}`);
    if (causeSqlState) parts.push(`cause.sqlState=${causeSqlState}`);
  }
  const message = safeProperty(record.message, 300);
  if (message) parts.push(`message=${sanitizeMessage(message)}`);
  return parts.length > 0 ? parts.join(" ") : "no diagnostic properties";
}

async function migrateDatabase(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("database_not_configured");
  const url = new URL(databaseUrl);
  if (url.protocol !== "mysql:" || !url.hostname || url.pathname.length <= 1)
    throw new Error("invalid_database_url");

  // Explicit TLS verification applies even when a copied URL omits SSL flags.
  const connection = await createConnection({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)),
    ssl: { rejectUnauthorized: true },
    multipleStatements: false,
  });
  try {
    await migrate(drizzle({ client: connection }), {
      migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
    });
    console.log("Database migrations applied.");
  } finally {
    await connection.end();
  }
}

try {
  await migrateDatabase();
} catch (error) {
  // Driver errors can contain credentials, connection details or SQL values.
  console.error(`Database migration diagnostic: ${describeError(error)}`);
  console.error(
    "Database migration failed. Check DATABASE_URL, TLS, network access and the database schema privately.",
  );
  process.exitCode = 1;
}
