import { Hono } from "hono";
import { z } from "zod";
import {
  CHALLAN_SERIES,
  CHALLAN_SERIES_LABELS,
  JOB_WORK_SERIES,
  JOB_WORK_SERIES_LABELS,
  challanDraftFieldsSchema,
  challanDraftRecordSchema,
  challanDraftSaveSchema,
  draftToChallanFields,
  draftToJobWorkFields,
  challanRegisterCriteriaSchema,
  challanSaveSchema,
  challanSeriesSchema,
  challanSeriesSettingsSaveSchema,
  financialYearKey,
  financialYearLabel,
  fmtDay,
  fmtKg,
  formatOperationNumber,
  operationCursorSchema,
  operationDeleteSchema,
  roundKg3,
  stockOperationReferenceSchema,
  type ChallanDraftRecord,
  type ChallanDraftSave,
  type ChallanRecord,
  type ChallanSeriesSetting,
  type ChallanType,
  type RecycleItem,
} from "@kataria-syntex/shared";
import {
  DC_BOX_COUNTER,
  LOT_COUNTER,
  isReservedSeriesCode,
} from "@kataria-syntex/shared/flow-core";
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
  RegisterError,
} from "../../src/server/modules/operation-register-rules.ts";
import type { createDemoRecords } from "./content/records.ts";

const DAY = 86_400_000;
const recycleCutoff = () => new Date(Date.now() - 30 * DAY).toISOString();

type Entry = ChallanRecord;
type DemoColorRecipe = ColorRecipeRecord & { deletedAt: string | null };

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

function isChallan(record: Entry | null): record is ChallanRecord {
  return Boolean(record && "challanNo" in record);
}

function recordNumber(record: Entry): string | null {
  return isChallan(record) ? record.challanNo : null;
}
function recordSeries(record: Entry): string | null {
  return isChallan(record) ? record.seriesCode : null;
}

export type DemoFlowHooks = {
  peekCounter: (company: string, series: string) => number;
  takeCounter: (company: string, series: string) => number;
  bumpCounterPast: (company: string, series: string, raw: string) => void;
  getLotNo: (company: string, lotId: string) => string | null;
  syncDeliveryChallan: (
    company: string,
    recordId: string,
    rows: readonly ChallanRecord["rows"][number][],
    tareItems: ChallanRecord["tareItems"],
    finishLineIds: readonly string[],
    now: string,
  ) => void;
  setDeliveryLinesDeleted: (recordId: string, deletedAt: string | null) => void;
  reopenFinishedBy: (company: string, challanId: string, now: string) => void;
  saveRecord: (rawInput: unknown, id: string | null) => { id: string };
};

export function demoOperationRegisters(
  data: ReturnType<typeof createDemoRecords>,
  findOrder?: (
    id: string,
  ) => { companyId: string; orderNo: string; partyId?: string } | null,
  findMaster: (id: string) => MasterRecord | null = () => null,
  getFlow?: () => DemoFlowHooks | null,
  findOrderLine?: (
    lineId: string,
  ) => { companyId: string; orderId: string; partyId: string } | null,
) {
  const app = new Hono();
  const records = new Map<
    string,
    {
      kind: "challan";
      record: ChallanRecord;
      deletedAt: string | null;
    }
  >();
  const drafts = new Map<string, ChallanDraftRecord>();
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
  let nextWrite = Promise.resolve();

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
    const flowSeq =
      series === JOB_WORK_SERIES.send
        ? (getFlow?.()?.peekCounter(company, JOB_WORK_SERIES.send) ?? undefined)
        : undefined;
    if (existingSeq !== undefined || flowSeq !== undefined) {
      return { keys, sequence: Math.max(existingSeq ?? 1, flowSeq ?? 1) };
    }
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
    allowMissingLocation?: boolean;
    fallbackLocationLabel?: string;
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

  function resolveDemoDeliveryLocation(
    partyId: string,
    deliveryLocationId: string | null,
    allowDeletedParty: boolean,
    options: {
      allowMissing?: boolean;
      fallbackLabel?: string;
    } = {},
  ): { address: string } {
    if (!deliveryLocationId) return { address: "" };
    const { master } = findDemoParty(partyId);
    const fallback =
      !master && allowDeletedParty
        ? deletedOrActiveMaster(partyId, "party")
        : null;
    const partyMaster =
      master ?? (fallback?.kind === "party" ? fallback : null);
    const location = partyMaster?.locations.find(
      (loc) => loc.id === deliveryLocationId,
    );
    if (!location) {
      if (options.allowMissing)
        return {
          address: options.fallbackLabel ?? "",
        };
      throw new RegisterError("invalid_request", 400);
    }
    return { address: location.address };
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
    if (!partyName) {
      throw new RegisterError("invalid_request", 400);
    }
    const location = resolveDemoDeliveryLocation(
      fields.partyId,
      fields.deliveryLocationId,
      Boolean(options.allowDeletedParty),
      {
        allowMissing: options.allowMissingLocation,
        fallbackLabel: options.fallbackLocationLabel,
      },
    );

    validateColors(
      fields.rows.map((r) => r.colorId),
      options,
    );
    return {
      partyName,
      deliveryLocationLabel: location.address,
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

  function change(record: ChallanRecord, deletedAt: string | null) {
    records.set(record.id, { kind: "challan", record, deletedAt });
  }

  function activeRecords(company: string): ChallanRecord[] {
    const out: ChallanRecord[] = [];
    for (const row of records.values()) {
      if (!row.deletedAt && row.record.companyId === company)
        out.push(row.record);
    }
    return out;
  }

  // Load the sample records in date order.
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
    });
    const series = recordSeries(seed.record);
    const number = recordNumber(seed.record);
    if (series && number) rememberNumber(seed.record.companyId, series, number);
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

  function draftKindOf(record: Pick<ChallanDraftRecord, "challanType">) {
    return record.challanType === "job_work" ? "job_work" : "challan";
  }

  function draftRecordFrom(
    fields: ChallanDraftSave["fields"],
    company: string,
    id: string,
    revision: number,
    createdAt: string,
    updatedAt: string,
  ): ChallanDraftRecord {
    const parsed = challanDraftFieldsSchema.parse({
      ...fields,
      companyId: company,
    });
    const seen = new Set<string>();
    const rows = parsed.rows.map((row) => {
      let key = row.key.trim();
      if (!key || seen.has(key)) key = crypto.randomUUID();
      seen.add(key);
      return { ...row, key };
    });
    return challanDraftRecordSchema.parse({
      ...parsed,
      rows,
      companyId: company,
      id,
      revision,
      createdAt,
      updatedAt,
    });
  }

  function draftCompany(
    input: ChallanDraftSave,
    queryCompany: string | undefined,
  ): string {
    const company = input.companyId ?? input.fields.companyId ?? queryCompany;
    if (!company) throw new RegisterError("invalid_request", 400);
    if (!data.companies.some((row) => row.id === company)) {
      throw new RegisterError("not_found", 404);
    }
    return company;
  }

  app.get("/challans/drafts", (c) => {
    const company = c.req.query("company");
    const kind = c.req.query("kind");
    if (
      !company ||
      (kind !== undefined && kind !== "challan" && kind !== "job_work")
    ) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const items = [...drafts.values()]
      .filter((draft) => draft.companyId === company)
      .filter((draft) =>
        kind === undefined ? true : draftKindOf(draft) === kind,
      )
      .sort(
        (a, b) =>
          b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id),
      );
    return c.json({ drafts: items });
  });

  app.get("/challans/drafts/:id", (c) => {
    const company = c.req.query("company");
    if (!company) return c.json({ error: "invalid_request" }, 400);
    const draft = drafts.get(c.req.param("id"));
    if (!draft || draft.companyId !== company) {
      return c.json({ error: "not_found" }, 404);
    }
    return c.json({ draft });
  });

  app.post("/challans/drafts", async (c) => {
    const parsed = challanDraftSaveSchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const company = draftCompany(parsed.data, c.req.query("company"));
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const draft = draftRecordFrom(parsed.data.fields, company, id, 1, now, now);
    drafts.set(id, draft);
    return c.json({ id, draft }, 201);
  });

  app.put("/challans/drafts/:id", async (c) => {
    const parsed = challanDraftSaveSchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const company = draftCompany(parsed.data, c.req.query("company"));
    const id = c.req.param("id");
    const previous = drafts.get(id);
    if (!previous || previous.companyId !== company) {
      return c.json({ error: "not_found" }, 404);
    }
    if (
      parsed.data.revision !== undefined &&
      parsed.data.revision !== null &&
      previous.revision !== parsed.data.revision
    ) {
      throw new RegisterError("operation_revision_changed");
    }
    const now = new Date().toISOString();
    const draft = draftRecordFrom(
      parsed.data.fields,
      company,
      id,
      previous.revision + 1,
      previous.createdAt,
      now,
    );
    drafts.set(id, draft);
    return c.json({ id, draft });
  });

  app.delete("/challans/drafts/:id", (c) => {
    const company = c.req.query("company");
    if (!company) return c.json({ error: "invalid_request" }, 400);
    const id = c.req.param("id");
    const previous = drafts.get(id);
    if (!previous || previous.companyId !== company) {
      return c.json({ error: "not_found" }, 404);
    }
    drafts.delete(id);
    return c.body(null, 204);
  });

  app.post("/challans/drafts/:id/convert", async (c) => {
    const company = c.req.query("company");
    if (!company) return c.json({ error: "invalid_request" }, 400);
    const id = c.req.param("id");
    const draft = drafts.get(id);
    if (!draft || draft.companyId !== company) {
      return c.json({ error: "not_found" }, 404);
    }
    if (draft.challanType === "job_work") {
      const flow = getFlow?.() ?? null;
      if (!flow) return c.json({ error: "invalid_request" }, 400);
      const saved = flow.saveRecord(
        {
          revision: null,
          reason: "",
          fields: draftToJobWorkFields(draft),
        },
        null,
      );
      drafts.delete(draft.id);
      return c.json({ id: saved.id }, 201);
    }
    const body = {
      revision: null,
      reason: "",
      draftId: draft.id,
      fields: draftToChallanFields(draft),
    };
    const forwarded = new Request(new URL("/challans", "http://demo.local"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Operation-Id": c.req.header("x-operation-id") ?? crypto.randomUUID(),
        "X-Operation-Created-At":
          c.req.header("x-operation-created-at") ?? new Date().toISOString(),
      },
      body: JSON.stringify(body),
    });
    return app.fetch(forwarded);
  });

  function haystack(record: ChallanRecord): string {
    return [
      record.date,
      record.challanNo,
      record.seriesCode,
      record.financialYear,
      record.partyName,
      record.deliveryLocationLabel,
      record.customHeading,
      record.remarks,
      ...record.rows.flatMap((r) => [r.lotNo, r.boxNo, r.denier, r.colorLabel]),
    ]
      .join(" ")
      .toLowerCase();
  }

  function matchesCriteria(
    record: ChallanRecord,
    criteria: z.infer<typeof challanRegisterCriteriaSchema>,
    words: string[],
  ): boolean {
    if (criteria.first && record.date < criteria.first) return false;
    if (criteria.last && record.date > criteria.last) return false;
    if (criteria.challanType && record.challanType !== criteria.challanType)
      return false;
    if (!words.length) return true;
    return words.every((word) => haystack(record).includes(word));
  }

  function sortValue(
    record: ChallanRecord,
    sort: string,
  ): string | number | null {
    if (sort === "netKg") return record.totalNetKg;
    if (sort === "challanNo") return record.challanNo.toLowerCase() || null;
    if (sort === "partyName") return record.partyName.toLowerCase() || null;
    return record.date;
  }

  function summaryFor(all: ChallanRecord[], matching: ChallanRecord[]) {
    return {
      total: all.length,
      count: matching.length,
      totalRows: matching.reduce((sum, row) => sum + row.totalRows, 0),
      totalNetKg: roundKg3(
        matching.reduce((sum, row) => sum + row.totalNetKg, 0),
      ),
    };
  }

  const kind = "challan" as const;
  const path = "/challans";

  app.get(`${path}/operations/:id`, async (c) =>
    c.json(await saveStatus(kind, c.req.param("id"), c.req.query("createdAt"))),
  );

  app.get(path, async (c) => {
    const parsed = challanRegisterCriteriaSchema.safeParse(c.req.query());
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

    const all = activeRecords(criteria.company);
    const words = registerWords(criteria.q);
    const matching = all
      .filter((entry) => matchesCriteria(entry, criteria, words))
      .sort((a, b) => {
        const valOf = (item: ChallanRecord) => sortValue(item, criteria.sort);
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
    return c.json({
      records: page,
      summary: summaryFor(all, matching),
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

  app.get(`${path}/next-number`, (c) => {
    const company = c.req.query("company");
    const code = challanSeriesSchema.safeParse(c.req.query("series"));
    const dateQuery = z.iso.date().optional().safeParse(c.req.query("date"));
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
    const dateQuery = z.iso.date().optional().safeParse(c.req.query("date"));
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
          item.prefix === undefined ? (existing?.prefix ?? null) : item.prefix,
        suffix: item.suffix || null,
      });
    }
    return c.json({
      settings: listDemoSeriesSettings(parsed.data.companyId),
    });
  });

  app.get(`${path}/:id`, (c) => {
    const row = records.get(c.req.param("id") ?? "");
    if (
      !row ||
      row.deletedAt ||
      row.record.companyId !== c.req.query("company")
    ) {
      return c.json({ error: "not_found" }, 404);
    }
    return c.json({ record: row.record });
  });

  app.on(["POST", "PUT"], [path, `${path}/:id`], async (c) => {
    const pathId = c.req.param("id");
    const raw = await c.req.json<unknown>().catch(() => null);
    const parsed = challanSaveSchema.safeParse(raw);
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
        const draftId = input.draftId ?? null;
        if (draftId && pathId !== undefined) {
          throw new RegisterError("invalid_request", 400);
        }
        const draft = draftId ? drafts.get(draftId) : null;
        if (
          draftId &&
          (!draft ||
            draft.companyId !== input.fields.companyId ||
            draft.challanType === "job_work")
        ) {
          throw new RegisterError("not_found", 404);
        }
        const previous = existing?.record ?? null;
        const now = new Date().toISOString();
        const fields = input.fields;
        const resolved = resolveDemoChallanRefs(fields, {
          allowDeletedParty: previous?.partyId === fields.partyId,
          allowMissingLocation:
            previous !== null &&
            previous.partyId === fields.partyId &&
            fields.deliveryLocationId !== null &&
            previous.deliveryLocationId === fields.deliveryLocationId,
          fallbackLocationLabel: previous?.deliveryLocationLabel,
          allowedDeletedColorIds: previous
            ? new Set(
                previous.rows.flatMap((row) =>
                  row.colorId ? [row.colorId] : [],
                ),
              )
            : new Set(),
          previousSeriesCode: previous?.seriesCode,
        });
        const flow = getFlow?.() ?? null;
        const autoLotByKey = new Map<string, string>();
        const numberedRows = fields.rows.map((row) => {
          let orderId = row.orderId ?? null;
          const orderLineId = row.orderLineId ?? null;
          const lotId = row.lotId ?? null;
          if (orderLineId && findOrderLine) {
            const line = findOrderLine(orderLineId);
            if (
              !line ||
              line.companyId !== fields.companyId ||
              line.partyId !== fields.partyId
            ) {
              throw new RegisterError("invalid_request", 400);
            }
            if (orderId && orderId !== line.orderId) {
              throw new RegisterError("invalid_request", 400);
            }
            orderId = line.orderId;
          } else if (orderId && findOrder) {
            const order = findOrder(orderId);
            if (
              !order ||
              order.companyId !== fields.companyId ||
              (order.partyId && order.partyId !== fields.partyId)
            ) {
              throw new RegisterError("invalid_request", 400);
            }
          }
          let lotNo = row.lotNo.trim();
          if (!lotNo) {
            const linkedLotNo =
              lotId && flow ? flow.getLotNo(fields.companyId, lotId) : null;
            if (linkedLotNo) {
              lotNo = linkedLotNo;
            } else {
              const lotKey = row.lotKey?.trim() || null;
              const shared = lotKey ? autoLotByKey.get(lotKey) : undefined;
              if (shared) {
                lotNo = shared;
              } else {
                lotNo = flow
                  ? String(flow.takeCounter(fields.companyId, LOT_COUNTER))
                  : "";
                if (lotKey && lotNo) autoLotByKey.set(lotKey, lotNo);
              }
            }
          } else if (flow) {
            flow.bumpCounterPast(fields.companyId, LOT_COUNTER, lotNo);
          }
          let boxNo = row.boxNo.trim();
          if (!boxNo) {
            boxNo = flow
              ? String(flow.takeCounter(fields.companyId, DC_BOX_COUNTER))
              : "";
          } else if (flow) {
            flow.bumpCounterPast(fields.companyId, DC_BOX_COUNTER, boxNo);
          }
          return {
            ...row,
            boxNo,
            lotNo,
            orderId,
            orderLineId,
            lotId,
            lotKey: null,
          };
        });
        const { keys, sequence } = nextDemoNumber(
          fields.companyId,
          fields.seriesCode,
          fields.date,
        );
        const format = seriesFormat(fields.companyId, fields.seriesCode);
        const record = buildChallanRecord(
          {
            ...input,
            fields: { ...fields, ...resolved, rows: numberedRows },
          },
          previous,
          id,
          now,
          previous?.challanNo ??
            formatOperationNumber(format.prefix, sequence, format.suffix),
        );
        if (fields.challanType === "delivery" && flow) {
          flow.syncDeliveryChallan(
            fields.companyId,
            id,
            numberedRows,
            fields.tareItems,
            input.finishLineIds ?? [],
            now,
          );
        }
        if (!previous) {
          for (const key of keys) {
            numbers.set(key, Math.max(numbers.get(key) ?? 1, sequence + 1));
          }
        }
        change(record, null);
        if (draftId) drafts.delete(draftId);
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
      row.deletedAt ||
      row.record.companyId !== c.req.query("company")
    ) {
      return c.json({ error: "not_found" }, 404);
    }
    if (row.record.revision !== input.data.revision) {
      throw new RegisterError("operation_revision_changed");
    }
    const now = new Date().toISOString();
    const flow = getFlow?.() ?? null;
    flow?.setDeliveryLinesDeleted(row.record.id, now);
    flow?.reopenFinishedBy(row.record.companyId, row.record.id, now);
    change(
      {
        ...row.record,
        updatedAt: now,
        revision: row.record.revision + 1,
      },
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
      !row.deletedAt ||
      row.deletedAt <= recycleCutoff() ||
      row.record.companyId !== company.data
    ) {
      return c.json({ error: "not_found" }, 404);
    }
    const record = {
      ...row.record,
      revision: row.record.revision + 1,
      updatedAt: new Date().toISOString(),
    };
    assertCustomChallanStandalone(record);
    change(record, null);
    return c.json({ status: "restored" });
  });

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
      swatchHex: input.swatchHex,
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
      swatchHex: recipe.swatchHex,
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
    if (!row || !row.deletedAt || row.deletedAt <= recycleCutoff()) {
      return c.json({ error: "not_found" }, 404);
    }
    const qualityActive = data.masters.some(
      (master) => master.kind === "quality" && master.id === row.qualityId,
    );
    const colorActive = data.masters.some(
      (master) => master.kind === "color" && master.id === row.colorId,
    );
    if (!qualityActive || !colorActive) {
      const qualityExists = findMaster(row.qualityId)?.kind === "quality";
      const colorExists = findMaster(row.colorId)?.kind === "color";
      return qualityExists && colorExists
        ? c.json({ error: "color_recipe_master_binned" }, 409)
        : c.json({ error: "invalid_request" }, 400);
    }
    const fields = colorRecipeFields({
      qualityId: row.qualityId,
      colorId: row.colorId,
      note: row.note,
      swatchHex: row.swatchHex,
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
    new Date(Date.parse(at) + 30 * DAY).toISOString();

  function recycleItems(company?: string): RecycleItem[] {
    const items: RecycleItem[] = [];
    for (const row of records.values()) {
      if (!row.deletedAt || row.deletedAt <= recycleCutoff()) continue;
      const record = row.record;
      if (company !== undefined && record.companyId !== company) continue;
      items.push({
        entity: row.kind,
        id: record.id,
        deletedAt: row.deletedAt,
        purgeAt: deadline(row.deletedAt),
        title: `${record.challanNo} · ${record.partyName}`,
        description: `${fmtDay(record.date)} · ${fmtKg(record.totalNetKg)} kg`,
        companyName:
          data.companies.find((company) => company.id === record.companyId)
            ?.name ?? null,
      });
    }
    for (const row of colorRecipes) {
      if (!row.deletedAt || row.deletedAt <= recycleCutoff()) continue;
      const live = presentColorRecipe(row);
      items.push({
        entity: "color_recipe",
        id: row.id,
        deletedAt: row.deletedAt,
        purgeAt: deadline(row.deletedAt),
        title: `${live.denier} · ${live.colorName}`,
        description: row.note || "No note",
        companyName: null,
        swatchHex: live.swatchHex,
      });
    }
    return items;
  }

  function listActiveRecords(
    _kind: "challan",
    companyId: string,
  ): ChallanRecord[] {
    return activeRecords(companyId);
  }

  function exportState() {
    return {
      records: [...records.entries()].map(([id, entry]) => ({
        id,
        kind: entry.kind,
        record: structuredClone(entry.record),
        deletedAt: entry.deletedAt,
      })),
      drafts: [...drafts.values()].map((d) => structuredClone(d)),
      colorRecipes: colorRecipes.map((r) => structuredClone(r)),
      numbers: Object.fromEntries(numbers.entries()),
      seriesSettings: Object.fromEntries(
        [...seriesSettings.entries()].map(([k, v]) => [k, { ...v }]),
      ),
    };
  }
  function replaceState(state: {
    records: readonly {
      id: string;
      kind: "challan";
      record: ChallanRecord;
      deletedAt: string | null;
    }[];
    drafts: readonly ChallanDraftRecord[];
    colorRecipes: readonly DemoColorRecipe[];
    numbers: Record<string, number>;
    seriesSettings: Record<
      string,
      {
        resetOnFinancialYear: boolean;
        label: string;
        challanType: string;
        terms: string;
        prefix: string | null;
        suffix: string | null;
      }
    >;
  }) {
    records.clear();
    for (const entry of state.records) {
      records.set(entry.id, {
        kind: entry.kind,
        record: structuredClone(entry.record),
        deletedAt: entry.deletedAt,
      });
    }
    drafts.clear();
    for (const d of state.drafts) {
      drafts.set(d.id, structuredClone(d));
    }
    colorRecipes.length = 0;
    for (const r of state.colorRecipes) {
      colorRecipes.push(structuredClone(r));
    }
    numbers.clear();
    for (const [k, v] of Object.entries(state.numbers)) {
      if (Number.isSafeInteger(v) && v >= 1) numbers.set(k, v);
    }
    seriesSettings.clear();
    for (const [k, v] of Object.entries(state.seriesSettings)) {
      seriesSettings.set(k, { ...v });
    }
  }

  function consumeJobWorkDraft(
    companyId: string,
    draftId: string,
    commit = true,
  ): boolean {
    const draft = drafts.get(draftId);
    if (
      !draft ||
      draft.companyId !== companyId ||
      draft.challanType !== "job_work"
    ) {
      return false;
    }
    if (commit) drafts.delete(draftId);
    return true;
  }

  return {
    app,
    recycleItems,
    listActiveRecords,
    consumeJobWorkDraft,
    exportState,
    replaceState,
  };
}
