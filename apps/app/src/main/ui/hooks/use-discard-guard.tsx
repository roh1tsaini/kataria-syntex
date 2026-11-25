import { useCallback, useRef } from "react";
import { useConfirm } from "@/ui/components/confirm-dialog";

/**
 * Back from a form with unsaved changes asks before throwing them away.
 * Render `dialog` inside the page; wire `requestBack` to its Back action.
 */
export function useDiscardGuard(dirty: boolean, onBack: () => void) {
  const { confirm, dialog } = useConfirm();
  const asking = useRef(false);
  const requestBack = useCallback(() => {
    if (!dirty) {
      onBack();
      return;
    }
    if (asking.current) return;
    asking.current = true;
    void confirm({
      title: "Discard unsaved changes?",
      description: "The changes on this page are not saved yet.",
      confirmLabel: "Discard",
      destructive: true,
    }).then((discard) => {
      asking.current = false;
      if (discard) onBack();
    });
  }, [confirm, dirty, onBack]);
  return { requestBack, dialog };
}
