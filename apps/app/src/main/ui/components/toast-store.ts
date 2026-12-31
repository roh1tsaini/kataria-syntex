import { useSyncExternalStore } from "react";
import { registerDataCache } from "@kataria-syntex/app-core/data-caches";
import { noticeWords } from "@/ui/lib/notice-words";
import { hapticError, hapticSuccess, hapticWarning } from "@/lib/platform";

/**
 * Notification store. It owns what is on screen, when each notice expires and
 * what screen readers are told; `toast.tsx` only draws it. Nothing is persisted.
 */

export type ToastKind =
  "success" | "error" | "warning" | "info" | "update" | "loading";
export type ToastId = string | number;

export type ToastAction = {
  label: string;
  onClick: () => void;
  /** Actions close their notice after the click unless this is true. */
  keepOpen?: boolean;
};

type ToastOptions = {
  /** Reusing an id updates that notice in place instead of adding another. */
  id?: ToastId;
  description?: string;
  /** Milliseconds on screen. Zero or Infinity keeps it until it is dismissed. */
  duration?: number;
  action?: ToastAction;
  secondaryAction?: ToastAction;
};

export type ToastNotice = {
  id: ToastId;
  kind: ToastKind;
  title: string;
  description?: string;
  action?: ToastAction;
  secondaryAction?: ToastAction;
  /** Full on-screen time in milliseconds; Infinity means until dismissed. */
  duration: number;
  /** How many identical notices this one stands for. */
  count: number;
  /** Leaving: the exit animation is playing and the notice no longer counts. */
  closing: boolean;
};

type ToastPauseReason = "pointer" | "focus" | "pinned" | "drag";
type PauseReason = ToastPauseReason | "hidden";

type Announcement = { seq: number; text: string };
type ToastState = {
  items: readonly ToastNotice[];
  paused: boolean;
  polite: Announcement;
  assertive: Announcement;
  /** Desktop WhatsApp tab: the stack sits in its toolbar row, one notice at a
   *  time, so it never changes WhatsApp's size. */
  docked: boolean;
};

/** Notices fully shown at once; older ones collapse into the deck. */
export const MAX_VISIBLE_TOASTS = 1;
/** The least a notice still has on screen once a hold ends, so one that was
 *  nearly over does not vanish the moment the pointer leaves it. */
const MIN_AFTER_HOLD_MS = 2000;
/** Notices kept at all; the least important oldest one leaves first. */
const MAX_STORED = 8;
/** Safety net: a closing notice is removed even if no exit animation reports in. */
const CLOSE_FALLBACK_MS = 600;

const DEFAULT_DURATION: Record<ToastKind, number> = {
  success: 4000,
  info: 4000,
  update: 4000,
  warning: 6000,
  error: 8000,
  loading: Infinity,
};
/** Lower groups leave first when the store is full. Errors are kept longest. */
const KEEP_PRIORITY: Record<ToastKind, number> = {
  success: 0,
  info: 0,
  update: 0,
  warning: 1,
  loading: 1,
  error: 2,
};

let state: ToastState = {
  items: [],
  paused: false,
  polite: { seq: 0, text: "" },
  assertive: { seq: 0, text: "" },
  docked: false,
};
let nextId = 0;
let accountGeneration = 0;
const listeners = new Set<() => void>();
const pauseReasons = new Set<PauseReason>();
// Each running countdown remembers when it ends; paused ones keep what is left.
const running = new Map<
  ToastId,
  { handle: ReturnType<typeof setTimeout>; endsAt: number }
>();
const remaining = new Map<ToastId, number>();
const closeTimers = new Map<ToastId, ReturnType<typeof setTimeout>>();

const emit = () => listeners.forEach((listener) => listener());
function commit(patch: Partial<ToastState>) {
  state = { ...state, ...patch };
  emit();
}

function isLive(notice: ToastNotice) {
  return !notice.closing;
}

/** Losing one of these unseen costs the person something: a problem to fix or
 *  an offer such as Undo. */
function needsAttention(notice: ToastNotice) {
  return (
    notice.kind === "error" ||
    notice.kind === "warning" ||
    notice.action !== undefined ||
    notice.secondaryAction !== undefined
  );
}

/** Plain news counts down wherever it is, so a burst clears together. A
 *  notice that needs attention waits in the deck until it is in front. */
function shouldRun(notice: ToastNotice, rank: number) {
  return (
    isLive(notice) &&
    (rank < MAX_VISIBLE_TOASTS || !needsAttention(notice)) &&
    Number.isFinite(notice.duration) &&
    pauseReasons.size === 0
  );
}

function stopTimer(id: ToastId) {
  const timer = running.get(id);
  if (!timer) return;
  clearTimeout(timer.handle);
  remaining.set(id, Math.max(0, timer.endsAt - Date.now()));
  running.delete(id);
}

function forgetTimer(id: ToastId) {
  const timer = running.get(id);
  if (timer) clearTimeout(timer.handle);
  running.delete(id);
  remaining.delete(id);
}

/** Start or stop each countdown to match the current order and pause state. */
function syncTimers() {
  let rank = 0;
  for (let index = state.items.length - 1; index >= 0; index -= 1) {
    const notice = state.items[index];
    if (!isLive(notice)) continue;
    const run = shouldRun(notice, rank);
    rank += 1;
    if (!run) {
      stopTimer(notice.id);
      continue;
    }
    if (running.has(notice.id)) continue;
    const held = remaining.get(notice.id);
    const left =
      held === undefined
        ? notice.duration
        : Math.min(notice.duration, Math.max(held, MIN_AFTER_HOLD_MS));
    const id = notice.id;
    running.set(id, {
      endsAt: Date.now() + left,
      handle: setTimeout(() => {
        running.delete(id);
        remaining.delete(id);
        dismiss(id);
      }, left),
    });
  }
}

function setPaused(reason: PauseReason, on: boolean) {
  const had = pauseReasons.size > 0;
  if (on) pauseReasons.add(reason);
  else pauseReasons.delete(reason);
  const paused = pauseReasons.size > 0;
  if (paused === had) return;
  syncTimers();
  commit({ paused });
}

/** Docks the stack into the Desktop WhatsApp toolbar row, or returns it to
 *  its usual place. */
export function setToastsDocked(docked: boolean) {
  if (state.docked === docked) return;
  commit({ docked });
}

/** Hovering, focusing or touching the stack holds every countdown. */
export function setToastPaused(reason: ToastPauseReason, on: boolean) {
  setPaused(reason, on);
}

if (typeof document !== "undefined") {
  // A hidden window would otherwise run its notices out unseen.
  if (document.hidden) pauseReasons.add("hidden");
  state = { ...state, paused: pauseReasons.size > 0 };
  document.addEventListener("visibilitychange", () =>
    setPaused("hidden", document.hidden),
  );
}

function remove(id: ToastId) {
  forgetTimer(id);
  clearTimeout(closeTimers.get(id));
  closeTimers.delete(id);
  if (!state.items.some((notice) => notice.id === id)) return;
  commit({ items: state.items.filter((notice) => notice.id !== id) });
  syncTimers();
}

/** Called by the stack when a leaving notice finishes its exit animation. */
export function finishToastExit(id: ToastId) {
  const notice = state.items.find((item) => item.id === id);
  if (notice?.closing) remove(id);
}

function close(ids: readonly ToastId[]) {
  const live = state.items.filter(
    (notice) => ids.includes(notice.id) && isLive(notice),
  );
  if (live.length === 0) return;
  live.forEach((notice) => {
    forgetTimer(notice.id);
    closeTimers.set(
      notice.id,
      setTimeout(() => remove(notice.id), CLOSE_FALLBACK_MS),
    );
  });
  const leaving = new Set(live.map((notice) => notice.id));
  commit({
    items: state.items.map((notice) =>
      leaving.has(notice.id) ? { ...notice, closing: true } : notice,
    ),
  });
  syncTimers();
}

function dismiss(id?: ToastId) {
  close(id === undefined ? state.items.map((notice) => notice.id) : [id]);
}

/** Dismisses the newest notice and returns whether anything was left to close. */
export function dismissNewestToast(): boolean {
  const newest = [...state.items].reverse().find(isLive);
  if (!newest) return false;
  close([newest.id]);
  return true;
}

function clearAll() {
  accountGeneration += 1;
  running.forEach((timer) => clearTimeout(timer.handle));
  closeTimers.forEach((handle) => clearTimeout(handle));
  running.clear();
  remaining.clear();
  closeTimers.clear();
  commit({
    items: [],
    polite: { ...state.polite, text: "" },
    assertive: { ...state.assertive, text: "" },
  });
}

function announce(notice: ToastNotice) {
  const urgent = notice.kind === "error" || notice.kind === "warning";
  const key = urgent ? "assertive" : "polite";
  const label =
    notice.kind === "update"
      ? "Updated"
      : notice.kind[0].toUpperCase() + notice.kind.slice(1);
  const text = `${label}: ${[notice.title, notice.description].filter(Boolean).join(". ")}`;
  return { [key]: { seq: state[key].seq + 1, text } } as Pick<
    ToastState,
    typeof key
  >;
}

/** Keep room: drop the least important, oldest notice once the store is full. */
function evictOverflow(items: ToastNotice[]) {
  const live = items.filter(isLive);
  if (live.length <= MAX_STORED) return items;
  const victim = [...live].sort(
    (a, b) =>
      KEEP_PRIORITY[a.kind] - KEEP_PRIORITY[b.kind] ||
      items.indexOf(a) - items.indexOf(b),
  )[0];
  forgetTimer(victim.id);
  closeTimers.set(
    victim.id,
    setTimeout(() => remove(victim.id), CLOSE_FALLBACK_MS),
  );
  return items.map((notice) =>
    notice === victim ? { ...notice, closing: true } : notice,
  );
}

function triggerToastHaptic(kind: ToastKind) {
  if (kind === "success") hapticSuccess();
  else if (kind === "error") hapticError();
  else if (kind === "warning") hapticWarning();
}

/** Swaps a notice for its new version: in place when it is in front, brought to
 *  the front when it was folded into the deck. */
function replaceInView(old: ToastNotice, next: ToastNotice) {
  const rank = state.items.filter(isLive).reverse().indexOf(old);
  return rank < MAX_VISIBLE_TOASTS
    ? state.items.map((notice) => (notice === old ? next : notice))
    : [...state.items.filter((notice) => notice !== old), next];
}

function add(kind: ToastKind, message: string, options: ToastOptions = {}) {
  const { id: requestedId, duration, description, ...actions } = options;
  const { title, ...detail } = noticeWords(message, description);
  const content = { ...actions, ...detail };
  const total = duration ?? DEFAULT_DURATION[kind];
  const fullDuration = total > 0 ? total : Infinity;
  const base = { ...content, kind, title, duration: fullDuration };

  // Same id: change that notice where it is. One folded into the deck comes
  // forward when its kind changes, so a finished save is not missed.
  const existing =
    requestedId === undefined
      ? undefined
      : state.items.find(
          (notice) => notice.id === requestedId && isLive(notice),
        );
  if (existing && requestedId !== undefined) {
    forgetTimer(requestedId);
    const next: ToastNotice = {
      ...base,
      id: requestedId,
      count: 1,
      closing: false,
    };
    commit({
      items:
        existing.kind !== kind
          ? replaceInView(existing, next)
          : state.items.map((notice) => (notice === existing ? next : notice)),
      // A new look at the same words stays silent; a new message is announced.
      ...(existing.kind !== kind || existing.title !== title
        ? announce(next)
        : {}),
    });
    if (existing.kind !== kind) triggerToastHaptic(kind);
    syncTimers();
    return requestedId;
  }

  // Identical message already showing: count it, restart its timer, bring it
  // to the front, and say nothing new to screen readers.
  const twin =
    requestedId === undefined && kind !== "loading"
      ? state.items.find(
          (notice) =>
            isLive(notice) &&
            notice.kind === kind &&
            notice.title === title &&
            notice.description === detail.description,
        )
      : undefined;
  if (twin) {
    forgetTimer(twin.id);
    const next: ToastNotice = {
      ...twin,
      ...base,
      id: twin.id,
      count: twin.count + 1,
      closing: false,
    };
    // One that was folded into the deck comes forward so the repeat is seen;
    // one already showing stays put, so nothing else has to move.
    commit({ items: replaceInView(twin, next) });
    syncTimers();
    return twin.id;
  }

  const id = requestedId ?? ++nextId;
  // A closing notice with the same id is replaced, not revived.
  if (state.items.some((notice) => notice.id === id)) remove(id);
  const notice: ToastNotice = { ...base, id, count: 1, closing: false };
  commit({
    items: evictOverflow([...state.items, notice]),
    ...announce(notice),
  });
  triggerToastHaptic(kind);
  syncTimers();
  return id;
}

type ToastMessage = string | { title: string; description?: string };
type PromiseMessages<T> = {
  loading: ToastMessage;
  success: ToastMessage | ((value: T) => ToastMessage);
  error: ToastMessage | ((reason: unknown) => ToastMessage);
};

function resolveMessage(message: ToastMessage): [string, ToastOptions] {
  return typeof message === "string"
    ? [message, {}]
    : [message.title, { description: message.description }];
}

function promise<T>(
  work: Promise<T>,
  messages: PromiseMessages<T>,
  options: Omit<ToastOptions, "id" | "description"> = {},
): Promise<T> {
  const generation = accountGeneration;
  const id = ++nextId;
  const [title, extra] = resolveMessage(messages.loading);
  add("loading", title, { ...options, ...extra, id });
  work.then(
    (value) => {
      if (generation !== accountGeneration) return;
      const message =
        typeof messages.success === "function"
          ? messages.success(value)
          : messages.success;
      const [text, content] = resolveMessage(message);
      add("success", text, { ...options, ...content, id });
    },
    (reason: unknown) => {
      if (generation !== accountGeneration) return;
      const message =
        typeof messages.error === "function"
          ? messages.error(reason)
          : messages.error;
      const [text, content] = resolveMessage(message);
      add("error", text, { ...options, ...content, id });
    },
  );
  return work;
}

export const toast = {
  success: (title: string, options?: ToastOptions) =>
    add("success", title, options),
  error: (title: string, options?: ToastOptions) =>
    add("error", title, options),
  warning: (title: string, options?: ToastOptions) =>
    add("warning", title, options),
  info: (title: string, options?: ToastOptions) => add("info", title, options),
  /** A saved record changed: edited details, a restored version. */
  update: (title: string, options?: ToastOptions) =>
    add("update", title, options),
  /** A spinner that stays until the same id is updated to its result. */
  loading: (title: string, options?: ToastOptions) =>
    add("loading", title, options),
  promise,
  dismiss,
};

// A new account must never see the last account's notices.
registerDataCache(clearAll);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => state;
export function useToastState() {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
