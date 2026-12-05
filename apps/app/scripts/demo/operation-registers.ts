import { Hono } from "hono";
import { z } from "zod";
import {
  CHALLAN_SERIES,
  CHALLAN_SERIES_LABELS,
  challanRegisterCriteriaSchema,
  challanSaveSchema,
  challanSeriesSchema,
  challanSeriesSettingsSaveSchema,
  colorRecipeDeleteSchema,
  colorRecipeSaveSchema,
  financialYearKey,
  financialYearLabel,
  fmtDay,
  fmtKg,
  operationCursorSchema,
  operationDeleteSchema,
  packingBoxWeights,
  packingRegisterCriteriaSchema,
  packingSaveSchema,
  roundKg3,
  sharedChallanUrl,
  stockOperationReferenceSchema,
  type ChallanRecord,
  type ChallanSeriesSetting,
  type ChallanType,
  type HistoryKind,
  type MasterInput,
  type MasterRecord,
  type OperationKind,
  type OperationRecords,
  type PackingRecord,
  type RecycleItem,
  type RemovedRecipe,
  type StockChoice,
} from "@kataria-syntex/shared";
import {
  REGISTER_BATCH,
  readScopedCursor,
  registerScope,
  registerWords,
} from "../../src/server/lib/register-read.ts";
import {
  buildChallanRecord,
  buildPackingRecord,
  mergeRecipe,
  RegisterError,
  restoreOperationSnapshot,
  stockAllocation,
  stockNeeds,
} from "../../src/server/modules/operation-register-rules.ts";
import type { createDemoRecords } from "./content/records.ts";
import type { demoJobWorkApi } from "./job-work.ts";

const historyCutoff = () =>
  new Date(Date.now() - 30 * 86_400_000).toISOString();

type Entry = PackingRecord | ChallanRecord;
type DemoStock = StockChoice & {
  company: string;
  owner: string;
  ownerType: string;
  kg: number | null;
  allocatedKg: number;
  quantityReviewRequired: number;
  allMaterialMoved: number;
  isReject: boolean;
};
type Version = {
  version: number;
  kind: HistoryKind;
  at: string;
  byName: string;
  before: Entry | null;
  data: Entry;
};

const collator = new Intl.Collator("en-IN", {
  numeric: true,
  sensitivity: "base",
});

function compareField(
  a: string | number | null,
  b: string | number | null,
  direction: "asc" | "desc",
) {
  if (a === null || a === "") return b === null || b === "" ? 0 : 1;
  if (b === null || b === "") return -1;
  const result =
    typeof a === "number" && typeof b === "number"
      ? a - b
      : collator.compare(String(a), String(b));
  return direction === "asc" ? result : -result;
}

export function demoOperationRegisters(
  data: ReturnType<typeof createDemoRecords>,
  jobWork: ReturnType<typeof demoJobWorkApi>,
  saveMaster: (input: MasterInput, id?: string) => MasterRecord,
) {
  const app = new Hono();
  const records = new Map<
    string,
    {
      kind: OperationKind;
      record: Entry;
      deletedAt: string | null;
      versions: Version[];
    }
  >();
  const packed = new Map<string, DemoStock>();
  const recipes = new Map<string, RemovedRecipe & { deletedAt: string }>();
  const requests = new Map<
    string,
    {
      hash: string;
      scope: string;
      createdAt: string;
      result: Promise<{ id: string }>;
    }
  >();
  const numbers = new Map<string, number>();
  const seriesSettings = new Map<string, boolean>();
  const shareLinks = new Map<string, string>();
  let boxSequence = 1;
  let nextWrite = Promise.resolve();

  const todayIso = () =>
    new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

  const newShareCode = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary)
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
  };

  function isSeriesReset(company: string, series: string): boolean {
    return seriesSettings.get(`${company}:${series}`) ?? false;
  }

  function nextDemoNumber(company: string, series: string, date = todayIso()) {
    const reset = isSeriesReset(company, series);
    const globalKey = `${company}:${series}`;
    const yearKey = `${globalKey}:${financialYearKey(date)}`;
    const key = reset ? yearKey : globalKey;
    const keys = [globalKey, yearKey];
    const existingSeq = numbers.get(key);
    if (existingSeq !== undefined) return { keys, sequence: existingSeq };
    if (!reset) return { keys, sequence: 1 };
    const year = financialYearLabel(date);
    const prefix = `${series}-`;
    let maxSeq = 0;
    for (const entry of records.values()) {
      if (entry.kind !== "challan" || entry.record.companyId !== company) {
        continue;
      }
      const challanRecord = entry.record as ChallanRecord;
      if (
        challanRecord.seriesCode !== series ||
        (challanRecord.financialYear ||
          financialYearLabel(challanRecord.date)) !== year ||
        !challanRecord.challanNo.startsWith(prefix)
      ) {
        continue;
      }
      const n = Number(challanRecord.challanNo.slice(prefix.length));
      if (Number.isSafeInteger(n) && n > maxSeq) maxSeq = n;
    }
    return { keys, sequence: maxSeq + 1 };
  }

  function listDemoSeriesSettings(
    company: string,
    date = todayIso(),
  ): ChallanSeriesSetting[] {
    const meta = new Map<string, { challanType: ChallanType; label: string }>([
      [
        CHALLAN_SERIES.delivery,
        { challanType: "delivery", label: CHALLAN_SERIES_LABELS.delivery },
      ],
      [
        CHALLAN_SERIES.job_send,
        { challanType: "job_send", label: CHALLAN_SERIES_LABELS.job_send },
      ],
      [
        CHALLAN_SERIES.return,
        { challanType: "return", label: CHALLAN_SERIES_LABELS.return },
      ],
      [
        CHALLAN_SERIES.custom,
        { challanType: "custom", label: CHALLAN_SERIES_LABELS.custom },
      ],
    ]);
    for (const entry of records.values()) {
      if (
        entry.kind === "challan" &&
        !entry.deletedAt &&
        entry.record.companyId === company
      ) {
        const cRecord = entry.record as ChallanRecord;
        if (!meta.has(cRecord.seriesCode)) {
          meta.set(cRecord.seriesCode, {
            challanType: cRecord.challanType,
            label: cRecord.customHeading || cRecord.seriesCode,
          });
        }
      }
    }
    const prefix = `${company}:`;
    for (const key of seriesSettings.keys()) {
      if (!key.startsWith(prefix)) continue;
      const series = key.slice(prefix.length);
      if (!meta.has(series) && challanSeriesSchema.safeParse(series).success) {
        meta.set(series, { challanType: "custom", label: series });
      }
    }
    const financialYear = financialYearLabel(date);
    return [...meta.entries()].map(([series, info]) => {
      const resetOnFinancialYear = isSeriesReset(company, series);
      const { sequence } = nextDemoNumber(company, series, date);
      return {
        series,
        challanType: info.challanType,
        label: info.label,
        resetOnFinancialYear,
        financialYear,
        nextNumber: `${series}-${sequence}`,
      };
    });
  }

  function findDemoParty(id: string) {
    const party = data.parties.find((p) => p.id === id);
    const master = data.masters.find(
      (item) => item.kind === "party" && item.id === id,
    );
    return {
      party,
      master: master?.kind === "party" ? master : null,
    };
  }

  function resolveDemoPackingRefs(
    fields: PackingRecord | z.infer<typeof packingSaveSchema>["fields"],
  ) {
    validateColors([fields.colorId]);
    let customerName = "";
    if (fields.customerId) {
      const { party } = findDemoParty(fields.customerId);
      if (!party) throw new RegisterError("invalid_request", 400);
      customerName = party.name;
    }
    return { customerName };
  }

  function resolveDemoChallanRefs(
    fields: ChallanRecord | z.infer<typeof challanSaveSchema>["fields"],
  ) {
    const { party, master } = findDemoParty(fields.partyId);
    const location =
      fields.deliveryLocationId && master
        ? master.locations.find((loc) => loc.id === fields.deliveryLocationId)
        : null;
    if (!party || (fields.deliveryLocationId && !location)) {
      throw new RegisterError("invalid_request", 400);
    }

    let consigneeName = fields.consigneeName;
    let consigneeAddress = fields.consigneeAddress;
    if (fields.consigneePartyId) {
      const consignee = findDemoParty(fields.consigneePartyId);
      if (!consignee.party) throw new RegisterError("invalid_request", 400);
      consigneeName = consignee.party.name;
      if (!consigneeAddress.trim()) {
        const defaultLoc =
          consignee.master?.locations.find((loc) => loc.isDefault) ??
          consignee.master?.locations[0];
        consigneeAddress =
          defaultLoc?.address || consignee.master?.address || "";
      }
    }

    let through = fields.through;
    if (fields.throughPartyId) {
      const transporter = findDemoParty(fields.throughPartyId);
      if (!transporter.party) throw new RegisterError("invalid_request", 400);
      through = transporter.party.name;
    }

    let broker = fields.broker;
    if (fields.brokerId) {
      const brokerEntry = findDemoParty(fields.brokerId);
      if (!brokerEntry.party) throw new RegisterError("invalid_request", 400);
      broker = brokerEntry.party.name;
    }

    validateColors(fields.rows.map((r) => r.colorId));
    return {
      partyName: party.name,
      deliveryLocationLabel: location?.name ?? "",
      consigneeName,
      consigneeAddress,
      through,
      broker,
    };
  }

  app.onError((error, c) => {
    if (error instanceof RegisterError) {
      return c.json({ error: error.code }, error.status);
    }
    throw error;
  });

  async function saveOnce(
    headers: Headers,
    scope: string,
    input: unknown,
    work: () => Promise<{ id: string }>,
  ) {
    const parsed = stockOperationReferenceSchema.safeParse({
      id: headers.get("x-operation-id"),
      createdAt: headers.get("x-operation-created-at"),
    });
    if (!parsed.success) throw new RegisterError("invalid_request", 400);
    const ref = parsed.data;
    const time = Date.parse(ref.createdAt);
    const now = Date.now();
    if (time < now - 86_400_000 || time > now + 60_000) {
      throw new RegisterError("operation_expired");
    }
    const hash = JSON.stringify([scope, ref.createdAt, input]);
    const old = requests.get(ref.id);
    if (old) {
      if (old.hash !== hash) throw new RegisterError("operation_conflict");
      return old.result;
    }
    const result = nextWrite.then(work);
    nextWrite = result.then(
      () => undefined,
      () => undefined,
    );
    requests.set(ref.id, { hash, scope, createdAt: ref.createdAt, result });
    try {
      return await result;
    } catch (error) {
      requests.delete(ref.id);
      throw error;
    }
  }

  async function saveStatus(
    scope: string,
    id: string,
    createdAt: string | undefined,
  ) {
    const ref = stockOperationReferenceSchema.safeParse({ id, createdAt });
    if (!ref.success) throw new RegisterError("invalid_request", 400);
    const entry = requests.get(id);
    if (!entry) {
      return {
        status:
          Date.now() - Date.parse(ref.data.createdAt) > 86_400_000
            ? "not_saved"
            : "unknown",
      };
    }
    if (entry.scope !== scope || entry.createdAt !== createdAt)
      return { status: "unknown" };
    try {
      return { status: "committed", result: await entry.result };
    } catch {
      return { status: "unknown" };
    }
  }

  function stock(company: string): DemoStock[] {
    return [
      ...data.entries
        .filter((row) => row.companyId === company && !row.deletedAt)
        .map((row) => {
          const current = jobWork.stockSummary(row.id);
          const effectiveKg =
            current.requiresCheck || current.availableKg === null
              ? null
              : roundKg3(current.allocatedKg + current.availableKg);
          return {
            id: row.id,
            lotNo: row.lotNo,
            denier: row.denier,
            colorId: null,
            box: null,
            company,
            owner: row.ownerId,
            ownerType: row.ownerType,
            kg: effectiveKg,
            allocatedKg: current.allocatedKg,
            availableKg: current.availableKg ?? 0,
            quantityReviewRequired: Number(current.requiresCheck),
            allMaterialMoved: Number(current.allMaterialMoved),
            isReject: false,
          };
        }),
      ...[...packed.values()].filter((row) => row.company === company),
    ];
  }

  function lockedBoxesFor(record: PackingRecord): Set<string> {
    const locked = new Set<string>();
    for (const box of record.boxes) {
      if (
        (packed.get(box.batchId)?.allocatedKg ?? 0) !== 0 ||
        jobWork.hasIssuedSend(box.batchId)
      ) {
        locked.add(box.batchId);
      }
    }
    return locked;
  }

  function validateColors(ids: readonly (string | null)[]) {
    for (const colorId of ids) {
      if (!colorId) continue;
      if (!data.masters.some((m) => m.kind === "color" && m.id === colorId)) {
        throw new RegisterError("invalid_request", 400);
      }
    }
  }

  function applyStock(before: Entry | null, after: Entry | null) {
    const active = after ?? before;
    if (!active) return;
    const company = active.companyId;
    const rows = new Map(stock(company).map((row) => [row.id, row]));
    const oldNeeds = stockNeeds(before);
    const nextNeeds = stockNeeds(after);
    const oldBoxes = before && "boxes" in before ? before.boxes : [];
    const nextPacking = after && "boxes" in after ? after : null;
    const lockedIds =
      before && "boxes" in before ? lockedBoxesFor(before) : new Set<string>();

    if (lockedIds.size > 0) {
      if (!nextPacking || !before || !("boxes" in before)) {
        throw new RegisterError("operation_stock_in_use");
      }
      if (
        nextPacking.sourceBatchId !== before.sourceBatchId ||
        nextPacking.lotNo !== before.lotNo ||
        nextPacking.colorId !== before.colorId ||
        nextPacking.denier !== before.denier
      ) {
        throw new RegisterError("operation_stock_in_use");
      }
      const nextByKey = new Map(nextPacking.boxes.map((b) => [b.key, b]));
      for (const oldBox of oldBoxes) {
        if (!lockedIds.has(oldBox.batchId)) continue;
        const nextBox = nextByKey.get(oldBox.key);
        if (
          !nextBox ||
          nextBox.batchId !== oldBox.batchId ||
          nextBox.boxNo !== oldBox.boxNo ||
          nextBox.isReject !== oldBox.isReject
        ) {
          throw new RegisterError("operation_stock_in_use");
        }
        const ow = packingBoxWeights(oldBox, before.tubeGrams, before.boxGrams);
        const nw = packingBoxWeights(
          nextBox,
          nextPacking.tubeGrams,
          nextPacking.boxGrams,
        );
        if (
          ow.grossKg !== nw.grossKg ||
          ow.lessKg !== nw.lessKg ||
          ow.netKg !== nw.netKg ||
          ow.cones !== nw.cones
        ) {
          throw new RegisterError("operation_stock_in_use");
        }
      }
    }

    const changes = [...new Set([...oldNeeds.keys(), ...nextNeeds.keys()])].map(
      (id) => {
        const row = rows.get(id);
        if (
          !row ||
          row.isReject ||
          ("boxes" in active
            ? row.box
            : row.owner !== company || row.ownerType !== "company")
        ) {
          throw new RegisterError("operation_stock_unavailable");
        }
        return {
          row,
          next: stockAllocation(
            row,
            oldNeeds.get(id) ?? 0,
            nextNeeds.get(id) ?? 0,
          ),
        };
      },
    );

    if (after && "rows" in after && after.challanType === "delivery") {
      const seenPacked = new Set<string>();
      for (const item of after.rows) {
        const row = rows.get(item.sourceBatchId ?? "");
        if (
          !row ||
          item.lotNo !== (row.lotNo ?? "") ||
          item.denier !== (row.denier ?? "") ||
          item.colorId !== row.colorId ||
          (!row.box && item.boxNo !== "") ||
          (row.box &&
            (seenPacked.has(row.id) ||
              item.boxNo !== row.box.boxNo ||
              Number(item.grossKg) !== row.box.grossKg ||
              Number(item.lessKg) !== row.box.lessKg ||
              Number(item.cones) !== row.box.cones))
        ) {
          throw new RegisterError("operation_stock_changed");
        }
        if (row.box) seenPacked.add(row.id);
      }
    }

    for (const { row, next } of changes) {
      if (row.allocatedKg === next) continue;
      if (row.box) {
        packed.set(row.id, {
          ...row,
          allocatedKg: next,
          availableKg: roundKg3((row.kg ?? 0) - next),
        });
      } else {
        jobWork.setOperationAllocation(row.id, next);
      }
    }

    const keptIds = new Set(nextPacking?.boxes.map((b) => b.batchId) ?? []);
    for (const box of oldBoxes) {
      if (!keptIds.has(box.batchId) && !lockedIds.has(box.batchId)) {
        packed.delete(box.batchId);
      }
    }

    if (nextPacking) {
      const source = rows.get(nextPacking.sourceBatchId);
      if (!source) throw new RegisterError("operation_stock_unavailable");
      for (const box of nextPacking.boxes) {
        if (lockedIds.has(box.batchId)) continue;
        const weights = packingBoxWeights(
          box,
          nextPacking.tubeGrams,
          nextPacking.boxGrams,
        );
        packed.set(box.batchId, {
          id: box.batchId,
          company,
          owner: source.owner,
          ownerType: source.ownerType,
          kg: weights.netKg,
          availableKg: weights.netKg,
          allocatedKg: 0,
          allMaterialMoved: 0,
          quantityReviewRequired: 0,
          isReject: box.isReject,
          lotNo: nextPacking.lotNo || null,
          denier: nextPacking.denier || null,
          colorId: nextPacking.colorId,
          box: {
            boxNo: box.boxNo,
            grossKg: weights.grossKg,
            lessKg: weights.lessKg,
            cones: weights.cones,
          },
        });
      }
    }
  }

  function change(
    kind: OperationKind,
    record: Entry,
    previous: Entry | null,
    action: HistoryKind,
    deletedAt: string | null,
  ) {
    const history = records.get(record.id)?.versions ?? [];
    records.set(record.id, {
      kind,
      record,
      deletedAt,
      versions: [
        {
          kind: action,
          version: record.revision,
          byName: data.user.name,
          at: record.updatedAt,
          before: previous,
          data: record,
        },
        ...history,
      ],
    });
  }

  for (const [kind, path] of [
    ["packing", "/packing"],
    ["challan", "/challans"],
  ] as const) {
    app.get(`${path}/operations/:id`, async (c) =>
      c.json(
        await saveStatus(kind, c.req.param("id"), c.req.query("createdAt")),
      ),
    );
    app.get(path, async (c) => {
      const criteriaSchema =
        kind === "packing"
          ? packingRegisterCriteriaSchema
          : challanRegisterCriteriaSchema;
      const parsed = criteriaSchema.safeParse(c.req.query());
      if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
      const criteria = parsed.data;
      const scope = await registerScope(
        {
          userId: data.user.id,
          permissionVersion: data.user.permissionVersion,
        },
        `operation:${kind}`,
        criteria,
      );
      const cursor = readScopedCursor(
        c.req.query("cursor"),
        scope,
        operationCursorSchema,
      );
      if (cursor === null) return c.json({ error: "invalid_request" }, 400);

      const all = [...records.values()]
        .filter(
          (row) =>
            row.kind === kind &&
            !row.deletedAt &&
            row.record.companyId === criteria.company,
        )
        .map((row) => row.record);

      const words = registerWords(criteria.q);
      const matching = all
        .filter((entry) => {
          if (criteria.first && entry.date < criteria.first) return false;
          if (criteria.last && entry.date > criteria.last) return false;
          if (kind === "packing") {
            const p = entry as PackingRecord;
            const pc = criteria as z.infer<
              typeof packingRegisterCriteriaSchema
            >;
            if (pc.rejectOnly && p.rejectBoxes <= 0) return false;
            if (words.length) {
              const haystack = [
                p.date,
                p.lotNo,
                p.colorLabel,
                p.denier,
                p.customerName,
                p.financialYear,
                p.remarks,
                ...p.boxes.map((b) => b.boxNo),
              ]
                .join(" ")
                .toLowerCase();
              if (!words.every((w) => haystack.includes(w))) return false;
            }
            return true;
          }
          const ch = entry as ChallanRecord;
          const cc = criteria as z.infer<typeof challanRegisterCriteriaSchema>;
          if (cc.challanType && ch.challanType !== cc.challanType) return false;
          if (words.length) {
            const haystack = [
              ch.date,
              ch.challanNo,
              ch.financialYear,
              ch.partyName,
              ch.deliveryLocationLabel,
              ch.consigneeName,
              ch.consigneeAddress,
              ch.through,
              ch.ppRrMrNo,
              ch.lrNo,
              ch.broker,
              ch.buyersOrderNo,
              ch.invoiceNo,
              ch.vehicleNo,
              ch.driver,
              ch.ewayBillNo,
              ch.hsnCode,
              ch.customHeading,
              ch.remarks,
              ...ch.rows.flatMap((r) => [
                r.lotNo,
                r.boxNo,
                r.denier,
                r.colorLabel,
              ]),
            ]
              .join(" ")
              .toLowerCase();
            if (!words.every((w) => haystack.includes(w))) return false;
          }
          return true;
        })
        .sort((a, b) => {
          const valOf = (item: Entry) => {
            if (criteria.sort === "netKg") return item.totalNetKg;
            if (criteria.sort === "lotNo" && "lotNo" in item) {
              return item.lotNo.toLowerCase() || null;
            }
            if (criteria.sort === "challanNo" && "challanNo" in item) {
              return item.challanNo.toLowerCase() || null;
            }
            if (criteria.sort === "partyName" && "partyName" in item) {
              return item.partyName.toLowerCase() || null;
            }
            return item.date;
          };
          return (
            compareField(valOf(a), valOf(b), criteria.direction) ||
            b.date.localeCompare(a.date) ||
            b.id.localeCompare(a.id)
          );
        });

      const start = cursor
        ? matching.findIndex((entry) => entry.id === cursor.id) + 1
        : 0;
      const page = matching.slice(start, start + REGISTER_BATCH);
      const last = page.at(-1);
      const sortValue = (item: Entry) => {
        if (criteria.sort === "netKg") return item.totalNetKg;
        if (criteria.sort === "lotNo" && "lotNo" in item) {
          return item.lotNo.toLowerCase() || null;
        }
        if (criteria.sort === "challanNo" && "challanNo" in item) {
          return item.challanNo.toLowerCase() || null;
        }
        if (criteria.sort === "partyName" && "partyName" in item) {
          return item.partyName.toLowerCase() || null;
        }
        return item.date;
      };
      const summary =
        kind === "packing"
          ? {
              total: all.length,
              count: matching.length,
              totalBoxes: matching.reduce(
                (sum, row) => sum + (row as PackingRecord).totalBoxes,
                0,
              ),
              rejectBoxes: matching.reduce(
                (sum, row) => sum + (row as PackingRecord).rejectBoxes,
                0,
              ),
              totalNetKg: roundKg3(
                matching.reduce((sum, row) => sum + row.totalNetKg, 0),
              ),
            }
          : {
              total: all.length,
              count: matching.length,
              totalRows: matching.reduce(
                (sum, row) => sum + (row as ChallanRecord).totalRows,
                0,
              ),
              totalNetKg: roundKg3(
                matching.reduce((sum, row) => sum + row.totalNetKg, 0),
              ),
            };
      return c.json({
        records: page,
        summary,
        next:
          last && start + page.length < matching.length
            ? {
                scope,
                id: last.id,
                date: last.date,
                value: sortValue(last),
              }
            : null,
      });
    });

    app.get(`${path}/stock`, (c) => {
      const company = c.req.query("company") ?? "";
      return c.json({
        stock: stock(company)
          .filter(
            (row) =>
              row.availableKg > 0 &&
              !row.isReject &&
              row.kg !== null &&
              !row.quantityReviewRequired &&
              (kind === "packing"
                ? !row.box
                : row.owner === company && row.ownerType === "company"),
          )
          .map(({ id, lotNo, denier, colorId, availableKg, box }) => ({
            id,
            lotNo,
            denier,
            colorId,
            availableKg,
            box,
          })),
      });
    });

    if (kind === "challan") {
      app.get(`${path}/next-number`, (c) => {
        const company = c.req.query("company");
        const code = challanSeriesSchema.safeParse(c.req.query("series"));
        const dateQuery = z.iso
          .date()
          .optional()
          .safeParse(c.req.query("date"));
        if (!company || !code.success || !dateQuery.success) {
          return c.json({ error: "invalid_request" }, 400);
        }
        const { sequence } = nextDemoNumber(company, code.data, dateQuery.data);
        return c.json({
          number: `${code.data}-${sequence}`,
        });
      });
      app.get(`${path}/series-settings`, (c) => {
        const company = c.req.query("company");
        const dateQuery = z.iso
          .date()
          .optional()
          .safeParse(c.req.query("date"));
        if (!company || !dateQuery.success) {
          return c.json({ error: "invalid_request" }, 400);
        }
        return c.json({
          settings: listDemoSeriesSettings(company, dateQuery.data),
        });
      });
      app.put(`${path}/series-settings`, async (c) => {
        const raw = await c.req.json<unknown>().catch(() => null);
        const parsed = challanSeriesSettingsSaveSchema.safeParse(raw);
        if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
        if (!data.companies.some((co) => co.id === parsed.data.companyId)) {
          return c.json({ error: "not_found" }, 404);
        }
        for (const item of parsed.data.settings) {
          seriesSettings.set(
            `${parsed.data.companyId}:${item.series}`,
            item.resetOnFinancialYear,
          );
        }
        return c.json({
          settings: listDemoSeriesSettings(parsed.data.companyId),
        });
      });
      app.post(`${path}/:id/share-link`, (c) => {
        const row = records.get(c.req.param("id") ?? "");
        if (!row || row.kind !== "challan" || row.deletedAt) {
          return c.json({ error: "not_found" }, 404);
        }
        const code = shareLinks.get(row.record.id) ?? newShareCode();
        shareLinks.set(row.record.id, code);
        return c.json({ url: sharedChallanUrl(code) });
      });
      app.delete(`${path}/:id/share-link`, (c) => {
        const row = records.get(c.req.param("id") ?? "");
        if (!row || row.kind !== "challan" || row.deletedAt) {
          return c.json({ error: "not_found" }, 404);
        }
        shareLinks.delete(row.record.id);
        return c.json({ ok: true as const });
      });
    }

    app.get(`${path}/:id/history`, (c) => {
      const row = records.get(c.req.param("id") ?? "");
      if (
        !row ||
        row.kind !== kind ||
        row.deletedAt ||
        row.record.companyId !== c.req.query("company")
      ) {
        return c.json({ error: "not_found" }, 404);
      }
      return c.json({ versions: row.versions });
    });

    app.post(`${path}/:id/versions/:version/restore`, (c) => {
      const row = records.get(c.req.param("id") ?? "");
      const versionNum = z.coerce
        .number()
        .int()
        .positive()
        .safeParse(c.req.param("version"));
      if (
        !versionNum.success ||
        !row ||
        row.kind !== kind ||
        row.deletedAt ||
        row.record.companyId !== c.req.query("company")
      ) {
        return c.json(
          { error: row ? "invalid_request" : "not_found" },
          row ? 400 : 404,
        );
      }
      const savedVersion = row.versions.find(
        (v) => v.version === versionNum.data && v.at > historyCutoff(),
      );
      if (!savedVersion) return c.json({ error: "not_found" }, 404);
      const now = new Date().toISOString();
      const restoredSnapshot = restoreOperationSnapshot(
        kind,
        row.record,
        JSON.stringify(savedVersion.data),
        versionNum.data,
        now,
      );
      let restored = restoredSnapshot;
      if ("challanNo" in restoredSnapshot) {
        restored = {
          ...restoredSnapshot,
          ...resolveDemoChallanRefs(restoredSnapshot),
        };
      } else {
        restored = {
          ...restoredSnapshot,
          ...resolveDemoPackingRefs(restoredSnapshot),
        };
      }
      applyStock(row.record, restored);
      change(kind, restored, row.record, "restore", null);
      return c.json({ id: restored.id });
    });

    app.get(`${path}/:id`, (c) => {
      const row = records.get(c.req.param("id") ?? "");
      if (
        !row ||
        row.kind !== kind ||
        row.deletedAt ||
        row.record.companyId !== c.req.query("company")
      ) {
        return c.json({ error: "not_found" }, 404);
      }
      return c.json({
        record: row.record,
        ...(kind === "packing"
          ? { lockedBoxIds: [...lockedBoxesFor(row.record as PackingRecord)] }
          : {}),
      });
    });

    app.on(["POST", "PUT"], [path, `${path}/:id`], async (c) => {
      const pathId = c.req.param("id");
      const raw = await c.req.json<unknown>().catch(() => null);
      const packing =
        kind === "packing" ? packingSaveSchema.safeParse(raw) : null;
      const challan =
        kind === "challan" ? challanSaveSchema.safeParse(raw) : null;
      if (!packing?.success && !challan?.success) {
        return c.json({ error: "invalid_request" }, 400);
      }
      const input = packing?.success ? packing.data : challan?.data;
      if (
        !input ||
        (c.req.method === "POST") !== (pathId === undefined) ||
        Boolean(pathId) !== Boolean(input.revision)
      ) {
        return c.json({ error: "invalid_request" }, 400);
      }
      const result = await saveOnce(
        c.req.raw.headers,
        kind,
        { pathId, input },
        async () => {
          const id = pathId ?? crypto.randomUUID();
          const existing = pathId ? records.get(pathId) : undefined;
          if (
            pathId &&
            (!existing ||
              existing.kind !== kind ||
              existing.deletedAt ||
              existing.record.companyId !== input.fields.companyId)
          ) {
            throw new RegisterError("not_found", 404);
          }
          if (existing && existing.record.revision !== input.revision) {
            throw new RegisterError("operation_revision_changed");
          }
          if (
            !data.companies.some(
              (company) => company.id === input.fields.companyId,
            )
          ) {
            throw new RegisterError("not_found", 404);
          }
          const old = existing?.record ?? null;
          const now = new Date().toISOString();
          let advanceBoxes = 0;
          let nextSeries: { keys: string[]; sequence: number } | null = null;
          let record: Entry;
          if (packing?.success) {
            const resolved = resolveDemoPackingRefs(packing.data.fields);
            record = await buildPackingRecord(
              {
                ...packing.data,
                fields: {
                  ...packing.data.fields,
                  ...resolved,
                },
              },
              old && "boxes" in old ? old : null,
              id,
              now,
              (boxCount) => {
                advanceBoxes = boxCount;
                return Promise.resolve(boxSequence);
              },
            );
          } else if (challan?.success) {
            const fields = challan.data.fields;
            const resolved = resolveDemoChallanRefs(fields);
            const previous = old && "challanNo" in old ? old : null;
            const { keys, sequence } = nextDemoNumber(
              fields.companyId,
              fields.seriesCode,
              fields.date,
            );
            if (!previous) nextSeries = { keys, sequence: sequence + 1 };
            record = buildChallanRecord(
              {
                ...challan.data,
                fields: {
                  ...fields,
                  ...resolved,
                },
              },
              previous,
              id,
              now,
              previous?.challanNo ?? `${fields.seriesCode}-${sequence}`,
            );
          } else {
            throw new RegisterError("invalid_request", 400);
          }
          applyStock(old, record);
          boxSequence += advanceBoxes;
          if (nextSeries) {
            for (const key of nextSeries.keys) {
              numbers.set(
                key,
                Math.max(numbers.get(key) ?? 1, nextSeries.sequence),
              );
            }
          }
          change(kind, record, old, old ? "edit" : "create", null);
          return { id };
        },
      );
      return c.json(result, pathId ? 200 : 201);
    });

    app.delete(`${path}/:id`, async (c) => {
      const input = operationDeleteSchema.safeParse(
        await c.req.json<unknown>().catch(() => null),
      );
      if (!input.success) return c.json({ error: "invalid_request" }, 400);
      const row = records.get(c.req.param("id") ?? "");
      if (
        !row ||
        row.kind !== kind ||
        row.deletedAt ||
        row.record.companyId !== c.req.query("company")
      ) {
        return c.json({ error: "not_found" }, 404);
      }
      if (row.record.revision !== input.data.revision) {
        throw new RegisterError("operation_revision_changed");
      }
      const now = new Date().toISOString();
      applyStock(row.record, null);
      change(
        kind,
        {
          ...row.record,
          updatedAt: now,
          revision: row.record.revision + 1,
        },
        row.record,
        "delete",
        now,
      );
      return c.body(null, 204);
    });

    app.post(`/recycle-bin/${kind}/:id/restore`, (c) => {
      const row = records.get(c.req.param("id") ?? "");
      if (
        !row ||
        row.kind !== kind ||
        !row.deletedAt ||
        row.deletedAt <= historyCutoff()
      ) {
        return c.json({ error: "not_found" }, 404);
      }
      const record = {
        ...row.record,
        revision: row.record.revision + 1,
        updatedAt: new Date().toISOString(),
      };
      applyStock(null, record);
      change(kind, record, null, "restore", null);
      return c.json({ status: "restored" });
    });
  }

  app.get("/color-recipes/operations/:id", async (c) =>
    c.json(
      await saveStatus(
        "color-recipe",
        c.req.param("id"),
        c.req.query("createdAt"),
      ),
    ),
  );
  app.post("/color-recipes", async (c) => {
    const input = colorRecipeSaveSchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    if (!input.success) return c.json({ error: "invalid_request" }, 400);
    return c.json(
      await saveOnce(c.req.raw.headers, "color-recipe", input.data, () => {
        const color = data.masters.find(
          (row) => row.id === input.data.colorId && row.kind === "color",
        );
        if (input.data.colorId && color?.kind !== "color") {
          throw new RegisterError("not_found", 404);
        }
        return Promise.resolve({
          id: saveMaster(
            mergeRecipe(input.data, color?.kind === "color" ? color : null),
            color?.id,
          ).id,
        });
      }),
    );
  });

  app.delete("/color-recipes", async (c) => {
    const input = colorRecipeDeleteSchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    if (!input.success) return c.json({ error: "invalid_request" }, 400);
    const color = data.masters.find((row) => row.id === input.data.colorId);
    const recipe =
      color?.kind === "color" &&
      color.recipes.find((row) => row.id === input.data.recipeId);
    if (color?.kind !== "color" || !recipe) {
      return c.json({ error: "not_found" }, 404);
    }
    if (recipe.version !== input.data.version) {
      throw new RegisterError("operation_revision_changed");
    }
    saveMaster(
      {
        ...color,
        recipes: color.recipes.filter((row) => row.id !== recipe.id),
      },
      color.id,
    );
    recipes.set(crypto.randomUUID(), {
      recipe,
      colorId: color.id,
      shadeName: color.name,
      deletedAt: new Date().toISOString(),
    });
    return c.body(null, 204);
  });

  app.post("/recycle-bin/color_recipe/:id/restore", (c) => {
    const id = c.req.param("id");
    const saved = recipes.get(id);
    const color = data.masters.find((row) => row.id === saved?.colorId);
    if (
      !saved ||
      saved.deletedAt <= historyCutoff() ||
      color?.kind !== "color"
    ) {
      return c.json({ error: "not_found" }, 404);
    }
    saveMaster(
      mergeRecipe(
        {
          colorId: color.id,
          recipe: saved.recipe,
          expectedVersion: null,
          shadeName: color.name,
          shadeCode: color.code,
          isDark: color.isDark,
        },
        color,
      ),
      color.id,
    );
    recipes.delete(id);
    return c.json({ status: "restored" });
  });

  const deadline = (at: string) =>
    new Date(
      Date.parse(at) + (Date.now() - Date.parse(historyCutoff())),
    ).toISOString();

  function recycleItems(): RecycleItem[] {
    const items: RecycleItem[] = [];
    for (const row of records.values()) {
      if (row.deletedAt && row.deletedAt > historyCutoff()) {
        items.push({
          entity: row.kind,
          id: row.record.id,
          deletedAt: row.deletedAt,
          purgeAt: deadline(row.deletedAt),
          title:
            "boxes" in row.record
              ? row.record.lotNo || "Packing entry"
              : `${row.record.challanNo} · ${row.record.partyName}`,
          description: `${fmtDay(row.record.date)} · ${fmtKg(row.record.totalNetKg)} kg`,
          companyName:
            data.companies.find(
              (company) => company.id === row.record.companyId,
            )?.name ?? null,
        });
      }
    }
    for (const [id, row] of recipes) {
      if (row.deletedAt > historyCutoff()) {
        items.push({
          entity: "color_recipe",
          id,
          title: `${row.shadeName} · ${row.recipe.yarnName}`,
          description: `Removed ${fmtDay(row.deletedAt)}`,
          // Color recipes are shared masters, so they belong to no company.
          companyName: null,
          deletedAt: row.deletedAt,
          purgeAt: deadline(row.deletedAt),
        });
      }
    }
    return items;
  }

  function hasRawBatchAllocation(batchId: string): boolean {
    for (const row of records.values()) {
      if (row.deletedAt) continue;
      if ("boxes" in row.record && row.record.sourceBatchId === batchId) {
        return true;
      }
      if (
        "rows" in row.record &&
        row.record.challanType === "delivery" &&
        row.record.rows.some((item) => item.sourceBatchId === batchId)
      ) {
        return true;
      }
    }
    return false;
  }

  function listActiveRecords<K extends OperationKind>(
    kind: K,
    companyId: string,
  ): OperationRecords[K][] {
    const out: OperationRecords[K][] = [];
    for (const row of records.values()) {
      if (
        !row.deletedAt &&
        row.kind === kind &&
        row.record.companyId === companyId
      ) {
        out.push(row.record as OperationRecords[K]);
      }
    }
    return out;
  }

  return { app, recycleItems, hasRawBatchAllocation, listActiveRecords };
}
