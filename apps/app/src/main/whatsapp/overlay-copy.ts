/** Copy for the floating attach card in the WhatsApp window. Pure, so unit
 *  tests cover every state. */
import type { OverlayState } from "../../../electron/whatsapp/types";

/** Plain-English line under the file names for each state. */
export function overlayMessage(state: OverlayState): string {
  switch (state.status) {
    case "attaching":
      return "Attaching to the open chat.";
    case "no-chat":
      return "Open a chat first, then press Attach again.";
    case "preview-open":
      return "WhatsApp already shows a preview. Send or close it first.";
    case "failed":
      return "WhatsApp did not accept the file. Use Show file and drag it into the chat.";
    case "ready":
      return state.chatOpen
        ? "Attaches to the open chat. You press Send in WhatsApp."
        : "Open the chat to send to, then press Attach.";
  }
}

export function attachLabel(count: number): string {
  return count > 1 ? `Attach ${count} PDFs` : "Attach PDF";
}
