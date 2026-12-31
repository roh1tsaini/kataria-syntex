import { Hono } from "hono";
import { canView } from "@kataria-syntex/shared/access";
import { phoneSearchTerm } from "@kataria-syntex/shared/phone";
import {
  searchQuerySchema,
  searchResponseSchema,
  TARE_APPLIES_TO_LABELS,
  type MasterRecord,
  type SearchResponse,
} from "@kataria-syntex/shared";
import type { DevRecords } from "./records.ts";
import type { devOrdersApi } from "./orders.ts";
import type { devOperationRegisters } from "./operation-registers.ts";
import type { createDevJobWorkFlow } from "./job-work-flow.ts";

export function devSearchApi({
  data,
  orders,
  operations,
  flow,
}: {
  data: DevRecords;
  orders: ReturnType<typeof devOrdersApi>;
  operations: ReturnType<typeof devOperationRegisters>;
  flow?: ReturnType<typeof createDevJobWorkFlow>;
}) {
  const app = new Hono();
  app.get("/", (c) => {
    const parsed = searchQuerySchema.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const { company, q, category } = parsed.data;
    const query = q.toLowerCase();
    const match = (...values: (string | null | undefined)[]) =>
      values.some((value) => value?.toLowerCase().includes(query));
    const compactQuery = query.replace(/[\s-]/g, "");
    const orderNumberQuery = /^(?:ord)?(\d+)$/.exec(compactQuery)?.[1] ?? null;
    const numberMatch = (value: string) =>
      compactQuery.length > 0 &&
      value.toLowerCase().replace(/[\s-]/g, "").includes(compactQuery);
    // Results only from areas the person may view, as the server does.
    const allowed = (name: keyof SearchResponse) =>
      (!category || category === name) && canView(data.user, name);
    const result: SearchResponse = {
      orders: [],
      job_work: [],
      challans: [],
      masters: [],
    };
    if (company && allowed("orders"))
      result.orders = orders
        .listActiveOrders(company)
        .filter(
          (o) =>
            numberMatch(o.orderNo) ||
            (orderNumberQuery !== null &&
              String(o.number) === orderNumberQuery) ||
            match(o.orderNo, o.partyName, o.denier, o.colorName, o.notes),
        )
        .sort(
          (a, b) =>
            b.date.localeCompare(a.date) ||
            b.createdAt.localeCompare(a.createdAt),
        )
        .slice(0, 6)
        .map((o) => ({
          id: o.id,
          category: "orders",
          title: o.orderNo,
          subtitle: [
            o.partyName,
            [o.denier, o.colorName].filter(Boolean).join(" "),
            o.date,
          ]
            .filter(Boolean)
            .join(" · "),
          badge: o.status,
          href: `/orders?task=detail:${o.id}`,
        }));
    if (company && allowed("challans")) {
      result.challans = operations
        .listActiveRecords("challan", company)
        .filter(
          (r) =>
            numberMatch(r.challanNo) ||
            match(
              r.challanNo,
              r.financialYear,
              r.partyName,
              r.deliveryLocationLabel,
              r.typeName,
              r.remarks,
            ) ||
            r.rows.some(
              (row) =>
                numberMatch(row.boxNo) ||
                match(row.boxNo, row.lotNo, row.denier, row.colorLabel),
            ),
        )
        .sort(
          (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
        )
        .slice(0, 6)
        .map((r) => ({
          id: r.id,
          category: "challans",
          title: r.challanNo,
          subtitle:
            [r.partyName, r.date].filter(Boolean).join(" · ") || undefined,
          badge: r.typeName,
          href: `/challans?task=view:${r.id}`,
        }));
    }
    if (company && allowed("job_work")) {
      result.job_work = (flow?.searchHits(company, q) ?? []).slice(0, 6);
    }
    if (allowed("masters")) {
      const badgeFor = {
        company: "Company",
        party: "Party",
        color: "Color",
        quality: "Denier",
        tare_item: "Tare",
      } as const;
      const queryWords = query.trim().split(/\s+/).filter(Boolean);
      const phoneTerm = phoneSearchTerm(q);
      const masterMatches = (master: MasterRecord) => {
        if (!queryWords.length) return false;
        if (phoneTerm) {
          const phones =
            master.kind === "company"
              ? master.phones
              : master.kind === "party"
                ? [master.mobile]
                : [];
          if (
            phones.some((phone) =>
              phone.replace(/[\s-]/g, "").includes(phoneTerm),
            )
          )
            return true;
        }
        const fields = (() => {
          switch (master.kind) {
            case "company":
              return [
                master.name,
                master.gstin,
                master.pan,
                ...master.phones,
                master.email,
                master.website,
              ];
            case "party":
              return [
                master.name,
                master.gstin,
                master.mobile,
                ...master.locations.map((row) => row.address),
              ];
            case "color":
              return [master.name];
            case "quality":
              return [master.name];
            case "tare_item":
              return [
                master.name,
                `${master.weightKg ?? 0} kg`,
                TARE_APPLIES_TO_LABELS[master.appliesTo],
              ];
          }
        })()
          .filter(Boolean)
          .map((value) => value.toLowerCase());
        return queryWords.every((word) =>
          fields.some((field) => field.includes(word)),
        );
      };
      const matched = data.masters
        .filter(masterMatches)
        .sort((a, b) => a.name.localeCompare(b.name));
      const buckets = (
        ["company", "party", "color", "quality", "tare_item"] as const
      ).map((kind) => matched.filter((m) => m.kind === kind));
      const picked: typeof matched = [];
      for (let i = 0; picked.length < 8; i++) {
        let added = false;
        for (const bucket of buckets) {
          const item = bucket[i];
          if (item && picked.length < 8) {
            picked.push(item);
            added = true;
          }
        }
        if (!added) break;
      }
      result.masters = picked.map((m) => ({
        id: m.id,
        category: "masters",
        title: m.name,
        badge: badgeFor[m.kind],
        href: `/masters?list=${m.kind}&task=view:${m.id}`,
      }));
    }
    return c.json(searchResponseSchema.parse(result));
  });
  return app;
}
