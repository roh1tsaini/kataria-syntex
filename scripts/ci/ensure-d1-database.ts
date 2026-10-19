/**
 * Ensures a D1 database exists and writes its id into ./wrangler.jsonc.
 *
 * The checked-in config carries an all-zero UUID placeholder, so CI runs this
 * from the workspace directory (apps/app or apps/web) and a fresh Cloudflare
 * account needs no manual dashboard step.
 *
 * Usage: bun scripts/ci/ensure-d1-database.ts <database-name>
 */
import { readFileSync, writeFileSync } from "node:fs";

const PLACEHOLDER = "00000000-0000-0000-0000-000000000000";
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID ?? "";
const TOKEN = process.env.CLOUDFLARE_API_TOKEN ?? "";
const NAME = process.argv[2] ?? "";

if (!ACCOUNT || !TOKEN) {
  console.error("CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required.");
  process.exit(1);
}
if (!NAME) {
  console.error("Usage: bun scripts/ci/ensure-d1-database.ts <database-name>");
  process.exit(1);
}

const API = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database`;
const AUTH = { Authorization: `Bearer ${TOKEN}` };
const WRANGLER = "wrangler.jsonc";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function readDatabaseId(body: unknown): string | undefined {
  if (body === null || typeof body !== "object") return undefined;
  const result = (body as { result?: unknown }).result;
  if (result === null || typeof result !== "object") return undefined;
  const uuid = (result as { uuid?: unknown }).uuid;
  return typeof uuid === "string" && uuid.length > 0 ? uuid : undefined;
}

async function findDatabase(): Promise<string | undefined> {
  const res = await fetch(`${API}?per_page=100`, { headers: AUTH });
  if (!res.ok) fail(`D1 list failed: ${res.status} ${await res.text()}`);
  const body: unknown = await res.json();
  if (body === null || typeof body !== "object") {
    fail("D1 list returned an unexpected body.");
  }
  const result = (body as { result?: unknown }).result;
  if (!Array.isArray(result)) return undefined;
  for (const item of result) {
    if (item === null || typeof item !== "object") continue;
    const database = item as { name?: unknown; uuid?: unknown };
    if (database.name === NAME && typeof database.uuid === "string") {
      return database.uuid;
    }
  }
  return undefined;
}

async function createDatabase(): Promise<string> {
  const res = await fetch(API, {
    method: "POST",
    headers: { ...AUTH, "Content-Type": "application/json" },
    body: JSON.stringify({ name: NAME }),
  });
  if (!res.ok) fail(`D1 create failed: ${res.status} ${await res.text()}`);
  const id = readDatabaseId(await res.json());
  if (!id) fail(`Failed to create D1 database ${NAME}.`);
  return id;
}

const id = (await findDatabase()) ?? (await createDatabase());
const config = readFileSync(WRANGLER, "utf8");
if (!config.includes(PLACEHOLDER)) {
  fail(
    `${WRANGLER} has no D1 id placeholder — run this from apps/app or apps/web.`,
  );
}
writeFileSync(WRANGLER, config.replaceAll(PLACEHOLDER, id));
console.log(`D1 ${NAME} -> ${id} written to ${WRANGLER}`);
