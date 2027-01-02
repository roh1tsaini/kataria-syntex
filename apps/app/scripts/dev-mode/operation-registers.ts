import { newRecordId } from "@kataria-syntex/shared/record-id";
import { Hono } from "hono";
import { z } from "zod";
import {
  challanDraftSaveSchema,
  challanRegisterCriteriaSchema,
  challanSaveSchema,
  challanTypeSaveSchema,
  operationCursorSchema,
  operationDeleteSchema,
  roundKg,
  typedChallanNumberSchema,
  type ChallanDraftRecord,
  type ChallanDraftSave,
  type ChallanRecord,
  type ChallanRegisterRecord,
  type ChallanSummary,
  type RecycleItem,
} from "@kataria-syntex/shared";
import { DC_BOX_COUNTER, LOT_COUNTER } from "@kataria-syntex/shared/flow-core";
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
  buildDraftRecord,
  draftKind,
  RegisterError,
} from "../../src/server/modules/operation-register-rules.ts";
import {
  binItem,
  challanBinItem,
} from "../../src/server/modules/recycle-bin-rules.ts";
import type { JobWorkRecord } from "@kataria-syntex/shared/job-work-flow";
import { canEdit, canView } from "@kataria-syntex/shared/access";
import { isFixedChallan } from "@kataria-syntex/shared/challan-core";
import type { DevChallanTypes, DevPrintedChallan } from "./challan-types.ts";
import type { DevRecords } from "./records.ts";
import { createDevSaves } from "./save-once.ts";

const DAY = 86_400_000;
const recycleCutoff = () => new Date(Date.now() - 30 * DAY).toISOString();

type DevColorRecipe = ColorRecipeRecord & { deletedAt: string | null };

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

type DevFlowHooks = {
  peekCounter: (company: string, series: string) => number;
  fillNumbers: (
    company: string,
    series: string,
    typed: readonly string[],
  ) => { numbers: string[]; commit: () => void };
  assertFinishable: (
    company: string,
    finishOrderIds: readonly string[],
    finishedBefore: readonly string[],
  ) => void;
  getLotNo: (company: string, lotId: string) => string | null;
  /** Every job work record of a firm, those in the Recycle bin included. */
  allRecords: (
    company: string,
  ) => { record: JobWorkRecord; deletedAt: string | null }[];
  syncDeliveryChallan: (
    company: string,
    recordId: string,
    rows: readonly ChallanRecord["rows"][number][],
    tareItems: ChallanRecord["tareItems"],
    finishOrderIds: readonly string[],
    now: string,
  ) => void;
  setDeliveryLinesDeleted: (recordId: string, deletedAt: string | null) => void;
  reopenFinishedBy: (company: string, challanId: string, now: string) => void;
};

export function devOperationRegisters(
  data: DevRecords,
  types: DevChallanTypes,
  findOrder: (
    id: string,
  ) => { companyId: string; orderNo: string; partyId?: string } | null,
  findMaster: (id: string) => MasterRecord | null,
  getFlow: () => DevFlowHooks | null,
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
  const colorRecipes: DevColorRecipe[] = data.devColorRecipes.map((recipe) => ({
    ...recipe,
    deletedAt: null,
  }));
  const saves = createDevSaves();

  type DevReferenceOptions = {
    allowDeletedParty?: boolean;
    allowDeletedColors?: boolean;
    allowedDeletedColorIds?: ReadonlySet<string>;
    allowMissingLocation?: boolean;
    fallbackLocationLabel?: string;
  };

  function findDevParty(id: string) {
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

  function resolveDevDeliveryLocation(
    partyId: string,
    deliveryLocationId: string | null,
    allowDeletedParty: boolean,
    options: {
      allowMissing?: boolean;
      fallbackLabel?: string;
    } = {},
  ): { address: string } {
    if (!deliveryLocationId) return { address: "" };
    const { master } = findDevParty(partyId);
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

  function resolveDevChallanRefs(
    fields: ChallanRecord | z.infer<typeof challanSaveSchema>["fields"],
    options: DevReferenceOptions = {},
  ) {
    assertCustomChallanStandalone(fields);
    const { party, master } = findDevParty(fields.partyId);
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
    const location = resolveDevDeliveryLocation(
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

  /** Every numbered challan of a firm, until the Recycle bin lets it go. */
  function heldNumbers(company: string): DevPrintedChallan[] {
    const cutoff = recycleCutoff();
    return [...records.values(), ...(getFlow()?.allRecords(company) ?? [])]
      .filter(
        ({ record, deletedAt }) =>
          record.companyId === company && (!deletedAt || deletedAt > cutoff),
      )
      .map(({ record, deletedAt }) => ({
        id: record.id,
        typeId: record.typeId,
        challanNo: record.challanNo,
        date: record.date,
        name: "partyName" in record ? record.partyName : record.jobWorkerName,
        deleted: deletedAt !== null,
      }));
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
    types.rememberPrinted(seed.record);
  }
  app.onError((error, c) => {
    if (error instanceof RegisterError) {
      return c.json({ error: error.code, ...error.detail }, error.status);
    }
    throw error;
  });

  function draftCompany(
    input: ChallanDraftSave,
    queryCompany: string | undefined,
  ): string {
    if (!queryCompany) throw new RegisterError("invalid_request", 400);
    if (input.fields.companyId && input.fields.companyId !== queryCompany) {
      throw new RegisterError("invalid_request", 400);
    }
    if (!data.companies.some((row) => row.id === queryCompany)) {
      throw new RegisterError("not_found", 404);
    }
    return queryCompany;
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
        kind === undefined ? true : draftKind(draft) === kind,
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
    const id = saves.once(
      c.req.raw.headers,
      "challan.draft",
      { company, input: parsed.data },
      () => {
        const now = new Date().toISOString();
        const made = buildDraftRecord(parsed.data.fields, {
          companyId: company,
          id: crypto.randomUUID(),
          revision: 1,
          createdAt: now,
          updatedAt: now,
        });
        drafts.set(made.id, made);
        return made.id;
      },
    );
    const draft = drafts.get(id);
    if (!draft) return c.json({ error: "not_found" }, 404);
    return c.json({ id, draft }, 201);
  });

  app.put("/challans/drafts/:id", async (c) => {
    const parsed = challanDraftSaveSchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const company = draftCompany(parsed.data, c.req.query("company"));
    const id = c.req.param("id");
    saves.once(
      c.req.raw.headers,
      "challan.draft",
      { company, id, input: parsed.data },
      () => {
        const previous = drafts.get(id);
        if (!previous || previous.companyId !== company)
          throw new RegisterError("not_found", 404);
        const revision = parsed.data.revision ?? previous.revision;
        if (previous.revision !== revision)
          throw new RegisterError("operation_revision_changed");
        drafts.set(
          id,
          buildDraftRecord(parsed.data.fields, {
            companyId: company,
            id,
            revision: revision + 1,
            createdAt: previous.createdAt,
            updatedAt: new Date().toISOString(),
          }),
        );
        return id;
      },
    );
    const draft = drafts.get(id);
    if (!draft) return c.json({ error: "not_found" }, 404);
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

  /** Every challan the person may see. Yarn sent without one is left out. */
  function registerRecords(company: string): ChallanRegisterRecord[] {
    return [
      ...(canView(data.user, "challans")
        ? activeRecords(company).map((record) => ({
            kind: "challan" as const,
            ...record,
          }))
        : []),
      ...(canView(data.user, "job_work")
        ? (getFlow()?.allRecords(company) ?? []).flatMap((entry) =>
            entry.deletedAt || !entry.record.challanNo
              ? []
              : [{ kind: "job_work" as const, ...entry.record }],
          )
        : []),
    ];
  }

  const partyOf = (record: ChallanRegisterRecord) =>
    record.kind === "job_work" ? record.jobWorkerName : record.partyName;

  function haystack(record: ChallanRegisterRecord): string {
    return [
      record.date,
      record.challanNo,
      record.typeName,
      record.financialYear,
      partyOf(record),
      record.deliveryLocationLabel,
      record.remarks,
      ...(record.kind === "job_work"
        ? record.lots.flatMap((lot) => [
            lot.lotNo,
            lot.denier,
            lot.colorLabel,
            ...lot.boxes.map((box) => box.boxNo),
          ])
        : record.rows.flatMap((r) => [
            r.lotNo,
            r.boxNo,
            r.denier,
            r.colorLabel,
          ])),
    ]
      .join(" ")
      .toLowerCase();
  }

  function matchesCriteria(
    record: ChallanRegisterRecord,
    criteria: z.infer<typeof challanRegisterCriteriaSchema>,
    words: string[],
  ): boolean {
    if (criteria.first && record.date < criteria.first) return false;
    if (criteria.last && record.date > criteria.last) return false;
    if (criteria.typeId && record.typeId !== criteria.typeId) return false;
    const does = record.kind === "job_work" ? "job_work" : record.challanType;
    if (criteria.challanType && does !== criteria.challanType) return false;
    if (!words.length) return true;
    return words.every((word) => haystack(record).includes(word));
  }

  function sortValue(
    record: ChallanRegisterRecord,
    sort: string,
  ): string | number | null {
    if (sort === "netKg") return record.totalNetKg ?? 0;
    if (sort === "challanNo") return record.challanNo?.toLowerCase() || null;
    if (sort === "partyName") return partyOf(record).toLowerCase() || null;
    return record.date;
  }

  function summaryFor(
    all: ChallanRegisterRecord[],
    matching: ChallanRegisterRecord[],
  ): ChallanSummary {
    const byType = new Map<
      string,
      { typeName: string; count: number; date: string; id: string }
    >();
    for (const row of all) {
      if (!row.typeId) continue;
      const existing = byType.get(row.typeId);
      if (!existing) {
        byType.set(row.typeId, {
          typeName: row.typeName,
          count: 1,
          date: row.date,
          id: row.id,
        });
        continue;
      }
      existing.count += 1;
      if (
        row.date > existing.date ||
        (row.date === existing.date && row.id > existing.id)
      ) {
        existing.typeName = row.typeName;
        existing.date = row.date;
        existing.id = row.id;
      }
    }
    const types = [...byType.entries()]
      .map(([typeId, entry]) => ({
        typeId,
        typeName: entry.typeName,
        count: entry.count,
      }))
      .sort(
        (a, b) =>
          a.typeName.localeCompare(b.typeName) ||
          a.typeId.localeCompare(b.typeId),
      );
    return {
      total: all.length,
      count: matching.length,
      totalRows: matching.reduce(
        (sum, row) =>
          sum + (row.kind === "job_work" ? row.totalBoxes : row.totalRows),
        0,
      ),
      totalNetKg: roundKg(
        matching.reduce((sum, row) => sum + (row.totalNetKg ?? 0), 0),
      ),
      types,
    };
  }

  const kind = "challan" as const;
  const path = "/challans";

  app.get(`${path}/operations/:id`, async (c) =>
    c.json(saves.lookup(kind, c.req.param("id"), c.req.query("createdAt"))),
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

    const all = registerRecords(criteria.company);
    const words = registerWords(criteria.q);
    const matching = all
      .filter((entry) => matchesCriteria(entry, criteria, words))
      .sort((a, b) => {
        const valOf = (item: ChallanRegisterRecord) =>
          sortValue(item, criteria.sort);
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
      summary: cursor ? null : summaryFor(all, matching),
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

  app.get(`${path}/types`, (c) => {
    const company = c.req.query("company");
    const dateQuery = z.iso.date().optional().safeParse(c.req.query("date"));
    if (!company || !dateQuery.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const all = types.list(company, dateQuery.data);
    return c.json({
      types: canView(data.user, "challans")
        ? all
        : all.filter((type) => type.challanType === "job_work"),
    });
  });

  app.on(["POST", "PUT"], [`${path}/types`, `${path}/types/:id`], async (c) => {
    const id = c.req.param("id") ?? null;
    const parsed = challanTypeSaveSchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    const first = c.req.method === "POST";
    if (!parsed.success || (first ? id !== null && !isFixedChallan(id) : !id))
      return c.json({ error: "invalid_request" }, 400);
    const company = parsed.data.companyId;
    if (!data.companies.some((row) => row.id === company))
      return c.json({ error: "not_found" }, 404);
    return c.json(types.save(parsed.data, id, first), first ? 201 : 200);
  });

  app.get(`${path}/types/:id/number`, (c) => {
    const query = z
      .object({
        company: z.string().min(1),
        date: z.iso.date(),
        number: z.coerce.number().pipe(typedChallanNumberSchema.shape.number),
        record: z.string().min(1).optional(),
      })
      .safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_request" }, 400);
    const { company, record, ...typed } = query.data;
    const type = types
      .list(company)
      .find((entry) => entry.id === c.req.param("id"));
    if (
      type &&
      !canEdit(
        data.user,
        type.challanType === "job_work" ? "job_work" : "challans",
      )
    )
      return c.json({ error: "not_found" }, 404);
    return c.json(
      types.check(company, c.req.param("id"), {
        ...typed,
        record: record ?? null,
      }),
    );
  });

  app.delete(`${path}/types/:id`, (c) => {
    const company = c.req.query("company");
    if (!company) return c.json({ error: "invalid_request" }, 400);
    types.remove(company, c.req.param("id"));
    return c.body(null, 204);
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
    const result = saves.once(
      c.req.raw.headers,
      kind,
      { pathId, input },
      () => {
        const id = pathId ?? newRecordId();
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
        // A draft has no number of its own, so it always takes the next one.
        if (draftId && (pathId !== undefined || input.typedNumber)) {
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
        const resolved = resolveDevChallanRefs(fields, {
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
        });
        if (previous && previous.typeId !== fields.typeId)
          throw new RegisterError("challan_type_fixed", 400);
        const numbered = types.claim({
          company: fields.companyId,
          recordId: id,
          typeId: fields.typeId,
          challanType: fields.challanType,
          date: fields.date,
          typed: input.typedNumber,
          previous,
        });
        const flow = getFlow();
        // Blank lines that share a lot key share one new number.
        const wanted: string[] = [];
        const shared = new Map<string, number>();
        const slots = fields.rows.map((row) => {
          const typed = row.lotNo.trim();
          const own =
            !typed && row.lotId
              ? flow?.getLotNo(fields.companyId, row.lotId)
              : null;
          if (own) return own;
          const key = typed ? "" : (row.lotKey?.trim() ?? "");
          const slot = shared.get(key) ?? wanted.push(typed) - 1;
          if (key) shared.set(key, slot);
          return slot;
        });
        const lotNos = flow?.fillNumbers(fields.companyId, LOT_COUNTER, wanted);
        const boxNos = flow?.fillNumbers(
          fields.companyId,
          DC_BOX_COUNTER,
          fields.rows.map((row) => row.boxNo),
        );
        const numberedRows = fields.rows.map((row, index) => {
          const orderId = row.orderId ?? null;
          const lotId = row.lotId ?? null;
          // One deleted or changed since may stay where it already was.
          const linked =
            previous?.partyId === fields.partyId &&
            previous.rows.some((old) => old.orderId === orderId);
          if (orderId && !linked) {
            const order = findOrder(orderId);
            if (
              !order ||
              order.companyId !== fields.companyId ||
              (order.partyId && order.partyId !== fields.partyId)
            ) {
              throw new RegisterError("invalid_request", 400);
            }
          }
          const slot = slots[index];
          const lotNo =
            typeof slot === "string"
              ? slot
              : (lotNos?.numbers[slot ?? -1] ?? "");
          const boxNo = boxNos?.numbers[index] ?? "";
          return {
            ...row,
            boxNo,
            lotNo,
            orderId,
            lotId,
            lotKey: null,
          };
        });
        const record = buildChallanRecord(
          {
            ...input,
            fields: { ...fields, ...resolved, rows: numberedRows },
          },
          previous,
          id,
          now,
          numbered,
        );
        if (fields.challanType === "delivery" && flow) {
          flow.assertFinishable(
            fields.companyId,
            input.finishOrderIds ?? [],
            previous?.finishOrderIds ?? [],
          );
          flow.syncDeliveryChallan(
            fields.companyId,
            id,
            numberedRows,
            fields.tareItems,
            input.finishOrderIds ?? [],
            now,
          );
        }
        numbered.commit();
        lotNos?.commit();
        boxNos?.commit();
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
    const flow = getFlow();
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
    getFlow()?.setDeliveryLinesDeleted(record.id, null);
    return c.json({ status: "restored" });
  });

  function colorRecipeFields(
    input: ColorRecipeInput,
    existing?: DevColorRecipe,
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
  function presentColorRecipe(recipe: DevColorRecipe): ColorRecipeRecord {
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
    const item: DevColorRecipe = {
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
    const item: DevColorRecipe = {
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

  function recycleItems(company?: string): RecycleItem[] {
    const items: RecycleItem[] = [];
    for (const row of records.values()) {
      if (!row.deletedAt || row.deletedAt <= recycleCutoff()) continue;
      const record = row.record;
      if (company !== undefined && record.companyId !== company) continue;
      items.push(
        challanBinItem(
          {
            deletedAt: row.deletedAt,
            companyName:
              data.companies.find((company) => company.id === record.companyId)
                ?.name ?? null,
          },
          record,
        ),
      );
    }
    for (const row of colorRecipes) {
      if (!row.deletedAt || row.deletedAt <= recycleCutoff()) continue;
      const live = presentColorRecipe(row);
      items.push({
        ...binItem(
          "color_recipe",
          { id: row.id, deletedAt: row.deletedAt },
          `${live.denier} · ${live.colorName}`,
          row.note ?? "",
        ),
        swatchHex: live.swatchHex,
      });
    }
    return items;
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
    colorRecipes: readonly DevColorRecipe[];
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
    listActiveRecords: activeRecords,
    heldNumbers,
    consumeJobWorkDraft,
    exportState,
    replaceState,
  };
}
