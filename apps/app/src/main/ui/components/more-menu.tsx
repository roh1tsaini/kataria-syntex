import {
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
  type SVGProps,
} from "react";
import { createPortal } from "react-dom";
import { Ellipsis, type LucideIcon } from "lucide-react";
import { toastError } from "@kataria-syntex/app-core/toast";
import { lazyRoute } from "@/lib/lazy-route";
import { warmLater } from "@/lib/warm-code";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { usePhoneFab } from "@/ui/hooks/use-phone-fab";
import { Button } from "./ui/button";
import { DotsButton } from "@/ui/components/dots-button";
import { LazyLoadBoundary } from "./ui/lazy-boundary";
import { Spinner } from "./ui/spinner";
import { useTooltip } from "./ui/tooltip";

let moreMenuOverlayLoaded = false;
const MoreMenuOverlay = lazyRoute(() =>
  import("./more-menu-overlay").then((module) => {
    moreMenuOverlayLoaded = true;
    return { default: module.MoreMenuOverlay };
  }),
);
warmLater(MoreMenuOverlay.preload);

export const MORE_MENU_POPUP_CLASS =
  "ui-menu z-(--z-popover) flex max-h-(--available-height) min-w-48 flex-col overflow-hidden rounded-(--radius-surface) border border-border bg-popover p-(--menu-padding) text-popover-foreground outline-none";

export function MoreMenuScroll({ children }: { children: ReactNode }) {
  return <div className="ui-popup-scroll">{children}</div>;
}

export type MoreMenuItem = {
  id: string;
  label: string;
  onSelect: () => void;
  /** The same mark the register uses for this action. */
  icon?: LucideIcon | ComponentType<SVGProps<SVGSVGElement>>;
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
  /** Warms a sibling chunk the menu can open. */
  onPreload?: () => void;
}) {
  const phone = useFormFactor();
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
  const triggerId = useId();
  const tooltip = useTooltip(label);
  const { anchorRef, host, portaled, floating, waiting } =
    usePhoneFab(triggerRef);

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
        if (mountedRef.current)
          toastError("Could not open the menu", "Try again.");
      })
      .finally(() => {
        if (mountedRef.current) setLoadingOverlay(false);
      });
  };

  const trigger = (
    <DotsButton
      place={quiet ? "row" : "bar"}
      busy={busy}
      ref={triggerRef}
      id={triggerId}
      variant={quiet ? "ghost" : "outline"}
      className={
        floating
          ? "more-menu-fab"
          : waiting
            ? "more-menu-trigger-pending"
            : undefined
      }
      hidden={waiting || undefined}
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
    />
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
