import { useState } from "react";
import { isSnapshotDirty } from "@/ui/lib/form-dirty";

/**
 * What a settings form holds over its saved values. `source` is the saved state
 * as last read: the fields follow it until someone changes one, and while
 * `held` by a running save.
 */
export function useSettingsDraft<Draft extends object>(
  source: Draft,
  held: boolean,
) {
  const [initial, setInitial] = useState(source);
  const [draft, setDraft] = useState(source);
  const dirty = isSnapshotDirty(initial, draft);
  if (!dirty && !held && isSnapshotDirty(initial, source)) {
    setInitial(source);
    setDraft(source);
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
