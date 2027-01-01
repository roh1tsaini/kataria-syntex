import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import { colorPickerOptions, qualityPickerOptions } from "@/lib/master-options";
import { masterListQuery } from "@/lib/masters-api";
import { registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import type { PickerOption } from "@/ui/components/ui/picker";
import { notifyFormErrors } from "@/ui/lib/form-errors";

const NO_RECORDS: readonly MasterRecord[] = [];

/** Masters first, then what the record itself names but the masters lost. */
function withNamed(options: PickerOption[], named: readonly PickerOption[]) {
  const ids = new Set(options.map((option) => option.id));
  const missing = named.filter(({ id, name }) => {
    if (!id || !name || ids.has(id)) return false;
    ids.add(id);
    return true;
  });
  return missing.length ? [...missing, ...options] : options;
}

/**
 * The parties, deniers and colors every entry form offers. A record being
 * edited can name one that is deleted since, so those stay on offer. The lists
 * keep their identity while someone types, which is what lets a row skip a
 * render.
 */
export function useEntryMasters(named: {
  parties: readonly PickerOption[];
  colors: readonly PickerOption[];
}) {
  const account = useAuth((state) => registerAccountKey(state.user));
  const parties = useMasters((state) => state.parties);
  const qualities = useMasters((state) => state.qualities);
  const partyQuery = useQuery({
    ...masterListQuery(account, "party"),
    enabled: Boolean(account),
  });
  const colorQuery = useQuery({
    ...masterListQuery(account, "color"),
    enabled: Boolean(account),
  });
  const failed = partyQuery.error ?? colorQuery.error;
  useEffect(() => {
    if (failed) notifyFormErrors(friendlyError(failed));
  }, [failed]);

  const namedKey = JSON.stringify(named);
  const partyOptions = useMemo(
    () =>
      withNamed(
        [...parties]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map(({ id, name }) => ({ id, name })),
        named.parties,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by value
    [parties, namedKey],
  );
  const colorOptions = useMemo(
    () => withNamed(colorPickerOptions(colorQuery.data?.records), named.colors),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by value
    [colorQuery.data, namedKey],
  );
  const qualityOptions = useMemo(
    () => qualityPickerOptions(qualities),
    [qualities],
  );
  /** What a lot is made of, in one value that only the masters change. */
  const yarn = useMemo(
    () => ({ qualityOptions, colorOptions }),
    [qualityOptions, colorOptions],
  );
  return {
    account,
    partyOptions,
    yarn,
    partyName: (id: string | null) =>
      partyOptions.find((option) => option.id === id)?.name ?? "",
    partyRecords: partyQuery.data?.records ?? NO_RECORDS,
    partiesPending: partyQuery.isPending,
    partiesReady: partyQuery.isSuccess,
  };
}

export type YarnOptions = ReturnType<typeof useEntryMasters>["yarn"];

/** The name of a chosen color, blank for none. */
export const colorNameOf = (
  options: readonly PickerOption[],
  id: string | null,
): string => options.find((option) => option.id === id)?.name ?? "";
