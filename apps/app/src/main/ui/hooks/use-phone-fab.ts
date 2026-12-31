import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { PhonePrimaryActionHostContext } from "@/ui/components/page-primary-action";
import { useAnchorVisible } from "@/ui/components/phone-bottom-search";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { useMoreFabOffset } from "@/ui/lib/more-fab-offset";

/**
 * Where a page header's second button stands. On a phone page with a floating
 * primary action it joins that action as a circle beside the capsule; anywhere
 * else it stays in the header. Render a hidden span with `anchorRef` where the
 * button belongs while `portaled`, and the button itself into `host` while
 * `floating`.
 */
export function usePhoneFab(triggerRef: RefObject<HTMLButtonElement | null>) {
  const phone = useFormFactor();
  const host = useContext(PhonePrimaryActionHostContext);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const portaled = phone && host !== null;
  const visible = useAnchorVisible(anchorRef, portaled);
  const [hasCapsule, setHasCapsule] = useState(false);
  const [inHeader, setInHeader] = useState(false);
  const floating = portaled && visible && hasCapsule && inHeader;
  // On phone the trigger must not paint in the page header while the capsule
  // it floats beside is still arriving from its own layout effect; otherwise
  // the header grows for a frame and collapses when the trigger portals out.
  const waiting = portaled && !floating && !visible && inHeader;

  useLayoutEffect(() => {
    if (!portaled) {
      setInHeader(false);
      setHasCapsule(false);
      return;
    }
    const anchor = anchorRef.current;
    const action = anchor?.closest<HTMLElement>(".page-header-action") ?? null;
    setInHeader(action !== null);
    if (!action) {
      setHasCapsule(false);
      return;
    }
    // The page's own primary action renders its hidden anchor in the same
    // header cell before its capsule portals into the shell host, so the
    // floating decision is known in this layout pass instead of waiting for
    // the capsule to arrive in the host a frame later.
    const update = () =>
      setHasCapsule(
        action.querySelector(
          ".page-primary-action-anchor, .page-primary-action",
        ) !== null,
      );
    update();
    const observer = new MutationObserver(update);
    observer.observe(action, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [portaled]);

  useMoreFabOffset(floating, host, triggerRef);

  return { anchorRef, host, portaled, floating, waiting };
}
