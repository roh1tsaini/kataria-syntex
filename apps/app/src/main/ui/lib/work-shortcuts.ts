/**
 * The Ctrl/Cmd shortcuts the shell owns, captured from the first paint.
 *
 * The shell mounts only after sign-in resolves, which took long enough that a
 * shortcut pressed while it booted was lost. This listener is installed by the
 * entry before React renders, queues the intent until the shell publishes its
 * handler, and then replays it.
 */
export type WorkShortcut = "search" | "settings" | "sidebar";

const SHORTCUT_KEYS: Record<string, WorkShortcut> = {
  k: "search",
  ",": "settings",
  b: "sidebar",
};
/** How long a press waits for the shell before it is dropped. */
const QUEUE_TTL_MS = 5_000;

type WorkShortcutHandler = (
  shortcut: WorkShortcut,
  event: KeyboardEvent | null,
) => boolean;

let handler: WorkShortcutHandler | null = null;
let queued: { shortcut: WorkShortcut; at: number } | null = null;
let installed = false;

export function installWorkShortcuts() {
  if (installed) return;
  installed = true;
  window.addEventListener("keydown", (event) => {
    if (
      event.defaultPrevented ||
      !(event.ctrlKey || event.metaKey) ||
      event.altKey ||
      event.shiftKey
    )
      return;
    const shortcut = SHORTCUT_KEYS[event.key.toLowerCase()];
    if (!shortcut) return;
    if (!handler) {
      queued = { shortcut, at: Date.now() };
      return;
    }
    if (handler(shortcut, event)) event.preventDefault();
  });
}

/**
 * Publishes the mounted shell's handler and replays one shortcut pressed while
 * it booted. The replay waits for the shell's own mount effects, which close
 * any open choice as the first route settles. The queue expires, so a press on
 * the sign-in page never opens search after sign-in. Returns the matching
 * unsubscribe.
 */
export function subscribeWorkShortcuts(next: WorkShortcutHandler) {
  handler = next;
  const pending = queued;
  queued = null;
  if (pending && Date.now() - pending.at < QUEUE_TTL_MS)
    setTimeout(() => {
      if (handler === next) next(pending.shortcut, null);
    }, 0);
  return () => {
    if (handler === next) handler = null;
  };
}
