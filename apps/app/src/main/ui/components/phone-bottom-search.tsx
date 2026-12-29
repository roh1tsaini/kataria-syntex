import {
  createContext,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

/**
 * The shell slot a phone register's Filter / Sort circle portals into at the
 * bottom-left rail. Mirrors `PhonePrimaryActionHostContext`: the host lives
 * outside the animated page frame, so a route transform can never become the
 * containing block of the fixed circle, and a background work layer's own
 * register never hijacks the floating circle the visible page owns.
 */
export const PhoneFilterActionHostContext =
  createContext<HTMLDivElement | null>(null);

/**
 * A page is active only while none of its ancestors up to the scroll container
 * hides it: a background `work-page-host`, an inactive work layer and a
 * transition ghost clone all set one of these markers. The floating phone
 * action and the phone search circle share this one detector, so the register
 * that owns the bottom-left circle is always the one the person is looking at.
 */
export function isAnchorVisible(anchor: HTMLElement): boolean {
  const stop = anchor.closest(".shell-main") ?? document.body;
  for (
    let element = anchor.parentElement;
    element && element !== stop;
    element = element.parentElement
  ) {
    if (
      element.hidden ||
      element.hasAttribute("inert") ||
      element.classList.contains("shell-page-exit")
    )
      return false;
  }
  return true;
}

/**
 * Reports whether the page holding the anchor is the active one. Runs before
 * the first paint so a page that mounts already hidden never shows the action.
 */
export function useAnchorVisible<T extends HTMLElement>(
  anchorRef: RefObject<T | null>,
  enabled: boolean,
): boolean {
  const [visible, setVisible] = useState(false);
  const lastVisibleRef = useRef(false);
  useLayoutEffect(() => {
    let active = true;
    const update = (next: boolean) => {
      if (!active || lastVisibleRef.current === next) return;
      lastVisibleRef.current = next;
      setVisible(next);
    };
    const anchor = anchorRef.current;
    if (!enabled || !anchor) {
      update(false);
      return () => {
        active = false;
      };
    }
    update(isAnchorVisible(anchor));
    const observer = new MutationObserver(() => {
      update(isAnchorVisible(anchor));
    });
    const stop = anchor.closest(".shell-main") ?? document.body;
    for (
      let element: HTMLElement | null = anchor;
      element && element !== stop;
      element = element.parentElement
    ) {
      observer.observe(element, {
        attributes: true,
        attributeFilter: ["hidden", "inert", "class"],
      });
    }
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [anchorRef, enabled]);
  return visible;
}
