/**
 * Ensures the ks-releases R2 bucket exists before CI publishes a release or
 * deploys the app Worker (its /releases/* route binds the bucket). Requires
 * Workers R2 Storage Edit; a token without it fails here with Cloudflare's 403.
 */

const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID ?? "";
const TOKEN = process.env.CLOUDFLARE_API_TOKEN ?? "";
const BUCKET = "ks-releases";

if (!ACCOUNT || !TOKEN) {
  console.error("CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required.");
  process.exit(1);
}

const API = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/r2/buckets`;
const AUTH = { Authorization: `Bearer ${TOKEN}` };

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function bucketExists(): Promise<boolean> {
  const res = await fetch(`${API}?per_page=100`, { headers: AUTH });
  if (!res.ok) fail(`R2 bucket list failed: ${res.status} ${await res.text()}`);
  const body: unknown = await res.json();
  if (body === null || typeof body !== "object") {
    fail("R2 bucket list returned an unexpected body.");
  }
  const result = (body as { result?: unknown }).result;
  if (result === null || typeof result !== "object") return false;
  const buckets = (result as { buckets?: unknown }).buckets;
  if (!Array.isArray(buckets)) return false;
  return buckets.some((bucket) => {
    if (bucket === null || typeof bucket !== "object") return false;
    return (bucket as { name?: unknown }).name === BUCKET;
  });
}

if (await bucketExists()) {
  console.log(`R2 bucket ${BUCKET} exists`);
  process.exit(0);
}

const created = await fetch(API, {
  method: "POST",
  headers: { ...AUTH, "Content-Type": "application/json" },
  body: JSON.stringify({ name: BUCKET }),
});
if (!created.ok) {
  fail(`R2 bucket create failed: ${created.status} ${await created.text()}`);
}
const body: unknown = await created.json();
const success =
  body !== null &&
  typeof body === "object" &&
  (body as { success?: unknown }).success === true;
if (!success) {
  fail(`Failed to create R2 bucket ${BUCKET} (check token R2 permissions).`);
}
console.log(`R2 bucket ${BUCKET} created`);

export {};
