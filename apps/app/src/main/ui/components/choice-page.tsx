/**
 * Shared host for dedicated selection pages (phone and wide).
 *
 * A selection page is a normal shell page, not a dialog: no portal, no
 * scrim, no focus trap. Opening one hides the parent's visible content with
 * the parent kept mounted (drafts, scroll position and React state survive)
 * and renders a `WorkPage` in the same shell slot. Browser/Android Back
 * returns to the parent. Committed selections consume their marker;
 * browser Forward can reopen an uncommitted page in the same workspace.
 * History contains opaque markers, never option or record data.
 *
 * `ChoiceScope` (context only, wraps the shell's provider layer) exposes
 * the open/close calls to shell chrome; `ChoiceSlot` wraps the content
 * area, hides it while a page is open, and renders the page beside it.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowUpRight, CheckIcon, Search } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { toastError } from "@kataria-syntex/app-core";
import { hasPendingSave, PENDING_SAVE_BLOCK_COPY } from "@/ui/lib/save-guard";
import { WorkPage } from "@/ui/components/work-page";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import "./choice-page.css";

/** Floating layers (filter popover, phone field sheets) close when a page opens. */
export const CHOICE_OPEN_EVENT = "kataria:choice-open";

/** The location-state marker that keeps a choice page in history entries. */
const CHOICE_MARK = "katariaChoice";

export type ChoiceOption = {
  value: string;
  /** Rendered in the row; also the row's accessible name. */
  label: ReactNode;
  /** Plain text used for filtering. */
  text: string;
  disabled?: boolean;
};

type BaseChoice = {
  /** Identity token for the binding that opened this page. */
  owner: object;
  /** Element to refocus when the page closes without navigation. */
  trigger?: HTMLElement | null;
};

export type SelectChoice = BaseChoice & {
  kind: "select";
  title: string;
  description?: string;
  options: ChoiceOption[];
  selectedValue: string | null;
  /** Extra action below the list (e.g. Add company). Not a selectable option. */
  footer?: ReactNode;
  /** Shows a filter field. Defaults to options.length > 8. */
  searchable?: boolean;
  /** Called after the page closes, so callers observe a settled tree. */
  onSelect: (value: string, event?: SelectActivateEvent) => void;
  /** Called whenever the page closes, e.g. to reset expansion state. */
  onClosed?: () => void;
};

export type SelectActivateEvent = MouseEvent | KeyboardEvent | PointerEvent;

export type RouteSearchRow = {
  id: string;
  label: string;
  description?: string;
  icon?: LucideIcon;
};

export type RouteSearchChoice = BaseChoice & {
  kind: "route-search";
  title: string;
  rows: RouteSearchRow[];
  onChoose: (row: RouteSearchRow, close: CloseChoice) => void;
  onClosed?: () => void;
};

type ContentChoice = BaseChoice & {
  kind: "content";
  id: string;
  title: string;
  body: ReactNode;
  onClosed?: () => void;
};

export type ChoiceRequest = SelectChoice | RouteSearchChoice | ContentChoice;
export type CloseChoice = (destination?: string) => void;

type HostValue = {
  openChoice: (request: ChoiceRequest) => void;
  closeChoice: CloseChoice;
  /** Commit a selection on the open page; applies after it unmounts. */
  selectValue: (value: string, event?: SelectActivateEvent) => void;
  finishChoice: (action: () => void) => void;
  current: ChoiceRequest | null;
};

const HostContext = createContext<HostValue | null>(null);

function useHost(): HostValue {
  const host = useContext(HostContext);
  if (!host) throw new Error("useChoiceHost must be used inside a ChoiceScope");
  return host;
}

/** True while `owner`'s page is the visible choice page. */
export function useChoiceBinding(owner: object) {
  const host = useContext(HostContext);
  if (!host)
    return {
      hasScope: false,
      isOpen: false,
      openChoice: noopOpen,
      closeChoice: noopClose,
      finishChoice: (action: () => void) => action(),
    };
  return {
    hasScope: true,
    isOpen: host.current?.owner === owner,
    openChoice: host.openChoice,
    closeChoice: host.closeChoice,
    finishChoice: host.finishChoice,
  };
}

function noopOpen() {}
function noopClose() {}

type LiveBody = {
  getSnapshot: () => ReactNode;
  subscribe: (listener: () => void) => () => void;
};

/** Keep controlled fields current while their retained parent is hidden. */
export function useChoiceBody(body: ReactNode): ReactNode {
  const value = useRef(body);
  const listeners = useRef(new Set<() => void>());
  const source = useMemo<LiveBody>(
    () => ({
      getSnapshot: () => value.current,
      subscribe: (listener) => {
        listeners.current.add(listener);
        return () => {
          listeners.current.delete(listener);
        };
      },
    }),
    [],
  );
  useLayoutEffect(() => {
    value.current = body;
    for (const listener of listeners.current) listener();
  }, [body]);
  return useMemo(() => <LiveChoiceBody source={source} />, [source]);
}

function LiveChoiceBody({ source }: { source: LiveBody }) {
  return useSyncExternalStore(
    source.subscribe,
    source.getSnapshot,
    source.getSnapshot,
  );
}

export function useChoiceHost(): HostValue {
  return useHost();
}

/** Lets floating layers close themselves when any choice page opens. */
export function useCloseOnChoiceOpen(close: () => void) {
  const ref = useRef(close);
  ref.current = close;
  useEffect(() => {
    const listener = () => ref.current();
    document.addEventListener(CHOICE_OPEN_EVENT, listener);
    return () => document.removeEventListener(CHOICE_OPEN_EVENT, listener);
  }, []);
}

function stripMarker(state: unknown, scope: string): unknown {
  if (state === null || typeof state !== "object") return undefined;
  const next = { ...(state as Record<string, unknown>) };
  const markers = markerState(next[CHOICE_MARK]);
  delete markers[scope];
  if (Object.keys(markers).length) next[CHOICE_MARK] = markers;
  else delete next[CHOICE_MARK];
  return Object.keys(next).length ? next : undefined;
}

function markerState(state: unknown): Record<string, unknown> {
  return state !== null && typeof state === "object"
    ? { ...(state as Record<string, unknown>) }
    : {};
}

function markerId(state: unknown, scope: string): string | undefined {
  if (state === null || typeof state !== "object") return undefined;
  const value = markerState((state as Record<string, unknown>)[CHOICE_MARK])[
    scope
  ];
  return typeof value === "string" ? value : undefined;
}

function currentRouterState(fallback: unknown): unknown {
  const state: unknown = window.history.state;
  if (state !== null && typeof state === "object" && "idx" in state)
    return "usr" in state ? state.usr : undefined;
  return fallback;
}

function hasFloatingField() {
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      '[role="dialog"], [role="alertdialog"], [data-slot="select-content"], [data-slot="select-trigger"][aria-expanded="true"], [data-slot="combobox-content"], [data-slot="popover-content"], [data-slot="field-action-sheet-content"]',
    ),
  ).some((element) => element.getClientRects().length);
}

/** The scroll container for the current presentation, wherever it lives. */
function activeScrollContainer(): HTMLElement | null {
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>(
      ".choice-page-host, .shell-tab-pane, .shell-scroll",
    ),
  ).reverse();
  for (const element of candidates)
    if (
      element.getClientRects().length &&
      /auto|scroll/.test(getComputedStyle(element).overflowY)
    )
      return element;
  return null;
}

let nextChoiceNumber = 0;
let nextFocusId = 0;

export function ChoiceScope({ children }: { children: ReactNode }) {
  const scope = useId();
  const location = useLocation();
  const navigate = useNavigate();
  const [request, setRequest] = useState<ChoiceRequest | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const requestId = useRef<string | null>(null);
  const requests = useRef(new Map<string, ChoiceRequest>());
  const consumedIds = useRef(new Set<string>());
  const queuedRequest = useRef<ChoiceRequest | null>(null);
  const deferredSelect = useRef<{
    request: SelectChoice;
    value: string;
    event?: SelectActivateEvent;
  } | null>(null);
  const deferredAction = useRef<(() => void) | null>(null);
  const scrollSave = useRef<number | null>(null);
  const triggerToFocus = useRef<HTMLElement | null>(null);
  const pendingRestore = useRef<{
    scroll: number | null;
    trigger: HTMLElement | null;
    destination?: string;
  } | null>(null);
  const closingDestination = useRef<string | undefined>(undefined);
  const href = `${location.pathname}${location.search}${location.hash}`;

  const closeChoice = useCallback<CloseChoice>(
    (destination?: string) => {
      const state = currentRouterState(location.state);
      const id = markerId(state, scope);
      if (id && consumedIds.current.has(id)) return;
      closingDestination.current = destination;
      const known = id !== undefined && requests.current.has(id);
      if (id) consumedIds.current.add(id);
      if (destination === undefined && known) navigate(-1);
      else
        navigate(destination ?? href, {
          replace: true,
          state: stripMarker(state, scope),
          preventScrollReset: true,
        });
    },
    [href, navigate, location.state, scope],
  );
  const liveRequest = useRef(request);
  const liveClose = useRef(closeChoice);
  liveRequest.current = request;
  liveClose.current = closeChoice;

  const openChoice = useCallback(
    (next: ChoiceRequest) => {
      if (hasPendingSave()) {
        toastError(PENDING_SAVE_BLOCK_COPY);
        return;
      }
      if (consumedIds.current.size) {
        queuedRequest.current = next;
        return;
      }
      const existing = markerId(currentRouterState(location.state), scope);
      if (existing && requests.current.has(existing)) return;
      nextChoiceNumber += 1;
      const id = `choice-${nextChoiceNumber}-${crypto.randomUUID()}`;
      // Capture the parent's scroll before the slot hides it; reading it
      // after would yield 0. Focus returns to the trigger as well.
      scrollSave.current = activeScrollContainer()?.scrollTop ?? null;
      triggerToFocus.current = next.trigger ?? null;
      requests.current.set(id, next);
      // Retain a bounded number for browser Forward; consumed choices are
      // removed immediately, and the scope is wiped with its signed-in context.
      while (requests.current.size > 32) {
        const oldest = requests.current.keys().next().value;
        if (oldest === undefined) break;
        requests.current.delete(oldest);
      }
      navigate(href, {
        replace: false,
        state: {
          ...markerState(location.state),
          [CHOICE_MARK]: {
            ...markerState(markerState(location.state)[CHOICE_MARK]),
            [scope]: id,
          },
        },
        preventScrollReset: true,
      });
    },
    [href, navigate, location.state, scope],
  );

  const marker = markerId(location.state, scope);

  useEffect(() => {
    // Escape can cancel before the router commits the opening transition.
    // That pop returns to the same React location, so it still needs a pass
    // to consume the cancelled request and release any queued next action.
    const changed = () => setHistoryVersion((value) => value + 1);
    window.addEventListener("popstate", changed);
    return () => window.removeEventListener("popstate", changed);
  }, []);

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.key !== "Escape" ||
        hasFloatingField()
      )
        return;
      const state = currentRouterState(location.state);
      const markers = markerState(markerState(state)[CHOICE_MARK]);
      const id = markerId(state, scope);
      if (
        !id ||
        !requests.current.has(id) ||
        Object.keys(markers).at(-1) !== scope
      )
        return;
      event.preventDefault();
      closeChoice();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [closeChoice, location.state, scope]);

  useLayoutEffect(() => {
    if (marker !== undefined) {
      if (consumedIds.current.has(marker)) return;
      if (request && requestId.current === marker) return;
      const stored = requests.current.get(marker);
      if (!stored) {
        // A marker we cannot resolve (e.g. after reload) is erased, not kept.
        navigate(href, {
          replace: true,
          state: stripMarker(location.state, scope),
          preventScrollReset: true,
        });
        return;
      }
      // Forward reopens a retained request without calling openChoice.
      // Recapture the visible parent and restore the same caller on return.
      scrollSave.current =
        activeScrollContainer()?.scrollTop ?? scrollSave.current;
      triggerToFocus.current = stored.trigger ?? null;
      requestId.current = marker;
      setRequest(stored);
      document.dispatchEvent(new CustomEvent(CHOICE_OPEN_EVENT));
      return;
    }
    for (const id of consumedIds.current) {
      const stored = requests.current.get(id);
      if (stored !== request) stored?.onClosed?.();
      requests.current.delete(id);
    }
    consumedIds.current.clear();
    if (!request) return;
    requestId.current = null;
    const destination = closingDestination.current;
    closingDestination.current = undefined;
    const target = triggerToFocus.current;
    triggerToFocus.current = null;
    pendingRestore.current = {
      scroll: scrollSave.current,
      trigger: target,
      destination,
    };
    scrollSave.current = null;
    request.onClosed?.();
    setRequest(null);
  }, [marker, href, navigate, request, location.state, scope, historyVersion]);

  useEffect(() => {
    if (marker !== undefined || request || consumedIds.current.size) return;
    const next = queuedRequest.current;
    queuedRequest.current = null;
    if (next) openChoice(next);
  }, [marker, request, openChoice, historyVersion]);

  // Restoring focus and scroll must wait for the parent to become visible
  // again; restoring earlier no-ops while the slot is hidden and inert.
  // If the trigger's owner is hidden (e.g. the phone drawer that closed to
  // open the page), fall back to the shell's visible controls.
  useLayoutEffect(() => {
    if (request) return;
    const restore = pendingRestore.current;
    if (!restore) return;
    pendingRestore.current = null;
    if (restore.destination) return;
    const container = activeScrollContainer();
    const position = restore.scroll;
    const applyScroll = () => {
      if (container && position !== null) container.scrollTop = position;
    };
    applyScroll();
    const visible = (element: HTMLElement | null): element is HTMLElement =>
      element instanceof HTMLElement && element.offsetParent !== null;
    const fallback = [
      document.querySelector<HTMLElement>(".shell-search-trigger"),
      document.querySelector<HTMLElement>(
        '.mobile-shell-circle[aria-label="Open navigation"]',
      ),
    ].find(visible);
    const target = visible(restore.trigger) ? restore.trigger : fallback;
    target?.focus({ preventScroll: true });
    if (!container || position === null) return;
    // Virtual rows can be briefly empty while their viewport is measured
    // again. Restore against the settled height, without fighting new input.
    const body = Array.from(
      container.querySelectorAll<HTMLElement>(
        ".shell-tab-page, .shell-page-stage, .work-page",
      ),
    ).find((element) => element.getClientRects().length);
    let observer: ResizeObserver | null = null;
    let restoring = true;
    const stop = () => {
      restoring = false;
      observer?.disconnect();
      observer = null;
      container.removeEventListener("pointerdown", stop, true);
      container.removeEventListener("wheel", stop, true);
      container.removeEventListener("keydown", stop, true);
    };
    const settle = () => {
      if (!restoring) return;
      applyScroll();
      if (Math.abs(container.scrollTop - position) < 0.5) stop();
    };
    if (body) {
      observer = new ResizeObserver(settle);
      observer.observe(body);
    }
    const frame = requestAnimationFrame(settle);
    const timeout = setTimeout(stop, 500);
    container.addEventListener("pointerdown", stop, true);
    container.addEventListener("wheel", stop, { capture: true, passive: true });
    container.addEventListener("keydown", stop, true);
    return () => {
      stop();
      cancelAnimationFrame(frame);
      clearTimeout(timeout);
    };
  }, [request]);

  // A selection applies after the page unmounts, so callers see a settled
  // tree (a visible work page or a pending save is what blocks, never the
  // closing page itself).
  useEffect(() => {
    if (request) return;
    const action = deferredAction.current;
    deferredAction.current = null;
    action?.();
    const deferred = deferredSelect.current;
    if (!deferred) return;
    deferredSelect.current = null;
    deferred.request.onSelect(deferred.value, deferred.event);
  }, [request]);

  const selectValue = useCallback(
    (value: string, event?: SelectActivateEvent) => {
      if (request?.kind !== "select") return;
      deferredSelect.current = { request, value, event };
      closeChoice();
    },
    [closeChoice, request],
  );

  const finishChoice = useCallback((action: () => void) => {
    if (!liveRequest.current) {
      action();
      return;
    }
    deferredAction.current = action;
    liveClose.current();
  }, []);

  const host = useMemo<HostValue>(
    () => ({
      openChoice,
      closeChoice,
      selectValue,
      finishChoice,
      current: request,
    }),
    [openChoice, closeChoice, selectValue, finishChoice, request],
  );

  return <HostContext.Provider value={host}>{children}</HostContext.Provider>;
}

/**
 * The visibility wrapper for the shell's content area: the parent stays
 * mounted (drafts and scroll survive) but hidden and inert while a choice
 * page replaces it. The page renders beside the wrapper, in the same slot.
 */
export function ChoiceSlot({ children }: { children: ReactNode }) {
  const host = useHost();
  const hidden = host.current !== null;
  return (
    <>
      <div hidden={hidden} inert={hidden} className="choice-parent-hidden">
        {children}
      </div>
      {host.current && (
        <ChoicePage
          request={host.current}
          close={host.closeChoice}
          onPick={host.selectValue}
        />
      )}
    </>
  );
}

function ChoicePage({
  request,
  close,
  onPick,
}: {
  request: ChoiceRequest;
  close: CloseChoice;
  onPick: (value: string, event?: SelectActivateEvent) => void;
}) {
  // Escape closes the page like Back does; focus returns to the trigger.
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.defaultPrevented || event.key !== "Escape") return;
    // Portal events bubble through their React parent before some primitives'
    // document dismissal handlers. Let the active field popup consume Escape.
    if (hasFloatingField()) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };
  return (
    <div onKeyDown={onKeyDown} className="choice-page-host">
      {request.kind === "content" ? (
        <ChoiceScope>
          <ChoiceSlot>
            <WorkPage
              id={request.id}
              title={request.title}
              onBack={() => close()}
            >
              {request.body}
            </WorkPage>
          </ChoiceSlot>
        </ChoiceScope>
      ) : request.kind === "select" ? (
        <WorkPage
          id="choice"
          title={request.title}
          description={request.description}
          width="compact"
          onBack={() => close()}
          backLabel="Back"
          className="choice-page"
        >
          <SelectOptionList request={request} onPick={onPick} />
          {request.footer && (
            <div className="choice-page-footer">{request.footer}</div>
          )}
        </WorkPage>
      ) : (
        <WorkPage
          id="choice"
          title={request.title}
          width="compact"
          onBack={() => close()}
          backLabel="Back"
          className="choice-page"
        >
          <RouteSearchList request={request} close={close} />
        </WorkPage>
      )}
    </div>
  );
}

function selectedIndex(options: ChoiceOption[], value: string | null): number {
  if (value === null) return firstEnabled(options);
  const found = options.findIndex((option) => option.value === value);
  return found === -1 ? firstEnabled(options) : found;
}

function firstEnabled(options: ChoiceOption[]): number {
  const found = options.findIndex((option) => !option.disabled);
  return found === -1 ? 0 : found;
}

function SelectOptionList({
  request,
  onPick,
}: {
  request: SelectChoice;
  onPick: (value: string, event?: SelectActivateEvent) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useMemo(() => {
    nextFocusId += 1;
    return `choice-search-${nextFocusId}`;
  }, []);
  const searchable = request.searchable ?? request.options.length > 8;
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState(() =>
    selectedIndex(request.options, request.selectedValue),
  );
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return request.options;
    return request.options.filter((option) =>
      option.text.toLowerCase().includes(needle),
    );
  }, [query, request.options]);
  const index = Math.min(highlighted, Math.max(filtered.length - 1, 0));

  // The heading takes focus from WorkPage on mount; settle on the selected
  // option one frame later so keyboard focus lands where the check mark is.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (searchable) {
        inputRef.current?.focus({ preventScroll: true });
        return;
      }
      const target =
        listRef.current?.querySelector<HTMLElement>(
          '[role="option"][aria-selected="true"]',
        ) ??
        listRef.current?.querySelector<HTMLElement>(
          '[role="option"]:not([aria-disabled="true"])',
        );
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [searchable]);

  const enabledPositions = filtered
    .map((option, position) => ({ option, position }))
    .filter(({ option }) => !option.disabled)
    .map(({ position }) => position);

  const focusOption = (position: number) => {
    listRef.current
      ?.querySelector<HTMLElement>(`#${inputId}-option-${position}`)
      ?.focus();
  };

  const moveTo = (position: number) => {
    setHighlighted(position);
    focusOption(position);
  };

  const move = (delta: number) => {
    if (enabledPositions.length === 0) return;
    const inside = enabledPositions.indexOf(highlighted);
    const start = inside === -1 ? 0 : inside;
    const next =
      enabledPositions[
        (start + delta + enabledPositions.length) % enabledPositions.length
      ];
    if (next !== undefined) moveTo(next);
  };

  const activate = (
    row: ChoiceOption | undefined,
    event?: SelectActivateEvent,
  ) => {
    if (!row || row.disabled) return;
    onPick(row.value, event);
  };

  const onListKeyDown = (event: React.KeyboardEvent) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        move(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        move(-1);
        break;
      case "Home":
        event.preventDefault();
        if (enabledPositions[0] !== undefined) moveTo(enabledPositions[0]);
        break;
      case "End":
        event.preventDefault();
        if (enabledPositions.length)
          moveTo(enabledPositions[enabledPositions.length - 1] ?? 0);
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        activate(filtered[index], event.nativeEvent);
        break;
      default:
        break;
    }
  };

  return (
    <>
      {searchable && (
        <div className="choice-search">
          <InputGroup role="search">
            <InputGroupAddon align="inline-start">
              <Search className="size-4" aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              ref={inputRef}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setHighlighted(0);
              }}
              placeholder="Search options"
              aria-label="Search options"
              aria-controls={`${inputId}-list`}
              aria-activedescendant={
                filtered[index] ? `${inputId}-option-${index}` : undefined
              }
              role="combobox"
              aria-expanded="true"
              aria-autocomplete="list"
              autoComplete="off"
              spellCheck={false}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  if (filtered[index]) {
                    listRef.current
                      ?.querySelector<HTMLElement>(
                        `#${inputId}-option-${index}`,
                      )
                      ?.focus();
                  }
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                } else if (event.key === "Enter") {
                  event.preventDefault();
                  activate(filtered[index], event.nativeEvent);
                }
              }}
            />
          </InputGroup>
        </div>
      )}
      <div
        ref={listRef}
        id={`${inputId}-list`}
        role="listbox"
        aria-label={request.title}
        className="choice-options"
        onKeyDown={onListKeyDown}
      >
        {filtered.map((option, position) => {
          const id = `${inputId}-option-${position}`;
          const isSelected =
            request.selectedValue !== null &&
            option.value === request.selectedValue;
          const isHighlighted = position === index;
          return (
            <button
              key={`${option.value}-${position}`}
              id={id}
              type="button"
              role="option"
              aria-selected={isSelected}
              aria-disabled={option.disabled || undefined}
              data-highlighted={isHighlighted || undefined}
              tabIndex={!option.disabled && isHighlighted ? 0 : -1}
              className="choice-option"
              onClick={(event) => activate(option, event.nativeEvent)}
              onFocus={() => setHighlighted(position)}
            >
              <span className="choice-option-text">{option.label}</span>
              {isSelected && (
                <CheckIcon className="choice-option-check size-5" aria-hidden />
              )}
            </button>
          );
        })}
        {filtered.length === 0 && (
          <p role="status" className="choice-empty">
            No options match “{query.trim()}”.
          </p>
        )}
      </div>
    </>
  );
}

function RouteSearchList({
  request,
  close,
}: {
  request: RouteSearchChoice;
  close: CloseChoice;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputId = useMemo(() => {
    nextFocusId += 1;
    return `route-search-${nextFocusId}`;
  }, []);
  const [query, setQuery] = useState("");
  const committed = useRef(false);
  const [highlighted, setHighlighted] = useState(0);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return request.rows;
    return request.rows.filter((row) =>
      `${row.label} ${row.description ?? ""}`.toLowerCase().includes(needle),
    );
  }, [query, request.rows]);
  const index = Math.min(highlighted, Math.max(filtered.length - 1, 0));

  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      inputRef.current?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, []);

  const choose = (row: RouteSearchRow | undefined) => {
    if (!row || committed.current) return;
    request.onChoose(row, (destination) => {
      committed.current = true;
      close(destination);
    });
  };

  return (
    <>
      <div className="choice-search">
        <InputGroup role="search">
          <InputGroupAddon align="inline-start">
            <Search className="size-4" aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setHighlighted(0);
            }}
            placeholder="Go to a page…"
            aria-label="Search pages"
            aria-controls={`${inputId}-list`}
            aria-activedescendant={
              filtered[index] ? `${inputId}-option-${index}` : undefined
            }
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                if (filtered[index]) {
                  listRef.current
                    ?.querySelector<HTMLElement>(`#${inputId}-option-${index}`)
                    ?.focus();
                }
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
              } else if (event.key === "Enter") {
                event.preventDefault();
                choose(filtered[index]);
              }
            }}
          />
        </InputGroup>
      </div>
      <div
        ref={listRef}
        id={`${inputId}-list`}
        role="listbox"
        aria-label="Pages"
        className="choice-options"
        onKeyDown={(event) => {
          const focusRow = (position: number) => {
            listRef.current
              ?.querySelector<HTMLElement>(`#${inputId}-option-${position}`)
              ?.focus();
          };
          const move = (delta: number) => {
            const next = Math.max(
              0,
              Math.min(index + delta, filtered.length - 1),
            );
            setHighlighted(next);
            focusRow(next);
          };
          switch (event.key) {
            case "ArrowDown":
              event.preventDefault();
              move(1);
              break;
            case "ArrowUp":
              event.preventDefault();
              if (index === 0) inputRef.current?.focus();
              else move(-1);
              break;
            case "Home":
              event.preventDefault();
              setHighlighted(0);
              focusRow(0);
              break;
            case "End":
              event.preventDefault();
              setHighlighted(Math.max(filtered.length - 1, 0));
              focusRow(Math.max(filtered.length - 1, 0));
              break;
            case "Enter":
            case " ":
              event.preventDefault();
              choose(filtered[index]);
              break;
            default:
              break;
          }
        }}
      >
        {filtered.map((row, position) => {
          const id = `${inputId}-option-${position}`;
          const isHighlighted = position === index;
          const Icon = row.icon;
          return (
            <button
              key={row.id}
              id={id}
              type="button"
              role="option"
              aria-selected={false}
              data-highlighted={isHighlighted || undefined}
              tabIndex={isHighlighted ? 0 : -1}
              className="choice-option"
              onClick={() => choose(row)}
              onFocus={() => setHighlighted(position)}
            >
              {Icon && (
                <span className="choice-row-icon" aria-hidden>
                  <Icon className="size-4" aria-hidden />
                </span>
              )}
              <span className="choice-option-text">
                <span className="block font-medium">{row.label}</span>
                {row.description && (
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {row.description}
                  </span>
                )}
              </span>
              <ArrowUpRight
                className="size-4 shrink-0 text-muted-foreground"
                aria-hidden
              />
            </button>
          );
        })}
        {filtered.length === 0 && (
          <p role="status" className="choice-empty">
            No pages match “{query.trim()}”.
          </p>
        )}
      </div>
      <p className="choice-page-hint text-muted-foreground" aria-hidden>
        <kbd>↑</kbd> <kbd>↓</kbd> to move · <kbd>Enter</kbd> to open ·{" "}
        <kbd>Esc</kbd> to go back
      </p>
    </>
  );
}
