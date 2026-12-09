/**
 * Whether a form's current snapshot differs from its saved baseline.
 *
 * Snapshots are plain state (scalars, arrays and row objects), so this
 * compares values instead of serializing both sides with JSON.stringify on
 * every keystroke. Unchanged row objects short-circuit by reference, which
 * the entry forms' patch handlers keep stable for untouched rows. The
 * result matches the old stringify comparison: object keys whose value is
 * `undefined` do not count (JSON drops them), `undefined` and holes inside
 * an array read as `null` (JSON writes `null` there), and `NaN` and the
 * infinities read as `null` too — so a non-finite number equals `null`.
 * Object key order does not count, which only drops a false dirty the
 * stringify comparison reported. A value that is neither a plain object
 * nor an array (a Date, a Map, a class instance) falls back to comparing
 * its JSON text, exactly as the old comparison did.
 */
function isPlainObject(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** The JSON text of a non-plain value, or null when it cannot be read. */
function jsonText(value: unknown): string | null {
  try {
    return JSON.stringify(value) ?? null;
  } catch {
    return null;
  }
}

/** True when either side is a number JSON would write as `null`. */
function isJsonNullNumber(value: unknown): boolean {
  return typeof value === "number" && !Number.isFinite(value);
}

function snapshotEquals(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  // JSON writes NaN and both infinities as null on both sides.
  if (isJsonNullNumber(a) || isJsonNullNumber(b)) {
    return (
      (isJsonNullNumber(a) || a === null) && (isJsonNullNumber(b) || b === null)
    );
  }
  if (typeof a === "number" && typeof b === "number") return false;
  if (a === null || b === null) return false;
  if (typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
      return false;
    // Index loop, not `every`: holes read as undefined (JSON null) and must
    // still compare, or `[, 1]` would match `[5, 1]`.
    for (let index = 0; index < a.length; index += 1) {
      const itemA: unknown = index in a ? a[index] : undefined;
      const itemB: unknown = index in b ? b[index] : undefined;
      if (!snapshotEquals(itemA ?? null, itemB ?? null)) return false;
    }
    return true;
  }
  if (!isPlainObject(a) || !isPlainObject(b)) {
    const textA = jsonText(a);
    return textA !== null && textA === jsonText(b);
  }
  const keysA = Object.keys(a).filter(
    (key) => (a as Record<string, unknown>)[key] !== undefined,
  );
  const keysB = Object.keys(b).filter(
    (key) => (b as Record<string, unknown>)[key] !== undefined,
  );
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) =>
    snapshotEquals(
      (a as Record<string, unknown>)[key],
      (b as Record<string, unknown>)[key],
    ),
  );
}

/** True when `current` holds changes the baseline snapshot does not. */
export function isSnapshotDirty(baseline: unknown, current: unknown): boolean {
  return !snapshotEquals(baseline, current);
}
