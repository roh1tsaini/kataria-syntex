import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from "react";
import {
  hideWhatsAppMenu,
  onWhatsAppMenuAction,
  onWhatsAppMenuClosed,
  showWhatsAppMenu,
  type WhatsAppMenuAction,
  type WhatsAppMenuCloseReason,
  type WhatsAppMenuRequest,
} from "@/lib/platform-whatsapp";

let menuCounter = 0;

export type WhatsAppOverlayMenuOptions = {
  /** False when the overlay menu cannot host this trigger (web, Android, or
   *  the WhatsApp tab is not active). */
  enabled: boolean;
  triggerRef: RefObject<HTMLElement | null>;
  /** Builds the menu request from current state; null refuses to open. */
  buildRequest: () => Omit<WhatsAppMenuRequest, "menuId"> | null;
  onAction: (action: WhatsAppMenuAction) => void;
  onClosed?: (reason: WhatsAppMenuCloseReason) => void;
};

/**
 * Opens a menu on the transparent view above the native WhatsApp view, so
 * WhatsApp stays visible behind it. The menu itself lives in its own renderer
 * (whatsapp-menu.html); this hook owns the trigger state, the outside-click
 * close and the action/close messages back from the host.
 */
export function useWhatsAppOverlayMenu({
  enabled,
  triggerRef,
  buildRequest,
  onAction,
  onClosed,
}: WhatsAppOverlayMenuOptions) {
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  const menuIdRef = useRef<string | null>(null);
  const pointerDownOpen = useRef(false);
  const buildRef = useRef(buildRequest);
  buildRef.current = buildRequest;
  const actionRef = useRef(onAction);
  actionRef.current = onAction;
  const closedRef = useRef(onClosed);
  closedRef.current = onClosed;

  const setMenuOpen = useCallback((next: boolean) => {
    openRef.current = next;
    setOpen(next);
  }, []);

  const close = useCallback(() => {
    if (!openRef.current) return;
    const menuId = menuIdRef.current ?? undefined;
    menuIdRef.current = null;
    setMenuOpen(false);
    void hideWhatsAppMenu(menuId).catch(() => undefined);
  }, [setMenuOpen]);

  const openMenu = useCallback(() => {
    if (!enabled || openRef.current) return false;
    const request = buildRef.current();
    if (!request) return false;
    const menuId = `menu-${++menuCounter}`;
    menuIdRef.current = menuId;
    setMenuOpen(true);
    void showWhatsAppMenu({ ...request, menuId })
      .then((shown) => {
        if (!shown && menuIdRef.current === menuId) {
          menuIdRef.current = null;
          setMenuOpen(false);
        }
      })
      .catch(() => {
        if (menuIdRef.current === menuId) {
          menuIdRef.current = null;
          setMenuOpen(false);
        }
      });
    return true;
  }, [enabled, setMenuOpen]);

  useEffect(() => {
    if (!enabled) return;
    const offAction = onWhatsAppMenuAction((action) => {
      if (!openRef.current || action.menuId !== menuIdRef.current) return;
      menuIdRef.current = null;
      setMenuOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
      actionRef.current(action);
    });
    const offClosed = onWhatsAppMenuClosed(({ menuId, reason }) => {
      if (!openRef.current || menuId !== menuIdRef.current) return;
      menuIdRef.current = null;
      setMenuOpen(false);
      if (reason === "escape" || reason === "tab") {
        triggerRef.current?.focus({ preventScroll: true });
      }
      closedRef.current?.(reason);
    });
    return () => {
      offAction();
      offClosed();
    };
  }, [enabled, setMenuOpen, triggerRef]);

  // A menu cannot outlive the trigger's availability.
  useEffect(() => {
    if (!enabled) close();
  }, [enabled, close]);

  // Clicking anywhere else in the app closes the menu; the click still lands
  // on its target. Clicks on WhatsApp or the attach card blur the overlay
  // view, which closes it from the overlay page.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (triggerRef.current?.contains(event.target as Node)) return;
      close();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open, close, triggerRef]);

  const onPointerDown = useCallback(() => {
    pointerDownOpen.current = openRef.current;
  }, []);

  const onClick = useCallback(
    (_event: ReactMouseEvent) => {
      if (pointerDownOpen.current) {
        pointerDownOpen.current = false;
        if (openRef.current) close();
        return;
      }
      if (openRef.current) {
        close();
        return;
      }
      openMenu();
    },
    [close, openMenu],
  );

  return { open, openMenu, close, onPointerDown, onClick };
}
