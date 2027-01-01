/**
 * Persistence helpers for blank Dev mode (`scripts/dev-mode/plugin.ts`).
 *
 * - Writes atomically via temp file + rename in the same directory.
 * - Coalesces rapid writes so bursts flush once; never races two writes.
 * - Keeps one `.bak` copy before the first write of a session.
 * - Validates every record on load against today's Zod schemas, drops invalid
 *   (and dependent) records, logs how many were skipped, and never crashes.
 * - Never allows counters to go backwards.
 * - Refuses any path inside the repository.
 */
import { CHALLAN_TYPES } from "@kataria-syntex/shared/challan-core";
import type { DevChallanType } from "./challan-types.ts";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { writeFile, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { parseAuthUser } from "@kataria-syntex/shared/auth-core";
import { HISTORY_ACTIONS, HISTORY_AREAS } from "@kataria-syntex/shared/history";
import type { ManagedUser } from "@kataria-syntex/shared/users";
import type { DevHistoryEntry } from "./history.ts";
import {
  challanDraftRecordSchema,
  challanRecordSchema,
  type ChallanDraftRecord,
  type ChallanRecord,
} from "@kataria-syntex/shared";
import {
  SWATCH_HEX_REGEX,
  type ColorRecipeRecord,
} from "@kataria-syntex/shared/color-recipes";
import {
  jobWorkRecordSchema,
  type JobWorkRecord,
} from "@kataria-syntex/shared/job-work-flow";
import {
  masterInputSchema,
  type MasterRecord,
} from "@kataria-syntex/shared/masters";
import {
  orderRecordSchema,
  type OrderRecord,
} from "@kataria-syntex/shared/orders";

const defaultRepoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);

const nullableIso = z.string().nullable();

const colorRecipeRecordSchema = z.object({
  id: z.string().min(1).max(36),
  qualityId: z.string().min(1).max(36),
  denier: z.string().min(1).max(60),
  colorId: z.string().min(1).max(36),
  colorName: z.string().min(1).max(120),
  note: z.string().max(1000),
  swatchHex: z.string().regex(SWATCH_HEX_REGEX).nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const activitySchema = z.object({
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  updatedBy: z.string().nullable(),
  updatedAt: z.string(),
});

function parseMasterRecord(raw: unknown): MasterRecord | null {
  if (!isObjectRecord(raw) || typeof raw.id !== "string" || !raw.id.trim()) {
    return null;
  }
  const { id, activity, ...rest } = raw;
  const parsed = masterInputSchema.safeParse(rest);
  if (!parsed.success) return null;
  const kept = activitySchema.safeParse(activity);
  return {
    ...parsed.data,
    id,
    ...(kept.success ? { activity: kept.data } : {}),
  };
}

const devLotSchema = z.object({
  id: z.string().min(1).max(36),
  recordId: z.string().min(1).max(36),
  companyId: z.string().min(1).max(36),
  position: z.number().int().nonnegative(),
  lotNo: z.string().max(60),
  denier: z.string().min(1).max(60),
  colorId: z.string().min(1).max(36).nullable(),
  jobWorkerId: z.string().min(1).max(36),
  date: z.iso.date(),
  sentCones: z.number().int().nonnegative().nullable(),
  sentKg: z.number().finite().nonnegative().nullable(),
  isRedye: z.boolean(),
  closedAt: nullableIso,
  lostCones: z.number().int().nonnegative(),
  lostKg: z.number().finite().nonnegative(),
  rejectsRemovedCones: z.number().int().nonnegative(),
  updatedAt: z.string(),
  deletedAt: nullableIso,
  allocations: z.array(
    z.object({
      orderId: z.string().min(1).max(36),
      cones: z.number().int().nonnegative().nullable(),
    }),
  ),
  redyeOf: z.array(
    z.object({
      sourceLotId: z.string().min(1).max(36),
      cones: z.number().int().positive(),
    }),
  ),
});

const devReturnSchema = z.object({
  id: z.string().min(1).max(36),
  lotId: z.string().min(1).max(36),
  companyId: z.string().min(1).max(36),
  date: z.iso.date(),
  cones: z.number().int().nonnegative().nullable(),
  kg: z.number().finite().nonnegative().nullable(),
  rejectedCones: z.number().int().nonnegative(),
  rejectedKg: z.number().finite().nonnegative(),
  note: z.string().max(1000),
  createdBy: z.string().max(36),
  createdAt: z.string(),
});

const devDeliveryLineSchema = z.object({
  id: z.string().min(1).max(36),
  recordId: z.string().min(1).max(36),
  companyId: z.string().min(1).max(36),
  orderId: z.string().min(1).max(36).nullable(),
  lotId: z.string().min(1).max(36).nullable(),
  cones: z.number().int().nonnegative().nullable(),
  netKg: z.number().finite().nonnegative(),
  deletedAt: nullableIso,
});

const managedUserSchema = z
  .record(z.string(), z.unknown())
  .transform((raw, ctx) => {
    const { lastSeenAt, ...profile } = raw;
    const user = parseAuthUser(profile);
    if (!user || (lastSeenAt !== null && typeof lastSeenAt !== "string")) {
      ctx.addIssue({ code: "custom", message: "invalid user" });
      return z.NEVER;
    }
    return { ...user, lastSeenAt: lastSeenAt as string | null };
  });

const historyEntrySchema = z.object({
  id: z.string().min(1).max(36),
  at: z.string(),
  actorName: z.string(),
  area: z.enum(HISTORY_AREAS),
  action: z.enum(HISTORY_ACTIONS),
  title: z.string(),
  companyId: nullableIso,
  companyName: nullableIso,
  changes: z.array(
    z.object({ field: z.string(), before: nullableIso, after: nullableIso }),
  ),
});

const challanTypeSchema = z.object({
  id: z.string().min(1),
  companyId: z.string().min(1),
  name: z.string().min(1),
  challanType: z.enum(CHALLAN_TYPES),
  prefix: z.string(),
  suffix: z.string(),
  terms: z.string(),
  resetOnFinancialYear: z.boolean(),
});

const orderNumberingEntrySchema = z.object({
  prefix: z.string().max(24),
  suffix: z.string().max(24),
  resetOnFinancialYear: z.boolean(),
});

export type DevOrderNumbering = z.infer<typeof orderNumberingEntrySchema>;

export type DevStateSnapshot = {
  masters: { record: MasterRecord; deletedAt: string | null }[];
  colorRecipes: (ColorRecipeRecord & { deletedAt: string | null })[];
  orders: { order: OrderRecord; deletedAt: string | null }[];
  orderNumbering: Record<string, DevOrderNumbering>;
  orderCounters: Record<string, number>;
  operationRecords: {
    id: string;
    kind: "challan";
    record: ChallanRecord;
    deletedAt: string | null;
  }[];
  drafts: ChallanDraftRecord[];
  operationNumbers: Record<string, number>;
  challanTypes: DevChallanType[];
  flowRecords: { record: JobWorkRecord; deletedAt: string | null }[];
  flowLots: z.infer<typeof devLotSchema>[];
  flowReturns: z.infer<typeof devReturnSchema>[];
  flowDeliveryLines: z.infer<typeof devDeliveryLineSchema>[];
  flowCounters: Record<string, number>;
  users: ManagedUser[];
  history: DevHistoryEntry[];
};

type ValidationReport = {
  snapshot: DevStateSnapshot;
  skipped: Record<string, number>;
  totalSkipped: number;
};

/**
 * Resolves `KC_DEV_STATE_FILE`. Returns `null` when unset/blank or when the
 * target path points inside the repository, where it could be committed. The
 * git-ignored `.preview` folder of the live preview is the one exception.
 */
export function resolveDevStatePath(
  raw: string | undefined = process.env.KC_DEV_STATE_FILE,
  repoRoot: string = defaultRepoRoot,
  log: (msg: string) => void = console.warn,
): string | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return null;
  const resolved = path.resolve(trimmed);
  const root = path.resolve(repoRoot);
  const rel = path.relative(root, resolved);
  const inside = !rel || (!rel.startsWith("..") && !path.isAbsolute(rel));
  if (inside && !rel.startsWith(`.preview${path.sep}`)) {
    log(`[dev-state] refusing state file inside repository: ${resolved}`);
    return null;
  }
  return resolved;
}

function bumpCounter(
  target: Record<string, number>,
  key: string,
  candidate: number,
) {
  if (!Number.isSafeInteger(candidate) || candidate < 1) return;
  const cur = target[key] ?? 1;
  if (candidate > cur) target[key] = candidate;
}

function bumpFromText(
  target: Record<string, number>,
  key: string,
  raw: string,
) {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return;
  const parsed = Number(trimmed);
  if (Number.isSafeInteger(parsed) && parsed > 0) {
    bumpCounter(target, key, parsed + 1);
  }
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates an arbitrary parsed JSON value into a safe `DevStateSnapshot`.
 * Drops invalid items and anything depending on dropped parents, never throws,
 * and reports skipped counts.
 */
export function validateStateSnapshot(
  raw: unknown,
  log: (msg: string) => void = console.warn,
): ValidationReport | null {
  if (!isObjectRecord(raw)) {
    log("[dev-state] ignored state file: root value is not an object");
    return null;
  }

  const skipped: Record<string, number> = {};
  const bumpSkip = (bucket: string) => {
    skipped[bucket] = (skipped[bucket] ?? 0) + 1;
  };

  // 1. Masters (all 5 kinds, active + deleted).
  const masters: DevStateSnapshot["masters"] = [];
  const companyIds = new Set<string>();
  const qualityIds = new Set<string>();
  const colorIds = new Set<string>();
  if (Array.isArray(raw.masters)) {
    for (const item of raw.masters) {
      if (!isObjectRecord(item)) {
        bumpSkip("masters");
        continue;
      }
      const parsed = parseMasterRecord(item.record);
      const deletedAt =
        item.deletedAt === null || typeof item.deletedAt === "string"
          ? item.deletedAt
          : undefined;
      if (!parsed || deletedAt === undefined) {
        bumpSkip("masters");
        continue;
      }
      masters.push({ record: parsed, deletedAt });
      if (parsed.kind === "company") companyIds.add(parsed.id);
      if (parsed.kind === "quality") qualityIds.add(parsed.id);
      if (parsed.kind === "color") colorIds.add(parsed.id);
    }
  }

  // 2. Color recipes (depend on quality & color).
  const colorRecipes: DevStateSnapshot["colorRecipes"] = [];
  if (Array.isArray(raw.colorRecipes)) {
    for (const item of raw.colorRecipes) {
      if (!isObjectRecord(item)) {
        bumpSkip("colorRecipes");
        continue;
      }
      const parsed = colorRecipeRecordSchema.safeParse(item);
      const deletedAt =
        item.deletedAt === null || typeof item.deletedAt === "string"
          ? item.deletedAt
          : undefined;
      if (
        !parsed.success ||
        deletedAt === undefined ||
        !qualityIds.has(parsed.data.qualityId) ||
        !colorIds.has(parsed.data.colorId)
      ) {
        bumpSkip("colorRecipes");
        continue;
      }
      colorRecipes.push({ ...parsed.data, deletedAt });
    }
  }

  // 3. Orders (depend on company) and order numbering.
  const orders: DevStateSnapshot["orders"] = [];
  const orderNumbering: Record<string, DevOrderNumbering> = {};
  if (isObjectRecord(raw.orderNumbering)) {
    for (const [key, val] of Object.entries(raw.orderNumbering)) {
      const parsed = orderNumberingEntrySchema.safeParse(val);
      if (parsed.success && companyIds.has(key)) {
        orderNumbering[key] = parsed.data;
      } else {
        bumpSkip("orderNumbering");
      }
    }
  }
  const orderCounters: Record<string, number> = {};
  if (isObjectRecord(raw.orderCounters)) {
    for (const [key, val] of Object.entries(raw.orderCounters)) {
      if (typeof val === "number") bumpCounter(orderCounters, key, val);
    }
  }
  if (Array.isArray(raw.orders)) {
    for (const item of raw.orders) {
      if (!isObjectRecord(item)) {
        bumpSkip("orders");
        continue;
      }
      const parsed = orderRecordSchema.safeParse(item.order);
      const deletedAt =
        item.deletedAt === null || typeof item.deletedAt === "string"
          ? item.deletedAt
          : undefined;
      if (
        !parsed.success ||
        deletedAt === undefined ||
        !companyIds.has(parsed.data.companyId)
      ) {
        bumpSkip("orders");
        continue;
      }
      orders.push({ order: parsed.data, deletedAt });
    }
  }

  // 4. Operation records (depend on company).
  const operationRecords: DevStateSnapshot["operationRecords"] = [];
  const opRecordIds = new Set<string>();
  const flowCounters: Record<string, number> = {};
  if (isObjectRecord(raw.flowCounters)) {
    for (const [key, val] of Object.entries(raw.flowCounters)) {
      if (typeof val === "number") bumpCounter(flowCounters, key, val);
    }
  }
  if (Array.isArray(raw.operationRecords)) {
    for (const item of raw.operationRecords) {
      if (!isObjectRecord(item)) {
        bumpSkip("operationRecords");
        continue;
      }
      const kind = item.kind;
      const deletedAt =
        item.deletedAt === null || typeof item.deletedAt === "string"
          ? item.deletedAt
          : undefined;
      if (
        deletedAt === undefined ||
        typeof item.id !== "string" ||
        kind !== "challan"
      ) {
        bumpSkip("operationRecords");
        continue;
      }
      const parsed = challanRecordSchema.safeParse(item.record);
      if (!parsed.success || !companyIds.has(parsed.data.companyId)) {
        bumpSkip("operationRecords");
        continue;
      }
      operationRecords.push({
        id: item.id,
        kind: "challan",
        record: parsed.data,
        deletedAt,
      });
      opRecordIds.add(item.id);
      for (const row of parsed.data.rows) {
        bumpFromText(flowCounters, `${parsed.data.companyId}|DCBOX`, row.boxNo);
        bumpFromText(flowCounters, `${parsed.data.companyId}|LOT`, row.lotNo);
      }
    }
  }

  // 5. Drafts.
  const drafts: ChallanDraftRecord[] = [];
  if (Array.isArray(raw.drafts)) {
    for (const item of raw.drafts) {
      const parsed = challanDraftRecordSchema.safeParse(item);
      if (!parsed.success || !companyIds.has(parsed.data.companyId)) {
        bumpSkip("drafts");
        continue;
      }
      drafts.push(parsed.data);
    }
  }

  // 6. Challan types and their numbers.
  const operationNumbers: Record<string, number> = {};
  if (isObjectRecord(raw.operationNumbers)) {
    for (const [key, val] of Object.entries(raw.operationNumbers)) {
      if (typeof val === "number") bumpCounter(operationNumbers, key, val);
    }
  }
  const challanTypes: DevChallanType[] = [];
  if (Array.isArray(raw.challanTypes)) {
    for (const item of raw.challanTypes) {
      const parsed = challanTypeSchema.safeParse(item);
      if (!parsed.success || !companyIds.has(parsed.data.companyId)) {
        bumpSkip("challanTypes");
        continue;
      }
      challanTypes.push(parsed.data);
    }
  }

  // 7. Job work flow records (depend on company).
  const flowRecords: DevStateSnapshot["flowRecords"] = [];
  const flowRecordIds = new Set<string>();
  if (Array.isArray(raw.flowRecords)) {
    for (const item of raw.flowRecords) {
      if (!isObjectRecord(item)) {
        bumpSkip("flowRecords");
        continue;
      }
      const parsed = jobWorkRecordSchema.safeParse(item.record);
      const deletedAt =
        item.deletedAt === null || typeof item.deletedAt === "string"
          ? item.deletedAt
          : undefined;
      if (
        !parsed.success ||
        deletedAt === undefined ||
        !companyIds.has(parsed.data.companyId)
      ) {
        bumpSkip("flowRecords");
        continue;
      }
      flowRecords.push({ record: parsed.data, deletedAt });
      flowRecordIds.add(parsed.data.id);
      for (const lot of parsed.data.lots) {
        bumpFromText(flowCounters, `${parsed.data.companyId}|LOT`, lot.lotNo);
        for (const box of lot.boxes) {
          bumpFromText(
            flowCounters,
            `${parsed.data.companyId}|JWBOX`,
            box.boxNo,
          );
        }
      }
    }
  }

  // 8. Flow lots (depend on flowRecords).
  const flowLots: DevStateSnapshot["flowLots"] = [];
  const lotIds = new Set<string>();
  if (Array.isArray(raw.flowLots)) {
    for (const item of raw.flowLots) {
      const parsed = devLotSchema.safeParse(item);
      if (
        !parsed.success ||
        !companyIds.has(parsed.data.companyId) ||
        !flowRecordIds.has(parsed.data.recordId)
      ) {
        bumpSkip("flowLots");
        continue;
      }
      flowLots.push(parsed.data);
      lotIds.add(parsed.data.id);
      bumpFromText(
        flowCounters,
        `${parsed.data.companyId}|LOT`,
        parsed.data.lotNo,
      );
    }
  }

  // 9. Flow returns (depend on flowLots).
  const flowReturns: DevStateSnapshot["flowReturns"] = [];
  if (Array.isArray(raw.flowReturns)) {
    for (const item of raw.flowReturns) {
      const parsed = devReturnSchema.safeParse(item);
      if (!parsed.success || !lotIds.has(parsed.data.lotId)) {
        bumpSkip("flowReturns");
        continue;
      }
      flowReturns.push(parsed.data);
    }
  }

  // 10. Delivery lines (depend on operationRecords).
  const flowDeliveryLines: DevStateSnapshot["flowDeliveryLines"] = [];
  if (Array.isArray(raw.flowDeliveryLines)) {
    for (const item of raw.flowDeliveryLines) {
      const parsed = devDeliveryLineSchema.safeParse(item);
      if (!parsed.success || !opRecordIds.has(parsed.data.recordId)) {
        bumpSkip("flowDeliveryLines");
        continue;
      }
      flowDeliveryLines.push(parsed.data);
    }
  }

  // 11. Users and History.
  const users: ManagedUser[] = [];
  for (const item of Array.isArray(raw.users) ? raw.users : []) {
    const parsed = managedUserSchema.safeParse(item);
    if (parsed.success) users.push(parsed.data);
    else bumpSkip("users");
  }
  const history: DevHistoryEntry[] = [];
  for (const item of Array.isArray(raw.history) ? raw.history : []) {
    const parsed = historyEntrySchema.safeParse(item);
    if (parsed.success) history.push(parsed.data);
    else bumpSkip("history");
  }

  const totalSkipped = Object.values(skipped).reduce((a, b) => a + b, 0);
  if (totalSkipped > 0) {
    const detail = Object.entries(skipped)
      .map(([k, v]) => `${k}: ${v}`)
      .join(", ");
    log(`[dev-state] skipped ${totalSkipped} invalid record(s) (${detail})`);
  }

  return {
    snapshot: {
      masters,
      colorRecipes,
      orders,
      orderNumbering,
      orderCounters,
      operationRecords,
      drafts,
      operationNumbers,
      challanTypes,
      flowRecords,
      flowLots,
      flowReturns,
      flowDeliveryLines,
      flowCounters,
      users,
      history,
    },
    skipped,
    totalSkipped,
  };
}

/** Loads and validates a saved state file. Never throws. */
export function loadDevState(
  filePath: string,
  log: (msg: string) => void = console.warn,
): ValidationReport | null {
  let rawText: string;
  try {
    rawText = readFileSync(filePath, "utf8");
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : "";
    if (code === "ENOENT") return null;
    log(`[dev-state] could not read ${filePath} (${code || "error"})`);
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    log(`[dev-state] could not parse JSON in ${filePath}; starting empty`);
    return null;
  }
  return validateStateSnapshot(parsed, log);
}

/**
 * Atomic, coalesced writer with one session backup before the first write.
 */
export function createStateWriter(
  filePath: string,
  getSnapshot: () => DevStateSnapshot,
  options: { debounceMs?: number; log?: (msg: string) => void } = {},
) {
  const debounceMs = options.debounceMs ?? 60;
  const log = options.log ?? console.warn;
  let backedUp = false;
  let writeSeq = 0;
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let activeWrite: Promise<void> | null = null;
  let waiters: Array<() => void> = [];

  const ensureBackupOnce = () => {
    if (backedUp) return;
    backedUp = true;
    try {
      if (existsSync(filePath)) {
        mkdirSync(path.dirname(filePath), { recursive: true });
        copyFileSync(filePath, `${filePath}.bak`);
      }
    } catch (error) {
      log(`[dev-state] could not write backup: ${String(error)}`);
    }
  };

  const writeOnce = async () => {
    const dir = path.dirname(filePath);
    mkdirSync(dir, { recursive: true });
    ensureBackupOnce();
    const payload = JSON.stringify(getSnapshot());
    const tmp = `${filePath}.${process.pid}.${++writeSeq}.tmp`;
    try {
      await writeFile(tmp, payload, "utf8");
      await rename(tmp, filePath);
    } catch (error) {
      await unlink(tmp).catch(() => undefined);
      log(`[dev-state] failed to save state: ${String(error)}`);
    }
  };

  const startDrain = () => {
    if (activeWrite) return;
    activeWrite = (async () => {
      try {
        while (dirty) {
          dirty = false;
          await writeOnce();
        }
      } finally {
        activeWrite = null;
        const done = waiters;
        waiters = [];
        for (const resolve of done) resolve();
      }
    })();
  };

  return {
    scheduleSave() {
      dirty = true;
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        startDrain();
      }, debounceMs);
    },
    async flush() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (!dirty && !activeWrite) return;
      await new Promise<void>((resolve) => {
        waiters.push(resolve);
        startDrain();
      });
    },
    hasPending() {
      return dirty || timer !== null || activeWrite !== null;
    },
  };
}
