import {
  createContext,
  memo,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeftRight,
  ArrowRight,
  BarChart3,
  Search,
  SearchX,
  ListFilter,
  X,
  ClipboardList,
  PackageCheck,
  Repeat,
  FileSpreadsheet,
  FlaskConical,
  BookOpen,
  House,
  ShieldCheck,
  Settings,
  Plus,
  type LucideIcon,
} from "lucide-react";
import { fmtDay, foldSearch } from "@kataria-syntex/shared/format";
import {
  SEARCH_CATEGORIES,
  SERVER_SEARCH_CATEGORIES,
  type SearchCategory,
  type SearchHit,
  type SearchResponse,
  type ServerSearchCategory,
} from "@kataria-syntex/shared/search-core";
import {
  canWork,
  WORK_ROLE_PERMISSION_CATALOG,
} from "@kataria-syntex/shared/work-role-core";
import { randomId } from "@kataria-syntex/app-core/id";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError } from "@kataria-syntex/app-core/toast";
import { useMasters } from "@/store/masters";
import { appQueryClient } from "@/lib/query";
import { lazyRoute } from "@/lib/lazy-route";
import { workspaceSearchCatalog } from "./workspace-search-catalog";
import { hasPendingSave, PENDING_SAVE_BLOCK_COPY } from "@/ui/lib/save-guard";
import { useDialogRef } from "@/ui/lib/overlay-registry";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
// The wide Search dialog mounts only when Search opens, so its overlay
// family stays off the shell's first paint. Search triggers preload it on
// hover/focus (the app shell copies the Calculator pattern), and the wide
// branch suspends behind a null fallback until the chunk lands.
const loadSearchDialog = () =>
  import("@/ui/components/ui/dialog").then((module) => ({
    Dialog: module.Dialog,
    DialogContent: module.DialogContent,
    DialogTitle: module.DialogTitle,
  }));
const Dialog = lazyRoute(() =>
  loadSearchDialog().then((module) => ({ default: module.Dialog })),
);
const DialogContent = lazyRoute(() =>
  loadSearchDialog().then((module) => ({ default: module.DialogContent })),
);
const DialogTitle = lazyRoute(() =>
  loadSearchDialog().then((module) => ({ default: module.DialogTitle })),
);

/** Warms the wide Search dialog chunk before Search opens. */
export function preloadSearchDialog(): void {
  void loadSearchDialog().catch(() => {});
}
// The phone Search filter sheet uses the shared field action sheet, so it is
// loaded only when the filter trigger is pressed or focused. That keeps the
// overlay family off the shell's first paint.
const loadSearchFilterSheet = () =>
  import("@/ui/components/search-filter-sheet").then((module) => ({
    default: module.SearchFilterSheet,
  }));
const SearchFilterSheet = lazyRoute(loadSearchFilterSheet);
function preloadSearchFilterSheet(): void {
  void loadSearchFilterSheet().catch(() => {});
}
import { Button } from "@/ui/components/ui/button";
import { Spinner } from "@/ui/components/ui/spinner";
import { useTooltip } from "@/ui/components/ui/tooltip";
import {
  EXIT_SETTLE_SLACK_MS,
  getMotionTiming,
  reducedMotionList,
} from "@/ui/lib/motion";
import { CHOICE_OPEN_EVENT } from "@/ui/lib/choice-open";
import { createLayoutFrame } from "@/ui/lib/layout-frame";
import "./choice-page.css";

/** The location-state marker that keeps the launcher in history entries. */
const CHOICE_MARK = "katariaChoice";

type RouteSearchChoice = {
  trigger?: HTMLElement | null;
  title: string;
  /** The category the Search page starts on, so a route opens on its own area. */
  initialFilter?: SearchFilterId;
  onChoose: (row: SearchHit, close: CloseChoice) => void;
};

type CloseChoice = (destination?: string) => void;

type HostValue = {
  openChoice: (request: RouteSearchChoice) => void;
  closeChoice: CloseChoice;
  current: RouteSearchChoice | null;
  currentId: string | null;
};

const HostContext = createContext<HostValue | null>(null);

type SearchState = {
  id: string;
  query: string;
  filter: SearchFilterId;
  highlighted: number;
};

type SearchPatch = Partial<Omit<SearchState, "id">>;

/** Everything a session starts with, before it gains its own id. */
type SearchSeed = Omit<SearchState, "id">;

/** No row carries the highlight: phone results wait for a key or a pointer. */
const NO_HIGHLIGHT = -1;

const EMPTY_SEARCH = {
  query: "",
  filter: "all",
  highlighted: 0,
} satisfies SearchSeed;

/** A touch open must not paint its first quick action as chosen, so phone
    results start with no highlight; the wide keyboard palette opens with its
    first row highlighted, ready for Enter. */
export function startingSearch(
  phone: boolean,
  filter: SearchFilterId = "all",
): SearchSeed {
  const start = { ...EMPTY_SEARCH, filter };
  return phone ? { ...start, highlighted: NO_HIGHLIGHT } : start;
}

/** Applies one change to the session's search state. A change for a session
    that has not stored anything yet starts from the seed its route asked for,
    so the first keystroke on a page keeps that page's own category instead of
    dropping back to All; a change to the open session keeps the words, the
    filter and the highlight it already holds, so a window that crosses the
    breakpoint never resets the search. */
export function patchSearchState(
  previous: SearchState,
  id: string,
  patch: SearchPatch,
  seed: SearchSeed = EMPTY_SEARCH,
): SearchState {
  return {
    ...(previous.id === id ? previous : { id, ...seed }),
    ...patch,
  };
}

type SearchStateProps = Omit<SearchState, "id"> & {
  update: (patch: SearchPatch) => void;
};

/** Search text, category and highlight for the open launcher. It lives in the
    scope rather than the shell because the shell remounts when the window
    crosses the phone and wide breakpoint. A separate context keeps typing from
    re-rendering every page that only opens choices. */
const SearchStateContext = createContext<{
  search: SearchState;
  updateSearch: (id: string, patch: SearchPatch, seed?: SearchSeed) => void;
} | null>(null);

function useHost(): HostValue {
  const host = useContext(HostContext);
  if (!host) throw new Error("useChoiceHost must be used inside a ChoiceScope");
  return host;
}

export function useChoiceHost(): HostValue {
  return useHost();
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

let nextChoiceNumber = 0;

export function ChoiceScope({ children }: { children: ReactNode }) {
  const scope = useId();
  const location = useLocation();
  const navigate = useNavigate();
  const prevActiveMarkerRef = useRef<string | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const requests = useRef(new Map<string, RouteSearchChoice>());
  const consumedIds = useRef(new Set<string>());
  const queuedRequest = useRef<RouteSearchChoice | null>(null);
  const triggerToFocus = useRef<HTMLElement | null>(null);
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
  const openChoice = useCallback(
    (next: RouteSearchChoice) => {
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
      const id = `choice-${nextChoiceNumber}-${randomId()}`;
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

  const blockedMarkerRef = useRef<string | null>(null);
  const marker = markerId(location.state, scope);
  const rawCurrent =
    marker !== undefined && !consumedIds.current.has(marker)
      ? (requests.current.get(marker) ?? null)
      : null;
  const blockedBySave = rawCurrent !== null && hasPendingSave();
  const current = blockedBySave ? null : rawCurrent;

  useEffect(() => {
    if (current) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const pending = markerId(currentRouterState(location.state), scope);
      if (
        pending &&
        !consumedIds.current.has(pending) &&
        requests.current.has(pending)
      ) {
        event.preventDefault();
        closeChoice();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [current, location.state, scope, closeChoice]);

  useEffect(() => {
    // Escape can cancel before the router commits the opening transition.
    // That pop returns to the same React location, so it still needs a pass
    // to consume the cancelled request and release any queued next action.
    const changed = () => setHistoryVersion((value) => value + 1);
    window.addEventListener("popstate", changed);
    return () => window.removeEventListener("popstate", changed);
  }, []);

  useLayoutEffect(() => {
    if (blockedBySave && marker !== undefined) {
      if (blockedMarkerRef.current !== marker) {
        blockedMarkerRef.current = marker;
        toastError(PENDING_SAVE_BLOCK_COPY);
        navigate(-1);
      }
      return;
    }
    blockedMarkerRef.current = null;
    if (marker !== undefined && !consumedIds.current.has(marker) && !current) {
      navigate(href, {
        replace: true,
        state: stripMarker(location.state, scope),
        preventScrollReset: true,
      });
      return;
    }
    if (marker !== undefined && consumedIds.current.has(marker)) return;
    const previous = prevActiveMarkerRef.current;
    const active = current ? (marker ?? null) : null;
    prevActiveMarkerRef.current = active;
    if (active && active !== previous && current) {
      triggerToFocus.current = current.trigger ?? null;
      document.dispatchEvent(new CustomEvent(CHOICE_OPEN_EVENT));
    }
    if (!active) {
      for (const id of consumedIds.current) requests.current.delete(id);
      consumedIds.current.clear();
      if (previous) {
        const destination = closingDestination.current;
        closingDestination.current = undefined;
        const trigger = triggerToFocus.current;
        triggerToFocus.current = null;
        if (destination === undefined) {
          const visible = (
            element: HTMLElement | null,
          ): element is HTMLElement =>
            element instanceof HTMLElement &&
            element.isConnected &&
            element.getClientRects().length > 0 &&
            element.closest("[hidden], [inert]") === null &&
            getComputedStyle(element).visibility !== "hidden";
          const fallback = [
            document.querySelector<HTMLElement>(".mobile-search-circle"),
            document.querySelector<HTMLElement>(".shell-search-trigger"),
            document.querySelector<HTMLElement>(
              '.mobile-shell-circle[aria-label="Open navigation"]',
            ),
          ].find(visible);
          (visible(trigger) ? trigger : fallback)?.focus({
            preventScroll: true,
          });
        }
      }
    }
  }, [
    marker,
    current,
    href,
    navigate,
    location.state,
    scope,
    historyVersion,
    blockedBySave,
  ]);

  useEffect(() => {
    if (marker !== undefined || current || consumedIds.current.size) return;
    const next = queuedRequest.current;
    queuedRequest.current = null;
    if (next) openChoice(next);
  }, [marker, current, openChoice, historyVersion]);

  const [search, setSearch] = useState<SearchState>({
    id: "",
    ...EMPTY_SEARCH,
  });
  const updateSearch = useCallback(
    (id: string, patch: SearchPatch, seed?: SearchSeed) =>
      setSearch((previous) => patchSearchState(previous, id, patch, seed)),
    [],
  );
  const searchState = useMemo(
    () => ({ search, updateSearch }),
    [search, updateSearch],
  );

  const host = useMemo<HostValue>(
    () => ({
      openChoice,
      closeChoice,
      current,
      currentId: current ? (marker ?? null) : null,
    }),
    [openChoice, closeChoice, current, marker],
  );

  return (
    <HostContext.Provider value={host}>
      <SearchStateContext.Provider value={searchState}>
        {children}
      </SearchStateContext.Provider>
    </HostContext.Provider>
  );
}

const SEARCH_STATUS_LABELS: Record<string, string> = {
  open: "Open",
  in_progress: "In progress",
  "in progress": "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
  matched: "Matched",
  partially_matched: "Partially matched",
  "partially matched": "Partially matched",
  unmatched: "Unmatched",
  not_matched: "Not matched",
  "not matched": "Not matched",
};

const ISO_DAY_PATTERN = /\b\d{4}-\d{2}-\d{2}\b/g;

function formatSearchSubtitle(subtitle: string): string {
  return subtitle.replace(ISO_DAY_PATTERN, (iso) => fmtDay(iso));
}

function formatSearchBadge(badge: string): string {
  return SEARCH_STATUS_LABELS[foldSearch(badge.trim())] ?? badge;
}

/** The heading and icon of every search category; the record type makes a
    new category in SEARCH_CATEGORIES a build error until it has both. */
const GROUP_META: Record<SearchCategory, { label: string; icon: LucideIcon }> =
  {
    orders: { label: "Orders", icon: ClipboardList },
    packing: { label: "Packing", icon: PackageCheck },
    job_work: { label: "Job work", icon: Repeat },
    challans: { label: "Challans", icon: FileSpreadsheet },
    analysis: { label: "Match & Analysis", icon: BarChart3 },
    masters: { label: "Masters", icon: BookOpen },
    settings: { label: "Settings", icon: Settings },
    actions: { label: "Quick actions", icon: Plus },
  };

const groups: ReadonlyArray<{
  category: SearchCategory | "navigation";
  label: string;
  icon: LucideIcon;
}> = [
  ...SEARCH_CATEGORIES.map((category) => ({
    category,
    ...GROUP_META[category],
  })),
  { category: "navigation", label: "Navigate", icon: ArrowRight },
];

/** Quick actions name the area they open with the same icon the sidebar gives
    that area, so a list of actions never repeats one bare plus. Actions
    without an entry fall back to the group icon. */
const ACTION_ICONS: Record<string, LucideIcon> = {
  "new-order": ClipboardList,
  "new-packing": PackageCheck,
  "new-job-work-send": Repeat,
  "receive-job-work": ArrowLeftRight,
  "new-challan": FileSpreadsheet,
  "new-role": ShieldCheck,
  "open-home": House,
  "open-orders": ClipboardList,
  "open-packing": PackageCheck,
  "open-job-work": Repeat,
  "open-challans": FileSpreadsheet,
  "open-analysis": BarChart3,
  "open-color-recipes": FlaskConical,
  "open-masters": BookOpen,
};

export type SearchFilterId =
  | "all"
  | "orders"
  | "packing"
  | "job-work"
  | "challans"
  | "analysis"
  | "masters"
  | "settings";

type SearchFilter = {
  id: SearchFilterId;
  label: string;
  /** Record groups the filter keeps; also the server category it can ask for. */
  categories: readonly SearchCategory[];
  /** Quick actions offered before anything is typed. */
  actions: readonly string[];
};

const ALL_FILTER: SearchFilter = {
  id: "all",
  label: "All",
  categories: SEARCH_CATEGORIES,
  actions: [],
};

/** Filters name the workspaces search covers, in navigation wording. */
const SEARCH_FILTERS: readonly SearchFilter[] = [
  ALL_FILTER,
  {
    id: "orders",
    label: "Orders",
    categories: ["orders"],
    actions: ["new-order"],
  },
  {
    id: "packing",
    label: "Packing",
    categories: ["packing"],
    actions: [],
  },
  {
    id: "job-work",
    label: "Job work",
    categories: ["job_work"],
    actions: ["new-job-work-send", "receive-job-work"],
  },
  {
    id: "challans",
    label: "Challans",
    categories: ["challans"],
    actions: [],
  },
  {
    id: "analysis",
    label: "Match & Analysis",
    categories: ["analysis"],
    actions: ["open-analysis"],
  },
  {
    id: "masters",
    label: "Masters",
    categories: ["masters"],
    actions: [],
  },
  {
    id: "settings",
    label: "Settings",
    categories: ["settings"],
    actions: [],
  },
];

function findFilter(id: SearchFilterId): SearchFilter {
  return SEARCH_FILTERS.find((item) => item.id === id) ?? ALL_FILTER;
}

function isServerCategory(
  category: SearchCategory,
): category is ServerSearchCategory {
  return (SERVER_SEARCH_CATEGORIES as readonly SearchCategory[]).includes(
    category,
  );
}

export function PageLauncher() {
  const { current, currentId, closeChoice } = useHost();
  const phone = useFormFactor();
  const [retained, setRetained] = useState<{
    id: string;
    request: RouteSearchChoice;
  } | null>(null);
  const wideInputRef = useRef<HTMLInputElement>(null);
  const searchContext = useContext(SearchStateContext);
  if (current && currentId && retained?.id !== currentId) {
    setRetained({ id: currentId, request: current });
  }
  useEffect(() => {
    if (!current) setRetained(null);
    // Only clear on a viewport change, not on a normal close.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phone]);
  const displayed =
    current && currentId ? { id: currentId, request: current } : retained;
  if (!displayed) return null;
  const finishClose = () =>
    setRetained((previous) =>
      previous?.id === displayed.id ? null : previous,
    );
  if (!searchContext)
    throw new Error("PageLauncher must be inside a ChoiceScope");
  const { search, updateSearch } = searchContext;
  // A session starts from the seed its own route asked for, so its first
  // change keeps the category the page opened on instead of falling back to
  // All, and a resize into the same session keeps what is already stored.
  const seed = startingSearch(phone, displayed.request.initialFilter);
  const saved =
    search.id === displayed.id ? search : { id: displayed.id, ...seed };
  const state: SearchStateProps = {
    query: saved.query,
    filter: saved.filter,
    highlighted: saved.highlighted,
    update: (patch) => updateSearch(displayed.id, patch, seed),
  };
  if (phone)
    return (
      <RouteSearchList
        key={displayed.id}
        request={displayed.request}
        close={closeChoice}
        phone
        closing={!current}
        onCloseComplete={finishClose}
        state={state}
      />
    );
  return (
    <Suspense fallback={null}>
      <Dialog
        key={displayed.id}
        open={Boolean(current)}
        onOpenChange={(open) => {
          if (!open) closeChoice();
        }}
        onOpenChangeComplete={(open) => {
          if (!open) finishClose();
        }}
      >
        <DialogContent
          className="page-launcher"
          showCloseButton={false}
          initialFocus={wideInputRef}
          finalFocus={false}
        >
          <DialogTitle className="sr-only">Search</DialogTitle>
          <RouteSearchList
            key={displayed.id}
            request={displayed.request}
            close={closeChoice}
            phone={false}
            closing={!current}
            inputRef={wideInputRef}
            state={state}
          />
        </DialogContent>
      </Dialog>
    </Suspense>
  );
}

type SearchRowProps = {
  /** The listbox contract the results map owns; the row only wears it. */
  role: "option";
  id: string;
  hit: SearchHit;
  position: number;
  selected: boolean;
  icon: LucideIcon;
  onChoose: (hit: SearchHit) => void;
  onHover: (position: number, x: number, y: number) => void;
};

/** One result row. Crossing the list only flips `selected` on two rows, so the
    memo repaints those two instead of all twenty to forty. */
const SearchRow = memo(function SearchRow({
  role,
  id,
  hit,
  position,
  selected,
  icon: Icon,
  onChoose,
  onHover,
}: SearchRowProps) {
  return (
    <button
      type="button"
      role={role}
      tabIndex={-1}
      aria-selected={selected}
      id={id}
      className="choice-option"
      data-highlighted={selected || undefined}
      onPointerMove={(event) => onHover(position, event.clientX, event.clientY)}
      onClick={() => onChoose(hit)}
    >
      <span className="choice-row-icon">
        <Icon className="size-(--icon-size)" aria-hidden />
      </span>
      <span className="choice-option-main">
        <span className="choice-option-text">
          <span className="choice-option-title">{hit.title}</span>
          {hit.subtitle && (
            <span className="choice-option-subtitle">
              {formatSearchSubtitle(hit.subtitle)}
            </span>
          )}
        </span>
        {hit.badge && (
          <span className="search-badge">{formatSearchBadge(hit.badge)}</span>
        )}
      </span>
      <span className="choice-option-trailing">
        <ArrowRight
          className="choice-option-arrow size-(--icon-size) shrink-0 text-muted-foreground"
          aria-hidden
        />
        <kbd className="choice-option-enter" aria-hidden>
          &#8629;
        </kbd>
      </span>
    </button>
  );
});

function readFreshSearchCache(
  queryKey: readonly unknown[],
): SearchResponse | undefined {
  const cached = appQueryClient.getQueryData<SearchResponse>(queryKey);
  if (!cached) return undefined;
  const updatedAt = appQueryClient.getQueryState(queryKey)?.dataUpdatedAt ?? 0;
  return Date.now() - updatedAt < 30_000 ? cached : undefined;
}

function RouteSearchList({
  request,
  close,
  phone,
  closing,
  inputRef: suppliedInputRef,
  onCloseComplete,
  state: { query, filter: filterId, highlighted, update },
}: {
  state: SearchStateProps;
  request: RouteSearchChoice;
  close: CloseChoice;
  phone: boolean;
  closing: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  onCloseComplete?: () => void;
}) {
  const user = useAuth((state) => state.user);
  const companyId = useMasters((state) => state.activeCompanyId);
  const localInputRef = useRef<HTMLInputElement>(null);
  const resultsPaneRef = useRef<HTMLDivElement>(null);
  const inputRef = suppliedInputRef ?? localInputRef;
  const [phase, setPhase] = useState<"closed" | "open">(() =>
    !closing && (reducedMotionList()?.matches ?? false) ? "open" : "closed",
  );
  const inputId = useId().replaceAll(":", "");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [filterSheetMounted, setFilterSheetMounted] = useState(false);
  /** Where a fresh list starts: nothing highlighted on phone until a key or
      pointer picks a row, the first row on wide so Enter always has a target. */
  const firstRow = phone ? NO_HIGHLIGHT : 0;
  const setQuery = (value: string) => update({ query: value });
  const setFilter = (value: SearchFilterId) => update({ filter: value });
  const setHighlighted = (value: number) => update({ highlighted: value });
  const committed = useRef(false);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  const trimmed = query.trim();
  useLayoutEffect(() => {
    if (!phone) return;
    const header = document.querySelector<HTMLElement>(".mobile-shell-header");
    const navHost = document.querySelector<HTMLElement>(".mobile-nav-host");
    const fabHost = document.querySelector<HTMLElement>(
      ".mobile-primary-action-host",
    );
    // The pinned navigation circle, the header controls and the floating action
    // hand their slots to the search page, so each one leaves and returns on the
    // search morph instead of its own quick press timing.
    if (header) header.dataset.searchHandoff = "true";
    if (navHost) navHost.dataset.searchHandoff = "true";
    if (fabHost) fabHost.dataset.searchHandoff = "true";
    return () => {
      if (header) delete header.dataset.searchHandoff;
      if (navHost) delete navHost.dataset.searchHandoff;
      if (fabHost) delete fabHost.dataset.searchHandoff;
    };
  }, [phone]);
  const closeCompleteRef = useRef(onCloseComplete);
  closeCompleteRef.current = onCloseComplete;
  // The phone search page is a dialog the shell's shortcut and tab guards have
  // to see; the wide launcher registers through its own `DialogContent`.
  const dialogRef = useDialogRef();
  useLayoutEffect(() => {
    if (!phone) return;
    const reduced = reducedMotionList()?.matches ?? false;
    if (closing) {
      if (reduced) {
        closeCompleteRef.current?.();
        return;
      }
      setPhase("closed");
      const timer = window.setTimeout(
        () => closeCompleteRef.current?.(),
        getMotionTiming("exit").duration + EXIT_SETTLE_SLACK_MS,
      );
      return () => window.clearTimeout(timer);
    }
    if (reduced) {
      setPhase("open");
      return;
    }
    // Let the closed starting frame paint once without forcing a synchronous
    // layout flush, then flip to open on the following frame.
    let innerRaf = 0;
    const outerRaf = requestAnimationFrame(() => {
      innerRaf = requestAnimationFrame(() => setPhase("open"));
    });
    return () => {
      cancelAnimationFrame(outerRaf);
      if (innerRaf) cancelAnimationFrame(innerRaf);
    };
  }, [phone, closing]);
  const allowed = useMemo<SearchCategory[]>(
    () => [
      ...(canWork(user, "orders.view") || canWork(user, "orders.manage")
        ? ["orders" as const]
        : []),
      ...(canWork(user, "stock.view") || canWork(user, "packing.manage")
        ? ["packing" as const]
        : []),
      ...(canWork(user, "stock.view") || canWork(user, "job_work.manage")
        ? ["job_work" as const]
        : []),
      ...(canWork(user, "stock.view") || canWork(user, "challans.manage")
        ? ["challans" as const]
        : []),
      ...(WORK_ROLE_PERMISSION_CATALOG.some((permission) =>
        canWork(user, permission),
      )
        ? ["analysis" as const]
        : []),
      ...(canWork(user, "stock.view") || canWork(user, "masters.manage")
        ? ["masters" as const]
        : []),
      "settings" as const,
    ],
    [user],
  );
  const availableFilters = useMemo(
    () =>
      SEARCH_FILTERS.filter(
        (item) =>
          item.id === "all" ||
          item.categories.some((category) => allowed.includes(category)),
      ),
    [allowed],
  );
  // A route asks the page to open on its own area, but a role that cannot read
  // that area falls back to All instead of landing on a filter it cannot use.
  const activeFilterId = availableFilters.some((item) => item.id === filterId)
    ? filterId
    : "all";
  // One record group can carry a server category; a filter that spans several
  // groups asks for all of them and keeps the ones it owns.
  const filter = findFilter(activeFilterId);
  const [onlyCategory] = filter.categories;
  const serverCategory =
    filter.categories.length === 1 &&
    onlyCategory !== undefined &&
    isServerCategory(onlyCategory)
      ? onlyCategory
      : undefined;
  // Settings and Match & Analysis are answered on this device, so their
  // filters never ask the server for records it does not return.
  const asksServer = filter.categories.some(isServerCategory);
  const queryKey = useMemo(
    () => [
      "workspace-search",
      user?.id ?? "",
      companyId ?? "",
      serverCategory ?? "all",
      trimmed,
    ],
    [user?.id, companyId, serverCategory, trimmed],
  );
  // Read warm query cache directly in one render pass instead of triggering a
  // second synchronous render via `useLayoutEffect` + `setState` on every keystroke.
  const fresh = useMemo(
    () => (trimmed && asksServer ? readFreshSearchCache(queryKey) : undefined),
    [trimmed, asksServer, queryKey],
  );
  useEffect(() => {
    if (!closing) return;
    setFilterSheetOpen(false);
    setFilterSheetMounted(false);
  }, [closing]);
  useEffect(() => {
    if (!phone || closing || filterSheetOpen) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (event.key !== "Tab") return;
      const controls = Array.from(
        document.querySelectorAll<HTMLElement>(
          ".phone-search-header button:not([disabled]), .phone-search-bar input, .phone-search-bar button:not([disabled]):not([tabindex='-1']), .phone-search-results button:not([disabled]):not([tabindex='-1'])",
        ),
      );
      if (!controls.length) return;
      const index = controls.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey && index <= 0) {
        event.preventDefault();
        controls.at(-1)?.focus();
      } else if (
        !event.shiftKey &&
        (index < 0 || index === controls.length - 1)
      ) {
        event.preventDefault();
        controls[0]?.focus();
      }
    };
    window.addEventListener("keydown", handleKey, true);
    return () => window.removeEventListener("keydown", handleKey, true);
  }, [phone, closing, close, filterSheetOpen]);
  useEffect(() => {
    if (!phone || closing) return;
    const frame = requestAnimationFrame(() =>
      inputRef.current?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, [phone, closing, inputRef]);
  const searchKey = `${trimmed}|${filter.id}|${companyId ?? ""}|${retry}`;
  const [settledKey, setSettledKey] = useState("");
  const pending = Boolean(
    trimmed && asksServer && !fresh && settledKey !== searchKey,
  );
  useEffect(() => {
    if (!trimmed || !asksServer) return;
    if (fresh) {
      setLoading(false);
      setError(false);
      return;
    }
    setError(false);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(false);
      void appQueryClient
        .fetchQuery({
          queryKey,
          staleTime: 30_000,
          // The API client (and its zod schemas) loads with the first typed
          // search, not with the shell: this module is on the shell graph.
          queryFn: async () => {
            const { searchWorkspace } = await import("@/lib/business-api");
            return searchWorkspace({
              companyId: companyId ?? undefined,
              q: trimmed,
              category: serverCategory,
              signal: controller.signal,
            });
          },
        })
        .then((response) => {
          if (!controller.signal.aborted)
            setHits(Object.values(response).flat());
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setHits([]);
            setError(true);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoading(false);
            setSettledKey(searchKey);
          }
        });
    }, 150);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    trimmed,
    filter.id,
    asksServer,
    companyId,
    retry,
    searchKey,
    queryKey,
    serverCategory,
    fresh,
  ]);
  const catalog = useMemo(
    () => workspaceSearchCatalog(user, companyId, trimmed),
    [user, companyId, trimmed],
  );
  const local = useMemo(
    () =>
      catalog.filter((hit) => {
        if (filter.id === "all")
          return trimmed ? true : hit.category === "actions";
        if (filter.categories.includes(hit.category)) return true;
        return hit.category === "actions" && filter.actions.includes(hit.id);
      }),
    [catalog, filter, trimmed],
  );
  const groupedHits = useMemo(() => {
    const candidates = [
      ...local,
      ...(trimmed && asksServer
        ? (fresh ? Object.values(fresh).flat() : hits).filter(
            (hit) =>
              allowed.includes(hit.category) &&
              filter.categories.includes(hit.category),
          )
        : []),
    ];
    return groups.map((group) => ({
      ...group,
      hits: candidates.filter((hit) => {
        if (group.category === "navigation")
          return hit.category === "actions" && hit.id.startsWith("open-");
        if (group.category === "actions")
          return hit.category === "actions" && !hit.id.startsWith("open-");
        return hit.category === group.category;
      }),
    }));
  }, [local, trimmed, filter, asksServer, hits, allowed, fresh]);
  // A scroller can end halfway through a row at any viewport height. Mark that
  // one cut row so CSS removes the whole partial glyph run instead of slicing
  // it. The row stays in the accessibility tree and becomes visible as soon as
  // scrolling gives it enough room.
  const clipBoundaryRows = useCallback(() => {
    if (phone) return;
    const pane = resultsPaneRef.current;
    if (!pane) return;
    const paneBounds = pane.getBoundingClientRect();
    for (const element of pane.querySelectorAll<HTMLElement>(
      ".choice-option, .search-group-heading",
    )) {
      const bounds = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      // A couple of cut padding pixels do not cut text. Only remove the row
      // when the scroller has consumed all of its bottom padding and edge.
      const bottomRoom =
        Number.parseFloat(style.paddingBottom) +
        Number.parseFloat(style.borderBottomWidth);
      const cutAtBottom =
        bounds.top < paneBounds.bottom - 1 &&
        bounds.bottom - paneBounds.bottom > bottomRoom + 1;
      if (cutAtBottom) element.dataset.edgeClipped = "true";
      else delete element.dataset.edgeClipped;
    }
  }, [phone]);
  // Scroll and resize delivery coalesce through one layout frame so the
  // boundary read never runs inline in the scroll path.
  const clipFrameRef = useRef<ReturnType<typeof createLayoutFrame> | null>(
    null,
  );
  const scheduleClipBoundary = useCallback(() => {
    clipFrameRef.current?.schedule();
  }, []);
  useLayoutEffect(() => {
    if (phone) return;
    const frame = createLayoutFrame(clipBoundaryRows);
    clipFrameRef.current = frame;
    frame.schedule();
    const pane = resultsPaneRef.current;
    if (!pane) return;
    const observer = new ResizeObserver(frame.schedule);
    observer.observe(pane);
    const content = pane.firstElementChild;
    if (content) observer.observe(content);
    let active = true;
    void document.fonts.ready.then(() => {
      if (active) frame.schedule();
    });
    return () => {
      active = false;
      frame.cancel();
      observer.disconnect();
      clipFrameRef.current = null;
    };
  }, [phone, groupedHits, clipBoundaryRows]);
  const rows = useMemo(
    () => groupedHits.flatMap((group) => group.hits),
    [groupedHits],
  );
  // Positions feed ids, highlight state and pointer tracking, so an index keeps
  // the render linear instead of scanning the row list once per row.
  const rowPositions = useMemo(
    () => new Map(rows.map((hit, position) => [hit, position])),
    [rows],
  );
  // A phone panel keeps nothing highlighted until a key or pointer picks a
  // row, while the wide palette always has a target for Enter.
  const index =
    highlighted === NO_HIGHLIGHT && phone
      ? NO_HIGHLIGHT
      : Math.min(Math.max(highlighted, 0), Math.max(0, rows.length - 1));
  const choose = useCallback(
    (hit: SearchHit | undefined) => {
      if (!hit || committed.current) return;
      request.onChoose(hit, (destination) => {
        committed.current = true;
        close(destination);
      });
    },
    [request, close],
  );
  // Rows keep a stable handler identity so the memo can skip them; the refs
  // carry the highlight that handler reads without being a dependency of it.
  const selectedIndexRef = useRef(index);
  const highlightRef = useRef(setHighlighted);
  selectedIndexRef.current = index;
  highlightRef.current = setHighlighted;
  const hoverRow = useCallback((position: number, x: number, y: number) => {
    // Ignore moves at the same screen point, sent when the list scrolls under
    // a still pointer, so arrow keys keep the highlight.
    const last = lastPointer.current;
    if (last?.x === x && last.y === y) return;
    lastPointer.current = { x, y };
    if (position !== selectedIndexRef.current) highlightRef.current(position);
  }, []);
  const clearQuery = () => {
    setQuery("");
    setHits([]);
    setSettledKey("");
    setError(false);
    setHighlighted(firstRow);
    inputRef.current?.focus({ preventScroll: true });
  };
  const applyFilter = (value: SearchFilterId) => {
    if (value === filter.id) return;
    setFilter(value);
    setHits([]);
    setLoading(false);
    setError(false);
    setHighlighted(firstRow);
  };
  const clearFilter = () => {
    applyFilter("all");
    inputRef.current?.focus({ preventScroll: true });
  };
  // The clear button carries a styled tooltip instead of a native `title`, so
  // a hover never draws the browser's own bubble beside the field.
  const clearTooltip = useTooltip("Clear search");
  const settled = Boolean(trimmed) && !loading && !pending && !error;
  // The wide palette's field wears the shared field class, so its plain 2px
  // single-tone focus edge and contrast steps come from primitives.css. A phone
  // pill draws the same border around its own surface, with no halo, and keeps
  // a frameless input inside it.
  const input = (
    <input
      ref={inputRef}
      className={phone ? undefined : "ui-input"}
      value={query}
      maxLength={100}
      onChange={(event) => {
        const value = event.target.value;
        const changed = value.trim() !== trimmed;
        setQuery(value);
        if (changed) {
          setHits([]);
          setSettledKey("");
          setError(false);
        }
        // A new query returns the highlight to where a fresh list starts; a
        // change that leaves the words alone, such as a space, keeps it.
        setHighlighted(changed ? firstRow : highlighted);
      }}
      placeholder={
        phone && filter.id !== "all"
          ? `Search ${foldSearch(filter.label)}`
          : "Search"
      }
      aria-label="Search"
      role="combobox"
      aria-expanded="true"
      aria-controls={`${inputId}-list`}
      aria-activedescendant={rows[index] ? `${inputId}-${index}` : undefined}
      aria-autocomplete="list"
      autoComplete="off"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          if (filterSheetOpen) return;
          event.preventDefault();
          event.stopPropagation();
          close();
        } else if (
          ["ArrowDown", "ArrowUp"].includes(event.key) ||
          // With typed text, Home and End move the caret inside the field.
          (["Home", "End"].includes(event.key) && query.length === 0)
        ) {
          event.preventDefault();
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? Math.max(0, rows.length - 1)
                : Math.max(
                    0,
                    Math.min(
                      rows.length - 1,
                      index + (event.key === "ArrowDown" ? 1 : -1),
                    ),
                  );
          setHighlighted(next);
          document
            .getElementById(`${inputId}-${next}`)
            ?.scrollIntoView({ block: "nearest" });
        } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          // A phone panel has no highlight to open, so Enter takes the first
          // match of a typed query and does nothing while the field is empty.
          choose(index >= 0 ? rows[index] : trimmed ? rows[0] : undefined);
        }
      }}
    />
  );
  const chips = (
    <div className="search-chips" role="group" aria-label="Search categories">
      {availableFilters.map((item) => (
        <button
          type="button"
          key={item.id}
          className="section-chip"
          aria-pressed={filter.id === item.id}
          onClick={() => applyFilter(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
  const retrySearch = () => {
    setRetry((value) => value + 1);
    inputRef.current?.focus({ preventScroll: true });
  };
  const listbox = (
    <div
      id={`${inputId}-list`}
      role="listbox"
      aria-label="Search results"
      className="choice-options"
    >
      {groupedHits.map((group) => {
        const groupRows = group.hits;
        if (!groupRows.length) return null;
        const GroupIcon = group.icon;
        const headingId = `${inputId}-group-${group.category}`;
        return (
          <div key={group.category} role="group" aria-labelledby={headingId}>
            <p
              id={headingId}
              className="search-group-heading"
              role="presentation"
            >
              {group.label}
            </p>
            {groupRows.map((hit) => {
              const position = rowPositions.get(hit) ?? -1;
              const Icon =
                (hit.category === "actions"
                  ? ACTION_ICONS[hit.id]
                  : undefined) ?? GroupIcon;
              return (
                <SearchRow
                  key={`${hit.category}-${hit.id}`}
                  role="option"
                  id={`${inputId}-${position}`}
                  hit={hit}
                  position={position}
                  selected={position === index}
                  icon={Icon}
                  onChoose={choose}
                  onHover={hoverRow}
                />
              );
            })}
          </div>
        );
      })}
    </div>
  );
  const statuses = (
    <>
      {trimmed && (loading || pending) && (
        <div className="search-status search-feedback" role="status">
          <Spinner className="size-(--icon-size) shrink-0" aria-hidden />
          <span>Searching…</span>
        </div>
      )}
      {trimmed && error && (
        <div
          className="search-status search-feedback search-error"
          role="alert"
        >
          <span>Search failed. Check your connection.</span>
          <Button variant="outline" size="sm" onClick={retrySearch}>
            Try again
          </Button>
        </div>
      )}
      {settled && rows.length === 0 && (
        <div
          className="search-status search-feedback search-empty"
          role="status"
        >
          <SearchX className="search-empty-icon" aria-hidden />
          <span className="search-empty-title">No results found.</span>
          {filter.id !== "all" && (
            <Button variant="outline" size="sm" onClick={clearFilter}>
              Clear filter
            </Button>
          )}
        </div>
      )}
    </>
  );
  const results = (
    <div
      ref={resultsPaneRef}
      className="search-results-pane"
      onScroll={scheduleClipBoundary}
    >
      {listbox}
      {statuses}
    </div>
  );
  if (phone) {
    return (
      <div
        ref={dialogRef}
        className="phone-search-overlay"
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        data-state={closing ? "closing" : "open"}
        data-phase={phase}
        inert={closing}
        aria-hidden={closing || undefined}
      >
        <div className="phone-search-header">
          <Button
            variant="outline"
            size="icon"
            shape="circle"
            className="mobile-shell-circle phone-search-exit"
            aria-label="Exit search"
            onClick={() => close()}
          >
            <X aria-hidden />
          </Button>
          <h1 className="phone-search-title">Search</h1>
          <Button
            variant="outline"
            size="icon"
            shape="circle"
            className="mobile-shell-circle search-filter-trigger"
            data-active={filter.id !== "all" ? "true" : undefined}
            aria-label={
              filter.id !== "all"
                ? `Search filters, ${filter.label} active`
                : "Search filters"
            }
            aria-haspopup="dialog"
            aria-expanded={filterSheetOpen}
            onPointerEnter={preloadSearchFilterSheet}
            onFocus={preloadSearchFilterSheet}
            onPointerDown={preloadSearchFilterSheet}
            onClick={() => {
              preloadSearchFilterSheet();
              setFilterSheetMounted(true);
              setFilterSheetOpen(true);
            }}
          >
            <ListFilter aria-hidden />
            {filter.id !== "all" && (
              <span className="mobile-filter-badge" aria-hidden="true">
                1
              </span>
            )}
          </Button>
        </div>
        {/* The page's own opaque surface: the app behind it is replaced, not
            dimmed, so search reads as a page rather than a popup over one. */}
        <div className="phone-search-surface" aria-hidden="true" />
        <div
          className="phone-search-bar"
          data-phase={phase}
          data-state={closing ? "closing" : "open"}
          inert={closing}
          aria-hidden={closing || undefined}
        >
          <div className="phone-search-pill" data-phone-search-pill="true">
            <Search
              className="size-(--icon-size) shrink-0 text-muted-foreground"
              aria-hidden
            />
            {input}
            {query.length > 0 && (
              <Button
                variant="ghost"
                size="icon-sm"
                shape="circle"
                className="ui-search-clear phone-search-clear"
                aria-label="Clear search"
                onClick={clearQuery}
                {...clearTooltip}
              >
                <X aria-hidden />
              </Button>
            )}
          </div>
        </div>
        <div
          className="phone-search-results"
          onTransitionEnd={(event) => {
            if (
              closing &&
              event.target === event.currentTarget &&
              event.propertyName === "opacity"
            )
              onCloseComplete?.();
          }}
        >
          {filter.id !== "all" && (
            <div className="search-active-filter">
              <Button
                variant="outline"
                size="sm"
                className="search-active-filter-chip"
                aria-label={`Remove ${filter.label} filter`}
                onClick={clearFilter}
              >
                <span>{filter.label}</span>
                <X className="size-(--icon-size-sm)" aria-hidden />
              </Button>
            </div>
          )}
          {results}
        </div>
        {!closing && filterSheetMounted && (
          <Suspense fallback={null}>
            <SearchFilterSheet
              open={filterSheetOpen}
              onOpenChange={setFilterSheetOpen}
              onOpenChangeComplete={(open) => {
                if (open) return;
                setFilterSheetMounted(false);
                inputRef.current?.focus({ preventScroll: true });
              }}
              options={availableFilters}
              value={activeFilterId}
              onSelect={applyFilter}
              inputRef={inputRef}
            />
          </Suspense>
        )}
      </div>
    );
  }
  const footerStatus = rows.length
    ? `${rows.length} ${rows.length === 1 ? "result" : "results"}${
        filter.id === "all" ? "" : ` in ${filter.label}`
      }`
    : trimmed && error
      ? "Search unavailable"
      : trimmed && (loading || pending)
        ? "Searching…"
        : trimmed && settled
          ? "No matches"
          : !trimmed && filter.id !== "all"
            ? `Search ${foldSearch(filter.label)}`
            : "";
  return (
    <>
      <div className="command-palette-header">
        <div className="command-palette-field">
          <Search className="command-palette-search-icon" aria-hidden />
          {input}
          <div className="command-palette-field-actions">
            {query && (
              <Button
                variant="ghost"
                size="icon-sm"
                shape="circle"
                className="ui-search-clear"
                aria-label="Clear search"
                onClick={clearQuery}
                {...clearTooltip}
              >
                <X aria-hidden />
              </Button>
            )}
            <kbd className="command-palette-field-escape" aria-hidden>
              Esc
            </kbd>
          </div>
        </div>
      </div>
      {chips}
      {results}
      <div className="command-palette-footer">
        <p className="command-palette-status" role="status">
          {footerStatus}
        </p>
        <div className="command-palette-keys">
          <span className="command-palette-key" aria-hidden>
            <kbd>&uarr;</kbd>
            <kbd>&darr;</kbd>
            Navigate
          </span>
          <span className="command-palette-key" aria-hidden>
            <kbd>&#8629;</kbd>
            Open
          </span>
          <button
            type="button"
            className="command-palette-key command-palette-close"
            aria-label="Close search"
            onClick={() => close()}
          >
            <kbd>Esc</kbd>
            Close
          </button>
        </div>
      </div>
    </>
  );
}
