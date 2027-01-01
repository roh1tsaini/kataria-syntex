/**
 * Ensures a D1 database exists and writes its id over the all-zero placeholder
 * in ./wrangler.jsonc, so a new Cloudflare account needs no dashboard step. CI
 * runs it from apps/web.
 *
 * Usage: bun scripts/ci/ensure-d1-database.ts <database-name>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { cloudflare, errorMessage, fail } from "./script-utils";

const PLACEHOLDER = "00000000-0000-0000-0000-000000000000";
const WRANGLER = "wrangler.jsonc";

const name = process.argv[2];
if (!name) fail("Usage: bun scripts/ci/ensure-d1-database.ts <database-name>");
const config = readFileSync(WRANGLER, "utf8");
if (!config.includes(PLACEHOLDER))
  fail(`${WRANGLER} has no D1 id placeholder, so run this from apps/web.`);

type Database = { name: string; uuid: string };
try {
  const databases = await cloudflare<Database[]>("d1/database?per_page=100");
  const { uuid } =
    databases.find((database) => database.name === name) ??
    (await cloudflare<Database>("d1/database", { name }));
  writeFileSync(WRANGLER, config.replaceAll(PLACEHOLDER, uuid));
  console.log(`D1 ${name} -> ${uuid} written to ${WRANGLER}`);
} catch (error) {
  fail(errorMessage(error));
}
