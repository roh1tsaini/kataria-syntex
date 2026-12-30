import {
  Suspense,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Ellipsis, type LucideIcon } from "lucide-react";
import { toastError } from "@kataria-syntex/app-core/toast";
import { lazyRoute } from "@/lib/lazy-route";
import { warmLater } from "@/lib/warm-code";
import { useMoreFabOffset } from "@/ui/lib/more-fab-offset";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { Button } from "./ui/button";
import { LazyLoadBoundary } from "./ui/lazy-boundary";
import { Spinner } from "./ui/spinner";
import { useTooltip } from "./ui/tooltip";
import { PhonePrimaryActionHostContext } from "./page-primary-action";
import { useAnchorVisible } from "./phone-bottom-search";

let moreMenuOverlayLoaded = false;
const MoreMenuOverlay = lazyRoute(() =>
  import("./more-menu-overlay").then((module) => {
    moreMenuOverlayLoaded = true;
    return { default: module.MoreMenuOverlay };
  }),
);
warmLater(MoreMenuOverlay.preload);

const MORE_MENU_POPUP_CLASS =
  "ui-menu z-(--z-popover) flex max-h-(--available-height) min-w-48 flex-col overflow-hidden rounded-(--radius-surface) border border-border bg-popover p-(--menu-padding) text-popover-foreground outline-none";

function MoreMenuScroll({ children }: { children: ReactNode }) {
  return <div className="ui-popup-scroll">{children}</div>;
}

export type MoreMenuItem = {
  id: string;
  label: string;
  onSelect: () => void;
  /** The same mark the register uses for this action. */
  icon?: LucideIcon;
  destructive?: boolean;
  disabled?: boolean;
};

/**
 * Rare record actions behind one "More" button: an anchored menu on wide
 * layouts and a floating choice island on phone. On a phone page with a
 * floating primary action, the circle joins that action beside the capsule
 * instead of sitting alone in the page header. Renders nothing when there is
 * nothing to offer.
 */
export function MoreMenu({
  items,
  label = "More actions",
  disabled = false,
  loading = false,
  quiet = false,
  onPreload,
}: {
  items: readonly MoreMenuItem[];
  label?: string;
  disabled?: boolean;
  /** Shows pending work on the trigger, for example while a menu action opens a lazy dialog. */
  loading?: boolean;
  /** No resting edge, for a menu inside a Settings row. */
  quiet?: boolean;
  /** Warms a sibling chunk the menu can open, such as Challan types. */
  onPreload?: () => void;
}) {
  const phone = useFormFactor();
  const host = useContext(PhonePrimaryActionHostContext);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [loadingOverlay, setLoadingOverlay] = useState(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const busy = loading || loadingOverlay;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const triggerId = useId();
  const tooltip = useTooltip(label);
  const portaled = phone && host !== null;
  const visible = useAnchorVisible(anchorRef, portaled);
  const [hasCapsule, setHasCapsule] = useState(false);
  const [inHeader, setInHeader] = useState(false);
  const floating = portaled && visible && hasCapsule && inHeader;
  // On phone the trigger must not paint in the page header while the capsule
  // it floats beside is still arriving from its own layout effect; otherwise
  // the header grows for a frame and collapses when the trigger portals out.
  const pending = portaled && !floating && !(inHeader && visible);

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

  const wasOpen = useRef(false);
  useEffect(() => {
    if (!phone && wasOpen.current && !open)
      triggerRef.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open, phone]);

  if (!items.length) return null;

  const preload = () => {
    void MoreMenuOverlay.preload().catch(() => {});
  };

  const toggle = () => {
    if (disabled || busy) return;
    if (open) {
      setOpen(false);
      return;
    }
    if (moreMenuOverlayLoaded) {
      setMounted(true);
      setOpen(true);
      return;
    }
    setLoadingOverlay(true);
    void MoreMenuOverlay.preload()
      .then(() => {
        if (!mountedRef.current) return;
        setMounted(true);
        setOpen(true);
      })
      .catch(() => {
        if (mountedRef.current) toastError("Could not open menu. Try again.");
      })
      .finally(() => {
        if (mountedRef.current) setLoadingOverlay(false);
      });
  };

  const trigger = (
    <Button
      ref={triggerRef}
      id={triggerId}
      type="button"
      variant={quiet ? "ghost" : "outline"}
      size="icon"
      shape="circle"
      className={
        floating
          ? "more-menu-fab"
          : pending && inHeader
            ? "more-menu-trigger-pending"
            : undefined
      }
      hidden={pending && inHeader ? true : undefined}
      aria-label={label}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-busy={busy || undefined}
      {...tooltip}
      disabled={disabled || busy}
      onPointerEnter={(event) => {
        tooltip.onPointerEnter(event);
        preload();
        onPreload?.();
      }}
      onFocus={(event) => {
        tooltip.onFocus(event);
        preload();
        onPreload?.();
      }}
      onClick={toggle}
    >
      {busy ? <Spinner aria-hidden /> : <Ellipsis aria-hidden />}
    </Button>
  );

  const overlay = mounted ? (
    <LazyLoadBoundary
      fallback={null}
      onError={() => {
        setMounted(false);
        setOpen(false);
      }}
    >
      <Suspense fallback={null}>
        <MoreMenuOverlay
          open={open}
          onOpenChange={setOpen}
          items={items}
          label={label}
          phone={phone}
          anchorRef={triggerRef}
          triggerId={triggerId}
          popupClassName={MORE_MENU_POPUP_CLASS}
          scrollComponent={MoreMenuScroll}
        />
      </Suspense>
    </LazyLoadBoundary>
  ) : null;

  if (floating && host) {
    return (
      <>
        <span ref={anchorRef} hidden />
        {createPortal(trigger, host)}
        {overlay}
      </>
    );
  }

  return (
    <>
      {portaled && <span ref={anchorRef} hidden />}
      {trigger}
      {overlay}
    </>
  );
}
