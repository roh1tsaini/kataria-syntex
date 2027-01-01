import { Hono } from "hono";
import { canView } from "@kataria-syntex/shared/access";
import {
  searchQuerySchema,
  searchResponseSchema,
  type SearchResponse,
} from "@kataria-syntex/shared";
import { fmtDay } from "@kataria-syntex/shared/format";
import { registerWords } from "../../src/server/lib/register-read.ts";
import { masterMatches } from "./masters.ts";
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
  flow: ReturnType<typeof createDevJobWorkFlow>;
}) {
  const app = new Hono();
  app.get("/", (c) => {
    const parsed = searchQuerySchema.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const { company, q, category } = parsed.data;
    const words = registerWords(q);
    /** Every word is somewhere in these fields. */
    const match = (...values: (string | null | undefined)[]) =>
      words.every((word) =>
        values.some((value) => value?.toLowerCase().includes(word)),
      );
    const compact = q.toLowerCase().replace(/[\s-]/g, "");
    const orderNumber = /^(?:ord)?(\d+)$/.exec(compact)?.[1];
    const numberMatch = (...values: string[]) =>
      compact.length > 0 &&
      values.some((value) =>
        value.toLowerCase().replace(/[\s-]/g, "").includes(compact),
      );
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
            String(o.number) === orderNumber ||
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
            fmtDay(o.date),
          ]
            .filter(Boolean)
            .join(" · "),
          badge: `${o.status[0].toUpperCase()}${o.status.slice(1)}`,
          href: `/orders?task=detail:${o.id}`,
        }));
    if (company && allowed("challans")) {
      result.challans = operations
        .listActiveRecords(company)
        .filter(
          (r) =>
            numberMatch(r.challanNo, ...r.rows.map((row) => row.boxNo)) ||
            match(
              r.challanNo,
              r.financialYear,
              r.partyName,
              r.deliveryLocationLabel,
              r.typeName,
              r.remarks,
              ...r.rows.flatMap((row) => [
                row.boxNo,
                row.lotNo,
                row.denier,
                row.colorLabel,
              ]),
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
            [r.partyName, fmtDay(r.date)].filter(Boolean).join(" · ") ||
            undefined,
          badge: r.typeName,
          href: `/challans?task=view:${r.id}`,
        }));
    }
    if (company && allowed("job_work")) {
      result.job_work = flow.searchHits(company, q);
    }
    if (allowed("masters")) {
      const badgeFor = {
        company: "Company",
        party: "Party",
        color: "Color",
        quality: "Denier",
        tare_item: "Tare",
      } as const;
      const matched = data.masters
        .filter((master) => masterMatches(master, words, q))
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
