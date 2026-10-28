import { createConnection } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { fileURLToPath } from "node:url";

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
} catch {
  // Driver errors can contain credentials, connection details or SQL values.
  console.error(
    "Database migration failed. Check DATABASE_URL, TLS, network access and the database schema privately.",
  );
  process.exitCode = 1;
}
