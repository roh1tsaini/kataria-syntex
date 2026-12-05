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
import { versionRecipes } from "../../src/server/modules/master-recipes.ts";
import {
  dyeMatchKey,
  mergeDyeSuggestions,
} from "../../src/server/modules/dye-names.ts";
import {
  masterInputsEqual,
  normalizedMasterInput,
} from "../../src/server/modules/master-equality.ts";
import type { createDemoRecords } from "./content/records.ts";
import type { DyeSuggestion } from "@kataria-syntex/shared";
import {
  masterRegisterCriteriaSchema,
  masterRegisterCursorSchema,
  masterSearchText,
  qualityNameKey,
  qualityQueryWords,
} from "@kataria-syntex/shared";
import {
  REGISTER_BATCH,
  readScopedCursor,
  registerScope,
  registerWords,
} from "../../src/server/lib/register-read.ts";

const demoDyeSuggestions: DyeSuggestion[] = [
  { name: "Coralite Blue R-HL", shade: "#658eb4" },
  { name: "Coralite Olive R-HL", shade: "#807f68" },
  { name: "Coralite Red R-HL", shade: "#c86e96" },
  { name: "Coralite Yellow R-HL", shade: "#ffb847" },
];

export function demoMastersApi(data: ReturnType<typeof createDemoRecords>) {
  const app = new Hono();
  const records = data.masters;
  const recordCounters = new Map(records.map((record) => [record.id, 1]));
  const recipeCounters = new Map<string, Map<string, number>>();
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
    const history = versions.get(id) ?? [];
    const maximums = recipeCounters.get(id) ?? new Map<string, number>();
    if (current?.kind === "color") {
      for (const recipe of current.recipes) {
        maximums.set(
          recipe.id,
          Math.max(maximums.get(recipe.id) ?? 0, recipe.version),
        );
      }
    }
    input = versionRecipes(input, current, maximums);
    if (input.kind === "color") {
      for (const recipe of input.recipes)
        maximums.set(recipe.id, recipe.version);
      recipeCounters.set(id, maximums);
    }
    const nextVersion = (recordCounters.get(id) ?? 0) + 1;
    recordCounters.set(id, nextVersion);
    if (input.kind === "party" && input.jobWorker)
      input = { ...input, tags: [...new Set([...input.tags, "job worker"])] };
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
      if (found) Object.assign(found, record);
      else data.companies.push(record);
    } else if (record.kind === "party") {
      const found = data.parties.find((row) => row.id === id);
      if (found) Object.assign(found, record);
      else data.parties.push(record);
    } else if (record.kind === "quality") {
      const found = data.qualities.find((row) => row.id === id);
      if (found) Object.assign(found, record);
      else data.qualities.push(record);
    }
    for (const entry of data.entries) {
      if (entry.supplierId === id && record.kind === "party")
        entry.supplierName = record.name;
      if (entry.ownerId === id) entry.ownerName = record.name;
    }
    return record;
  }
  /** Same rule as the server: one quality per name in the trade's spelling. */
  const nameTaken = (input: MasterInput, id?: string) =>
    input.kind === "quality" &&
    records.some(
      (row) =>
        row.kind === "quality" &&
        row.id !== id &&
        qualityNameKey(row.name) === qualityNameKey(input.name),
    );
  const valid = (input: MasterInput, id?: string) => {
    if (
      input.kind === "color" &&
      input.partyId &&
      !data.parties.some((row) => row.id === input.partyId)
    )
      return false;
    if (
      input.kind === "color" &&
      input.defaultQualityId &&
      !records.some(
        (row) => row.kind === "quality" && row.id === input.defaultQualityId,
      )
    )
      return false;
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
      (input.name !== IN_HOUSE_PARTY_NAME ||
        !input.tags.includes("job worker") ||
        !input.jobWorker)
    );
  };
  app.get("/masters/dye-suggestions", (c) => {
    const query = (c.req.query("q") ?? "").trim();
    const lower = query.toLowerCase();
    const key = dyeMatchKey(query);
    const catalog = demoDyeSuggestions.filter(
      ({ name, shade }) =>
        (key !== "" && dyeMatchKey(name).includes(key)) ||
        name.toLowerCase().includes(lower) ||
        shade.includes(lower),
    );
    return c.json({ suggestions: mergeDyeSuggestions(catalog, query, 40) });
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
        if (row.kind === "color") {
          fields.push(
            data.parties.find((party) => party.id === row.partyId)?.name ?? "",
          );
          if (row.isDark) fields.push("Dark color");
        }
        if (row.kind === "party" && row.jobWorker?.capacityCones)
          fields.push(`${row.jobWorker.capacityCones} cones per dye batch`);
        if (row.kind === "tare_item")
          fields.push(
            row.grams === null
              ? "Weight not filled in"
              : `${row.grams / 1000} kg per piece`,
          );
        const text = fields.join(" ").toLowerCase();
        return words.every((word) =>
          row.kind === "quality"
            ? qualityQueryWords(word).some((spelling) =>
                text.includes(spelling),
              )
            : text.includes(word),
        );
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
    const recipeCounts = Object.fromEntries(
      page.flatMap((row) =>
        row.kind === "color" ? [[row.id, row.recipes.length]] : [],
      ),
    );
    return c.json({
      records: page.map((row) =>
        row.kind === "color" ? { ...row, recipes: [] } : row,
      ),
      recipeCounts,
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
    ["parties", "party"],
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
          name: z
            .string()
            .trim()
            .min(1)
            .max(kind === "quality" ? 60 : 120),
          tag: z.string().trim().min(1).max(24).optional(),
        })
        .safeParse(await c.req.json<unknown>().catch(() => null));
      if (!body.success) return c.json({ error: "invalid_request" }, 400);
      const defaults = newMaster(kind);
      const input = { ...defaults, name: body.data.name };
      if (input.kind === "party" && body.data.tag) input.tags = [body.data.tag];
      if (nameTaken(input)) return c.json({ error: "master_name_taken" }, 400);
      return c.json({ [kind]: save(input) }, 201);
    });
  }
  return { app, save };
}
