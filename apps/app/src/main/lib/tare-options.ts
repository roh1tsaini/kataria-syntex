/** The tare items a challan form can offer, from Masters. */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { TareItemSnapshot } from "@kataria-syntex/shared/tare-item";
import { masterListQuery } from "./masters-api";
import { registerAccountKey } from "./query";

export function useTareOptions(): readonly TareItemSnapshot[] {
  const account = useAuth((state) => registerAccountKey(state.user));
  const { data } = useQuery({
    ...masterListQuery(account, "tare_item"),
    enabled: Boolean(account),
  });
  return useMemo(
    () =>
      (data?.records ?? []).flatMap((record) =>
        record.kind === "tare_item"
          ? [
              {
                id: record.id,
                label: record.name,
                weightKg: record.weightKg ?? 0,
                appliesTo: record.appliesTo,
                oneTime: false,
              },
            ]
          : [],
      ),
    [data],
  );
}
