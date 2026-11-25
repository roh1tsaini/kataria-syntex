/** Copy for the floating attach card in the WhatsApp tab. Pure, so unit
 *  tests cover every state. */
import type { OverlayState } from "../../../electron/whatsapp/types";

/** Plain-English line under the file names for each state. Names the
 *  button exactly as it reads, such as Attach PDF. */
export function overlayMessage(state: OverlayState): string {
  const attach = attachLabel(state.files.length);
  switch (state.status) {
    case "attaching":
      return "Attaching to the open chat.";
    case "no-chat":
      return `Open a chat first, then press ${attach} again.`;
    case "preview-open":
      return "WhatsApp already shows a preview. Send or close it first.";
    case "failed":
      return "WhatsApp did not accept the file. Use Show file and drag it into the chat.";
    case "ready":
      return state.chatOpen
        ? "Attaches to the open chat. You press Send in WhatsApp."
        : `Open a chat, then press ${attach}.`;
  }
}

export function attachLabel(count: number): string {
  return count > 1 ? `Attach ${count} PDFs` : "Attach PDF";
}
