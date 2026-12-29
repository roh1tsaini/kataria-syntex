/**
 * Desktop state that has to survive a restart: window geometry, maximized
 * state, and the last resolved theme background.
 *
 * One small JSON file in userData: no dependency, and a missing or corrupt
 * file simply means "first launch". Everything here is best-effort: a failed
 * write must never keep the window from opening.
 */
import { app, screen, type BaseWindow, type Rectangle } from "electron";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type DesktopState = {
  bounds?: Rectangle;
  maximized?: boolean;
  /** The renderer's resolved `--background`, so the next launch paints in the
   *  user's theme instead of flashing the built-in default. */
  backgroundColor?: string;
  /** How the window stood when the app restarted itself into an update. */
  resume?: WindowResume;
};

const RESUME_MODES = ["hidden", "minimized", "inactive"] as const;
export type WindowResume = {
  mode: (typeof RESUME_MODES)[number];
  at: number;
};
/** A later launch is a person opening the app, and that always shows it. */
const RESUME_MAX_AGE_MS = 5 * 60_000;

export function freshResume(
  value: unknown,
  now: number,
): WindowResume["mode"] | null {
  if (value === null || typeof value !== "object") return null;
  const { mode, at } = value as Partial<WindowResume>;
  if (typeof at !== "number" || at > now || now - at > RESUME_MAX_AGE_MS)
    return null;
  return RESUME_MODES.find((known) => known === mode) ?? null;
}

const FILE = () => join(app.getPath("userData"), "desktop-state.json");

/** A stored theme background is only trusted back in strict `#rrggbb` hex
 *  form so a hand-edited state file degrades to the default instead of
 *  throwing at startup. */
const STRICT_HEX_COLOR = /^#[0-9a-f]{6}$/i;

function strictHexColor(value: unknown): string | undefined {
  return typeof value === "string" && STRICT_HEX_COLOR.test(value)
    ? value.toLowerCase()
    : undefined;
}

let cache: DesktopState | null = null;

export async function loadDesktopState(): Promise<DesktopState> {
  if (cache) return cache;
  try {
    const raw: unknown = JSON.parse(await readFile(FILE(), "utf8"));
    const state =
      raw !== null && typeof raw === "object" ? (raw as DesktopState) : {};
    cache = {
      bounds: state.bounds,
      maximized: state.maximized,
      backgroundColor: strictHexColor(state.backgroundColor),
      resume: state.resume,
    };
  } catch {
    cache = {};
  }
  return cache;
}

/** Writes land one at a time: two could otherwise race for the same .tmp file
 *  and leave a half-written rename or a lost update. */
let pendingWrite: Promise<void> = Promise.resolve();

/** How long a failed replace waits before its one retry. */
const RENAME_RETRY_MS = 50;

/** Replaces the file atomically: a crash mid-write leaves the previous state
 *  file intact instead of a truncated one that reads as "first launch". */
async function writeState(json: string): Promise<void> {
  const file = FILE();
  const temp = `${file}.tmp`;
  await writeFile(temp, json, "utf8");
  try {
    await rename(temp, file);
  } catch (first) {
    // Windows can hold the target for a moment: antivirus, an indexer, or a
    // reader of the old file all make the replace fail transiently. One short
    // retry wins those; anything else still fails, and the temp file is
    // cleared so it never outlives the write that made it.
    await new Promise((resolve) => setTimeout(resolve, RENAME_RETRY_MS));
    try {
      await rename(temp, file);
    } catch {
      await rm(temp, { force: true }).catch(() => {});
      throw first;
    }
  }
}

export function saveDesktopState(patch: Partial<DesktopState>): void {
  // A non-hex background never reaches the file (or the cache the next
  // launch paints from), whatever a caller hands in.
  const sanitized = { ...patch };
  if ("backgroundColor" in sanitized)
    sanitized.backgroundColor = strictHexColor(sanitized.backgroundColor);
  cache = { ...(cache ?? {}), ...sanitized };
  const next = pendingWrite.then(() => writeState(JSON.stringify(cache)));
  // A failed write must not poison the queue for the next one.
  pendingWrite = next.catch(() => {});
}

/** Waits for the queued writes to land. Quit calls this so the last window
 *  bounds and theme are never lost to a write still in flight. */
export function flushDesktopState(): Promise<void> {
  return pendingWrite;
}

/**
 * Saved geometry is only reused when it still lands on a connected display;
 * restoring a window onto an unplugged monitor gives an invisible window.
 */
export function visibleBounds(bounds: Rectangle | undefined): Rectangle | null {
  if (
    !bounds ||
    !Number.isFinite(bounds.x) ||
    !Number.isFinite(bounds.y) ||
    !Number.isFinite(bounds.width) ||
    !Number.isFinite(bounds.height)
  )
    return null;
  const area = screen.getDisplayMatching(bounds).workArea;
  const overlapX =
    Math.min(bounds.x + bounds.width, area.x + area.width) -
    Math.max(bounds.x, area.x);
  const overlapY =
    Math.min(bounds.y + bounds.height, area.y + area.height) -
    Math.max(bounds.y, area.y);
  return overlapX > 80 && overlapY > 80 ? bounds : null;
}

/** Remembers geometry as the user moves/resizes, debounced off the drag loop. */
export function trackWindow(win: BaseWindow): void {
  const persist = (): void => {
    // A window that never came up has no geometry of its own to remember, and
    // a minimized one would forget that it was maximized.
    if (win.isDestroyed() || !win.isVisible() || win.isMinimized()) return;
    const bounds = win.isMaximized() ? win.getNormalBounds() : win.getBounds();
    const maximized = win.isMaximized();
    saveDesktopState({ bounds, maximized });
  };
  let timer: NodeJS.Timeout | null = null;
  const debounced = (): void => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(persist, 400);
  };
  win.on("resize", debounced);
  win.on("move", debounced);
  win.on("maximize", persist);
  win.on("unmaximize", persist);
  win.on("close", persist);
  // The close above already persisted the final geometry; a debounce still
  // waiting from the last drag would only write the same state again.
  win.on("closed", () => {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
  });
}
