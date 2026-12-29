/**
 * An update restarts or reloads the page. Someone who leaves a half-filled form
 * to look something up must find it as it was, so every update that starts by
 * itself waits while anything here is unsaved, and one that is asked for warns.
 */
import { isAndroid } from "@/lib/platform";
import { hasPendingSave, subscribePendingSave } from "@/ui/lib/save-guard";
import {
  anyTabHasUnsavedWork,
  subscribeWorkTabDirty,
} from "@/ui/lib/tab-work-state";

type HoldSetter = (held: boolean) => Promise<void>;

/** Tracks every reason to wait and reports only real changes. */
export function createUpdateHold(
  sources: { busy: () => boolean },
  apply: HoldSetter,
) {
  const forms = new Set<object>();
  let held = false;
  function sync() {
    const next = forms.size > 0 || sources.busy();
    if (next === held) return;
    held = next;
    void apply(next).catch(() => {
      // Without the updater plugin there is no swap to hold back.
    });
  }
  return {
    sync,
    held: () => forms.size > 0 || sources.busy(),
    /** One form with unsaved changes; returns its release. */
    retain(owner: object) {
      forms.add(owner);
      sync();
      return () => {
        forms.delete(owner);
        sync();
      };
    },
  };
}

const listeners = new Set<() => void>();

const hold = createUpdateHold(
  { busy: () => hasPendingSave() || anyTabHasUnsavedWork() },
  async (held) => {
    for (const listener of listeners) listener();
    if (!isAndroid()) return;
    const { holdAndroidWebBundle } = await import("@/lib/platform-android-web");
    await holdAndroidWebBundle(held);
  },
);
subscribePendingSave(hold.sync);
subscribeWorkTabDirty(hold.sync);

/** One form with unsaved changes; returns its release. */
export const retainUpdateHold = hold.retain;

/** True while a restart or reload would lose something on any page or tab. */
export const hasUnsavedWork = hold.held;

export function subscribeUnsavedWork(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
