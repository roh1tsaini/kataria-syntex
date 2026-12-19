import { Hono } from "hono";
import { z } from "zod";
import {
  IN_HOUSE_PARTY_ID,
  IN_HOUSE_PARTY_NAME,
  masterInputSchema,
  masterKindSchema,
  newMaster,
  type MasterInput,
  type MasterRecord,
  type MasterVersion,
} from "@kataria-syntex/shared/masters";
import { masterNameKey } from "@kataria-syntex/shared/master-normalize";
import type { createDemoRecords } from "./content/records.ts";
import {
  masterRegisterCriteriaSchema,
  masterRegisterCursorSchema,
  masterSearchText,
} from "@kataria-syntex/shared";
import {
  REGISTER_BATCH,
  readScopedCursor,
  registerScope,
  registerWords,
} from "../../src/server/lib/register-read.ts";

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

export function demoMastersApi(data: ReturnType<typeof createDemoRecords>) {
  const app = new Hono();
  const records = data.masters;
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
    const history = versions.get(id) ?? [];
    const nextVersion = (recordCounters.get(id) ?? 0) + 1;
    recordCounters.set(id, nextVersion);
    const record = { ...input, id };
    const index = records.findIndex((row) => row.id === id);
    if (index < 0) records.push(record);
    else records.splice(index, 1, record);
    versions.set(id, [
      {
        version: nextVersion,
        kind: restoring ? "restore" : current ? "edit" : "create",
        byName: data.user.name,
        at: new Date().toISOString(),
        data: structuredClone(input),
        before: current
          ? masterInputSchema.parse(structuredClone(current))
          : null,
      },
      ...history,
    ]);
    if (record.kind === "company") {
      const found = data.companies.find((row) => row.id === id);
      if (found) found.name = record.name;
      else data.companies.push({ id: record.id, name: record.name });
    } else if (record.kind === "party") {
      const found = data.parties.find((row) => row.id === id);
      if (found) found.name = record.name;
      else data.parties.push({ id: record.id, name: record.name });
    } else if (record.kind === "quality") {
      const found = data.qualities.find((row) => row.id === id);
      if (found) found.name = record.name;
      else data.qualities.push({ id: record.id, name: record.name });
    }
    return record;
  }
  /** Same rule as the server: one quality per normalized name. */
  const nameTaken = (input: MasterInput, id?: string) =>
    input.kind === "quality" &&
    records.some(
      (row) =>
        row.kind === "quality" &&
        row.id !== id &&
        masterNameKey(row.name) === masterNameKey(input.name),
    );
  const valid = (input: MasterInput, id?: string) => {
    if (
      input.kind === "party" &&
      input.defaultBrokerId &&
      (input.defaultBrokerId === id ||
        !data.parties.some((row) => row.id === input.defaultBrokerId))
    )
      return false;
    return !(
      input.kind === "party" &&
      id === IN_HOUSE_PARTY_ID &&
      (input.name !== IN_HOUSE_PARTY_NAME || !input.jobWorker)
    );
  };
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
      { userId: data.user.id, permissionVersion: data.user.permissionVersion },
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
        const fields = masterSearchText(row);
        if (row.kind === "party" && row.jobWorker?.capacityCones)
          fields.push(`${row.jobWorker.capacityCones} cones per dye batch`);
        const text = fields.join(" ").toLowerCase();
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
    if (
      !parsed.success ||
      parsed.data.kind !== c.req.param("kind") ||
      !valid(parsed.data)
    )
      return c.json({ error: "invalid_request" }, 400);
    if (nameTaken(parsed.data))
      return c.json({ error: "master_name_taken" }, 400);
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
    if (
      !parsed.success ||
      parsed.data.kind !== record.kind ||
      !valid(parsed.data, id)
    )
      return c.json({ error: "invalid_request" }, 400);
    if (nameTaken(parsed.data, id))
      return c.json({ error: "master_name_taken" }, 400);
    return c.json({ record: save(parsed.data, id) });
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
    if (!valid(version.data, record.id))
      return c.json({ error: "invalid_request" }, 400);
    if (nameTaken(version.data, record.id))
      return c.json({ error: "master_name_taken" }, 400);
    return c.json({ record: save(version.data, record.id, true) });
  });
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
    app.post(`/${path}`, async (c) => {
      const body = z
        .object({
          name: z.string().trim().min(1).max(120),
          tag: z.string().trim().min(1).max(24).optional(),
        })
        .safeParse(await c.req.json<unknown>().catch(() => null));
      if (!body.success) return c.json({ error: "invalid_request" }, 400);
      const defaults = newMaster(kind);
      const input = { ...defaults, name: body.data.name };
      if (nameTaken(input)) return c.json({ error: "master_name_taken" }, 400);
      return c.json({ [kind]: save(input) }, 201);
    });
  }
  // Parties list only id and name; create accepts only a name.
  app.get("/parties", (c) =>
    c.json({
      parties: records
        .filter((row) => row.kind === "party")
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((row) => ({ id: row.id, name: row.name })),
    }),
  );
  app.post("/parties", async (c) => {
    const body = z
      .object({ name: z.string().trim().min(1).max(120) })
      .safeParse(await c.req.json<unknown>().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    const input = { ...newMaster("party"), name: body.data.name };
    if (nameTaken(input)) return c.json({ error: "master_name_taken" }, 400);
    return c.json({ party: save(input) }, 201);
  });
  return { app, save };
}
