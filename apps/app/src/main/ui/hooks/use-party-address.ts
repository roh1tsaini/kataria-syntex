import { useMemo, useState } from "react";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import type { AddressOption } from "@/ui/components/delivery-address-field";

/** Who a record is for and where it goes, as it was saved. */
type SavedAddress = {
  partyId: string | null;
  addressId: string | null;
  address: string;
};

/**
 * The party of a form and its address. Until someone picks an address, the
 * party's first saved one stands, also when the party list arrives later.
 */
export function usePartyAddress(
  records: readonly MasterRecord[],
  ready: boolean,
  saved: SavedAddress | null,
) {
  const [partyId, setPartyId] = useState(saved?.partyId ?? null);
  /** Undefined until an address, or None, is picked. */
  const [picked, setPicked] = useState<string | null | undefined>(
    saved?.partyId ? saved.addressId : undefined,
  );
  const locations = useMemo<AddressOption[]>(() => {
    const party = records.find(
      (record) => record.kind === "party" && record.id === partyId,
    );
    const options = party?.kind === "party" ? [...party.locations] : [];
    // An address deleted since still shows on the record that used it.
    if (
      saved?.addressId &&
      saved.address &&
      saved.partyId === partyId &&
      !options.some((location) => location.id === saved.addressId)
    )
      options.push({ id: saved.addressId, address: saved.address });
    return options;
  }, [records, partyId, saved]);

  const first = locations[0]?.id ?? null;
  const known = !ready || locations.some((location) => location.id === picked);
  const addressId = picked === undefined ? first : known ? picked : null;
  return {
    partyId,
    addressId,
    address:
      locations.find((location) => location.id === addressId)?.address ?? "",
    locations,
    /** What someone chose, for the unsaved-changes check. */
    chosen: [partyId, picked ?? null] as const,
    /** Another party starts from its own first address, or the one given. */
    choose: (next: string | null, address?: string | null) => {
      setPartyId(next);
      setPicked(address ?? undefined);
    },
    setAddressId: setPicked,
  };
}
