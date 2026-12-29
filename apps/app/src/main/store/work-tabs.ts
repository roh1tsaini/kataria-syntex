import { create } from "zustand";
import { registerDataCache } from "@kataria-syntex/app-core/data-caches";
import { workTabPath } from "@/lib/work-route";
import { workTabEditorsConflict } from "@/lib/work-tab-editor";

/** A retained work tab keeps its own identity; its page may be replaced. */
export type WorkTab = { id: string; path: string; href: string };
type WorkPage = { path: string; href: string };

/** Desktop-only: the single dedicated WhatsApp tab. Never a page the `+`
 *  picker offers, so it is opened by the share action alone. */
export const WHATSAPP_TAB_PATH = "/whatsapp-tab";

/** True for the dedicated Desktop WhatsApp tab, whatever its id. */
export function isWhatsAppTab(tab: Pick<WorkTab, "path">): boolean {
  return tab.path === WHATSAPP_TAB_PATH;
}

/**
 * Another open tab that is already editing the same record, if any.
 * `href` is the address a tab is about to show, and `exceptId` is the tab
 * making the request, so a tab never conflicts with its own stack.
 */
export function workTabEditingConflict(
  href: string,
  exceptId: string | null,
): WorkTab | null {
  return (
    useWorkTabs
      .getState()
      .tabs.find(
        (tab) => tab.id !== exceptId && workTabEditorsConflict(tab.href, href),
      ) ?? null
  );
}

/** True only on wide layouts that currently show the work tab strip. */
export function hasWorkTabs(): boolean {
  return useWorkTabs.getState().activeId !== null;
}

type WorkTabs = {
  tabs: WorkTab[];
  activeId: string | null;
  /** Adds a new tab, even for a page that is already open. */
  open: (page: WorkPage) => string | null;
  /** Opens the single WhatsApp tab, or selects it when already open. */
  openWhatsApp: () => string;
  /** Replaces the active tab's page in place; creates a tab when none is active. */
  navigate: (page: WorkPage) => void;
  select: (id: string) => void;
  close: (id: string) => void;
  reorder: (fromId: string, toId: string) => void;
  /** Drops tabs whose page is no longer allowed. Returns the page the shell
   *  must show instead when the active tab was dropped, so the strip and the
   *  viewport never disagree; null when the active tab survived or nothing
   *  is left to show. */
  reconcile: (allowedPaths: string[]) => string | null;
  reset: () => void;
  /** Reopens the strip an update restart closed. Returns the new tab id of
   *  each page, or null for a page that no longer opens. */
  restore: (pages: readonly WorkPage[], active: number) => (string | null)[];
};

const origin = "https://workspace.invalid";
let nextTabNumber = 0;

function validPage(page: WorkPage) {
  if (
    !page.path.startsWith("/") ||
    page.path.startsWith("//") ||
    !page.href.startsWith("/") ||
    page.href.startsWith("//")
  )
    return false;
  try {
    const url = new URL(page.href, origin);
    return url.origin === origin && workTabPath(url.pathname) === page.path;
  } catch {
    return false;
  }
}

function newTab(page: WorkPage): WorkTab {
  nextTabNumber += 1;
  return { id: `tab-${nextTabNumber}`, path: page.path, href: page.href };
}

// Local workspace only: no business data or drafts are persisted by the tab strip.
export const useWorkTabs = create<WorkTabs>()((set, get) => ({
  tabs: [],
  activeId: null,
  open: (page) => {
    if (page.path === WHATSAPP_TAB_PATH) return get().openWhatsApp();
    if (!validPage(page)) return null;
    const tab = newTab(page);
    set((state) => ({ tabs: [...state.tabs, tab], activeId: tab.id }));
    return tab.id;
  },
  openWhatsApp: () => {
    const state = get();
    const existing = state.tabs.find(isWhatsAppTab);
    if (existing) {
      if (state.activeId !== existing.id) set({ activeId: existing.id });
      return existing.id;
    }
    const tab = newTab({ path: WHATSAPP_TAB_PATH, href: WHATSAPP_TAB_PATH });
    set((current) => ({ tabs: [...current.tabs, tab], activeId: tab.id }));
    return tab.id;
  },
  navigate: (page) => {
    if (!validPage(page)) return;
    const state = get();
    const index = state.tabs.findIndex((tab) => tab.id === state.activeId);
    if (index === -1) {
      const tab = newTab(page);
      set((current) => ({
        tabs: [...current.tabs, tab],
        activeId: tab.id,
      }));
      return;
    }
    const active = state.tabs[index];
    if (!active) return;
    if (active.path === page.path && active.href === page.href) return;
    const tabs = [...state.tabs];
    tabs[index] = { ...active, path: page.path, href: page.href };
    set({ tabs });
  },
  select: (id) =>
    set((state) => {
      if (state.activeId === id) return state;
      if (!state.tabs.some((tab) => tab.id === id)) return state;
      return { activeId: id };
    }),
  close: (id) =>
    set((state) => {
      const index = state.tabs.findIndex((tab) => tab.id === id);
      if (index === -1) return state;
      const tabs = state.tabs.filter((tab) => tab.id !== id);
      if (state.activeId !== id) return { tabs };
      return { tabs, activeId: tabs[index]?.id ?? tabs[index - 1]?.id ?? null };
    }),
  reorder: (fromId, toId) =>
    set((state) => {
      const source = state.tabs.findIndex((tab) => tab.id === fromId);
      const target = state.tabs.findIndex((tab) => tab.id === toId);
      if (source === -1 || target === -1 || source === target) return state;
      const tabs = [...state.tabs];
      const moved = tabs.splice(source, 1)[0];
      if (!moved) return state;
      tabs.splice(target, 0, moved);
      return { tabs };
    }),
  reconcile: (allowedPaths) => {
    const state = get();
    const allowed = new Set(allowedPaths);
    const tabs = state.tabs.filter((tab) => allowed.has(tab.path));
    const kept = tabs.some((tab) => tab.id === state.activeId);
    const activeId = kept ? state.activeId : (tabs[0]?.id ?? null);
    if (tabs.length !== state.tabs.length || activeId !== state.activeId)
      set({ tabs, activeId });
    // The dropped tab's page stays in the address bar until the caller moves
    // it, so the replacement target travels with the change.
    return kept ? null : (tabs[0]?.href ?? null);
  },
  reset: () => set({ tabs: [], activeId: null }),
  restore: (pages, active) => {
    const wanted = pages[active];
    let activeId: string | null = null;
    const tabs: WorkTab[] = [];
    const ids = pages.map((page) => {
      const whatsApp = page.path === WHATSAPP_TAB_PATH;
      if (whatsApp ? tabs.some(isWhatsAppTab) : !validPage(page)) return null;
      const tab = newTab(page);
      tabs.push(tab);
      if (page === wanted) activeId = tab.id;
      return tab.id;
    });
    set({ tabs, activeId: activeId ?? tabs[0]?.id ?? null });
    return ids;
  },
}));

// Logout, 401 and an account switch wipe retained tabs with every other
// account-scoped cache, so one account's open pages never carry over.
registerDataCache(() => useWorkTabs.getState().reset());
