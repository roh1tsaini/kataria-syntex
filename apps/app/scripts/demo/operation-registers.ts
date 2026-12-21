import { Hono } from "hono";
import { z } from "zod";
import {
  CHALLAN_SERIES,
  CHALLAN_SERIES_LABELS,
  JOB_WORK_SERIES,
  JOB_WORK_SERIES_LABELS,
  challanRegisterCriteriaSchema,
  challanRowWeights,
  challanSaveSchema,
  challanSeriesSchema,
  challanSeriesSettingsSaveSchema,
  financialYearKey,
  financialYearLabel,
  fmtDay,
  fmtKg,
  formatOperationNumber,
  jobWorkReceiveRegisterCriteriaSchema,
  jobWorkReceiveRecordSchema,
  jobWorkReceiveSaveSchema,
  jobWorkSendCloseSchema,
  jobWorkSendRecordSchema,
  jobWorkSendRegisterCriteriaSchema,
  jobWorkSendSaveSchema,
  operationCursorSchema,
  operationDeleteSchema,
  packingBoxWeights,
  packingRegisterCriteriaSchema,
  packingSaveSchema,
  packingTotals,
  roundKg3,
  stockOperationReferenceSchema,
  type ChallanRecord,
  type ChallanSeriesSetting,
  type ChallanType,
  type HistoryKind,
  type JobWorkPendingStatus,
  type JobWorkReceiveRecord,
  type JobWorkSendRecord,
  type OperationKind,
  type OperationRecords,
  type PackingRecord,
  type ReceiveStockChoice,
  type RecycleItem,
  type StockChoice,
} from "@kataria-syntex/shared";
import {
  colorRecipeInputSchema,
  sortColorRecipes,
  type ColorRecipeInput,
  type ColorRecipeRecord,
} from "@kataria-syntex/shared/color-recipes";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import {
  REGISTER_BATCH,
  readScopedCursor,
  registerScope,
  registerWords,
} from "../../src/server/lib/register-read.ts";
import {
  assertCustomChallanStandalone,
  buildChallanRecord,
  buildPackingRecord,
  normalizePackingRecord,
  RegisterError,
  restoreOperationSnapshot,
  stockAllocation,
} from "../../src/server/modules/operation-register-rules.ts";
import type { createDemoRecords } from "./content/records.ts";

const DAY = 86_400_000;
const historyCutoff = () => new Date(Date.now() - 30 * DAY).toISOString();

type Entry =
  PackingRecord | ChallanRecord | JobWorkSendRecord | JobWorkReceiveRecord;
type BoxStatus = "available" | "sent_to_jw" | "on_challan" | "reject";
type DemoStock = StockChoice & {
  company: string;
  owner: string;
  ownerType: string;
  kg: number | null;
  allocatedKg: number;
  quantityReviewRequired: number;
  allMaterialMoved: number;
  isReject: boolean;
  status: BoxStatus;
  refKind: "job_work_send" | "challan" | null;
  refId: string | null;
  refNo: string | null;
  sourceKind: "packing" | "job_work_receive";
  sourceRecordId: string;
};
type ReceiveLot = {
  key: string;
  company: string;
  receiveId: string;
  receiveNo: string;
  date: string;
  jobWorkerId: string;
  jobWorkerName: string;
  orderId: string | null;
  orderNo: string;
  lotNo: string;
  denier: string;
  colorId: string | null;
  colorLabel: string;
  boxNo: string;
  goodKg: number;
  cones: number;
};
type Version = {
  version: number;
  kind: HistoryKind;
  at: string;
  byName: string;
  before: Entry | null;
  data: Entry;
};
type DemoColorRecipe = ColorRecipeRecord & { deletedAt: string | null };

/** Pending weight below this reads as nothing left to receive. */
const PENDING_KG_EPSILON = 0.0005;

/** Reserved series codes that can never be created or configured. */
const RESERVED_SERIES_CODES = new Set<string>(["RT1"]);

function isReservedSeriesCode(series: string): boolean {
  return RESERVED_SERIES_CODES.has(series.toUpperCase());
}

type DemoSendCredit = {
  receivedGoodKg: number;
  receivedRejectKg: number;
  receivedCones: number;
};

function emptyCredit(): DemoSendCredit {
  return { receivedGoodKg: 0, receivedRejectKg: 0, receivedCones: 0 };
}

/**
 * Splits each receive across the sends it names, in link order, so a shared
 * receive is never credited whole to every linked send. A send takes at most
 * what it still has pending; weight no linked send can still hold stays
 * uncredited instead of overfilling the last send. Receives are read oldest
 * first, so the split is stable. Same sequential FIFO split as the server's
 * allocateReceiveCredits.
 */
export function allocateReceiveCredits(
  sends: readonly JobWorkSendRecord[],
  receives: readonly JobWorkReceiveRecord[],
): Map<string, DemoSendCredit> {
  const sendById = new Map(sends.map((send) => [send.id, send]));
  const credits = new Map<string, DemoSendCredit>(
    sends.map((send) => [send.id, emptyCredit()]),
  );
  const ordered = [...receives].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );
  for (const receive of ordered) {
    const links = receive.sendLinks.flatMap((link) => {
      const send = sendById.get(link.sendId);
      return send ? [send] : [];
    });
    if (!links.length) continue;
    let good = receive.totalGoodKg;
    let reject = receive.totalRejectKg;
    let cones = receive.totalCones;
    for (const send of links) {
      const credit = credits.get(send.id);
      if (!credit) continue;
      const kgCapacity = Math.max(
        0,
        roundKg3(
          send.totalNetKg - credit.receivedGoodKg - credit.receivedRejectKg,
        ),
      );
      const goodShare = Math.min(good, kgCapacity);
      const rejectShare = Math.min(reject, Math.max(0, kgCapacity - goodShare));
      const coneCapacity = Math.max(0, send.totalCones - credit.receivedCones);
      const coneShare = Math.min(cones, coneCapacity);
      credit.receivedGoodKg = roundKg3(credit.receivedGoodKg + goodShare);
      credit.receivedRejectKg = roundKg3(credit.receivedRejectKg + rejectShare);
      credit.receivedCones = roundKg3(credit.receivedCones + coneShare);
      good = roundKg3(good - goodShare);
      reject = roundKg3(reject - rejectShare);
      cones = roundKg3(cones - coneShare);
    }
  }
  return credits;
}

export type DemoSendProgress = {
  receivedGoodKg: number;
  receivedRejectKg: number;
  receivedCones: number;
  pendingKg: number;
  pendingStatus: JobWorkPendingStatus;
};

/**
 * The one pending reading: net sent minus everything received, good or
 * reject. A send is done when that reaches zero after something came back,
 * or when it was closed by hand. Matches the server's jobWorkSendProgress.
 */
export function jobWorkSendProgress(
  send: JobWorkSendRecord,
  credit: DemoSendCredit = emptyCredit(),
): DemoSendProgress {
  const receivedGoodKg = roundKg3(credit.receivedGoodKg);
  const receivedRejectKg = roundKg3(credit.receivedRejectKg);
  const receivedKg = roundKg3(receivedGoodKg + receivedRejectKg);
  const pendingKg = roundKg3(Math.max(0, send.totalNetKg - receivedKg));
  const pendingStatus: JobWorkPendingStatus = send.closedManually
    ? "completed"
    : pendingKg <= PENDING_KG_EPSILON && receivedKg > 0
      ? "completed"
      : receivedKg > 0
        ? "partial"
        : "open";
  return {
    receivedGoodKg,
    receivedRejectKg,
    receivedCones: credit.receivedCones,
    pendingKg,
    pendingStatus,
  };
}

/** Whether two send versions keep the same worker and the same sent rows. */
function sameSendRows(
  before: JobWorkSendRecord,
  after: JobWorkSendRecord,
): boolean {
  if (before.rows.length !== after.rows.length) return false;
  const nextByKey = new Map(after.rows.map((row) => [row.key, row]));
  return before.rows.every((row) => {
    const next = nextByKey.get(row.key);
    return (
      next !== undefined &&
      next.sourceBatchId === row.sourceBatchId &&
      next.boxNo === row.boxNo &&
      next.lotNo === row.lotNo &&
      next.denier === row.denier &&
      next.colorId === row.colorId &&
      next.cones === row.cones &&
      next.grossKg === row.grossKg &&
      next.lessKg === row.lessKg
    );
  });
}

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

function isPacking(record: Entry | null): record is PackingRecord {
  return Boolean(record && "boxes" in record);
}
function isChallan(record: Entry | null): record is ChallanRecord {
  return Boolean(record && "challanNo" in record);
}
function isCustomChallan(record: Entry | null): record is ChallanRecord {
  return isChallan(record) && record.challanType === "custom";
}
function isSend(record: Entry | null): record is JobWorkSendRecord {
  return Boolean(record && "sendNo" in record);
}
function isReceive(record: Entry | null): record is JobWorkReceiveRecord {
  return Boolean(record && "receiveNo" in record);
}

function recordNumber(record: Entry): string | null {
  if (isChallan(record)) return record.challanNo;
  if (isSend(record)) return record.sendNo;
  if (isReceive(record)) return record.receiveNo;
  return null;
}
function recordSeries(record: Entry): string | null {
  if (isChallan(record)) return record.seriesCode;
  if (isSend(record)) return JOB_WORK_SERIES.send;
  if (isReceive(record)) return JOB_WORK_SERIES.receive;
  return null;
}

export function demoOperationRegisters(
  data: ReturnType<typeof createDemoRecords>,
  findOrder?: (id: string) => { companyId: string; orderNo: string } | null,
  findMaster: (id: string) => MasterRecord | null = () => null,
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
  const receiveLots = new Map<string, ReceiveLot>();
  const colorRecipes: DemoColorRecipe[] = data.demoColorRecipes.map(
    (recipe) => ({ ...recipe, deletedAt: null }),
  );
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
  const seriesSettings = new Map<
    string,
    {
      resetOnFinancialYear: boolean;
      label: string;
      challanType: string;
      terms: string;
      prefix: string | null;
      suffix: string | null;
    }
  >();
  const boxSequences = new Map<string, number>();
  let nextWrite = Promise.resolve();

  function nextBoxSequence(company: string) {
    return boxSequences.get(company) ?? 1;
  }

  function advanceBoxSequence(company: string, count: number) {
    if (count > 0) boxSequences.set(company, nextBoxSequence(company) + count);
  }

  const todayIso = () =>
    new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

  function isSeriesReset(company: string, series: string): boolean {
    return (
      seriesSettings.get(`${company}:${series}`)?.resetOnFinancialYear ?? false
    );
  }

  function getSeriesSetting(company: string, series: string) {
    return seriesSettings.get(`${company}:${series}`);
  }

  function seriesFormat(company: string, series: string) {
    const saved = getSeriesSetting(company, series);
    return {
      prefix: saved?.prefix ?? series,
      suffix: saved?.suffix ?? "",
    };
  }

  function parseSeriesNumber(
    documentNo: string,
    series: string,
    format: { prefix: string; suffix: string },
  ): number | null {
    const parse = (prefix: string, suffix: string) => {
      const head = prefix.trim();
      const separator = head && !/[-/]$/.test(head) ? "-" : "";
      const start = `${head}${separator}`;
      const tail = suffix.trim();
      if (!documentNo.startsWith(start) || !documentNo.endsWith(tail))
        return null;
      if (documentNo.length < start.length + tail.length) return null;
      const middle = documentNo.slice(
        start.length,
        tail ? documentNo.length - tail.length : documentNo.length,
      );
      if (!/^\d+$/.test(middle)) return null;
      const value = Number(middle);
      return Number.isSafeInteger(value) && value > 0 ? value : null;
    };
    return parse(format.prefix, format.suffix) ?? parse(series, "");
  }

  function rememberNumber(company: string, series: string, number: string) {
    const value = parseSeriesNumber(
      number,
      series,
      seriesFormat(company, series),
    );
    if (value === null) return;
    const key = `${company}:${series}`;
    numbers.set(key, Math.max(numbers.get(key) ?? 1, value + 1));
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
    const format = seriesFormat(company, series);
    let maxSeq = 0;
    for (const entry of records.values()) {
      const record = entry.record;
      if (
        entry.deletedAt ||
        record.companyId !== company ||
        recordSeries(record) !== series
      ) {
        continue;
      }
      const number = recordNumber(record);
      if (
        !number ||
        (("financialYear" in record ? record.financialYear : "") ||
          financialYearLabel(record.date)) !== year
      ) {
        continue;
      }
      const n = parseSeriesNumber(number, series, format);
      if (n !== null && n > maxSeq) maxSeq = n;
    }
    return { keys, sequence: maxSeq + 1 };
  }

  function listDemoSeriesSettings(
    company: string,
    date = todayIso(),
  ): ChallanSeriesSetting[] {
    const BUILT_IN_TYPES: ReadonlyMap<string, ChallanType> = new Map([
      [CHALLAN_SERIES.delivery, "delivery"],
      [CHALLAN_SERIES.custom, "custom"],
      [JOB_WORK_SERIES.send, "custom"],
      [JOB_WORK_SERIES.receive, "custom"],
    ]);
    const meta = new Map<
      string,
      { challanType: ChallanType | null; label: string; isCustom: boolean }
    >([
      [
        CHALLAN_SERIES.delivery,
        {
          challanType: "delivery",
          label: CHALLAN_SERIES_LABELS.delivery,
          isCustom: false,
        },
      ],
      [
        CHALLAN_SERIES.custom,
        {
          challanType: "custom",
          label: CHALLAN_SERIES_LABELS.custom,
          isCustom: false,
        },
      ],
      [
        JOB_WORK_SERIES.send,
        {
          challanType: "custom",
          label: JOB_WORK_SERIES_LABELS.send,
          isCustom: false,
        },
      ],
      [
        JOB_WORK_SERIES.receive,
        {
          challanType: "custom",
          label: JOB_WORK_SERIES_LABELS.receive,
          isCustom: false,
        },
      ],
    ]);
    for (const entry of records.values()) {
      if (entry.deletedAt || entry.record.companyId !== company) continue;
      const series = recordSeries(entry.record);
      if (!series || meta.has(series) || isReservedSeriesCode(series)) continue;
      const label =
        isChallan(entry.record) && entry.record.customHeading
          ? entry.record.customHeading
          : series;
      meta.set(series, {
        challanType: isChallan(entry.record)
          ? entry.record.challanType
          : "custom",
        label,
        isCustom: true,
      });
    }
    const prefix = `${company}:`;
    for (const key of seriesSettings.keys()) {
      if (!key.startsWith(prefix)) continue;
      const series = key.slice(prefix.length);
      if (
        !meta.has(series) &&
        !isReservedSeriesCode(series) &&
        challanSeriesSchema.safeParse(series).success
      ) {
        const saved = getSeriesSetting(company, series);
        const savedType = saved?.challanType;
        meta.set(series, {
          challanType:
            savedType === "delivery" || savedType === "custom"
              ? savedType
              : null,
          label: saved?.label || series,
          isCustom: true,
        });
      }
    }
    // Stored label and challanType refine custom series; built-ins keep their
    // own type and label whatever the stored row says.
    for (const [series, info] of meta) {
      if (!info.isCustom) continue;
      const saved = getSeriesSetting(company, series);
      if (!saved) continue;
      if (saved.label) info.label = saved.label;
      if (saved.challanType === "delivery" || saved.challanType === "custom") {
        info.challanType = saved.challanType;
      }
    }
    const financialYear = financialYearLabel(date);
    return [...meta.entries()].map(([series, info]) => {
      const resetOnFinancialYear = isSeriesReset(company, series);
      const { sequence } = nextDemoNumber(company, series, date);
      const saved = getSeriesSetting(company, series);
      const prefix = saved?.prefix ?? series;
      const suffix = saved?.suffix ?? "";
      return {
        series,
        challanType: info.isCustom
          ? info.challanType
          : (BUILT_IN_TYPES.get(series) ?? null),
        label: info.label,
        terms: saved?.terms ?? "",
        prefix,
        suffix,
        isCustom: info.isCustom,
        resetOnFinancialYear,
        financialYear,
        nextNumber: formatOperationNumber(prefix, sequence, suffix),
      };
    });
  }

  type DemoReferenceOptions = {
    allowDeletedParty?: boolean;
    allowDeletedColors?: boolean;
    allowedDeletedColorIds?: ReadonlySet<string>;
    previousSeriesCode?: string;
  };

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

  function deletedOrActiveMaster(
    id: string,
    kind: "party" | "color" | "quality",
  ) {
    const active = data.masters.find(
      (master) => master.kind === kind && master.id === id,
    );
    if (active) return active;
    const stored = findMaster(id);
    return stored?.kind === kind ? stored : null;
  }

  function resolveDemoPartyName(id: string, allowDeleted: boolean) {
    const { party, master } = findDemoParty(id);
    if (party) return party.name;
    if (master) return master.name;
    if (allowDeleted) {
      const stored = deletedOrActiveMaster(id, "party");
      if (stored?.kind === "party") return stored.name;
    }
    throw new RegisterError("invalid_request", 400);
  }

  function resolveOrderNo(
    companyId: string,
    orderId: string | null,
    orderNo: string,
  ) {
    if (!orderId) return "";
    const order = findOrder?.(orderId) ?? null;
    if (findOrder && (!order || order.companyId !== companyId))
      throw new RegisterError("invalid_request", 400);
    return order?.orderNo ?? orderNo;
  }

  function resolveDemoPackingRefs(
    fields: PackingRecord | z.infer<typeof packingSaveSchema>["fields"],
    options: DemoReferenceOptions = {},
  ) {
    validateColors([fields.colorId], options);
    let customerName = "";
    if (fields.customerId) {
      const { party } = findDemoParty(fields.customerId);
      if (party) customerName = party.name;
      else if (options.allowDeletedParty) {
        const stored = deletedOrActiveMaster(fields.customerId, "party");
        if (stored?.kind !== "party")
          throw new RegisterError("invalid_request", 400);
        customerName = stored.name;
      } else {
        throw new RegisterError("invalid_request", 400);
      }
    }
    let sourceReceiveNo = "";
    if (fields.sourceReceiveId) {
      const source = records.get(fields.sourceReceiveId);
      if (
        !source ||
        source.deletedAt ||
        source.kind !== "job_work_receive" ||
        source.record.companyId !== fields.companyId
      )
        throw new RegisterError("invalid_request", 400);
      const receive = source.record as JobWorkReceiveRecord;
      if (receive.alreadyPacked) {
        // Already-packed cartons go straight to a Sales Challan, never back
        // through Packing, or their boxes would count twice.
        throw new RegisterError("invalid_request", 400);
      }
      sourceReceiveNo = receive.receiveNo;
    }
    return {
      customerName,
      sourceReceiveNo,
      orderNo: resolveOrderNo(fields.companyId, fields.orderId, fields.orderNo),
    };
  }

  function resolveDemoChallanRefs(
    fields: ChallanRecord | z.infer<typeof challanSaveSchema>["fields"],
    options: DemoReferenceOptions = {},
  ) {
    if (
      isReservedSeriesCode(fields.seriesCode) &&
      options.previousSeriesCode !== fields.seriesCode
    ) {
      throw new RegisterError("invalid_request", 400);
    }
    assertCustomChallanStandalone(fields);
    const { party, master } = findDemoParty(fields.partyId);
    const fallback =
      !party && options.allowDeletedParty
        ? deletedOrActiveMaster(fields.partyId, "party")
        : null;
    const partyMaster =
      master ?? (fallback?.kind === "party" ? fallback : null);
    const partyName = party?.name ?? partyMaster?.name;
    const location =
      fields.deliveryLocationId && partyMaster
        ? partyMaster.locations.find(
            (loc) => loc.id === fields.deliveryLocationId,
          )
        : null;
    if (!partyName || (fields.deliveryLocationId && !location)) {
      throw new RegisterError("invalid_request", 400);
    }

    validateColors(
      fields.rows.map((r) => r.colorId),
      options,
    );
    return {
      partyName,
      deliveryLocationLabel: location?.address ?? "",
      orderNo:
        fields.challanType === "custom"
          ? ""
          : resolveOrderNo(fields.companyId, fields.orderId, fields.orderNo),
    };
  }

  function validateColors(
    ids: readonly (string | null)[],
    options: {
      allowDeletedColors?: boolean;
      allowedDeletedColorIds?: ReadonlySet<string>;
    } = {},
  ) {
    for (const colorId of ids) {
      if (!colorId) continue;
      if (data.masters.some((m) => m.kind === "color" && m.id === colorId))
        continue;
      const stored = deletedOrActiveMaster(colorId, "color");
      if (!stored) throw new RegisterError("invalid_request", 400);
      if (options.allowDeletedColors) continue;
      if (!options.allowedDeletedColorIds?.has(colorId))
        throw new RegisterError("invalid_request", 400);
    }
  }

  function recordRef(
    record: Entry,
  ): { kind: "job_work_send" | "challan"; id: string; no: string } | null {
    if (isChallan(record))
      return { kind: "challan", id: record.id, no: record.challanNo };
    if (isSend(record))
      return { kind: "job_work_send", id: record.id, no: record.sendNo };
    return null;
  }

  /** Boxes a record takes from the packed pool, by batch id and net kg. */
  function recordNeeds(record: Entry | null): Map<string, number> {
    const needs = new Map<string, number>();
    if (!record || isPacking(record) || isReceive(record)) return needs;
    if (isCustomChallan(record)) return needs;
    const tare = isChallan(record) ? record : undefined;
    for (const row of record.rows) {
      if (!row.sourceBatchId) continue;
      needs.set(
        row.sourceBatchId,
        roundKg3(
          (needs.get(row.sourceBatchId) ?? 0) +
            challanRowWeights(row, tare).netKg,
        ),
      );
    }
    return needs;
  }

  function lockedBoxIds(record: PackingRecord): string[] {
    return record.boxes
      .filter((box) => {
        const row = packed.get(box.batchId);
        return row?.refKind === "job_work_send" || row?.refKind === "challan";
      })
      .map((box) => box.batchId);
  }

  /**
   * Whether an already-packed receive row kept its carton identity and
   * weights, the same comparison the server's sameReceiveBox makes.
   */
  function sameReceiveRow(
    beforeRow: JobWorkReceiveRecord["rows"][number],
    afterRow: JobWorkReceiveRecord["rows"][number],
    before: JobWorkReceiveRecord,
    after: JobWorkReceiveRecord,
  ): boolean {
    const ow = packingBoxWeights(beforeRow, before.tubeGrams, before.boxGrams);
    const nw = packingBoxWeights(afterRow, after.tubeGrams, after.boxGrams);
    return (
      ow.grossKg === nw.grossKg &&
      ow.lessKg === nw.lessKg &&
      ow.netKg === nw.netKg &&
      ow.cones === nw.cones &&
      beforeRow.boxNo === afterRow.boxNo &&
      beforeRow.isReject === afterRow.isReject &&
      beforeRow.lotNo === afterRow.lotNo &&
      beforeRow.denier === afterRow.denier &&
      beforeRow.colorId === afterRow.colorId
    );
  }

  function applyStock(before: Entry | null, after: Entry | null) {
    const active = after ?? before;
    if (!active) return;
    if (isSend(before) && !after) {
      // A send is binned only when no live receive names it.
      assertSendLinksClear(before.id);
    }
    const company = active.companyId;
    const oldNeeds = recordNeeds(before);
    const nextNeeds = recordNeeds(after);
    const oldBoxes = isPacking(before) ? before.boxes : [];
    const nextPacking = isPacking(after) ? after : null;
    const lockedIds = isPacking(before)
      ? new Set(lockedBoxIds(before))
      : new Set<string>();

    if (lockedIds.size > 0) {
      if (!nextPacking || !before || !isPacking(before)) {
        throw new RegisterError("operation_stock_in_use");
      }
      if (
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

    // An already-packed receive owns its cartons the way a packing owns its
    // boxes: a carton a live send or challan holds can neither change nor
    // leave the record, and the carton numbers stay unique across the pool.
    if (isReceive(before) && before.alreadyPacked) {
      const nextRows =
        isReceive(after) && after.alreadyPacked ? after.rows : [];
      const nextByKey = new Map(nextRows.map((row) => [row.key, row]));
      for (const oldRow of before.rows) {
        if (!oldRow.batchId) continue;
        const stock = packed.get(oldRow.batchId);
        if (!stock || (stock.allocatedKg === 0 && stock.refKind === null))
          continue;
        const nextRow = nextByKey.get(oldRow.key);
        const kept =
          nextRow !== undefined &&
          nextRow.batchId === oldRow.batchId &&
          sameReceiveRow(
            oldRow,
            nextRow,
            before,
            after as JobWorkReceiveRecord,
          );
        if (!kept) throw new RegisterError("operation_job_work_unavailable");
      }
    }
    if (isReceive(after) && after.alreadyPacked) {
      const boxNos = [
        ...new Set(after.rows.map((row) => row.boxNo).filter(Boolean)),
      ];
      if (boxNos.length) {
        for (const stock of packed.values()) {
          if (stock.company !== company) continue;
          if (stock.sourceRecordId === after.id) continue;
          const boxNo = stock.box?.boxNo ?? "";
          if (boxNo && boxNos.includes(boxNo)) {
            throw new RegisterError("operation_conflict");
          }
        }
      }
    }

    const changes = [...new Set([...oldNeeds.keys(), ...nextNeeds.keys()])].map(
      (id) => {
        const row = packed.get(id);
        if (!row || row.isReject) {
          throw new RegisterError("operation_stock_unavailable");
        }
        const previous = oldNeeds.get(id) ?? 0;
        const next = nextNeeds.get(id) ?? 0;
        return {
          row,
          previous,
          next,
          allocation: stockAllocation(row, previous, next),
        };
      },
    );

    if (
      after &&
      !isPacking(after) &&
      !isReceive(after) &&
      !isCustomChallan(after)
    ) {
      const seen = new Set<string>();
      for (const item of after.rows) {
        if (!item.sourceBatchId) continue;
        const row = packed.get(item.sourceBatchId);
        if (!row || seen.has(row.id) || !row.box) {
          throw new RegisterError("operation_stock_changed");
        }
        if (
          item.boxNo &&
          row.box.boxNo &&
          item.boxNo.replace(/^BOX-/i, "") !==
            row.box.boxNo.replace(/^BOX-/i, "")
        ) {
          throw new RegisterError("operation_stock_changed");
        }
        if (item.lotNo && row.lotNo && item.lotNo !== row.lotNo) {
          throw new RegisterError("operation_stock_changed");
        }
        if (item.denier && row.denier && item.denier !== row.denier) {
          throw new RegisterError("operation_stock_changed");
        }
        if (item.colorId !== row.colorId) {
          throw new RegisterError("operation_stock_changed");
        }
        if (
          Number(item.cones) !== row.box.cones ||
          Number(item.grossKg) !== row.box.grossKg ||
          Number(item.lessKg) !== row.box.lessKg
        ) {
          throw new RegisterError("operation_stock_changed");
        }
        seen.add(row.id);
      }
    }

    for (const { row, next, allocation } of changes) {
      if (row.allocatedKg === allocation) continue;
      const ref = next > 0 && after ? recordRef(after) : null;
      packed.set(row.id, {
        ...row,
        allocatedKg: allocation,
        availableKg: roundKg3((row.kg ?? 0) - allocation),
        status: ref
          ? ref.kind === "challan"
            ? "on_challan"
            : "sent_to_jw"
          : row.isReject
            ? "reject"
            : "available",
        refKind: ref?.kind ?? null,
        refId: ref?.id ?? null,
        refNo: ref?.no ?? null,
      });
    }

    const keptIds = new Set(nextPacking?.boxes.map((b) => b.batchId) ?? []);
    for (const box of oldBoxes) {
      if (!keptIds.has(box.batchId) && !lockedIds.has(box.batchId)) {
        packed.delete(box.batchId);
      }
    }

    if (nextPacking) {
      for (const box of nextPacking.boxes) {
        if (lockedIds.has(box.batchId)) continue;
        const existing = packed.get(box.batchId);
        if (existing && existing.allocatedKg > 0) continue;
        const weights = packingBoxWeights(
          box,
          nextPacking.tubeGrams,
          nextPacking.boxGrams,
        );
        packed.set(box.batchId, {
          id: box.batchId,
          company,
          owner: company,
          ownerType: "company",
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
          status: box.isReject ? "reject" : "available",
          refKind: null,
          refId: null,
          refNo: null,
          sourceKind: "packing",
          sourceRecordId: nextPacking.id,
        });
      }
    }

    if (isReceive(before)) {
      for (const row of before.rows) {
        if (before.alreadyPacked) {
          if (!row.batchId) continue;
          const stock = packed.get(row.batchId);
          if (
            stock?.sourceRecordId === before.id &&
            stock.allocatedKg === 0 &&
            stock.refKind === null
          ) {
            packed.delete(row.batchId);
          }
        } else {
          receiveLots.delete(row.key);
        }
      }
    }
    if (isReceive(after)) {
      for (const row of after.rows) {
        if (after.alreadyPacked) {
          if (row.isReject || !row.batchId) {
            if (row.batchId && packed.get(row.batchId)?.allocatedKg === 0) {
              packed.delete(row.batchId);
            }
            continue;
          }
          if (packed.has(row.batchId)) continue;
          const weights = packingBoxWeights(
            row,
            after.tubeGrams,
            after.boxGrams,
          );
          packed.set(row.batchId, {
            id: row.batchId,
            company,
            owner: company,
            ownerType: "company",
            kg: weights.netKg,
            availableKg: weights.netKg,
            allocatedKg: 0,
            allMaterialMoved: 0,
            quantityReviewRequired: 0,
            isReject: false,
            lotNo: row.lotNo || null,
            denier: row.denier || null,
            colorId: row.colorId,
            box: {
              boxNo: row.boxNo,
              grossKg: weights.grossKg,
              lessKg: weights.lessKg,
              cones: weights.cones,
            },
            status: "available",
            refKind: null,
            refId: null,
            refNo: null,
            sourceKind: "job_work_receive",
            sourceRecordId: after.id,
          });
        } else {
          if (row.isReject) continue;
          receiveLots.set(row.key, {
            key: row.key,
            company,
            receiveId: after.id,
            receiveNo: after.receiveNo,
            date: after.date,
            jobWorkerId: after.jobWorkerId,
            jobWorkerName: after.jobWorkerName,
            orderId: after.orderId,
            orderNo: after.orderNo,
            lotNo: row.lotNo,
            denier: row.denier,
            colorId: row.colorId,
            colorLabel: row.colorLabel,
            boxNo: row.boxNo,
            goodKg: packingBoxWeights(row, after.tubeGrams, after.boxGrams)
              .netKg,
            cones: Number(row.cones) || 0,
          });
        }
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

  function activeRecords(company: string, kind: OperationKind): Entry[] {
    const out: Entry[] = [];
    for (const row of records.values()) {
      if (
        !row.deletedAt &&
        row.kind === kind &&
        row.record.companyId === company
      )
        out.push(row.record);
    }
    return out;
  }

  function liveSends(): JobWorkSendRecord[] {
    const out: JobWorkSendRecord[] = [];
    for (const row of records.values()) {
      if (!row.deletedAt && isSend(row.record)) out.push(row.record);
    }
    return out;
  }

  function liveReceives(): JobWorkReceiveRecord[] {
    const out: JobWorkReceiveRecord[] = [];
    for (const row of records.values()) {
      if (!row.deletedAt && isReceive(row.record)) out.push(row.record);
    }
    return out;
  }

  /**
   * Progress for every live send, with receives split by the same sequential
   * FIFO credit as the server, so a shared receive is never counted whole by
   * two sends. Batched so register pages and listings stay consistent.
   */
  function sendProgressMap(): Map<string, DemoSendProgress> {
    const sends = liveSends();
    const credits = allocateReceiveCredits(sends, liveReceives());
    return new Map(
      sends.map((send) => [
        send.id,
        jobWorkSendProgress(send, credits.get(send.id) ?? emptyCredit()),
      ]),
    );
  }

  function progressOfSend(
    send: JobWorkSendRecord,
    progress?: Map<string, DemoSendProgress>,
  ): DemoSendProgress {
    return (
      (progress ?? sendProgressMap()).get(send.id) ?? jobWorkSendProgress(send)
    );
  }

  function pendingKgOf(send: JobWorkSendRecord) {
    return progressOfSend(send).pendingKg;
  }

  /**
   * Locks the sends a receive names and checks they are live, in the same
   * firm and with the same job worker. A send that is already closed or fully
   * received cannot take a new link: its stock is gone. Links the receive
   * being edited already had stay allowed. Same checks as the server's
   * validateSendLinks.
   */
  function validateSendLinks(
    company: string,
    jobWorkerId: string,
    links: readonly { sendId: string }[],
    alreadyLinked: readonly { sendId: string }[] = [],
  ): JobWorkSendRecord[] {
    const ids = [...new Set(links.map((link) => link.sendId))].sort();
    if (!ids.length) return [];
    const sends: JobWorkSendRecord[] = [];
    for (const id of ids) {
      const row = records.get(id);
      if (
        !row ||
        row.deletedAt ||
        row.kind !== "job_work_send" ||
        row.record.companyId !== company ||
        !isSend(row.record)
      ) {
        throw new RegisterError("operation_job_work_unavailable");
      }
      sends.push(row.record);
    }
    if (sends.some((send) => send.jobWorkerId !== jobWorkerId)) {
      throw new RegisterError("operation_job_work_unavailable");
    }
    const receives = liveReceives().filter((receive) =>
      receive.sendLinks.some((link) => ids.includes(link.sendId)),
    );
    const credits = allocateReceiveCredits(sends, receives);
    const allowed = new Set(alreadyLinked.map((link) => link.sendId));
    for (const send of sends) {
      const progress = jobWorkSendProgress(
        send,
        credits.get(send.id) ?? emptyCredit(),
      );
      if (
        (send.closedManually || progress.pendingStatus === "completed") &&
        !allowed.has(send.id)
      ) {
        throw new RegisterError("operation_job_work_unavailable");
      }
    }
    return sends;
  }

  /** A send leaves the bin or is binned only when no live receive names it. */
  function assertSendLinksClear(sendId: string): void {
    const linked = [...records.values()].some(
      (entry) =>
        !entry.deletedAt &&
        isReceive(entry.record) &&
        entry.record.sendLinks.some((link) => link.sendId === sendId),
    );
    if (linked) throw new RegisterError("operation_job_work_unavailable");
  }

  /**
   * A send with live linked receives keeps its worker and its rows: a receive
   * credits what the send still holds, so removing or shrinking a sent row
   * would free a carton that is still out. Metadata edits (remarks, vehicle,
   * dueDate) stay allowed. Same rule as the server's assertSendEditSafe.
   */
  function assertSendEditSafe(
    before: JobWorkSendRecord,
    after: JobWorkSendRecord,
  ): void {
    if (before.jobWorkerId === after.jobWorkerId && sameSendRows(before, after))
      return;
    assertSendLinksClear(before.id);
  }

  /** Cartons of an already-packed receive that a live send or challan holds. */
  function lockedReceiveBoxIds(receive: JobWorkReceiveRecord): string[] {
    return receive.rows.flatMap((row) => {
      if (!row.batchId) return [];
      const stock = packed.get(row.batchId);
      return stock && (stock.allocatedKg !== 0 || stock.refKind !== null)
        ? [row.batchId]
        : [];
    });
  }

  function packingAvailability(record: PackingRecord) {
    let availableBoxes = 0;
    let availableNetKg = 0;
    const boxStatuses = record.boxes.map((box) => {
      const row = packed.get(box.batchId);
      const status: BoxStatus =
        row?.status ?? (box.isReject ? "reject" : "available");
      if (status === "available") {
        availableBoxes++;
        availableNetKg +=
          row?.kg ??
          packingBoxWeights(box, record.tubeGrams, record.boxGrams).netKg;
      }
      return {
        batchId: box.batchId,
        boxNo: box.boxNo,
        status,
        refNo: row?.refNo ?? null,
      };
    });
    return {
      availableBoxes,
      availableBoxesCount: availableBoxes,
      availableNetKg: roundKg3(availableNetKg),
      boxStatuses,
    };
  }

  function packingProgress(record: JobWorkReceiveRecord) {
    let packedKg = 0;
    for (const entry of records.values()) {
      if (
        entry.deletedAt ||
        entry.record.companyId !== record.companyId ||
        !isPacking(entry.record) ||
        entry.record.sourceReceiveId !== record.id
      )
        continue;
      packedKg += packingTotals(
        entry.record.boxes,
        entry.record.tubeGrams,
        entry.record.boxGrams,
      ).totalNetKg;
    }
    // Cartons that arrived already packed count as packed from the start.
    const effectivePackedKg = record.alreadyPacked
      ? record.totalGoodKg
      : roundKg3(packedKg);
    return {
      packedKg: effectivePackedKg,
      remainingToPackKg: roundKg3(
        Math.max(0, record.totalGoodKg - effectivePackedKg),
      ),
    };
  }

  /**
   * Total sent weight of the sends a receive names and the cumulative weight
   * of every live receive linked to any of those sends, matching the server's
   * receiveLinkedSendTotals. Sums whole receives uncapped so over-receipt
   * stays visible instead of being clipped to the send total by FIFO credits.
   */
  function linkedSendTotals(receive: JobWorkReceiveRecord) {
    const linkedIds = new Set(receive.sendLinks.map((link) => link.sendId));
    let sentKg = 0;
    let cumulativeReceivedKg = 0;
    for (const send of liveSends()) {
      if (send.companyId !== receive.companyId || !linkedIds.has(send.id))
        continue;
      sentKg += send.totalNetKg;
    }
    for (const row of liveReceives()) {
      if (row.companyId !== receive.companyId) continue;
      if (!row.sendLinks.some((link) => linkedIds.has(link.sendId))) continue;
      cumulativeReceivedKg += row.totalNetKg;
    }
    return {
      linkedSendCumulativeReceivedKg: roundKg3(cumulativeReceivedKg),
      linkedSendSentKg: roundKg3(sentKg),
    };
  }

  function viewRecord<K extends OperationKind>(
    kind: K,
    record: OperationRecords[K],
    sendProgress?: Map<string, DemoSendProgress>,
  ): OperationRecords[K] {
    if (kind === "packing") {
      const packing = normalizePackingRecord(record as PackingRecord);
      return {
        ...packing,
        ...packingAvailability(packing),
      } as unknown as OperationRecords[K];
    }
    if (kind === "job_work_send") {
      const send = record as JobWorkSendRecord;
      return {
        ...send,
        ...progressOfSend(send, sendProgress),
      } as unknown as OperationRecords[K];
    }
    if (kind === "job_work_receive") {
      const receive = record as JobWorkReceiveRecord;
      return {
        ...receive,
        ...packingProgress(receive),
      } as unknown as OperationRecords[K];
    }
    return record;
  }

  // Load the sample records, then rebuild the stock pool in date order.
  const seeds = [...data.operationSeeds].sort(
    (a, b) =>
      a.record.date.localeCompare(b.record.date) ||
      a.record.updatedAt.localeCompare(b.record.updatedAt),
  );
  for (const seed of seeds) {
    records.set(seed.record.id, {
      kind: seed.kind,
      record: seed.record,
      deletedAt: null,
      versions: [
        {
          version: seed.record.revision,
          kind: "create",
          at: seed.record.updatedAt,
          byName: data.user.name,
          before: null,
          data: seed.record,
        },
      ],
    });
    const series = recordSeries(seed.record);
    const number = recordNumber(seed.record);
    if (series && number) rememberNumber(seed.record.companyId, series, number);
  }
  for (const seed of seeds) applyStock(null, seed.record);
  for (const row of packed.values()) {
    const number = Number(row.box?.boxNo.replace(/^BOX-/i, "") ?? 0);
    if (Number.isSafeInteger(number) && number >= nextBoxSequence(row.company))
      boxSequences.set(row.company, number + 1);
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
    if (time < now - DAY || time > now + 60_000) {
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
          Date.now() - Date.parse(ref.data.createdAt) > DAY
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

  const PATHS = {
    packing: "/packing",
    challan: "/challans",
    job_work_send: "/job-work/sends",
    job_work_receive: "/job-work/receives",
  } as const satisfies Record<OperationKind, string>;

  const CRITERIA = {
    packing: packingRegisterCriteriaSchema,
    challan: challanRegisterCriteriaSchema,
    job_work_send: jobWorkSendRegisterCriteriaSchema,
    job_work_receive: jobWorkReceiveRegisterCriteriaSchema,
  } as const;

  function haystack(kind: OperationKind, record: Entry): string {
    if (kind === "packing" && isPacking(record)) {
      return [
        record.date,
        record.lotNo,
        record.colorLabel,
        record.denier,
        record.customerName,
        record.financialYear,
        record.remarks,
        record.orderNo,
        record.sourceReceiveNo,
        ...record.boxes.map((b) => b.boxNo),
      ]
        .join(" ")
        .toLowerCase();
    }
    if (kind === "challan" && isChallan(record)) {
      return [
        record.date,
        record.challanNo,
        record.seriesCode,
        record.financialYear,
        record.partyName,
        record.deliveryLocationLabel,
        record.customHeading,
        record.remarks,
        record.orderNo,
        ...record.rows.flatMap((r) => [
          r.lotNo,
          r.boxNo,
          r.denier,
          r.colorLabel,
        ]),
      ]
        .join(" ")
        .toLowerCase();
    }
    if (kind === "job_work_send" && isSend(record)) {
      return [
        record.date,
        record.sendNo,
        record.financialYear,
        record.jobWorkerName,
        record.orderNo,
        record.remarks,
        record.dueDate ?? "",
        ...record.rows.flatMap((r) => [
          r.lotNo,
          r.boxNo,
          r.denier,
          r.colorLabel,
        ]),
      ]
        .join(" ")
        .toLowerCase();
    }
    if (kind === "job_work_receive" && isReceive(record)) {
      return [
        record.date,
        record.receiveNo,
        record.financialYear,
        record.jobWorkerName,
        record.workerChallanNo,
        record.orderNo,
        record.remarks,
        ...record.rows.flatMap((r) => [
          r.lotNo,
          r.boxNo,
          r.denier,
          r.colorLabel,
          r.rejectNote,
        ]),
      ]
        .join(" ")
        .toLowerCase();
    }
    return "";
  }

  function matchesCriteria(
    kind: OperationKind,
    record: Entry,
    criteria: z.infer<(typeof CRITERIA)[OperationKind]>,
    words: string[],
  ): boolean {
    if (criteria.first && record.date < criteria.first) return false;
    if (criteria.last && record.date > criteria.last) return false;
    if (kind === "packing" && isPacking(record)) {
      const value = criteria as z.infer<typeof packingRegisterCriteriaSchema>;
      if (value.rejectOnly && record.rejectBoxes <= 0) return false;
    }
    if (kind === "challan" && isChallan(record)) {
      const value = criteria as z.infer<typeof challanRegisterCriteriaSchema>;
      if (value.challanType && record.challanType !== value.challanType)
        return false;
    }
    if (kind === "job_work_send" && isSend(record)) {
      const value = criteria as z.infer<
        typeof jobWorkSendRegisterCriteriaSchema
      >;
      if (value.jobWorker && record.jobWorkerId !== value.jobWorker)
        return false;
      if (
        value.pendingOnly &&
        progressOfSend(record).pendingStatus === "completed"
      )
        return false;
    }
    if (kind === "job_work_receive" && isReceive(record)) {
      const value = criteria as z.infer<
        typeof jobWorkReceiveRegisterCriteriaSchema
      >;
      if (value.jobWorker && record.jobWorkerId !== value.jobWorker)
        return false;
    }
    if (!words.length) return true;
    const text = haystack(kind, record);
    return words.every((word) => text.includes(word));
  }

  function sortValue(record: Entry, sort: string): string | number | null {
    if (sort === "netKg") {
      if (isPacking(record))
        return packingTotals(record.boxes, record.tubeGrams, record.boxGrams)
          .totalNetKg;
      return record.totalNetKg;
    }
    if (sort === "lotNo" && isPacking(record))
      return record.lotNo.toLowerCase() || null;
    if (sort === "challanNo" && isChallan(record))
      return record.challanNo.toLowerCase() || null;
    if (sort === "partyName" && isChallan(record))
      return record.partyName.toLowerCase() || null;
    if (sort === "sendNo" && isSend(record))
      return record.sendNo.toLowerCase() || null;
    if (sort === "receiveNo" && isReceive(record))
      return record.receiveNo.toLowerCase() || null;
    if (sort === "jobWorkerName" && (isSend(record) || isReceive(record)))
      return record.jobWorkerName.toLowerCase() || null;
    return record.date;
  }

  function summaryFor(kind: OperationKind, all: Entry[], matching: Entry[]) {
    if (kind === "packing") {
      let totalBoxes = 0;
      let rejectBoxes = 0;
      let rejectNetKg = 0;
      let totalGrossKg = 0;
      let totalLessKg = 0;
      let totalNetKg = 0;
      let totalCones = 0;
      for (const row of matching) {
        if (!isPacking(row)) continue;
        const totals = packingTotals(row.boxes, row.tubeGrams, row.boxGrams);
        totalBoxes += row.boxes.filter((box) => !box.isReject).length;
        rejectBoxes += totals.rejectBoxes;
        rejectNetKg += totals.rejectNetKg;
        totalGrossKg += totals.totalGrossKg;
        totalLessKg += totals.totalLessKg;
        totalNetKg += totals.totalNetKg;
        totalCones += totals.totalCones;
      }
      return {
        total: all.length,
        count: matching.length,
        totalBoxes,
        rejectBoxes,
        rejectNetKg: roundKg3(rejectNetKg),
        totalGrossKg: roundKg3(totalGrossKg),
        totalLessKg: roundKg3(totalLessKg),
        totalNetKg: roundKg3(totalNetKg),
        totalCones,
      };
    }
    const totalNetKg = roundKg3(
      matching.reduce((sum, row) => sum + row.totalNetKg, 0),
    );
    if (kind === "challan") {
      return {
        total: all.length,
        count: matching.length,
        totalRows: matching.reduce(
          (sum, row) => sum + (row as ChallanRecord).totalRows,
          0,
        ),
        totalNetKg,
      };
    }
    if (kind === "job_work_send") {
      const progress = sendProgressMap();
      return {
        total: all.length,
        count: matching.length,
        totalRows: matching.reduce(
          (sum, row) => sum + (row as JobWorkSendRecord).totalRows,
          0,
        ),
        totalNetKg,
        pendingKg: roundKg3(
          matching.reduce((sum, row) => {
            const send = row as JobWorkSendRecord;
            const reading = progress.get(send.id) ?? jobWorkSendProgress(send);
            return reading.pendingStatus === "completed"
              ? sum
              : sum + reading.pendingKg;
          }, 0),
        ),
      };
    }
    return {
      total: all.length,
      count: matching.length,
      totalRows: matching.reduce(
        (sum, row) => sum + (row as JobWorkReceiveRecord).totalRows,
        0,
      ),
      totalNetKg,
      totalGoodKg: roundKg3(
        matching.reduce(
          (sum, row) => sum + (row as JobWorkReceiveRecord).totalGoodKg,
          0,
        ),
      ),
      totalRejectKg: roundKg3(
        matching.reduce(
          (sum, row) => sum + (row as JobWorkReceiveRecord).totalRejectKg,
          0,
        ),
      ),
    };
  }

  /**
   * Free cartons of the unified pool. A box a live send or challan holds is
   * hidden unless it is the record being edited, which keeps its own boxes
   * visible; a non-zero allocation with no live holder is stale stock. Same
   * reading as the server's operationStock.
   */
  function availablePacked(company: string, recordId?: string): DemoStock[] {
    return [...packed.values()].filter((row) => {
      if (
        row.company !== company ||
        row.isReject ||
        row.kg === null ||
        row.kg <= 0 ||
        row.quantityReviewRequired ||
        row.allMaterialMoved ||
        row.owner !== company ||
        row.ownerType !== "company"
      ) {
        return false;
      }
      const ownBox = recordId !== undefined && row.refId === recordId;
      if (row.refKind !== null && !ownBox) return false;
      if (row.allocatedKg !== 0 && !ownBox) return false;
      return row.status === "available" || ownBox;
    });
  }

  function stockChoice(row: DemoStock): StockChoice {
    const source = records.get(row.sourceRecordId)?.record;
    const orderId =
      source && "orderId" in source ? (source.orderId ?? null) : null;
    const orderNo = source && "orderNo" in source ? (source.orderNo ?? "") : "";
    const customerId =
      source && "customerId" in source ? (source.customerId ?? null) : null;
    return {
      id: row.id,
      lotNo: row.lotNo,
      denier: row.denier,
      colorId: row.colorId,
      // The server offers the carton's full weight; only free boxes and the
      // edited record's own boxes reach this list.
      availableKg: row.kg ?? row.availableKg,
      box: row.box,
      orderId,
      orderNo,
      customerId,
      sourceKind: row.sourceKind,
      sourceRecordId: row.sourceRecordId,
    };
  }

  function receiveStock(company: string, search: string, limit: number) {
    const words = registerWords(search);
    const out: ReceiveStockChoice[] = [];
    for (const entry of records.values()) {
      if (entry.deletedAt || entry.kind !== "job_work_receive") continue;
      const receive = entry.record as JobWorkReceiveRecord;
      if (receive.companyId !== company) continue;
      const progress = packingProgress(receive);
      const groups = new Map<string, ReceiveLot>();
      for (const lot of receiveLots.values()) {
        if (lot.receiveId !== receive.id) continue;
        const key = `${lot.lotNo}|${lot.denier}|${lot.colorId ?? ""}`;
        const group = groups.get(key);
        if (group) {
          group.goodKg = roundKg3(group.goodKg + lot.goodKg);
          group.cones += lot.cones;
        } else {
          groups.set(key, { ...lot });
        }
      }
      for (const group of groups.values()) {
        const share =
          receive.totalGoodKg > 0
            ? progress.remainingToPackKg * (group.goodKg / receive.totalGoodKg)
            : 0;
        const choice: ReceiveStockChoice = {
          id: receive.id,
          receiveNo: receive.receiveNo,
          date: receive.date,
          jobWorkerId: receive.jobWorkerId,
          jobWorkerName: receive.jobWorkerName,
          orderId: receive.orderId,
          orderNo: receive.orderNo,
          lotNo: group.lotNo,
          denier: group.denier,
          colorId: group.colorId,
          colorLabel: group.colorLabel,
          goodKg: group.goodKg,
          packedKg: roundKg3(group.goodKg - share),
          remainingKg: roundKg3(share),
          cones: group.cones,
        };
        const text =
          `${choice.date} ${choice.receiveNo} ${choice.jobWorkerName} ${choice.orderNo} ${choice.lotNo} ${choice.denier} ${choice.colorLabel}`.toLowerCase();
        if (words.length && !words.every((word) => text.includes(word)))
          continue;
        if (choice.remainingKg > 0) out.push(choice);
      }
    }
    return out
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) || a.lotNo.localeCompare(b.lotNo),
      )
      .slice(0, limit);
  }

  function buildSendRecord(
    input: z.infer<typeof jobWorkSendSaveSchema>,
    previous: JobWorkSendRecord | null,
    id: string,
    now: string,
    number: string,
  ): JobWorkSendRecord {
    const fields = {
      ...input.fields,
      orderNo: resolveOrderNo(
        input.fields.companyId,
        input.fields.orderId,
        input.fields.orderNo,
      ),
    };
    const weights = fields.rows.map((row) => challanRowWeights(row));
    return {
      ...fields,
      id,
      updatedAt: now,
      revision: (previous?.revision ?? 0) + 1,
      reason: input.reason.trim(),
      sendNo: number,
      financialYear: previous?.financialYear || financialYearLabel(fields.date),
      totalRows: fields.rows.length,
      totalBags: fields.rows.reduce((sum, row) => sum + Number(row.bags), 0),
      totalCones: fields.rows.reduce(
        (sum, row) => sum + (Number(row.cones) || 0),
        0,
      ),
      totalGrossKg: roundKg3(
        weights.reduce((sum, row) => sum + row.grossKg, 0),
      ),
      totalLessKg: roundKg3(weights.reduce((sum, row) => sum + row.lessKg, 0)),
      totalNetKg: roundKg3(weights.reduce((sum, row) => sum + row.netKg, 0)),
    };
  }

  function buildReceiveRecord(
    input: z.infer<typeof jobWorkReceiveSaveSchema>,
    previous: JobWorkReceiveRecord | null,
    id: string,
    now: string,
    number: string,
    nextBoxNo: (count: number) => number,
  ): JobWorkReceiveRecord {
    const fields = {
      ...input.fields,
      orderNo: resolveOrderNo(
        input.fields.companyId,
        input.fields.orderId,
        input.fields.orderNo,
      ),
    };
    const previousRows = new Map(
      previous?.rows.map((row) => [row.key, row]) ?? [],
    );
    // A blank carton number on an already-packed receive takes the next BOX
    // sequence number, exactly like a packing box; loose receives keep none.
    const missingBoxNo = fields.rows.filter(
      (row) =>
        fields.alreadyPacked && !row.boxNo && !previousRows.get(row.key)?.boxNo,
    ).length;
    let sequence = missingBoxNo ? nextBoxNo(missingBoxNo) : 0;
    const rows = fields.rows.map((row) => {
      const old = previousRows.get(row.key);
      return {
        ...row,
        boxNo:
          row.boxNo ||
          old?.boxNo ||
          (fields.alreadyPacked ? `BOX-${sequence++}` : ""),
        batchId: fields.alreadyPacked
          ? (old?.batchId ?? crypto.randomUUID())
          : null,
      };
    });
    if (fields.alreadyPacked) {
      const boxNos = rows.flatMap((row) => (row.boxNo ? [row.boxNo] : []));
      if (new Set(boxNos).size !== boxNos.length) {
        throw new RegisterError("invalid_request", 400);
      }
    }
    const weights = rows.map((row) =>
      packingBoxWeights(row, fields.tubeGrams, fields.boxGrams),
    );
    const totalGoodKg = roundKg3(
      rows.reduce(
        (sum, row, index) =>
          row.isReject ? sum : sum + (weights[index]?.netKg ?? 0),
        0,
      ),
    );
    const totalRejectKg = roundKg3(
      rows.reduce(
        (sum, row, index) =>
          row.isReject ? sum + (weights[index]?.netKg ?? 0) : sum,
        0,
      ),
    );
    return {
      ...fields,
      rows,
      id,
      updatedAt: now,
      revision: (previous?.revision ?? 0) + 1,
      reason: input.reason.trim(),
      receiveNo: number,
      financialYear: previous?.financialYear || financialYearLabel(fields.date),
      totalRows: rows.length,
      totalBags: rows.reduce((sum, row) => sum + Number(row.bags), 0),
      totalCones: weights.reduce((sum, row) => sum + row.cones, 0),
      totalGoodKg,
      totalRejectKg,
      totalGrossKg: roundKg3(
        weights.reduce((sum, row) => sum + row.grossKg, 0),
      ),
      totalLessKg: roundKg3(weights.reduce((sum, row) => sum + row.lessKg, 0)),
      totalNetKg: roundKg3(weights.reduce((sum, row) => sum + row.netKg, 0)),
    };
  }

  for (const kind of [
    "packing",
    "challan",
    "job_work_send",
    "job_work_receive",
  ] as const) {
    const path = PATHS[kind];
    app.get(`${path}/operations/:id`, async (c) =>
      c.json(
        await saveStatus(kind, c.req.param("id"), c.req.query("createdAt")),
      ),
    );

    app.get(path, async (c) => {
      const criteriaSchema = CRITERIA[kind];
      const parsed = criteriaSchema.safeParse(c.req.query());
      if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
      const criteria = parsed.data;
      const scope = await registerScope(
        { userId: data.user.id, authVersion: data.user.authVersion },
        `operation:${kind}`,
        criteria,
      );
      const cursor = readScopedCursor(
        c.req.query("cursor"),
        scope,
        operationCursorSchema,
      );
      if (cursor === null) return c.json({ error: "invalid_request" }, 400);

      const all = activeRecords(criteria.company, kind);
      const words = registerWords(criteria.q);
      const matching = all
        .filter((entry) =>
          matchesCriteria(
            kind,
            entry,
            criteria as z.infer<(typeof CRITERIA)[OperationKind]>,
            words,
          ),
        )
        .sort((a, b) => {
          const valOf = (item: Entry) => sortValue(item, criteria.sort);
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
      const sendProgress =
        kind === "job_work_send" ? sendProgressMap() : undefined;
      return c.json({
        records: page.map((record) => viewRecord(kind, record, sendProgress)),
        summary: summaryFor(kind, all, matching),
        next:
          last && start + page.length < matching.length
            ? {
                scope,
                id: last.id,
                date: last.date,
                value: sortValue(last, criteria.sort),
              }
            : null,
      });
    });

    if (kind !== "packing") {
      app.get(`${path}/stock`, (c) => {
        const companyQuery = z
          .string()
          .trim()
          .min(1)
          .safeParse(c.req.query("company"));
        if (!companyQuery.success)
          return c.json({ error: "invalid_request" }, 400);
        const company = companyQuery.data;
        if (kind === "job_work_receive") {
          const limitQuery = z.coerce
            .number()
            .int()
            .min(1)
            .max(200)
            .optional()
            .safeParse(c.req.query("limit"));
          if (!limitQuery.success)
            return c.json({ error: "invalid_request" }, 400);
          return c.json(
            receiveStock(
              company,
              c.req.query("q") ?? "",
              limitQuery.data ?? 50,
            ),
          );
        }
        const recordId = c.req.query("recordId");
        return c.json({
          stock: availablePacked(company, recordId).map(stockChoice),
        });
      });
    }

    if (kind === "challan") {
      app.get(`${path}/next-number`, (c) => {
        const company = c.req.query("company");
        const code = challanSeriesSchema.safeParse(c.req.query("series"));
        const dateQuery = z.iso
          .date()
          .optional()
          .safeParse(c.req.query("date"));
        if (
          !company ||
          !code.success ||
          isReservedSeriesCode(code.data) ||
          !dateQuery.success
        ) {
          return c.json({ error: "invalid_request" }, 400);
        }
        const format = seriesFormat(company, code.data);
        const { sequence } = nextDemoNumber(company, code.data, dateQuery.data);
        return c.json({
          number: formatOperationNumber(format.prefix, sequence, format.suffix),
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
        if (
          parsed.data.settings.some((item) => isReservedSeriesCode(item.series))
        ) {
          return c.json({ error: "invalid_request" }, 400);
        }
        if (!data.companies.some((co) => co.id === parsed.data.companyId)) {
          return c.json({ error: "not_found" }, 404);
        }
        for (const item of parsed.data.settings) {
          const key = `${parsed.data.companyId}:${item.series}`;
          const existing = seriesSettings.get(key);
          seriesSettings.set(key, {
            resetOnFinancialYear: item.resetOnFinancialYear,
            label: item.label,
            challanType: item.challanType ?? "",
            terms: item.terms,
            prefix:
              item.prefix === undefined
                ? (existing?.prefix ?? null)
                : item.prefix,
            suffix: item.suffix || null,
          });
        }
        return c.json({
          settings: listDemoSeriesSettings(parsed.data.companyId),
        });
      });
    }

    if (kind === "job_work_send") {
      app.get(`${path}/next-number`, (c) => {
        const company = c.req.query("company");
        const dateQuery = z.iso
          .date()
          .optional()
          .safeParse(c.req.query("date"));
        if (!company || !dateQuery.success)
          return c.json({ error: "invalid_request" }, 400);
        if (!data.companies.some((co) => co.id === company))
          return c.json({ error: "not_found" }, 404);
        const format = seriesFormat(company, JOB_WORK_SERIES.send);
        const { sequence } = nextDemoNumber(
          company,
          JOB_WORK_SERIES.send,
          dateQuery.data,
        );
        return c.json({
          number: formatOperationNumber(format.prefix, sequence, format.suffix),
        });
      });
      app.post(`${path}/:id/close`, async (c) => {
        const parsed = jobWorkSendCloseSchema.safeParse(
          await c.req.json<unknown>().catch(() => null),
        );
        if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
        const company = c.req.query("company");
        const row = records.get(c.req.param("id") ?? "");
        if (!row || row.kind !== kind || row.deletedAt || !isSend(row.record))
          return c.json({ error: "not_found" }, 404);
        if (company && row.record.companyId !== company)
          return c.json({ error: "not_found" }, 404);
        if (row.record.revision !== parsed.data.revision)
          throw new RegisterError("operation_revision_changed");
        if (row.record.closedManually === parsed.data.closed) {
          return c.json({ id: row.record.id });
        }
        const before = row.record;
        const record: JobWorkSendRecord = {
          ...before,
          closedManually: parsed.data.closed,
          revision: before.revision + 1,
          updatedAt: new Date().toISOString(),
        };
        change(kind, record, before, "edit", null);
        return c.json({ id: record.id });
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
      let restored: Entry;
      if (kind === "packing" || kind === "challan") {
        restored = restoreOperationSnapshot(
          kind,
          row.record,
          JSON.stringify(savedVersion.data),
          versionNum.data,
          now,
        );
      } else {
        const schema =
          kind === "job_work_send"
            ? jobWorkSendRecordSchema
            : jobWorkReceiveRecordSchema;
        const parsed = schema.safeParse(savedVersion.data);
        if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
        restored = {
          ...parsed.data,
          id: row.record.id,
          companyId: row.record.companyId,
          ...(kind === "job_work_send"
            ? { sendNo: (row.record as JobWorkSendRecord).sendNo }
            : { receiveNo: (row.record as JobWorkReceiveRecord).receiveNo }),
          financialYear:
            row.record.financialYear || financialYearLabel(parsed.data.date),
          revision: row.record.revision + 1,
          updatedAt: now,
          reason: `Restored version ${versionNum.data}`,
        } as Entry;
      }
      if (isChallan(restored)) {
        restored = {
          ...restored,
          ...resolveDemoChallanRefs(restored, {
            allowDeletedParty: true,
            allowDeletedColors: true,
            previousSeriesCode: isChallan(row.record)
              ? row.record.seriesCode
              : undefined,
          }),
        };
      } else if (isPacking(restored)) {
        restored = {
          ...restored,
          ...resolveDemoPackingRefs(restored, {
            allowDeletedParty: true,
            allowDeletedColors: true,
          }),
        };
      } else if (isSend(restored) && isSend(row.record)) {
        // A restored send keeps its worker and rows while receives link it.
        assertSendEditSafe(row.record, restored);
      } else if (isReceive(restored)) {
        const linkedSends = validateSendLinks(
          restored.companyId,
          restored.jobWorkerId,
          restored.sendLinks,
          isReceive(row.record) ? row.record.sendLinks : [],
        );
        restored = {
          ...restored,
          sendLinks: linkedSends.map((send) => ({
            sendId: send.id,
            sendNo: send.sendNo,
          })),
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
      const record = viewRecord(kind, row.record);
      if (kind === "packing") {
        const packing = record as PackingRecord;
        return c.json({
          record,
          lockedBoxIds: lockedBoxIds(packing),
          boxStatuses: packingAvailability(packing).boxStatuses,
        });
      }
      if (kind === "job_work_receive") {
        const receive = row.record as JobWorkReceiveRecord;
        return c.json({
          record,
          lockedBoxIds: lockedReceiveBoxIds(receive),
          ...linkedSendTotals(receive),
        });
      }
      return c.json({ record });
    });

    app.on(["POST", "PUT"], [path, `${path}/:id`], async (c) => {
      const pathId = c.req.param("id");
      const raw = await c.req.json<unknown>().catch(() => null);
      const parsed =
        kind === "packing"
          ? packingSaveSchema.safeParse(raw)
          : kind === "challan"
            ? challanSaveSchema.safeParse(raw)
            : kind === "job_work_send"
              ? jobWorkSendSaveSchema.safeParse(raw)
              : jobWorkReceiveSaveSchema.safeParse(raw);
      if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
      const input = parsed.data;
      if (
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
          if (kind === "packing") {
            const fields = (input as z.infer<typeof packingSaveSchema>).fields;
            const previous = isPacking(old) ? old : null;
            const resolved = resolveDemoPackingRefs(fields, {
              allowDeletedParty: previous?.customerId === fields.customerId,
              allowedDeletedColorIds:
                previous &&
                fields.colorId &&
                previous.colorId === fields.colorId
                  ? new Set([fields.colorId])
                  : new Set(),
            });
            record = await buildPackingRecord(
              {
                ...(input as z.infer<typeof packingSaveSchema>),
                fields: { ...fields, ...resolved },
              },
              previous,
              id,
              now,
              (boxCount) => {
                advanceBoxes = boxCount;
                return Promise.resolve(nextBoxSequence(fields.companyId));
              },
            );
            if (fields.sourceReceiveId) {
              const source = records.get(fields.sourceReceiveId);
              if (!source || !isReceive(source.record))
                throw new RegisterError("invalid_request", 400);
              let packedKg = packingTotals(
                record.boxes,
                record.tubeGrams,
                record.boxGrams,
              ).totalNetKg;
              for (const entry of records.values()) {
                if (
                  !entry.deletedAt &&
                  entry.kind === "packing" &&
                  isPacking(entry.record) &&
                  entry.record.id !== id &&
                  entry.record.sourceReceiveId === fields.sourceReceiveId
                )
                  packedKg += packingTotals(
                    entry.record.boxes,
                    entry.record.tubeGrams,
                    entry.record.boxGrams,
                  ).totalNetKg;
              }
              if (packedKg > source.record.totalGoodKg + 0.0005)
                throw new RegisterError("operation_stock_unavailable");
            }
          } else if (kind === "challan") {
            const fields = (input as z.infer<typeof challanSaveSchema>).fields;
            const previous = isChallan(old) ? old : null;
            const resolved = resolveDemoChallanRefs(fields, {
              allowDeletedParty: previous?.partyId === fields.partyId,
              allowedDeletedColorIds: previous
                ? new Set(
                    previous.rows.flatMap((row) =>
                      row.colorId ? [row.colorId] : [],
                    ),
                  )
                : new Set(),
              previousSeriesCode: previous?.seriesCode,
            });
            const { keys, sequence } = nextDemoNumber(
              fields.companyId,
              fields.seriesCode,
              fields.date,
            );
            if (!previous) nextSeries = { keys, sequence: sequence + 1 };
            const format = seriesFormat(fields.companyId, fields.seriesCode);
            record = buildChallanRecord(
              {
                ...(input as z.infer<typeof challanSaveSchema>),
                fields: { ...fields, ...resolved },
              },
              previous,
              id,
              now,
              previous?.challanNo ??
                formatOperationNumber(format.prefix, sequence, format.suffix),
            );
          } else if (kind === "job_work_send") {
            const save = input as z.infer<typeof jobWorkSendSaveSchema>;
            const fields = save.fields;
            const previous = isSend(old) ? old : null;
            resolveDemoPartyName(
              fields.jobWorkerId,
              previous?.jobWorkerId === fields.jobWorkerId,
            );
            validateColors(
              fields.rows.map((row) => row.colorId),
              {
                allowedDeletedColorIds: previous
                  ? new Set(
                      previous.rows.flatMap((row) =>
                        row.colorId ? [row.colorId] : [],
                      ),
                    )
                  : new Set(),
              },
            );
            const { keys, sequence } = nextDemoNumber(
              fields.companyId,
              JOB_WORK_SERIES.send,
              fields.date,
            );
            if (!previous) nextSeries = { keys, sequence: sequence + 1 };
            const format = seriesFormat(fields.companyId, JOB_WORK_SERIES.send);
            record = buildSendRecord(
              save,
              previous,
              id,
              now,
              previous?.sendNo ??
                formatOperationNumber(format.prefix, sequence, format.suffix),
            );
            if (previous) {
              assertSendEditSafe(previous, record as JobWorkSendRecord);
            }
          } else {
            const save = input as z.infer<typeof jobWorkReceiveSaveSchema>;
            const fields = save.fields;
            const previous = isReceive(old) ? old : null;
            resolveDemoPartyName(
              fields.jobWorkerId,
              previous?.jobWorkerId === fields.jobWorkerId,
            );
            validateColors(
              fields.rows.map((row) => row.colorId),
              {
                allowedDeletedColorIds: previous
                  ? new Set(
                      previous.rows.flatMap((row) =>
                        row.colorId ? [row.colorId] : [],
                      ),
                    )
                  : new Set(),
              },
            );
            const linkedSends = validateSendLinks(
              fields.companyId,
              fields.jobWorkerId,
              fields.sendLinks,
              previous?.sendLinks ?? [],
            );
            const { keys, sequence } = nextDemoNumber(
              fields.companyId,
              JOB_WORK_SERIES.receive,
              fields.date,
            );
            if (!previous) nextSeries = { keys, sequence: sequence + 1 };
            const format = seriesFormat(
              fields.companyId,
              JOB_WORK_SERIES.receive,
            );
            record = buildReceiveRecord(
              {
                ...save,
                fields: {
                  ...fields,
                  sendLinks: linkedSends.map((send) => ({
                    sendId: send.id,
                    sendNo: send.sendNo,
                  })),
                },
              },
              previous,
              id,
              now,
              previous?.receiveNo ??
                formatOperationNumber(format.prefix, sequence, format.suffix),
              (boxCount) => {
                advanceBoxes = boxCount;
                return nextBoxSequence(fields.companyId);
              },
            );
          }
          applyStock(old, record);
          advanceBoxSequence(record.companyId, advanceBoxes);
          if (nextSeries) {
            for (const key of nextSeries.keys) {
              numbers.set(
                key,
                Math.max(numbers.get(key) ?? 1, nextSeries.sequence),
              );
            }
          }
          if (kind === "job_work_receive" && isReceive(record)) {
            if (record.closeLinkedSends) {
              for (const link of record.sendLinks) {
                const sendRow = records.get(link.sendId);
                if (
                  !sendRow ||
                  sendRow.deletedAt ||
                  !isSend(sendRow.record) ||
                  sendRow.record.closedManually
                )
                  continue;
                const before = sendRow.record;
                const closed: JobWorkSendRecord = {
                  ...before,
                  closedManually: true,
                  revision: before.revision + 1,
                  updatedAt: now,
                };
                change("job_work_send", closed, before, "edit", null);
              }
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
      const company = z
        .string()
        .trim()
        .min(1)
        .max(36)
        .safeParse(c.req.query("company"));
      if (!company.success) return c.json({ error: "invalid_request" }, 400);
      const row = records.get(c.req.param("id") ?? "");
      if (
        !row ||
        row.kind !== kind ||
        !row.deletedAt ||
        row.deletedAt <= historyCutoff() ||
        row.record.companyId !== company.data
      ) {
        return c.json({ error: "not_found" }, 404);
      }
      const record = {
        ...row.record,
        revision: row.record.revision + 1,
        updatedAt: new Date().toISOString(),
      };
      if (kind === "challan" && isChallan(record)) {
        assertCustomChallanStandalone(record);
      }
      if (kind === "job_work_receive" && isReceive(record)) {
        // Restoring keeps the links the binned receive already had, but they
        // must still name live sends of the same worker and firm.
        const linkedSends = validateSendLinks(
          record.companyId,
          record.jobWorkerId,
          record.sendLinks,
          record.sendLinks,
        );
        record.sendLinks = linkedSends.map((send) => ({
          sendId: send.id,
          sendNo: send.sendNo,
        }));
      }
      applyStock(null, record);
      change(kind, record, null, "restore", null);
      return c.json({ status: "restored" });
    });
  }

  function colorRecipeFields(
    input: ColorRecipeInput,
    existing?: DemoColorRecipe,
  ) {
    const quality =
      data.masters.find(
        (master) => master.kind === "quality" && master.id === input.qualityId,
      ) ??
      (existing && input.qualityId === existing.qualityId
        ? deletedOrActiveMaster(input.qualityId, "quality")
        : null);
    const color =
      data.masters.find(
        (master) => master.kind === "color" && master.id === input.colorId,
      ) ??
      (existing && input.colorId === existing.colorId
        ? deletedOrActiveMaster(input.colorId, "color")
        : null);
    if (quality?.kind !== "quality" || color?.kind !== "color") return null;
    return {
      qualityId: quality.id,
      denier: quality.name,
      colorId: color.id,
      colorName: color.name,
      note: input.note,
    };
  }

  function activeColorRecipeDuplicate(
    qualityId: string,
    colorId: string,
    excludeId?: string,
  ) {
    return colorRecipes.some(
      (row) =>
        !row.deletedAt &&
        row.id !== excludeId &&
        row.qualityId === qualityId &&
        row.colorId === colorId,
    );
  }

  // Recipes resolve the quality and color names live from the masters at read
  // time, including binned masters, matching the production join.
  function presentColorRecipe(recipe: DemoColorRecipe): ColorRecipeRecord {
    const quality = deletedOrActiveMaster(recipe.qualityId, "quality");
    const color = deletedOrActiveMaster(recipe.colorId, "color");
    return {
      id: recipe.id,
      qualityId: recipe.qualityId,
      denier: quality?.kind === "quality" ? quality.name : recipe.denier,
      colorId: recipe.colorId,
      colorName: color?.kind === "color" ? color.name : recipe.colorName,
      note: recipe.note,
      createdAt: recipe.createdAt,
      updatedAt: recipe.updatedAt,
    };
  }

  app.get("/color-recipes", (c) => {
    const items = sortColorRecipes(
      colorRecipes
        .filter((recipe) => !recipe.deletedAt)
        .map(presentColorRecipe),
    );
    return c.json({ items });
  });
  app.post("/color-recipes", async (c) => {
    const parsed = colorRecipeInputSchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const fields = colorRecipeFields(parsed.data);
    if (!fields) return c.json({ error: "invalid_request" }, 400);
    if (activeColorRecipeDuplicate(fields.qualityId, fields.colorId)) {
      return c.json({ error: "color_recipe_taken" }, 409);
    }
    const now = new Date().toISOString();
    const item: DemoColorRecipe = {
      id: crypto.randomUUID(),
      ...fields,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    colorRecipes.push(item);
    return c.json({ item: presentColorRecipe(item) }, 201);
  });
  app.put("/color-recipes/:id", async (c) => {
    const index = colorRecipes.findIndex(
      (row) => row.id === c.req.param("id") && !row.deletedAt,
    );
    if (index < 0) return c.json({ error: "not_found" }, 404);
    const parsed = colorRecipeInputSchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const existing = colorRecipes[index];
    if (!existing) return c.json({ error: "not_found" }, 404);
    const fields = colorRecipeFields(parsed.data, existing);
    if (!fields) return c.json({ error: "invalid_request" }, 400);
    if (
      activeColorRecipeDuplicate(fields.qualityId, fields.colorId, existing.id)
    ) {
      return c.json({ error: "color_recipe_taken" }, 409);
    }
    const item: DemoColorRecipe = {
      ...existing,
      ...fields,
      updatedAt: new Date().toISOString(),
    };
    colorRecipes.splice(index, 1, item);
    return c.json({ item: presentColorRecipe(item) });
  });
  app.delete("/color-recipes/:id", (c) => {
    const row = colorRecipes.find(
      (recipe) => recipe.id === c.req.param("id") && !recipe.deletedAt,
    );
    if (!row) return c.json({ error: "not_found" }, 404);
    const now = new Date().toISOString();
    row.deletedAt = now;
    row.updatedAt = now;
    return c.body(null, 204);
  });
  app.post("/recycle-bin/color_recipe/:id/restore", (c) => {
    const row = colorRecipes.find((recipe) => recipe.id === c.req.param("id"));
    if (!row || !row.deletedAt || row.deletedAt <= historyCutoff()) {
      return c.json({ error: "not_found" }, 404);
    }
    const fields = colorRecipeFields({
      qualityId: row.qualityId,
      colorId: row.colorId,
      note: row.note,
    });
    if (!fields) return c.json({ error: "invalid_request" }, 400);
    if (activeColorRecipeDuplicate(row.qualityId, row.colorId, row.id)) {
      return c.json({ error: "color_recipe_taken" }, 409);
    }
    row.deletedAt = null;
    row.updatedAt = new Date().toISOString();
    return c.json({ status: "restored" });
  });

  const deadline = (at: string) =>
    new Date(
      Date.parse(at) + (Date.now() - Date.parse(historyCutoff())),
    ).toISOString();

  function recycleItems(company?: string): RecycleItem[] {
    const items: RecycleItem[] = [];
    for (const row of records.values()) {
      if (!row.deletedAt || row.deletedAt <= historyCutoff()) continue;
      const record = row.record;
      if (company !== undefined && record.companyId !== company) continue;
      items.push({
        entity: row.kind,
        id: record.id,
        deletedAt: row.deletedAt,
        purgeAt: deadline(row.deletedAt),
        title: isPacking(record)
          ? record.lotNo || "Packing entry"
          : isChallan(record)
            ? `${record.challanNo} · ${record.partyName}`
            : isSend(record)
              ? `${record.sendNo} · ${record.jobWorkerName}`
              : `${(record as JobWorkReceiveRecord).receiveNo} · ${(record as JobWorkReceiveRecord).jobWorkerName}`,
        description: `${fmtDay(record.date)} · ${fmtKg(
          isPacking(record)
            ? packingTotals(record.boxes, record.tubeGrams, record.boxGrams)
                .totalNetKg
            : record.totalNetKg,
        )} kg`,
        companyName:
          data.companies.find((company) => company.id === record.companyId)
            ?.name ?? null,
      });
    }
    for (const row of colorRecipes) {
      if (!row.deletedAt || row.deletedAt <= historyCutoff()) continue;
      const live = presentColorRecipe(row);
      items.push({
        entity: "color_recipe",
        id: row.id,
        deletedAt: row.deletedAt,
        purgeAt: deadline(row.deletedAt),
        title: `${live.denier} · ${live.colorName}`,
        description: row.note || "No note",
        companyName: null,
      });
    }
    return items;
  }

  function listActiveRecords<K extends OperationKind>(
    kind: K,
    companyId: string,
  ): OperationRecords[K][] {
    const out: OperationRecords[K][] = [];
    const sendProgress =
      kind === "job_work_send" ? sendProgressMap() : undefined;
    for (const row of records.values()) {
      if (
        !row.deletedAt &&
        row.kind === kind &&
        row.record.companyId === companyId
      ) {
        out.push(
          viewRecord(kind, row.record as OperationRecords[K], sendProgress),
        );
      }
    }
    return out;
  }

  return {
    app,
    recycleItems,
    listActiveRecords,
    sendPendingKg: pendingKgOf,
    availableStock: (company: string) => availablePacked(company),
  };
}
