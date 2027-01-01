/** Ids for business records that lists break ties with. Never a secret. */

let lastMs = 0;
let count = 0;

/**
 * A UUID v7: it starts with the time, so a later record has the higher id and
 * "newest first" holds among records of one day. Within a millisecond a count
 * keeps the order. It can be guessed in part, so sessions, devices, sign-in
 * requests and tokens never use it.
 */
export function newRecordId(): string {
  const now = Date.now();
  if (now > lastMs) {
    lastMs = now;
    count = 0;
  } else if (count < 0xfff) count += 1;
  else {
    lastMs += 1;
    count = 0;
  }
  const time = lastMs.toString(16).padStart(12, "0");
  // The random half keeps its variant bits from the v4 id it comes from.
  const random = crypto.randomUUID().slice(19);
  return `${time.slice(0, 8)}-${time.slice(8)}-7${count.toString(16).padStart(3, "0")}-${random}`;
}
