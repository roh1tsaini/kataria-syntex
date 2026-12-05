import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import type {
  RawRegisterCriteria,
  RegisterCursor,
} from "@kataria-syntex/shared/register-page";
// Static, not a per-call import(): this module is only reached from the raw
// material page's own lazy chunk, so business-api stays with it and the
// bundler no longer reports an ineffective dynamic import.
import {
  fetchQualityStock,
  fetchRawReceipt,
  listRawRegister,
} from "@/lib/business-api";

export function rawRegisterPageQuery(
  account: string | null,
  companyId: string | null,
  criteria: Omit<RawRegisterCriteria, "company"> = {
    sort: "date",
    direction: "desc",
  },
) {
  return infiniteQueryOptions({
    queryKey: ["raw-material", account, companyId, "register", criteria],
    queryFn: ({ signal, pageParam }) =>
      listRawRegister(
        { ...criteria, company: companyId ?? "" },
        pageParam,
        signal,
      ),
    initialPageParam: undefined as RegisterCursor | undefined,
    maxPages: 5,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    getPreviousPageParam: (page) => page.prevCursor ?? undefined,
  });
}

export function rawReceiptQuery(
  account: string | null,
  companyId: string | null,
  id: string,
) {
  return queryOptions({
    queryKey: ["raw-material", account, companyId, "detail", id],
    queryFn: ({ signal }) => fetchRawReceipt(companyId ?? "", id, signal),
  });
}

export function rawQualityStockQuery(
  account: string | null,
  companyId: string | null,
) {
  return queryOptions({
    queryKey: ["raw-material", account, companyId, "quality-stock"],
    queryFn: ({ signal }) => fetchQualityStock(companyId ?? "", signal),
  });
}
