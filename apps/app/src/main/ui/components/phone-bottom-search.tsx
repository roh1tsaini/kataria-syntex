import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { Search, X } from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { getMotionTiming } from "@/ui/lib/motion";

/**
 * A page is active only while none of its ancestors up to the scroll container
 * hides it: a background `work-page-host`, an inactive work layer and a
 * transition ghost clone all set one of these markers. The floating phone
 * action and the phone page search share this one detector, so the register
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
 * the first paint so a page that mounts already hidden never shows the action
 * or claims the search circle.
 */
export function useAnchorVisible<T extends HTMLElement>(
  anchorRef: RefObject<T | null>,
  enabled: boolean,
): boolean {
  const [visible, setVisible] = useState(false);
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    if (!enabled || !anchor) {
      setVisible(false);
      return;
    }
    setVisible(isAnchorVisible(anchor));
    const observer = new MutationObserver(() => {
      setVisible(isAnchorVisible(anchor));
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
    return () => observer.disconnect();
  }, [anchorRef, enabled]);
  return visible;
}

/** The page search a register hands to the shell's bottom-left circle. */
export type PhonePageSearchConfig = {
  /** The register's own search text, so the bar and the list never disagree. */
  value: string;
  onChange: (value: string) => void;
  /** Accessible name of both the circle and the field, as in "Search packing". */
  label: string;
  placeholder: string;
  /** The register has nothing to search yet; the circle keeps its place. */
  disabled?: boolean;
};

/** What the shell-level bar paints: the winning claim's own values. */
export type PhonePageSearchClaim = {
  /** The register behind the claim, so a page change never keeps stale words. */
  id: symbol;
  value: string;
  label: string;
  placeholder: string;
  disabled: boolean;
};

type PageSearchRecord = {
  id: symbol;
  config: PhonePageSearchConfig;
  visible: boolean;
};

/**
 * The claim that owns the bottom-left circle: the last registered page that is
 * still on screen. A work page opened over a register claims after it, and the
 * register behind it drops out first, so a hidden register never wins.
 */
export function visiblePageSearch<T extends { visible: boolean }>(
  claims: Iterable<T>,
): T | null {
  let selected: T | null = null;
  for (const claim of claims) if (claim.visible) selected = claim;
  return selected;
}

/** True while the page filter would narrow the list, so the circle shows it. */
export function isSearchActive(value: string): boolean {
  return value.trim().length > 0;
}

function sameClaim(
  a: PhonePageSearchClaim | null,
  b: PhonePageSearchClaim | null,
): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.id === b.id &&
    a.value === b.value &&
    a.label === b.label &&
    a.placeholder === b.placeholder &&
    a.disabled === b.disabled
  );
}

export type PhonePageSearchStore = {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => PhonePageSearchClaim | null;
  /** Registers a page search; the newest claim sits last and wins ties. */
  claim: (id: symbol, config: PhonePageSearchConfig, visible: boolean) => void;
  /** Patches a registered claim in place, without a new mount. */
  update: (id: symbol, config: PhonePageSearchConfig, visible: boolean) => void;
  release: (id: symbol) => void;
  /** Sends a new value to the winning claim's own register state. */
  change: (value: string) => void;
};

/**
 * The registry between registers and the one shell-level bar. Typing reaches
 * the bar through this store, and the bar's own changes reach the register the
 * same way, so neither side re-renders the other page tree to keep up.
 */
export function createPhonePageSearchStore(): PhonePageSearchStore {
  const records = new Map<symbol, PageSearchRecord>();
  const listeners = new Set<() => void>();
  let snapshot: PhonePageSearchClaim | null = null;

  const selected = () => visiblePageSearch(records.values());

  const publish = () => {
    const claimed = selected();
    const next: PhonePageSearchClaim | null = claimed
      ? {
          id: claimed.id,
          value: claimed.config.value,
          label: claimed.config.label,
          placeholder: claimed.config.placeholder,
          disabled: claimed.config.disabled === true,
        }
      : null;
    if (sameClaim(snapshot, next)) return;
    snapshot = next;
    for (const listener of listeners) listener();
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    claim(id, config, visible) {
      records.set(id, { id, config, visible });
      publish();
    },
    update(id, config, visible) {
      const record = records.get(id);
      if (!record) return;
      record.config = config;
      record.visible = visible;
      publish();
    },
    release(id) {
      if (!records.delete(id)) return;
      publish();
    },
    change(value) {
      selected()?.config.onChange(value);
    },
  };
}

const PhonePageSearchContext = createContext<PhonePageSearchStore | null>(null);

/** Shared by app-shell's tree so pages and the bar read the same registry. */
export function PhonePageSearchProvider({ children }: { children: ReactNode }) {
  const [store] = useState(createPhonePageSearchStore);
  return (
    <PhonePageSearchContext.Provider value={store}>
      {children}
    </PhonePageSearchContext.Provider>
  );
}

const subscribeNoClaim = () => () => {};
const readNoClaim = () => null;

/**
 * Registers the page's own search with the bottom-left circle while the anchor
 * sits on an active phone page. A wide layout, a hidden register or a work page
 * on top of it simply never claims, so the circle falls back to whole-app
 * search. Values reach the bar through the store; the page never re-renders
 * because the bar changed.
 */
export function usePhonePageSearch(
  anchorRef: RefObject<HTMLElement | null>,
  config: PhonePageSearchConfig,
  enabled = true,
): void {
  const store = useContext(PhonePageSearchContext);
  const phone = useFormFactor();
  const active = enabled && phone && store !== null;
  const visible = useAnchorVisible(anchorRef, active);
  const idRef = useRef<symbol>(Symbol("phone-page-search"));
  const configRef = useRef(config);
  configRef.current = config;
  useLayoutEffect(() => {
    if (!store || !phone) return;
    const id = idRef.current;
    store.claim(id, configRef.current, false);
    return () => store.release(id);
  }, [store, phone]);
  // Every render patches the claim in place: the store only notifies the bar
  // when something the bar actually paints changed.
  useLayoutEffect(() => {
    if (!store || !phone) return;
    store.update(idRef.current, configRef.current, active && visible);
  });
}

/**
 * The smallest way for a register to claim the circle: one hidden marker whose
 * ancestors decide visibility, exactly like the floating action's own anchor.
 */
export function PhonePageSearchAnchor({
  enabled = true,
  ...config
}: PhonePageSearchConfig & { enabled?: boolean }) {
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  usePhonePageSearch(anchorRef, config, enabled);
  return <span ref={anchorRef} hidden />;
}

/** The floating bar's own shape on screen. */
export type PhoneSearchPhase = "closed" | "opening" | "open" | "closing";

export type PhoneSearchEvent =
  | { type: "tap" }
  | { type: "opened" }
  | { type: "collapsed" }
  | { type: "submit"; value: string }
  | { type: "cancel" }
  | { type: "dismiss" };

export type PhoneSearchTransition = {
  phase: PhoneSearchPhase;
  /** True when the page search text goes with the event, as Escape and X do. */
  clear: boolean;
};

/**
 * One step of the floating bar, owned in one place so the tap, the opening
 * frame, Enter, Escape, the detached X and a page that hides its register all
 * agree. `closed` is the resting circle, `opening` holds the circle-sized
 * first frame before the pill expands with no vertical jump, and `closing`
 * keeps the pill on screen until it has folded back into the circle.
 */
export function reducePhoneSearch(
  phase: PhoneSearchPhase,
  event: PhoneSearchEvent,
): PhoneSearchTransition {
  const settled = phase === "closed" || phase === "closing";
  switch (event.type) {
    case "tap":
      return { phase: phase === "closed" ? "opening" : phase, clear: false };
    case "opened":
      return { phase: phase === "opening" ? "open" : phase, clear: false };
    case "collapsed":
      return { phase: phase === "closing" ? "closed" : phase, clear: false };
    case "submit":
      // Enter keeps a filter that found something and folds an empty field.
      return {
        phase: settled || isSearchActive(event.value) ? phase : "closing",
        clear: false,
      };
    case "cancel":
      return { phase: settled ? phase : "closing", clear: true };
    case "dismiss":
      return { phase: settled ? phase : "closing", clear: false };
  }
}

/** Whether the bar owns the bottom-left slot instead of the plain circle. */
export function barIsMounted(phase: PhoneSearchPhase): boolean {
  return phase !== "closed";
}

/** The CSS phase the pill morphs from and to. */
export function barCssPhase(phase: PhoneSearchPhase): "closed" | "open" {
  return phase === "open" ? "open" : "closed";
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * The one phone search on the shell's bottom edge.
 *
 * Below 768px it renders a frosted circle at the bottom left, level with the
 * bottom-right primary action. A register that claimed the circle turns it into
 * a full-width search bar plus a detached X that floats above the soft
 * keyboard; every other page opens the whole-app search from the same circle.
 * It lives outside `.shell-scroll` and outside `PageTransitionStage`, so a route
 * transform can never become its containing block.
 */
export function PhoneBottomSearch({
  openSearch,
  onExpandedChange,
  occluded = false,
}: {
  /** Opens the whole-app search, which returns focus to this circle on close. */
  openSearch: (trigger: HTMLElement | null) => void;
  /** Reports an expanded page bar so the shell steps its action back. */
  onExpandedChange?: (expanded: boolean) => void;
  /** A whole-app search overlay owns the screen while it is open. */
  occluded?: boolean;
}) {
  const phone = useFormFactor();
  const store = useContext(PhonePageSearchContext);
  const claim = useSyncExternalStore(
    store?.subscribe ?? subscribeNoClaim,
    store?.getSnapshot ?? readNoClaim,
    store?.getSnapshot ?? readNoClaim,
  );
  const [phase, setPhase] = useState<PhoneSearchPhase>("closed");
  const circleRef = useRef<HTMLButtonElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  /** The claim the open bar belongs to; a different one steps aside cleanly. */
  const openClaimRef = useRef<symbol | null>(null);
  const restoreFocus = useRef(false);
  const mounted = barIsMounted(phase);
  const closing = phase === "closing";
  /**
   * The words the bar paints. A bar belongs to the claim it opened on, so the
   * winning claim changing under it (a route handing the circle to the next
   * register) never swaps the label, placeholder or text mid-exit: the bar
   * keeps the last words its own claim had.
   */
  const openId = openClaimRef.current;
  const owned = claim !== null && (openId === null || claim.id === openId);
  const heldRef = useRef<{
    label: string;
    placeholder: string;
    value: string;
  } | null>(null);
  useLayoutEffect(() => {
    if (!claim || !owned) return;
    heldRef.current = {
      label: claim.label,
      placeholder: claim.placeholder,
      value: claim.value,
    };
  });
  const shown = owned ? claim : heldRef.current;

  const dispatch = useCallback((event: PhoneSearchEvent) => {
    setPhase((current) => reducePhoneSearch(current, event).phase);
  }, []);

  /** Collapses the bar and leaves the register's own search text alone. */
  const dismiss = useCallback(() => {
    openClaimRef.current = null;
    restoreFocus.current = false;
    inputRef.current?.blur();
    dispatch({ type: "dismiss" });
  }, [dispatch]);

  /** X and Escape end the search: the register's criteria clear with it. */
  const cancel = useCallback(() => {
    openClaimRef.current = null;
    restoreFocus.current = true;
    inputRef.current?.blur();
    store?.change("");
    dispatch({ type: "cancel" });
  }, [dispatch, store]);

  const openBar = () => {
    if (!claim || claim.disabled) return;
    openClaimRef.current = claim.id;
    restoreFocus.current = false;
    dispatch({ type: "tap" });
  };

  // The pill commits its circle-sized first frame, then expands in one step.
  useLayoutEffect(() => {
    if (phase !== "opening") return;
    if (prefersReducedMotion()) {
      dispatch({ type: "opened" });
      return;
    }
    const frame = requestAnimationFrame(() => dispatch({ type: "opened" }));
    return () => cancelAnimationFrame(frame);
  }, [phase, dispatch]);

  // The bar takes the keyboard as soon as it reaches its resting width.
  useLayoutEffect(() => {
    if (phase !== "open") return;
    inputRef.current?.focus({ preventScroll: true });
  }, [phase]);

  // The circle only comes back once the pill has folded away completely.
  useLayoutEffect(() => {
    if (phase !== "closing") return;
    if (prefersReducedMotion()) {
      dispatch({ type: "collapsed" });
      return;
    }
    const timer = window.setTimeout(
      () => dispatch({ type: "collapsed" }),
      getMotionTiming("exit").duration + 50,
    );
    return () => window.clearTimeout(timer);
  }, [phase, dispatch]);

  // `dismiss` never returns focus, so closing waits for the collapse; a cancel
  // hands it back to the circle at once instead of leaving it on the page.
  useLayoutEffect(() => {
    if (phase !== "closed" || !restoreFocus.current) return;
    restoreFocus.current = false;
    circleRef.current?.focus({ preventScroll: true });
  }, [phase]);

  // A register that navigates away, hides behind a work page or loses its claim
  // takes the bar with it, without clearing the text it kept.
  const claimId = claim?.id ?? null;
  useEffect(() => {
    const open = openClaimRef.current;
    if (open === null) return;
    if (claimId !== null && claimId === open) return;
    dismiss();
  }, [claimId, dismiss]);

  const claimDisabled = claim?.disabled === true;
  useEffect(() => {
    if (!claimDisabled || openClaimRef.current === null) return;
    dismiss();
  }, [claimDisabled, dismiss]);

  useEffect(() => {
    if (!occluded) return;
    dismiss();
  }, [occluded, dismiss]);

  const reportRef = useRef(onExpandedChange);
  reportRef.current = onExpandedChange;
  useEffect(() => {
    reportRef.current?.(mounted);
  }, [mounted]);
  useEffect(() => () => reportRef.current?.(false), []);

  if (!phone) return null;

  return (
    <div
      className="mobile-search-host"
      data-search-open={mounted ? "true" : undefined}
      data-occluded={occluded ? "true" : undefined}
      inert={occluded}
      aria-hidden={occluded ? "true" : undefined}
    >
      {mounted && claim && shown && (
        <div
          className="phone-page-search-bar"
          data-phase={barCssPhase(phase)}
          data-state={closing ? "closing" : "open"}
          inert={closing}
          aria-hidden={closing ? "true" : undefined}
        >
          <div className="phone-search-pill">
            <Search
              className="size-(--icon-size) shrink-0 text-muted-foreground"
              aria-hidden
            />
            <input
              ref={inputRef}
              type="search"
              value={shown.value}
              maxLength={100}
              aria-label={shown.label}
              placeholder={shown.placeholder}
              enterKeyHint="search"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => store?.change(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  cancel();
                  return;
                }
                if (event.key !== "Enter" || event.nativeEvent.isComposing)
                  return;
                // Enter dismisses the keyboard and keeps a filter that found
                // something; an empty field folds the bar away again.
                event.preventDefault();
                inputRef.current?.blur();
                dispatch({ type: "submit", value: shown.value });
              }}
            />
          </div>
          <Button
            variant="outline"
            size="icon"
            shape="circle"
            className="phone-search-exit mobile-shell-circle"
            aria-label="Cancel search"
            onClick={cancel}
          >
            <X aria-hidden />
          </Button>
        </div>
      )}
      <Button
        ref={circleRef}
        variant="outline"
        size="icon"
        shape="circle"
        className="mobile-shell-circle mobile-search-circle"
        aria-label={claim?.label ?? "Search"}
        data-active={isSearchActive(claim?.value ?? "") ? "true" : undefined}
        disabled={claim?.disabled === true}
        inert={mounted || occluded}
        onClick={() => (claim ? openBar() : openSearch(circleRef.current))}
      >
        <Search aria-hidden />
      </Button>
    </div>
  );
}
