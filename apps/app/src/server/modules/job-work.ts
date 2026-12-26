import { and, eq, isNull } from "drizzle-orm";
import { locations, parties } from "../db/schema";
import type { Transaction } from "../lib/db";
import { RegisterError } from "./operation-register-rules";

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
