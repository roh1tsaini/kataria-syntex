/** How the firm numbers its orders, as the forms and Order settings read it. */
import { useQuery } from "@tanstack/react-query";
import { api } from "@kataria-syntex/app-core/api";
import { formatOperationNumber } from "@kataria-syntex/shared/challan-core";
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

/** The numbers the next orders get: `ORD-5`, or `ORD-5 to ORD-7` for three. */
export function nextOrderNumbers(
  { prefix, suffix, nextNumber }: OrderNumbering,
  count: number,
): string {
  const number = (at: number) =>
    formatOperationNumber(prefix, nextNumber + at, suffix);
  return count > 1 ? `${number(0)} to ${number(count - 1)}` : number(0);
}

export async function saveOrderNumbering(
  body: OrderNumberingSave,
): Promise<OrderNumbering> {
  return orderNumberingSchema.parse(
    await api<unknown>("/orders/numbering", { method: "PUT", body }),
  );
}
