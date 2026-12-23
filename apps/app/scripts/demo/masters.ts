import { Hono } from "hono";
import { z } from "zod";
import {
  masterInputSchema,
  masterKindSchema,
  newMaster,
  normalizeMasterNameKey,
  quickAddPartyInput,
  quickAddPartySchema,
  TARE_APPLIES_TO_LABELS,
  type MasterInput,
  type MasterRecord,
  type MasterVersion,
} from "@kataria-syntex/shared/masters";
import type { RecycleItem } from "@kataria-syntex/shared/business";
import type { createDemoRecords } from "./content/records.ts";
import {
  masterRegisterCriteriaSchema,
  masterRegisterCursorSchema,
} from "@kataria-syntex/shared";
import {
  REGISTER_BATCH,
  readScopedCursor,
  registerScope,
  registerWords,
} from "../../src/server/lib/register-read.ts";

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

class DemoMasterError extends Error {
  constructor(
    public status: 400 | 404 | 409,
    public code: string,
  ) {
    super(code);
  }
}

/** The stored form of a master payload: schema parsing only. */
function normalizedMasterInput(value: MasterInput): MasterInput {
  return masterInputSchema.parse(value);
}

/** Canonical form for comparing two master payloads. */
function canonicalMasterPayload(value: MasterInput): unknown {
  return normalizedMasterInput(value);
}

function masterInputsEqual(a: MasterInput, b: MasterInput): boolean {
  if (a.kind !== b.kind) return false;
  return (
    JSON.stringify(canonicalMasterPayload(a)) ===
    JSON.stringify(canonicalMasterPayload(b))
  );
}

function masterDescription(record: MasterRecord): string {
  switch (record.kind) {
    case "company":
      return record.address.trim() || "No details filled in";
    case "party":
      return (
        [record.city, record.state].filter(Boolean).join(", ").trim() ||
        record.mobile.trim() ||
        "No details filled in"
      );
    case "quality":
    case "color":
      return "Master record";
    case "tare_item":
      return `${record.weightKg ?? 0} kg · ${TARE_APPLIES_TO_LABELS[record.appliesTo]}`;
  }
}

function masterSearchText(record: MasterRecord): string[] {
  switch (record.kind) {
    case "company":
      return [
        record.name,
        record.address,
        record.gstin,
        record.pan,
        ...record.phones,
        record.email,
        record.website,
      ];
    case "party":
      return [
        record.name,
        record.address,
        record.gstin,
        record.mobile,
        record.city,
        record.state,
        ...record.locations.flatMap((row) => [row.address]),
      ];
    case "color":
      return [record.name];
    case "tare_item":
      return [
        record.name,
        `${record.weightKg ?? 0} kg`,
        TARE_APPLIES_TO_LABELS[record.appliesTo],
      ];
    case "quality":
      return [record.name];
  }
}

export function demoMastersApi(data: ReturnType<typeof createDemoRecords>) {
  const app = new Hono();
  const records = data.masters;
  const deleted = new Map<
    string,
    { record: MasterRecord; deletedAt: string }
  >();
  const recordCounters = new Map(records.map((record) => [record.id, 1]));
  const versions = new Map<string, MasterVersion[]>(
    records.map((record) => [
      record.id,
      [
        {
          version: 1,
          kind: "create",
          byName: data.user.name,
          at: new Date().toISOString(),
          data: masterInputSchema.parse(record),
        },
      ],
    ]),
  );

  function pushVersion(
    id: string,
    kind: MasterVersion["kind"],
    input: MasterInput,
    before: MasterRecord | null,
  ) {
    const history = versions.get(id) ?? [];
    const nextVersion = (recordCounters.get(id) ?? 0) + 1;
    recordCounters.set(id, nextVersion);
    versions.set(id, [
      {
        version: nextVersion,
        kind,
        byName: data.user.name,
        at: new Date().toISOString(),
        data: structuredClone(input),
        before: before
          ? masterInputSchema.parse(structuredClone(before))
          : null,
      },
      ...history,
    ]);
  }

  function syncMirror(record: MasterRecord, remove = false) {
    if (record.kind === "company") {
      const found = data.companies.find((row) => row.id === record.id);
      if (remove) {
        if (found) data.companies.splice(data.companies.indexOf(found), 1);
      } else if (found) found.name = record.name;
      else data.companies.push({ id: record.id, name: record.name });
    } else if (record.kind === "party") {
      const found = data.parties.find((row) => row.id === record.id);
      if (remove) {
        if (found) data.parties.splice(data.parties.indexOf(found), 1);
      } else if (found) found.name = record.name;
      else data.parties.push({ id: record.id, name: record.name });
    } else if (record.kind === "quality") {
      const found = data.qualities.find((row) => row.id === record.id);
      if (remove) {
        if (found) data.qualities.splice(data.qualities.indexOf(found), 1);
      } else if (found) found.name = record.name;
      else data.qualities.push({ id: record.id, name: record.name });
    }
  }

  function save(
    input: MasterInput,
    id: string = crypto.randomUUID(),
    restoring = false,
  ): MasterRecord {
    const current = records.find((row) => row.id === id);
    if (!restoring) {
      input = normalizedMasterInput(input);
      if (current && masterInputsEqual(input, current)) {
        return current;
      }
    }
    if (restoring) input = masterInputSchema.parse(input);
    const record = { ...input, id };
    const index = records.findIndex((row) => row.id === id);
    if (index < 0) records.push(record);
    else records.splice(index, 1, record);
    pushVersion(
      id,
      restoring ? "restore" : current ? "edit" : "create",
      input,
      current ?? null,
    );
    syncMirror(record);
    return record;
  }

  /** Same rule as the server: one active name per master kind. */
  const nameTaken = (input: MasterInput, id?: string) =>
    records.some(
      (row) =>
        row.kind === input.kind &&
        row.id !== id &&
        normalizeMasterNameKey(row.name) === normalizeMasterNameKey(input.name),
    );

  function deleteMaster(kind: MasterRecord["kind"], id: string) {
    const index = records.findIndex(
      (row) => row.id === id && row.kind === kind,
    );
    if (index < 0) throw new DemoMasterError(404, "not_found");
    if (
      kind === "company" &&
      records.filter((row) => row.kind === "company").length <= 1
    )
      throw new DemoMasterError(409, "last_company_delete");
    const [record] = records.splice(index, 1);
    if (!record) throw new DemoMasterError(404, "not_found");
    deleted.set(id, { record, deletedAt: new Date().toISOString() });
    syncMirror(record, true);
    pushVersion(id, "delete", masterInputSchema.parse(record), record);
  }

  function restoreMaster(kind: MasterRecord["kind"], id: string): MasterRecord {
    const entry = deleted.get(id);
    if (!entry || entry.record.kind !== kind)
      throw new DemoMasterError(404, "not_found");
    if (Date.parse(entry.deletedAt) + RETENTION_MS <= Date.now())
      throw new DemoMasterError(404, "not_found");
    if (nameTaken(entry.record, id))
      throw new DemoMasterError(409, "master_name_taken");
    deleted.delete(id);
    records.push(entry.record);
    syncMirror(entry.record);
    pushVersion(id, "restore", masterInputSchema.parse(entry.record), null);
    return entry.record;
  }

  function recycleItems(): RecycleItem[] {
    const now = Date.now();
    const items: RecycleItem[] = [];
    for (const { record, deletedAt } of deleted.values()) {
      if (Date.parse(deletedAt) + RETENTION_MS <= now) continue;
      items.push({
        entity: record.kind,
        id: record.id,
        title: record.name,
        description: masterDescription(record),
        companyName: null,
        deletedAt,
        purgeAt: new Date(Date.parse(deletedAt) + RETENTION_MS).toISOString(),
      });
    }
    return items;
  }

  /** Master lookup that also finds records waiting in the 30-day bin. */
  function findMaster(id: string): MasterRecord | null {
    return (
      records.find((row) => row.id === id) ?? deleted.get(id)?.record ?? null
    );
  }

  function allMasters(): MasterRecord[] {
    return [...records, ...[...deleted.values()].map((entry) => entry.record)];
  }

  app.onError((error, c) => {
    if (error instanceof DemoMasterError)
      return c.json({ error: error.code }, error.status);
    throw error;
  });

  app.get("/masters/:kind", (c) => {
    const kind = masterKindSchema.safeParse(c.req.param("kind"));
    if (!kind.success) return c.json({ error: "invalid_request" }, 400);
    return c.json({ records: records.filter((row) => row.kind === kind.data) });
  });
  app.get("/masters/:kind/register", async (c) => {
    const kind = masterKindSchema.safeParse(c.req.param("kind"));
    const criteria = masterRegisterCriteriaSchema.safeParse(c.req.query());
    if (!kind.success || !criteria.success)
      return c.json({ error: "invalid_request" }, 400);
    const scope = await registerScope(
      { userId: data.user.id, authVersion: data.user.authVersion },
      `master:${kind.data}`,
      criteria.data,
    );
    const cursor = readScopedCursor(
      c.req.query("cursor"),
      scope,
      masterRegisterCursorSchema,
    );
    if (cursor === null) return c.json({ error: "invalid_request" }, 400);
    const all = records.filter((row) => row.kind === kind.data);
    const words = registerWords(criteria.data.q);
    const direction = criteria.data.direction === "asc" ? 1 : -1;
    const matching = all
      .filter((row) => {
        const text = masterSearchText(row).join(" ").toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .sort(
        (a, b) =>
          direction *
            a.name.localeCompare(b.name, "en-IN", { sensitivity: "base" }) ||
          a.id.localeCompare(b.id),
      );
    const reverse = cursor?.edge === "prev";
    const foundIndex = cursor
      ? matching.findIndex(({ id }) => id === cursor.id)
      : -1;
    const end = reverse
      ? Math.max(0, foundIndex)
      : Math.min(
          matching.length,
          (foundIndex === -1 ? 0 : foundIndex + 1) + REGISTER_BATCH,
        );
    const start = reverse
      ? Math.max(0, end - REGISTER_BATCH)
      : foundIndex === -1
        ? 0
        : foundIndex + 1;
    const page = matching.slice(start, end);
    const first = page[0];
    const last = page.at(-1);
    return c.json({
      records: page,
      count: matching.length,
      total: all.length,
      nextCursor:
        last && end < matching.length
          ? { scope, id: last.id, name: last.name.toLowerCase() }
          : null,
      prevCursor:
        first && start > 0
          ? {
              scope,
              id: first.id,
              name: first.name.toLowerCase(),
              edge: "prev" as const,
            }
          : null,
    });
  });
  app.get("/masters/:kind/:id", (c) => {
    const record = records.find(
      (row) => row.id === c.req.param("id") && row.kind === c.req.param("kind"),
    );
    if (!record) return c.json({ error: "not_found" }, 404);
    return c.json({ record });
  });
  app.post("/masters/:kind", async (c) => {
    const parsed = masterInputSchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    if (!parsed.success || parsed.data.kind !== c.req.param("kind"))
      return c.json({ error: "invalid_request" }, 400);
    if (nameTaken(parsed.data))
      return c.json({ error: "master_name_taken" }, 409);
    return c.json({ record: save(parsed.data) }, 201);
  });
  app.put("/masters/:kind/:id", async (c) => {
    const id = c.req.param("id").trim();
    const record = records.find(
      (row) => row.id === id && row.kind === c.req.param("kind"),
    );
    if (!record) return c.json({ error: "not_found" }, 404);
    const parsed = masterInputSchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    if (!parsed.success || parsed.data.kind !== record.kind)
      return c.json({ error: "invalid_request" }, 400);
    if (nameTaken(parsed.data, id))
      return c.json({ error: "master_name_taken" }, 409);
    return c.json({ record: save(parsed.data, id) });
  });
  app.delete("/masters/:kind/:id", (c) => {
    const kind = masterKindSchema.safeParse(c.req.param("kind"));
    const id = c.req.param("id").trim();
    if (!kind.success || id.length === 0 || id.length > 36)
      return c.json({ error: "invalid_request" }, 400);
    deleteMaster(kind.data, id);
    return c.body(null, 204);
  });
  app.get("/masters/:kind/:id/history", (c) => {
    const record = records.find(
      (row) => row.id === c.req.param("id") && row.kind === c.req.param("kind"),
    );
    if (!record) return c.json({ error: "not_found" }, 404);
    return c.json({ versions: versions.get(record.id) ?? [] });
  });
  app.post("/masters/:kind/:id/versions/:version/restore", (c) => {
    const record = records.find(
      (row) => row.id === c.req.param("id") && row.kind === c.req.param("kind"),
    );
    const number = z.coerce
      .number()
      .int()
      .positive()
      .safeParse(c.req.param("version"));
    if (!number.success) return c.json({ error: "invalid_request" }, 400);
    const version = versions
      .get(record?.id ?? "")
      ?.find((row) => row.version === number.data);
    if (!record || !version) return c.json({ error: "not_found" }, 404);
    if (nameTaken(version.data, record.id))
      return c.json({ error: "master_name_taken" }, 409);
    return c.json({ record: save(version.data, record.id, true) });
  });
  for (const kind of [
    "company",
    "party",
    "quality",
    "color",
    "tare_item",
  ] as const) {
    app.post(`/recycle-bin/${kind}/:id/restore`, (c) => {
      const id = c.req.param("id").trim();
      if (id.length === 0 || id.length > 36)
        return c.json({ error: "not_found" }, 404);
      restoreMaster(kind, id);
      return c.json({ status: "restored" });
    });
  }
  for (const [path, kind] of [
    ["companies", "company"],
    ["qualities", "quality"],
  ] as const) {
    app.get(`/${path}`, (c) =>
      c.json({
        [path]: records
          .filter((row) => row.kind === kind)
          .sort((a, b) => a.name.localeCompare(b.name)),
      }),
    );
  }
  // Companies are created through the full master form only; qualities keep
  // the name-only shortcut.
  app.post("/qualities", async (c) => {
    const body = z
      .object({
        name: z.string().trim().min(1).max(120),
        tag: z.string().trim().min(1).max(24).optional(),
      })
      .safeParse(await c.req.json<unknown>().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    const input = { ...newMaster("quality"), name: body.data.name };
    if (nameTaken(input)) return c.json({ error: "master_name_taken" }, 409);
    return c.json({ quality: save(input) }, 201);
  });
  // Parties list only id and name; create accepts a name and an optional
  // first delivery address, mirroring the server shortcut.
  app.get("/parties", (c) =>
    c.json({
      parties: records
        .filter((row) => row.kind === "party")
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((row) => ({ id: row.id, name: row.name })),
    }),
  );
  app.post("/parties", async (c) => {
    const body = quickAddPartySchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    const input = quickAddPartyInput(body.data, () => crypto.randomUUID());
    if (nameTaken(input)) return c.json({ error: "master_name_taken" }, 409);
    return c.json({ party: save(input) }, 201);
  });
  return {
    app,
    save,
    recycleItems,
    restoreMaster,
    findMaster,
    allMasters,
  };
}
