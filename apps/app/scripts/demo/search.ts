import { Hono } from "hono";
import {
  canWork,
  formatOrderNumber,
  searchQuerySchema,
  searchResponseSchema,
  type SearchResponse,
} from "@kataria-syntex/shared";
import type { createDemoRecords } from "./content/records.ts";
import type { demoOrdersApi } from "./orders.ts";
import type { demoJobWorkApi } from "./job-work.ts";

export function demoSearchApi({
  data,
  orders,
  jobWork,
}: {
  data: ReturnType<typeof createDemoRecords>;
  orders: ReturnType<typeof demoOrdersApi>;
  jobWork: ReturnType<typeof demoJobWorkApi>;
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
    const orderNumberMatch = (num: number) =>
      (orderNumberQuery !== null && String(num) === orderNumberQuery) ||
      formatOrderNumber(num).toLowerCase().includes(query);
    const numberMatch = (value: string) =>
      compactQuery.length > 0 &&
      value.toLowerCase().replace(/[\s-]/g, "").includes(compactQuery);
    const allowed = (name: keyof SearchResponse) =>
      !category || category === name;
    const result: SearchResponse = {
      orders: [],
      receipts: [],
      challans: [],
      arrivals: [],
      masters: [],
    };
    if (
      company &&
      allowed("orders") &&
      (canWork(data.user, "orders.view") || canWork(data.user, "orders.manage"))
    )
      result.orders = orders
        .listActiveOrders(company)
        .filter(
          (o) =>
            orderNumberMatch(o.number) ||
            match(
              o.partyName,
              o.partyReference,
              o.notes,
              ...o.lines.flatMap((line) => [line.denier, line.colorName]),
            ),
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
          title: `${formatOrderNumber(o.number)} · ${o.partyName}`,
          subtitle: [
            o.date,
            ...o.lines.map((line) =>
              [line.denier, line.colorName].filter(Boolean).join(" "),
            ),
          ].join(" · "),
          badge: o.status,
          href: `/orders?task=detail:${o.id}`,
        }));
    if (
      company &&
      allowed("receipts") &&
      (canWork(data.user, "stock.view") ||
        canWork(data.user, "receipts.manage"))
    )
      result.receipts = data.entries
        .filter(
          (e) =>
            !e.deletedAt &&
            e.companyId === company &&
            match(
              e.challanNo,
              e.lotNo,
              e.supplierName,
              e.ownerName,
              e.denier,
              e.notes,
            ),
        )
        .sort(
          (a, b) =>
            b.date.localeCompare(a.date) ||
            b.createdAt.localeCompare(a.createdAt),
        )
        .slice(0, 6)
        .map((e) => ({
          id: e.id,
          category: "receipts",
          title: e.lotNo || e.challanNo || e.ownerName,
          subtitle: `${e.date} · ${e.netKg === null ? "Weight unknown" : `${e.netKg} kg`}`,
          href: `/raw-material?task=stock.${e.id}`,
        }));
    const jobAllowed =
      canWork(data.user, "stock.view") ||
      canWork(data.user, "job_work.manage") ||
      canWork(data.user, "job_work.settle");
    if (company && jobAllowed) {
      const sends = jobWork.listSends(company);
      if (allowed("challans"))
        result.challans = sends
          .filter(
            (s) =>
              numberMatch(s.number) ||
              match(s.workerName, s.lotNo, s.ownerName, s.remarks),
          )
          .sort(
            (a, b) =>
              b.date.localeCompare(a.date) ||
              b.createdAt.localeCompare(a.createdAt),
          )
          .slice(0, 6)
          .map((s) => ({
            id: s.id,
            category: "challans",
            title: `${s.number} · ${s.workerName}`,
            subtitle: [s.lotNo, s.date, `${s.netKg} kg`]
              .filter(Boolean)
              .join(" · "),
            badge: "Sent",
            href: `/send-to-job-worker?task=detail:${s.id}`,
          }));
      if (allowed("arrivals"))
        result.arrivals = jobWork
          .listArrivals(company)
          .filter((r) => {
            const a = r.arrival;
            const worker = data.parties.find((p) => p.id === a.workerId)?.name;
            return match(
              worker,
              a.challanNo,
              a.notes,
              ...a.outputs.flatMap((o) => [o.lotNo, o.denier]),
              ...r.sources.map(
                (source) => sends.find((s) => s.id === source.sendId)?.number,
              ),
            );
          })
          .sort(
            (a, b) =>
              b.arrival.date.localeCompare(a.arrival.date) ||
              b.createdAt.localeCompare(a.createdAt),
          )
          .slice(0, 6)
          .map((r) => ({
            id: r.arrival.id,
            category: "arrivals",
            title: `${r.arrival.challanNo || "Arrival"} · ${data.parties.find((p) => p.id === r.arrival.workerId)?.name ?? "Worker"}`,
            subtitle: r.arrival.date,
            badge: r.matchingStatus.replaceAll("_", " "),
            href: `/receive-from-job-worker?task=detail:${r.arrival.id}`,
          }));
    }
    if (
      allowed("masters") &&
      (canWork(data.user, "stock.view") || canWork(data.user, "masters.manage"))
    ) {
      const badgeFor = {
        company: "Company",
        party: "Party",
        color: "Color",
        quality: "Denier",
        tare_item: "Tare",
      } as const;
      const matched = data.masters
        .filter((m) => match(m.name, m.kind === "color" ? m.code : undefined))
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
        href: `/masters?list=${m.kind}&task=form:${m.id}`,
      }));
    }
    return c.json(searchResponseSchema.parse(result));
  });
  return app;
}
