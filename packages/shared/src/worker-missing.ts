import { boolean, number, strictObject, enum as zEnum } from "zod";
import type { output as ZodOutput } from "zod";

const weight = number()
  .finite()
  .min(0)
  .refine((value) => {
    const grams = value * 1000;
    return (
      Number.isSafeInteger(Math.round(grams)) &&
      Math.abs(grams - Math.round(grams)) <=
        Number.EPSILON * Math.max(1, Math.abs(grams)) * 4
    );
  }, "Use safe weights to three decimal places.");
export const missingQuantitySchema = strictObject({
  netKg: weight.nullable(),
  cones: number().int().safe().min(0).nullable(),
});
export type MissingQuantity = ZodOutput<typeof missingQuantitySchema>;
const bucketSchema = missingQuantitySchema
  .extend({ empty: boolean() })
  .refine(
    (bucket) => !bucket.empty || (bucket.netKg === 0 && bucket.cones === 0),
    "An empty responsibility portion must contain zero quantities.",
  );
type Bucket = ZodOutput<typeof bucketSchema>;
export const missingCaseStateSchema = strictObject({
  reported: missingQuantitySchema,
  open: bucketSchema,
  settled: bucketSchema,
  recovered: bucketSchema,
  actualRecovered: missingQuantitySchema,
}).superRefine((state, context) => {
  for (const key of ["netKg", "cones"] as const) {
    const reported = state.reported[key];
    const parts = [state.open[key], state.settled[key], state.recovered[key]];
    if (reported === null || parts.some((value) => value === null)) continue;
    const total = parts.reduce<number>(
      (sum, value) =>
        sum +
        (key === "netKg" ? Math.round((value ?? 0) * 1000) : (value ?? 0)),
      0,
    );
    if (
      !Number.isSafeInteger(total) ||
      total !== (key === "netKg" ? Math.round(reported * 1000) : reported)
    ) {
      context.addIssue({
        code: "custom",
        path: [key],
        message: "Case quantities must preserve the reported total.",
      });
    }
  }
});
type MissingCaseState = ZodOutput<typeof missingCaseStateSchema>;
const zero = (): Bucket => ({ netKg: 0, cones: 0, empty: true });

export class MissingCaseError extends Error {
  constructor(
    public readonly code:
      | "missing_quantity_required"
      | "missing_quantity_exceeds_balance"
      | "missing_case_conflict"
      | "missing_responsibility_open",
  ) {
    super(code);
  }
}
const grams = (value: number) => Math.round(value * 1000);
function plus(
  a: number | null,
  b: number | null,
  key: "netKg" | "cones",
): number | null {
  if (a === null || b === null) return null;
  const total = key === "netKg" ? grams(a) + grams(b) : a + b;
  if (!Number.isSafeInteger(total))
    throw new MissingCaseError("missing_case_conflict");
  return key === "netKg" ? total / 1000 : total;
}
function minus(
  a: number | null,
  b: number | null,
  key: "netKg" | "cones",
): number | null {
  if (a === null || b === null) return null;
  return key === "netKg" ? (grams(a) - grams(b)) / 1000 : a - b;
}
function hasAmount(quantity: MissingQuantity): boolean {
  return (quantity.netKg ?? 0) > 0 || (quantity.cones ?? 0) > 0;
}
function add(bucket: Bucket, quantity: MissingQuantity, empty = false): Bucket {
  if (empty) return { ...bucket };
  return {
    netKg: plus(bucket.netKg, quantity.netKg, "netKg"),
    cones: plus(bucket.cones, quantity.cones, "cones"),
    empty: false,
  };
}
function take(
  bucket: Bucket,
  quantity: MissingQuantity | "all",
  cap = false,
): { remaining: Bucket; taken: Bucket } {
  if (bucket.empty) {
    if (cap) return { remaining: zero(), taken: zero() };
    throw new MissingCaseError("missing_case_conflict");
  }
  if (quantity === "all") return { remaining: zero(), taken: { ...bucket } };
  const wanted = missingQuantitySchema.parse(quantity);
  if (cap && wanted.netKg === 0 && wanted.cones === 0)
    return { remaining: { ...bucket }, taken: zero() };
  if (!cap && !hasAmount(wanted))
    throw new MissingCaseError("missing_quantity_required");
  const taken: Bucket = { ...wanted, empty: false };
  for (const key of ["netKg", "cones"] as const) {
    const available = bucket[key];
    const amount = taken[key];
    if (amount !== null && available !== null && amount > available) {
      if (!cap) throw new MissingCaseError("missing_quantity_exceeds_balance");
      taken[key] = available;
    }
  }
  const complete =
    (taken.netKg !== null && taken.netKg > 0 && taken.netKg === bucket.netKg) ||
    (taken.cones !== null && taken.cones > 0 && taken.cones === bucket.cones);
  // A complete identified portion may carry its known totals; never infer a
  // fraction of the other measurement from kg or cones.
  if (
    complete &&
    (["netKg", "cones"] as const).every(
      (key) =>
        taken[key] === null ||
        bucket[key] === null ||
        taken[key] === bucket[key],
    )
  ) {
    return { remaining: zero(), taken: { ...bucket } };
  }
  return {
    taken,
    remaining: {
      netKg: minus(bucket.netKg, taken.netKg, "netKg"),
      cones: minus(bucket.cones, taken.cones, "cones"),
      empty: false,
    },
  };
}

/** Missing responsibility is separate from actual returned stock measurements. */
export function createMissingCaseState(
  quantity: MissingQuantity,
): MissingCaseState {
  const reported = missingQuantitySchema.parse(quantity);
  if (!hasAmount(reported))
    throw new MissingCaseError("missing_quantity_required");
  return {
    reported,
    open: { ...reported, empty: false },
    settled: zero(),
    recovered: zero(),
    actualRecovered: { netKg: 0, cones: 0 },
  };
}

export function settleMissingCase(
  state: MissingCaseState,
  quantity: MissingQuantity | "all",
): MissingCaseState {
  const current = missingCaseStateSchema.parse(state);
  const moved = take(current.open, quantity);
  const settled = add(current.settled, moved.taken, moved.taken.empty);
  // Once all remaining responsibility is settled, its combined quantity may
  // be known even when earlier partial settlements had unknown shares.
  if (moved.remaining.empty) {
    for (const key of ["netKg", "cones"] as const) {
      const total = minus(current.reported[key], current.recovered[key], key);
      if (total !== null && total >= 0) settled[key] = total;
    }
  }
  return missingCaseStateSchema.parse({
    ...current,
    open: moved.remaining,
    settled,
  });
}

export function reopenMissingCase(
  state: MissingCaseState,
  quantity: MissingQuantity | "all",
): MissingCaseState {
  const current = missingCaseStateSchema.parse(state);
  const moved = take(current.settled, quantity);
  const open = add(current.open, moved.taken, moved.taken.empty);
  if (moved.remaining.empty) {
    for (const key of ["netKg", "cones"] as const) {
      const total = minus(current.reported[key], current.recovered[key], key);
      if (total !== null && total >= 0) open[key] = total;
    }
  }
  return missingCaseStateSchema.parse({
    ...current,
    settled: moved.remaining,
    open,
  });
}

const missingRecoveryOptionsSchema = strictObject({
  priority: zEnum(["open_first", "settled_first"]).optional(),
  fromOpen: missingQuantitySchema.optional(),
  allRemaining: boolean().optional(),
});
type MissingRecoveryOptions = ZodOutput<typeof missingRecoveryOptionsSchema>;
function wholePart(part: MissingQuantity, total: MissingQuantity): boolean {
  if (total.netKg !== null && part.netKg !== null)
    return total.netKg > 0 && total.netKg === part.netKg;
  return total.cones !== null && total.cones > 0 && total.cones === part.cones;
}

/** Returns the exact responsibility allocation to retain with the real arrival. */
export function recoverMissingCase(
  state: MissingCaseState,
  quantity: MissingQuantity,
  rawOptions: MissingRecoveryOptions = {},
) {
  const current = missingCaseStateSchema.parse(state);
  const actual = missingQuantitySchema.parse(quantity);
  const options = missingRecoveryOptionsSchema.parse(rawOptions);
  // A wholly unweighed recovery stays valid; a known zero beside an unknown
  // measure records nothing and would silently clear responsibility.
  if ((actual.netKg !== null || actual.cones !== null) && !hasAmount(actual))
    throw new MissingCaseError("missing_quantity_required");
  let open: ReturnType<typeof take>;
  let settled: ReturnType<typeof take>;
  if (options.allRemaining) {
    if (options.fromOpen) throw new MissingCaseError("missing_case_conflict");
    open = current.open.empty
      ? { remaining: zero(), taken: zero() }
      : take(current.open, "all");
    settled = current.settled.empty
      ? { remaining: zero(), taken: zero() }
      : take(current.settled, "all");
  } else if (options.fromOpen) {
    const requested = missingQuantitySchema.parse(options.fromOpen);
    const rest: MissingQuantity = { netKg: null, cones: null };
    for (const key of ["netKg", "cones"] as const) {
      if (
        requested[key] !== null &&
        actual[key] !== null &&
        requested[key] > actual[key]
      )
        throw new MissingCaseError("missing_quantity_exceeds_balance");
      rest[key] = minus(actual[key], requested[key], key);
    }
    open = take(current.open, requested, true);
    // Identifiable actual yarn may weigh more than its recorded responsibility.
    // Keep that actual measurement; only responsibility relief is capped.
    settled = wholePart(requested, actual)
      ? { remaining: { ...current.settled }, taken: zero() }
      : take(current.settled, rest, true);
  } else {
    const openFirst = options.priority !== "settled_first";
    const first = openFirst ? current.open : current.settled;
    const second = openFirst ? current.settled : current.open;
    const taken = take(first, actual, true);
    const rest: MissingQuantity = {
      netKg: minus(actual.netKg, taken.taken.netKg, "netKg"),
      cones: minus(actual.cones, taken.taken.cones, "cones"),
    };
    const noRest = wholePart(taken.taken, actual);
    const remaining = noRest
      ? { remaining: { ...second }, taken: zero() }
      : take(second, rest, true);
    if (openFirst) {
      open = taken;
      settled = remaining;
    } else {
      settled = taken;
      open = remaining;
    }
  }
  const recovered = add(
    add(current.recovered, open.taken, open.taken.empty),
    settled.taken,
    settled.taken.empty,
  );
  const next = missingCaseStateSchema.parse({
    ...current,
    open: open.remaining,
    settled: settled.remaining,
    recovered,
    actualRecovered: {
      netKg: plus(current.actualRecovered.netKg, actual.netKg, "netKg"),
      cones: plus(current.actualRecovered.cones, actual.cones, "cones"),
    },
  });
  return { state: next, fromOpen: open.taken, fromSettled: settled.taken };
}
