/**
 * Android swaps in downloaded screens while the app is in the background, which
 * reloads the page. Someone who leaves a half-filled form to look something up
 * must find it as it was, so the swap waits while anything here is unsaved.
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

const hold = createUpdateHold(
  { busy: () => hasPendingSave() || anyTabHasUnsavedWork() },
  async (held) => {
    const { holdAndroidWebBundle } = await import("@/lib/platform-android-web");
    await holdAndroidWebBundle(held);
  },
);

let watching = false;

export function retainUpdateHold(owner: object): () => void {
  if (!isAndroid()) return () => undefined;
  if (!watching) {
    watching = true;
    subscribePendingSave(hold.sync);
    subscribeWorkTabDirty(hold.sync);
  }
  return hold.retain(owner);
}
