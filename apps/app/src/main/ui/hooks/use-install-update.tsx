import { useSyncExternalStore } from "react";
import { toastError } from "@kataria-syntex/app-core/toast";
import { useUpdates } from "@/store/updates";
import { useConfirm } from "@/ui/components/confirm-dialog";
import { hasPendingSave, PENDING_SAVE_BLOCK_COPY } from "@/ui/lib/save-guard";
import { hasUnsavedWork, subscribeUnsavedWork } from "@/ui/lib/update-hold";

export function useUnsavedWork(): boolean {
  return useSyncExternalStore(
    subscribeUnsavedWork,
    hasUnsavedWork,
    () => false,
  );
}

/** Every update button: a restart or reload never drops a form unasked. */
export function useInstallUpdate(verb: "Restart" | "Reload") {
  const installUpdate = useUpdates((state) => state.installUpdate);
  const { confirm, dialog } = useConfirm();
  async function install() {
    if (hasPendingSave()) {
      toastError(PENDING_SAVE_BLOCK_COPY);
      return;
    }
    if (
      hasUnsavedWork() &&
      !(await confirm({
        title: `${verb} with unsaved changes?`,
        description:
          "An open form has changes that are not saved yet. They will be lost.",
        confirmLabel: `${verb} anyway`,
        destructive: true,
      }))
    )
      return;
    await installUpdate();
  }
  return { install, dialog };
}
