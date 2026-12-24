import { useSyncExternalStore } from "react";
import { MessageCircle } from "lucide-react";
import {
  getWhatsAppState,
  onWhatsAppState,
  type WhatsAppState,
} from "@/lib/platform-whatsapp";

let hostState: WhatsAppState | null = null;
const hostListeners = new Set<() => void>();
let hostUnsubscribe: (() => void) | null = null;

function subscribeHost(listener: () => void) {
  hostListeners.add(listener);
  if (!hostUnsubscribe) {
    const set = (next: WhatsAppState | null) => {
      hostState = next;
      for (const notify of hostListeners) notify();
    };
    hostUnsubscribe = onWhatsAppState(set);
    void getWhatsAppState().then(
      (next) => {
        // A pushed state may already be newer than this first answer.
        if (next && !hostState) set(next);
      },
      () => undefined,
    );
  }
  return () => {
    hostListeners.delete(listener);
    if (hostListeners.size === 0) {
      hostUnsubscribe?.();
      hostUnsubscribe = null;
      hostState = null;
    }
  };
}

/** Desktop: the WhatsApp tab's accounts and status, pushed by the host. */
export function useWhatsAppHostState(): WhatsAppState | null {
  return useSyncExternalStore(
    subscribeHost,
    () => hostState,
    () => null,
  );
}

type WhatsAppIconProps = {
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
};

/** The WhatsApp mark: the app's own chat icon in currentColor, so it matches
 *  sibling icons in every context, state and theme. */
export function WhatsAppIcon({
  className,
  "aria-hidden": ariaHidden,
}: WhatsAppIconProps) {
  return <MessageCircle className={className} aria-hidden={ariaHidden} />;
}
