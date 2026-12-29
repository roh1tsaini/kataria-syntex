/**
 * What was on screen when the app restarts into an update, so it opens again
 * in the same place: the page, the open work tabs with their search, filters,
 * sort and scroll place, and the calculator. Never form contents, because an
 * update waits for unsaved work instead of copying it. One use, one account, half an hour.
 */
import { isPlainBrowser } from "@/lib/platform";
import { keepViews } from "@/lib/restart-views";

type Views = Record<string, unknown>;
export type RestartPage = { path: string; href: string; views?: Views };
type Memory = {
  at: number;
  userId: string;
  href: string;
  /** What the page shows where there are no tabs, as on a phone. */
  page?: Views;
  tabs: RestartPage[];
  active: number;
  calculatorOpen: boolean;
  /** The calculator checks its own sums when it takes them back. */
  calculator: unknown;
};

const KEY = "threads-restart.v1";
const MAX_AGE_MS = 30 * 60_000;
const MAX_TABS = 40;

/** A browser tab reloads itself, so its memory must not reach another tab. */
function storage(): Storage {
  return isPlainBrowser() ? sessionStorage : localStorage;
}

function isPage(value: unknown): value is RestartPage {
  if (value === null || typeof value !== "object") return false;
  const { path, href, views } = value as Record<string, unknown>;
  return isAppHref(path) && isAppHref(href) && isViews(views);
}

function isViews(value: unknown): boolean {
  return (
    value === undefined ||
    (value !== null && typeof value === "object" && !Array.isArray(value))
  );
}

function isAppHref(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 2_000 &&
    value.startsWith("/") &&
    !value.startsWith("//")
  );
}

export function parseRestartMemory(
  raw: string | null,
  now: number,
): Memory | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Memory> | null;
    if (
      !value ||
      typeof value.at !== "number" ||
      value.at > now ||
      now - value.at > MAX_AGE_MS ||
      typeof value.userId !== "string" ||
      !isAppHref(value.href) ||
      !isViews(value.page) ||
      !Array.isArray(value.tabs) ||
      value.tabs.length > MAX_TABS ||
      !value.tabs.every(isPage) ||
      !Number.isSafeInteger(value.active)
    )
      return null;
    return value as Memory;
  } catch {
    return null;
  }
}

let memory: Memory | null | undefined;

/** Read once and removed at once, so a crash can never replay it. */
function read(): Memory | null {
  if (memory !== undefined) return memory;
  memory = null;
  try {
    const raw = storage().getItem(KEY);
    if (raw !== null) storage().removeItem(KEY);
    memory = parseRestartMemory(raw, Date.now());
  } catch {
    // Without storage the app simply opens on its first page.
  }
  return memory;
}

export function rememberWorkspace(workspace: {
  userId: string;
  href: string;
  page: Views;
  tabs: readonly RestartPage[];
  active: number;
  calculatorOpen: boolean;
  calculator: unknown;
}): void {
  const value: Memory = {
    ...workspace,
    tabs: [...workspace.tabs],
    at: Date.now(),
  };
  try {
    storage().setItem(KEY, JSON.stringify(value));
  } catch {
    // The restart still happens; it just opens on the first page.
  }
}

/** A shell always starts at "/"; a browser reload already keeps its address. */
export function restoreAddress(): void {
  const saved = read();
  if (!saved || window.location.pathname !== "/") return;
  window.history.replaceState(null, "", saved.href);
  keepViews(null, saved.page ?? {});
}

let tabsTaken = false;
export function takeRestartTabs(
  userId: string | undefined,
): { tabs: RestartPage[]; active: number } | null {
  const saved = read();
  if (tabsTaken || !saved || saved.userId !== userId) return null;
  tabsTaken = true;
  return { tabs: saved.tabs, active: saved.active };
}

/** The work page Settings was lying over, to return to when it closes. */
export function restartWorkHref(userId: string | undefined): string | null {
  const saved = read();
  if (!saved || saved.userId !== userId) return null;
  return saved.tabs[saved.active]?.href ?? null;
}

export function restartCalculator(
  userId: string | undefined,
): { open: boolean; sums: unknown } | null {
  const saved = read();
  if (!saved || saved.userId !== userId) return null;
  return { open: saved.calculatorOpen, sums: saved.calculator };
}
