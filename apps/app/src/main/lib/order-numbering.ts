/** How the firm numbers its orders, as the forms and Order settings read it. */
import { useQuery } from "@tanstack/react-query";
import { api } from "@kataria-syntex/app-core/api";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  orderNumberingSchema,
  type OrderNumbering,
  type OrderNumberingSave,
} from "@kataria-syntex/shared/orders";
import { keepRowsWhen, registerAccountKey } from "./query";

/** Sits under "orders", so every order save reads the next number again. */
export function useOrderNumbering(
  companyId: string | null,
  /** Decides the next number when numbering restarts every year. */
  date: string,
) {
  const account = useAuth((state) => registerAccountKey(state.user));
  return useQuery({
    queryKey: ["orders", account, companyId, "numbering", date],
    queryFn: async ({ signal }): Promise<OrderNumbering> =>
      orderNumberingSchema.parse(
        await api<unknown>(
          `/orders/numbering?company=${encodeURIComponent(companyId ?? "")}&date=${encodeURIComponent(date)}`,
          { signal },
        ),
      ),
    enabled: Boolean(account && companyId && /^\d{4}-\d{2}-\d{2}$/.test(date)),
    staleTime: 30_000,
    // A new date keeps the shown numbers in place until its own arrive.
    placeholderData: keepRowsWhen(
      ([, owner, company]) => owner === account && company === companyId,
    ),
  });
}

export async function saveOrderNumbering(
  body: OrderNumberingSave,
): Promise<OrderNumbering> {
  return orderNumberingSchema.parse(
    await api<unknown>("/orders/numbering", { method: "PUT", body }),
  );
}
