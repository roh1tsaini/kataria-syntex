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
import { lazyRoute } from "@/lib/lazy-route";
import { useMoreFabOffset } from "@/ui/lib/more-fab-offset";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { Button } from "./ui/button";
import { useTooltip } from "./ui/tooltip";
import { PhonePrimaryActionHostContext } from "./page-primary-action";
import { useAnchorVisible } from "./phone-bottom-search";

const MoreMenuOverlay = lazyRoute(() =>
  import("./more-menu-overlay").then((module) => ({
    default: module.MoreMenuOverlay,
  })),
);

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
  onPreload,
}: {
  items: readonly MoreMenuItem[];
  label?: string;
  disabled?: boolean;
  /** Warms a sibling chunk the menu can open, such as the series page. */
  onPreload?: () => void;
}) {
  const phone = useFormFactor();
  const host = useContext(PhonePrimaryActionHostContext);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const triggerId = useId();
  const tooltip = useTooltip(label);
  const portaled = phone && host !== null;
  const visible = useAnchorVisible(anchorRef, portaled);
  const [hasCapsule, setHasCapsule] = useState(false);
  const [inHeader, setInHeader] = useState(false);
  const floating = portaled && visible && hasCapsule && inHeader;

  useLayoutEffect(() => {
    setInHeader(Boolean(anchorRef.current?.closest(".page-header-action")));
  }, [portaled]);

  useLayoutEffect(() => {
    if (!portaled || !host) {
      setHasCapsule(false);
      return;
    }
    const update = () =>
      setHasCapsule(Boolean(host.querySelector(".page-primary-action")));
    update();
    const observer = new MutationObserver(update);
    observer.observe(host, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [portaled, host]);

  useMoreFabOffset(floating, host, triggerRef);

  useEffect(() => {
    if (open) setMounted(true);
  }, [open]);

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

  const trigger = (
    <Button
      ref={triggerRef}
      id={triggerId}
      type="button"
      variant="outline"
      size="icon"
      shape="circle"
      className={floating ? "more-menu-fab" : undefined}
      aria-label={label}
      aria-haspopup="menu"
      aria-expanded={open}
      {...tooltip}
      disabled={disabled}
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
      onClick={() => {
        if (disabled) return;
        setOpen((value) => !value);
      }}
    >
      <Ellipsis aria-hidden />
    </Button>
  );

  const overlay = mounted ? (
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
