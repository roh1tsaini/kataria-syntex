import { useState } from "react";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";

/** The newest saved values with what was typed on top of them, so a save never
 *  puts back what someone else changed meanwhile. */
export function rebaseDraft<Draft extends object>(
  initial: Draft,
  draft: Draft,
  source: Draft,
): Draft {
  const next = { ...source };
  for (const key of Object.keys(draft) as (keyof Draft)[])
    if (!Object.is(draft[key], initial[key])) next[key] = draft[key];
  return next;
}

/**
 * What a settings form holds over its saved values. `source` is the saved state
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
