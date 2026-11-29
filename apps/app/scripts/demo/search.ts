import { Hono } from "hono";
import {
  canWork,
  colorDisplayName,
  colorSpellings,
  formatOrderNumber,
  qualityQueryWords,
  qualitySpellings,
  searchQuerySchema,
  searchResponseSchema,
  SHADE_SYSTEM_LABELS,
  TARE_TYPE_LABELS,
  TUBE_MATERIAL_LABELS,
  type ChallanRecord,
  type MasterRecord,
  type SearchResponse,
} from "@kataria-syntex/shared";
import type { createDemoRecords } from "./content/records.ts";
import type { demoOrdersApi } from "./orders.ts";
import type { demoJobWorkApi } from "./job-work.ts";
import type { demoOperationRegisters } from "./operation-registers.ts";

const CHALLAN_TYPE_LABELS: Record<ChallanRecord["challanType"], string> = {
  delivery: "Delivery",
  job_send: "Job send",
  return: "Return",
  custom: "Custom",
};

export function demoSearchApi({
  data,
  orders,
  jobWork,
  operations,
}: {
  data: ReturnType<typeof createDemoRecords>;
  orders: ReturnType<typeof demoOrdersApi>;
  jobWork: ReturnType<typeof demoJobWorkApi>;
  operations: ReturnType<typeof demoOperationRegisters>;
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
      sends: [],
      arrivals: [],
      packing: [],
      challans: [],
      color_recipes: [],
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
              e.doNo,
              e.challanNo,
              e.invoiceNo,
              e.lotNo,
              e.supplierName,
              e.ownerName,
              e.denier,
              e.notes,
              e.entryKind === "opening_stock" ? "opening stock" : null,
              e.creditNoteWithStock ? "credit note" : null,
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
          title:
            e.entryKind === "opening_stock"
              ? e.lotNo
                ? `Opening stock · ${e.lotNo}`
                : "Opening stock"
              : e.lotNo || e.doNo || e.challanNo || e.invoiceNo || e.ownerName,
          subtitle: `${e.date} · ${e.netKg === null ? "Weight unknown" : `${e.netKg} kg`}${e.creditNoteWithStock ? " · Credit note" : ""}`,
          href: `/raw-material?task=stock.${e.id}`,
        }));
    const jobAllowed =
      canWork(data.user, "stock.view") ||
      canWork(data.user, "job_work.manage") ||
      canWork(data.user, "job_work.settle");
    if (company && jobAllowed) {
      const sends = jobWork.listSends(company);
      if (allowed("sends"))
        result.sends = sends
          .filter(
            (s) =>
              numberMatch(s.number) ||
              match(
                s.workerName,
                s.lotNo,
                s.ownerName,
                s.remarks,
                ...s.rows.flatMap((row) => [
                  row.colorName,
                  row.deliveryPartyName,
                  row.brokerName,
                ]),
              ),
          )
          .sort(
            (a, b) =>
              b.date.localeCompare(a.date) ||
              b.createdAt.localeCompare(a.createdAt),
          )
          .slice(0, 6)
          .map((s) => ({
            id: s.id,
            category: "sends",
            title: `${s.number} · ${s.workerName}`,
            subtitle: [s.lotNo, s.date, `${s.netKg} kg`]
              .filter(Boolean)
              .join(" · "),
            badge: "Sent",
            href: `/job-work?task=detail:${s.id}`,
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
              a.workerInvoiceNo,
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
            href: `/job-work/received?task=detail:${r.arrival.id}`,
          }));
    }
    if (
      company &&
      allowed("packing") &&
      (canWork(data.user, "stock.view") || canWork(data.user, "packing.manage"))
    ) {
      result.packing = operations
        .listActiveRecords("packing", company)
        .filter(
          (r) =>
            match(
              r.lotNo,
              r.colorLabel,
              r.denier,
              r.customerName,
              r.financialYear,
              r.remarks,
            ) ||
            r.boxes.some(
              (box) =>
                numberMatch(box.boxNo) || match(box.boxNo, box.rejectNote),
            ),
        )
        .sort(
          (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
        )
        .slice(0, 6)
        .map((r) => {
          const boxes = r.boxes.map((box) => box.boxNo).filter(Boolean);
          const boxSummary =
            boxes.length > 1
              ? `${boxes[0]}–${boxes[boxes.length - 1]}`
              : (boxes[0] ?? "");
          return {
            id: r.id,
            category: "packing",
            title: r.lotNo || boxSummary || "Packing entry",
            subtitle:
              [
                r.lotNo && boxSummary ? boxSummary : null,
                r.denier || r.colorLabel || null,
                r.date,
              ]
                .filter(Boolean)
                .join(" · ") || undefined,
            badge:
              r.rejectBoxes > 0
                ? `${r.rejectBoxes} ${r.rejectBoxes === 1 ? "reject" : "rejects"}`
                : `${r.totalBoxes} ${r.totalBoxes === 1 ? "box" : "boxes"}`,
            href: `/packing?task=view:${r.id}`,
          };
        });
    }
    if (
      company &&
      allowed("challans") &&
      (canWork(data.user, "stock.view") ||
        canWork(data.user, "challans.manage"))
    ) {
      result.challans = operations
        .listActiveRecords("challan", company)
        .filter(
          (r) =>
            numberMatch(r.challanNo) ||
            numberMatch(r.seriesCode) ||
            match(
              r.challanNo,
              r.seriesCode,
              r.financialYear,
              r.partyName,
              r.deliveryLocationLabel,
              r.consigneeName,
              r.consigneeAddress,
              r.through,
              r.ppRrMrNo,
              r.lrNo,
              r.broker,
              r.buyersOrderNo,
              r.invoiceNo,
              r.customHeading,
              r.vehicleNo,
              r.driver,
              r.ewayBillNo,
              r.hsnCode,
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
          badge:
            r.challanType === "custom"
              ? r.customHeading || CHALLAN_TYPE_LABELS.custom
              : CHALLAN_TYPE_LABELS[r.challanType],
          href: `/challans?task=view:${r.id}`,
        }));
    }
    const masterAccess =
      canWork(data.user, "stock.view") || canWork(data.user, "masters.manage");
    if (allowed("color_recipes") && masterAccess) {
      const partyNames = new Map(data.parties.map((p) => [p.id, p.name]));
      const hits: SearchResponse["color_recipes"] = [];
      const colors = data.masters
        .filter((m) => m.kind === "color" && m.recipes.length > 0)
        .sort(
          (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
        );
      for (const color of colors) {
        if (color.kind !== "color") continue;
        const partyName = color.partyId
          ? partyNames.get(color.partyId)
          : undefined;
        const shadeMatches = match(
          color.name,
          color.code,
          `${color.code} ${color.name}`,
          `${color.name} ${color.code}`,
          partyName,
        );
        for (const recipe of color.recipes) {
          const recipeMatches =
            match(
              recipe.yarnName,
              recipe.yarnType,
              recipe.labDipRef,
              recipe.steps,
            ) || recipe.items.some((item) => match(item.name));
          if (!shadeMatches && !recipeMatches) continue;
          hits.push({
            id: recipe.id,
            category: "color_recipes",
            title: `${color.name} · ${recipe.yarnName}`,
            subtitle:
              [color.code || null, recipe.yarnType || null, partyName]
                .filter(Boolean)
                .join(" · ") || undefined,
            badge: `${recipe.items.length} ${recipe.items.length === 1 ? "ingredient" : "ingredients"}`,
            href: `/color-recipes?task=color:${color.id}:${recipe.id}`,
          });
          if (hits.length >= 8) break;
        }
        if (hits.length >= 8) break;
      }
      result.color_recipes = hits;
    }
    if (allowed("masters") && masterAccess) {
      const badgeFor = {
        company: "Company",
        party: "Party",
        color: "Color",
        quality: "Denier",
        tare_item: "Tare",
      } as const;
      const queryWords = query.trim().split(/\s+/).filter(Boolean);
      const masterMatches = (master: MasterRecord) => {
        if (!queryWords.length) return false;
        const fields = (() => {
          switch (master.kind) {
            case "company":
              return [master.name, master.gstin, master.pan, master.mobile];
            case "party":
              return [
                master.name,
                master.shortCode,
                master.city,
                master.state,
                master.bookingStation,
                master.mobile,
                ...master.tags,
              ];
            case "color":
              // Exclude recipes here so category=masters stays distinct from color_recipes.
              return [
                master.name,
                master.code,
                SHADE_SYSTEM_LABELS[master.shadeSystem],
                ...colorSpellings(master),
              ];
            case "quality":
              return [
                master.name,
                master.qualityName,
                master.hsnCode,
                master.tubeColor,
                ...master.aliases,
                ...qualitySpellings(master.name),
                ...master.aliases.flatMap(qualitySpellings),
              ];
            case "tare_item":
              return [
                master.name,
                master.type,
                TARE_TYPE_LABELS[master.type],
                master.material ? TUBE_MATERIAL_LABELS[master.material] : "",
              ];
          }
        })()
          .filter(Boolean)
          .map((value) => value.toLowerCase());
        return queryWords.every((word) => {
          const candidates =
            master.kind === "quality" ? qualityQueryWords(word) : [word];
          return candidates.some((candidate) =>
            fields.some((field) => field.includes(candidate)),
          );
        });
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
        title: m.kind === "color" ? colorDisplayName(m) : m.name,
        badge: badgeFor[m.kind],
        href: `/masters?list=${m.kind}&task=form:${m.id}`,
      }));
    }
    return c.json(searchResponseSchema.parse(result));
  });
  return app;
}
