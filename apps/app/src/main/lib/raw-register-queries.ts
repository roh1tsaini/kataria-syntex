import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import type {
  RawRegisterCriteria,
  RegisterCursor,
} from "@kataria-syntex/shared";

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
    queryFn: async ({ signal, pageParam }) => {
      const { listRawRegister } = await import("@/lib/business-api");
      return listRawRegister(
        { ...criteria, company: companyId ?? "" },
        pageParam,
        signal,
      );
    },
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
    queryFn: async ({ signal }) => {
      const { fetchRawReceipt } = await import("@/lib/business-api");
      return fetchRawReceipt(companyId ?? "", id, signal);
    },
  });
}

export function rawQualityStockQuery(
  account: string | null,
  companyId: string | null,
) {
  return queryOptions({
    queryKey: ["raw-material", account, companyId, "quality-stock"],
    queryFn: async ({ signal }) => {
      const { fetchQualityStock } = await import("@/lib/business-api");
      return fetchQualityStock(companyId ?? "", signal);
    },
  });
}
