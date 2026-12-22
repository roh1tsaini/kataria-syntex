import {
  createContext,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useLocation } from "react-router-dom";
import { Search } from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import type { SearchFilterId } from "./choice-page";

/**
 * The shell slot a phone register's Filter / Sort circle portals into, beside
 * the bottom-left Search circle. Mirrors `PhonePrimaryActionHostContext`: the
 * host lives outside the animated page frame, so a route transform can never
 * become the containing block of the fixed circle, and a background work
 * layer's own register never hijacks the floating circle the visible page
 * owns.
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

/**
 * The workspace areas search covers, in the order the Search filters list
 * them. A route opens the page on its own area, so tapping the circle on
 * Receipts starts on Receipts instead of making the person narrow it by hand.
 */
const ROUTE_SEARCH_FILTERS: readonly (readonly [string, SearchFilterId])[] = [
  ["/orders", "orders"],
  ["/packing", "packing"],
  ["/challans", "challans"],
  ["/masters", "masters"],
  ["/settings", "settings"],
];

/**
 * The Search page's starting filter for a route. Everything that is not a
 * workspace area of its own, such as Home or the recycle bin, starts on All so
 * the person sees every match.
 */
export function routeSearchFilter(pathname: string): SearchFilterId {
  const path = pathname.replace(/\/+$/, "") || "/";
  for (const [prefix, filter] of ROUTE_SEARCH_FILTERS) {
    if (path === prefix || path.startsWith(`${prefix}/`)) return filter;
  }
  return "all";
}

/**
 * The workspace routes whose register mounts a Filter control. The phone
 * Search row shows its Filter circle only on those screens, so Color recipes,
 * Masters, Home and Settings keep a clean pill beside the Close circle with
 * no dead button.
 */
const ROUTE_FILTER_CONTROLS: readonly string[] = [
  "/orders",
  "/packing",
  "/job-work",
  "/challans",
  "/analysis",
  "/recycle-bin",
];

export function routeHasFilterControl(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  return ROUTE_FILTER_CONTROLS.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

/**
 * The one phone search on the shell's bottom edge.
 *
 * Below 768px it renders a solid circle with a crisp hairline border at the
 * bottom left, level with the bottom-right primary action. Tapping it opens the dedicated Search page,
 * already narrowed to the area the person is standing in. It lives outside
 * `.shell-scroll` and outside `PageTransitionStage`, so a route transform can
 * never become its containing block.
 */
export function PhoneBottomSearch({
  openSearch,
  occluded = false,
}: {
  /** Opens the Search page and returns focus to this circle on close. */
  openSearch: (
    trigger: HTMLElement | null,
    initialFilter: SearchFilterId,
  ) => void;
  /** The Search page owns the screen, so the circle hands over its slot. */
  occluded?: boolean;
}) {
  const phone = useFormFactor();
  const location = useLocation();
  const circleRef = useRef<HTMLButtonElement | null>(null);
  if (!phone) return null;
  return (
    <div
      className="mobile-search-host"
      data-occluded={occluded ? "true" : undefined}
      inert={occluded}
      aria-hidden={occluded ? "true" : undefined}
    >
      <Button
        ref={circleRef}
        variant="outline"
        size="icon"
        shape="circle"
        className="mobile-shell-circle mobile-search-circle"
        aria-label="Search"
        inert={occluded}
        onClick={() =>
          openSearch(circleRef.current, routeSearchFilter(location.pathname))
        }
      >
        <Search aria-hidden />
      </Button>
    </div>
  );
}
