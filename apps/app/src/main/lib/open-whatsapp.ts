import { useWorkTabs, WHATSAPP_TAB_PATH } from "@/store/work-tabs";

/** Desktop: opens the single WhatsApp tab, or selects it when already open.
 *  A PDF shared to WhatsApp waits there as a card until a chat takes it. */
export function openWhatsAppTab(navigate: (path: string) => void): void {
  useWorkTabs.getState().openWhatsApp();
  navigate(WHATSAPP_TAB_PATH);
}
