/** Checks every form shares: its firm, party, job worker, address and colors. */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { colors, companies, locations, parties } from "../db/schema";
import type { Transaction } from "../lib/db";
import { RegisterError } from "./operation-register-rules";

/** Every write to a firm's own records starts here, so they never interleave. */
export async function lockCompany(
  tx: Transaction,
  companyId: string,
): Promise<void> {
  const [row] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.id, companyId), isNull(companies.deletedAt)))
    .limit(1)
    .for("update");
  if (!row) throw new RegisterError("not_found", 404);
}

/** Names of the chosen colors. A deleted one passes only where it is allowed. */
export async function validateColors(
  tx: Transaction,
  colorIds: readonly (string | null | undefined)[],
  allowedDeleted: ReadonlySet<string> | "any" = new Set(),
): Promise<Map<string, string>> {
  const ids = [...new Set(colorIds.flatMap((id) => (id ? [id] : [])))].sort();
  if (!ids.length) return new Map();
  const rows = await tx
    .select({ id: colors.id, name: colors.name, deletedAt: colors.deletedAt })
    .from(colors)
    .where(inArray(colors.id, ids))
    .orderBy(asc(colors.id))
    .for("update");
  if (
    rows.length !== ids.length ||
    rows.some(
      (row) =>
        row.deletedAt !== null &&
        allowedDeleted !== "any" &&
        !allowedDeleted.has(row.id),
    )
  )
    throw new RegisterError("invalid_request", 400);
  return new Map(rows.map((row) => [row.id, row.name]));
}

/**
 * A job-work party must exist; a new choice must be live, while edits and
 * restores may keep a party binned after the record was saved.
 */
export async function validateJobWorker(
  tx: Transaction,
  id: string,
  options: { allowDeleted?: boolean } = {},
): Promise<string> {
  const [party] = await tx
    .select({ id: parties.id, name: parties.name })
    .from(parties)
    .where(
      options.allowDeleted
        ? eq(parties.id, id)
        : and(eq(parties.id, id), isNull(parties.deletedAt)),
    )
    .limit(1)
    .for("update");
  if (!party) throw new RegisterError("invalid_request", 400);
  return party.name;
}

/**
 * A delivery address must belong to the record's party; returns its saved
 * address snapshot, or blank when no address is chosen.
 * Edits and restores may keep the stored snapshot when the address was
 * removed from the party since.
 */
export async function validateDeliveryLocation(
  tx: Transaction,
  partyId: string,
  deliveryLocationId: string | null,
  options: {
    allowMissing?: boolean;
    fallbackLabel?: string;
  } = {},
): Promise<{ address: string }> {
  if (!deliveryLocationId) return { address: "" };
  const [location] = await tx
    .select({
      id: locations.id,
      address: locations.address,
    })
    .from(locations)
    .where(
      and(eq(locations.id, deliveryLocationId), eq(locations.partyId, partyId)),
    )
    .limit(1)
    .for("update");
  if (!location) {
    if (options.allowMissing)
      return {
        address: options.fallbackLabel ?? "",
      };
    throw new RegisterError("invalid_request", 400);
  }
  return { address: location.address };
}
