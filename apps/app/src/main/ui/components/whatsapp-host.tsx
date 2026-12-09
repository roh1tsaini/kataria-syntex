import { useState, useSyncExternalStore } from "react";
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

type WhatsAppLogoProps = {
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
};

/** Desktop: WhatsApp's own current logo, fetched by the host from WhatsApp.
 *  Shown only as an image source so nothing in it can run. The generic chat
 *  icon stands in until a logo is available, and always on web and Android. */
export function WhatsAppLogo({
  className,
  "aria-hidden": ariaHidden,
}: WhatsAppLogoProps) {
  const logo = useWhatsAppHostState()?.logo ?? null;
  const [broken, setBroken] = useState<string | null>(null);
  if (!logo || logo === broken)
    return <MessageCircle className={className} aria-hidden={ariaHidden} />;
  return (
    <img
      src={logo}
      alt=""
      aria-hidden={ariaHidden}
      draggable={false}
      decoding="async"
      className={className ? `whatsapp-logo ${className}` : "whatsapp-logo"}
      onError={() => setBroken(logo)}
    />
  );
}
