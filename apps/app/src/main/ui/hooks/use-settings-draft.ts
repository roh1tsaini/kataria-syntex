import { useState } from "react";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";

const isFields = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What tells one row of a list from another: its id, or the text it is. */
const rowKey = (row: unknown) => (isFields(row) ? row.id : row);

/** The newest saved rows, without the ones removed here, with the ones changed
 *  here, and with the added ones after them. */
function rebaseRows(
  initial: readonly unknown[],
  draft: readonly unknown[],
  source: readonly unknown[],
): unknown[] {
  const before = new Map(initial.map((row) => [rowKey(row), row]));
  const mine = new Map(draft.map((row) => [rowKey(row), row]));
  const saved = new Set(source.map(rowKey));
  return [
    ...source.flatMap((row) => {
      const key = rowKey(row);
      if (!before.has(key)) return [row];
      return mine.has(key) ? [rebase(before.get(key), mine.get(key), row)] : [];
    }),
    ...draft.filter((row) => {
      const key = rowKey(row);
      if (saved.has(key)) return false;
      return !before.has(key) || isSnapshotDirty(before.get(key), row);
    }),
  ];
}

function rebase(initial: unknown, draft: unknown, source: unknown): unknown {
  if (!isSnapshotDirty(initial, draft)) return source;
  if (!isSnapshotDirty(initial, source)) return draft;
  if (Array.isArray(initial) && Array.isArray(draft) && Array.isArray(source))
    return rebaseRows(initial, draft, source);
  if (isFields(initial) && isFields(draft) && isFields(source))
    return rebaseDraft(initial, draft, source);
  return draft;
}

/** The newest saved values with what was typed on top of them, so a save never
 *  puts back what someone else changed meanwhile. */
export function rebaseDraft<Draft extends object>(
  initial: Draft,
  draft: Draft,
  source: Draft,
): Draft {
  const next = { ...source };
  for (const key of Object.keys(draft) as (keyof Draft)[])
    next[key] = rebase(
      initial[key],
      draft[key],
      source[key],
    ) as Draft[typeof key];
  return next;
}

/**
 * What a form holds over its saved values. `source` is the saved state
 * as last read: a field follows it until someone changes that field, and none
 * moves while `held` by a running save.
 */
export function useSettingsDraft<Draft extends object>(
  source: Draft,
  held: boolean,
) {
  const [initial, setInitial] = useState(source);
  const [draft, setDraft] = useState(source);
  const dirty = isSnapshotDirty(initial, draft);
  if (!held && isSnapshotDirty(initial, source)) {
    setInitial(source);
    setDraft(rebaseDraft(initial, draft, source));
  }
  return {
    initial,
    draft,
    dirty,
    change: (patch: Partial<Draft>) =>
      setDraft((current) => ({ ...current, ...patch })),
    reset: () => setDraft(initial),
    /** What was typed is saved now. */
    settle: () => setInitial(draft),
  };
}
