import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { supportsWorkTabs } from "@/lib/platform";
import {
  supportsWhatsAppTab,
  whatsAppShare,
  type WhatsAppShare,
  type WhatsAppShareResult,
} from "@/lib/platform-whatsapp";
import { WHATSAPP_TAB_PATH, useWorkTabs } from "@/store/work-tabs";
import { currentWorkspace, hasOpenWorkDialog } from "@/ui/components/work-tabs";
import { hasPendingSave } from "@/ui/lib/save-guard";
import { useFormFactor } from "./use-form-factor";

/**
 * What a share did once its files were made:
 * - `shown`: the WhatsApp tab opened or was selected.
 * - `waiting`: a confirmation or an unresolved save was open, so the WhatsApp
 *   tab was added without switching to it; the files wait there.
 * - `cancelled`: a newer share replaced it, or its workspace ended (sign-out,
 *   account, firm, permission or form-factor change). Nothing to report.
 */
type WhatsAppShareOutcome<T extends WhatsAppShareResult> =
  { outcome: "shown" | "waiting"; result: T } | { outcome: "cancelled" };

/** Runs `prepare` (which makes the documents and hands them to `share`) for
 *  the workspace open when it is called, then brings the WhatsApp tab in. */
type WhatsAppShareRun = <T extends WhatsAppShareResult>(
  prepare: (share: WhatsAppShare) => Promise<T>,
) => Promise<WhatsAppShareOutcome<T>>;

/**
 * Desktop: sends app-made documents to WhatsApp, then opens or selects the
 * single WhatsApp work tab beside the current tab (even when `+` is full).
 * Null where the action is absent: web, Android, and phone-width windows,
 * which have no work-tab strip to hold WhatsApp. A failed share throws
 * without changing tabs, so staff stay on the page that shows the error.
 */
export function useWhatsAppShare(): WhatsAppShareRun | null {
  const phone = useFormFactor();
  const navigate = useNavigate();
  return useMemo(() => {
    const share = whatsAppShare();
    if (!share || phone || !supportsWhatsAppTab() || !supportsWorkTabs())
      return null;
    return async <T extends WhatsAppShareResult>(
      prepare: (share: WhatsAppShare) => Promise<T>,
    ): Promise<WhatsAppShareOutcome<T>> => {
      // Captured at the click, before the QR link or the PDF is made, so a
      // reset during either step is caught.
      const workspace = currentWorkspace();
      let result: T;
      try {
        result = await prepare(share);
      } catch (error) {
        // A reset workspace's failure belongs to nobody on screen now.
        if (currentWorkspace() !== workspace) return { outcome: "cancelled" };
        throw error;
      }
      // Never touch the tabs of a newer workspace or a newer share.
      if (result.queued === 0 || currentWorkspace() !== workspace)
        return { outcome: "cancelled" };
      const tabs = useWorkTabs.getState();
      if (hasOpenWorkDialog() || hasPendingSave()) {
        // Never switch over an open confirmation or an unresolved save: add
        // the tab behind the current page and let staff switch when ready.
        const current = tabs.activeId;
        tabs.openWhatsApp();
        if (current) useWorkTabs.getState().select(current);
        return { outcome: "waiting", result };
      }
      tabs.openWhatsApp();
      navigate(WHATSAPP_TAB_PATH);
      return { outcome: "shown", result };
    };
  }, [navigate, phone]);
}
