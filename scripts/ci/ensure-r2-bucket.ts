/**
 * Ensures the threads-releases R2 bucket exists before CI publishes a release
 * or deploys the app Worker, whose /releases/* route binds it. The token needs
 * Workers R2 Storage Edit.
 */
import { cloudflare, errorMessage, fail } from "./script-utils";

const BUCKET = "threads-releases";

try {
  const { buckets } = await cloudflare<{ buckets: { name: string }[] }>(
    "r2/buckets?per_page=100",
  );
  const exists = buckets.some(({ name }) => name === BUCKET);
  if (!exists) await cloudflare("r2/buckets", { name: BUCKET });
  console.log(`R2 bucket ${BUCKET} ${exists ? "exists" : "created"}`);
} catch (error) {
  fail(errorMessage(error));
}
