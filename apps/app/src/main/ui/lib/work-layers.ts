/**
 * Layer stacks for business registers whose substantial tasks open as
 * dedicated work pages instead of dialogs (job work, worker arrivals,
 * masters). Each stack lives in the `task` search parameter of its route,
 * oldest layer first; the top layer is the page the user sees.
 *
 * The URL is the single source of truth. Browser/Android Back and Forward
 * walk the open layers naturally; opening a layer pushes a history entry and
 * closing replaces the top one, so a closed layer never traps Back.
 */

import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import { registerDataCache } from "@kataria-syntex/app-core/data-caches";
import { hasOpenWorkDialog } from "@/ui/lib/overlay-registry";
import { nearestScrollContainer } from "@/ui/components/work-page";
import { reestablishSaveTrap } from "@/ui/lib/save-guard";
import { WORK_LAYER_PARAM } from "@/ui/lib/work-layer-param";
import { wideLayoutNow } from "@/ui/hooks/use-form-factor";

export { WORK_LAYER_PARAM };

/**
 * A floating overlay that mirrors its open state in the URL uses this
 * parameter instead of `WORK_LAYER_PARAM`. It is not a page layer, so opening
 * or closing one never counts as a page transition, and closing one never
 * truncates an open work layer underneath.
 */
export const OVERLAY_SHEET_PARAM = "sheet";

/** A layer stack beyond this is malformed; the extras are dropped. */
const MAX_LAYERS = 3;

const ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

/** Record ids are opaque; only the shared safe pattern crosses the URL. */
export function isWorkLayerId(value: string): boolean {
  return ID_PATTERN.test(value);
}

export function createWorkLayers<Layer>(
  decode: (part: string) => Layer | null,
  encode: (layer: Layer) => string,
) {
  function parse(param: string | null): Layer[] {
    if (!param) return [];
    const layers: Layer[] = [];
    for (const raw of param.split(",")) {
      if (layers.length >= MAX_LAYERS) break;
      const layer = decode(raw.trim());
      if (layer) layers.push(layer);
    }
    return layers;
  }

  /** Applies a stack change to an existing params object. */
  function withLayers(
    params: URLSearchParams,
    layers: readonly Layer[],
  ): URLSearchParams {
    const next = new URLSearchParams(params);
    if (layers.length === 0) next.delete(WORK_LAYER_PARAM);
    else next.set(WORK_LAYER_PARAM, layers.map(encode).join(","));
    return next;
  }

  return { parse, withLayers };
}

/**
 * One floating sheet in the URL, for an overlay that deep-links and dismisses
 * with Back without opening a page. `withSheet` edits only
 * `OVERLAY_SHEET_PARAM`, so the work layers and every other parameter survive
 * a sheet opening or closing.
 */
export function createOverlaySheet<Sheet>(
  decode: (part: string) => Sheet | null,
  encode: (sheet: Sheet) => string,
) {
  function parse(param: string | null): Sheet | null {
    if (!param) return null;
    return decode(param.trim());
  }

  /** Applies a sheet change to an existing params object. */
  function withSheet(
    params: URLSearchParams,
    sheet: Sheet | null,
  ): URLSearchParams {
    const next = new URLSearchParams(params);
    if (sheet === null) next.delete(OVERLAY_SHEET_PARAM);
    else next.set(OVERLAY_SHEET_PARAM, encode(sheet));
    return next;
  }

  return { parse, withSheet };
}

/**
 * One scroll offset per work layer, keyed by the layer's own href.
 *
 * The phone column and a wide work tab pane are two different scroll boxes,
 * so a window crossing 768 pixels renders a fresh, empty one and the same page
 * would jump back to its top. This store outlives both boxes: it keeps the
 * offset the layer was last scrolled to, and the handoff below reapplies it to
 * whichever box the new presentation paints. Module scope is deliberate, since
 * the page itself remounts into the other box.
 */
const layerScrollOffsets = new Map<string, number>();

/** Frames the handoff keeps reapplying an offset while the new box grows. */
const SCROLL_HANDOFF_FRAMES = 40;

/** Offsets kept at most: a layer visited long ago is evicted first. */
const MAX_LAYER_SCROLL_OFFSETS = 64;

/** Records where a layer was last scrolled to, for the handoff below. */
export function rememberWorkLayerScroll(key: string, top: number) {
  // Delete first so a re-remembered layer becomes the newest entry: a Map
  // keeps insertion order, and the eviction below drops the oldest key.
  layerScrollOffsets.delete(key);
  layerScrollOffsets.set(key, top);
  while (layerScrollOffsets.size > MAX_LAYER_SCROLL_OFFSETS) {
    const oldest = layerScrollOffsets.keys().next().value;
    if (oldest === undefined) break;
    layerScrollOffsets.delete(oldest);
  }
}

/** The offset kept for a layer, or null when that layer has none. */
export function workLayerScrollOffset(key: string): number | null {
  return layerScrollOffsets.get(key) ?? null;
}

/**
 * Forgets every stored offset. An offset belongs to the session that scrolled
 * it, so a sign-out, a fresh sign-in and an account change wipe it with the
 * page caches, and the shell calls it again for a company switch.
 */
export function clearWorkLayerScrollOffsets() {
  layerScrollOffsets.clear();
}

// The map is one of the page caches: `invalidateDataCaches()` runs on logout,
// on a 401 and on any account change, so no offset can outlive the account
// that scrolled it.
registerDataCache(clearWorkLayerScrollOffsets);

/**
 * Applies an offset to a scroll box and keeps trying for a few frames: a pane
 * that mounts with a skeleton has no room for the offset yet, and the content
 * arrives after the first paint. A pointer, wheel or key cancels the attempts,
 * so the handoff never fights the person scrolling. Returns its own cancel.
 *
 * A restore belongs to the layer that asked for it: the box it writes is the
 * one box the shell reuses for every page, so a navigation during the window
 * would otherwise pin the new page at the old offset. `currentKey` is the key
 * the handoff is tracking now, and a different one ends the attempts.
 *
 * Exported for its unit test, which drives it with a fake box.
 */
export function restoreLayerScroll(
  element: HTMLElement,
  target: number,
  currentKey: () => string,
  callbacks?: {
    onPosition: (top: number) => void;
    onInteraction: () => void;
    onSettled?: () => void;
  },
) {
  const startedFor = currentKey();
  let frame = 0;
  let attempts = 0;
  const interactionTypes = ["pointerdown", "wheel", "touchstart", "keydown"];
  const stop = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    for (const type of interactionTypes)
      element.removeEventListener(type, interact, true);
    callbacks?.onSettled?.();
  };
  const interact = () => {
    callbacks?.onInteraction();
    stop();
  };
  const step = () => {
    frame = 0;
    if (!element.isConnected || currentKey() !== startedFor) {
      stop();
      return;
    }
    const max = element.scrollHeight - element.clientHeight;
    const wanted = Math.min(target, Math.max(0, max));
    // Mark the programmatic position before writing it. The resulting scroll
    // event can arrive after the restore has already stopped, so a time-based
    // restoring flag would still let a clamped offset erase the original.
    callbacks?.onPosition(wanted);
    if (element.scrollTop !== wanted) element.scrollTop = wanted;
    attempts += 1;
    if (wanted >= target || attempts >= SCROLL_HANDOFF_FRAMES) {
      stop();
      return;
    }
    frame = requestAnimationFrame(step);
  };
  for (const type of interactionTypes)
    element.addEventListener(type, interact, true);
  step();
  return stop;
}

/**
 * Carries the open layer's scroll offset across a presentation swap.
 *
 * `presentation` names the layout that paints the scroll box and `layerKey`
 * the layer inside it (its href, so an open task keeps its own offset). While
 * the box stays the same this only records where it has scrolled to; when the
 * layout swaps it for the other presentation's box, the recorded offset is
 * reapplied there, clamped to that box's own maximum.
 */
export function useWorkLayerScrollHandoff(
  presentation: string,
  layerKey: string,
  resolveScroller: () => HTMLElement | null,
) {
  const resolver = useRef(resolveScroller);
  resolver.current = resolveScroller;
  const keyRef = useRef(layerKey);
  keyRef.current = layerKey;
  const presentationRef = useRef(presentation);
  presentationRef.current = presentation;
  const geometryNow = () =>
    `${presentationRef.current}:${wideLayoutNow() ? "wide" : "phone"}`;
  /** Re-runs the same handoff when a held page does not commit on resize. */
  const handoff = useRef<() => void>(() => {});
  /** The box whose scroll is being recorded, with its listener and restore. */
  const listening = useRef<{
    element: HTMLElement;
    record: () => void;
    cancel: () => void;
    restoredTop: number | null;
    restoring: boolean;
  } | null>(null);
  /**
   * The shell presentation plus the width CSS actually paints. A held work
   * page deliberately keeps its React presentation across 768px, but its CSS
   * geometry still changes immediately and needs the same scroll handoff.
   * This survives a commit where no box is painted yet, so a wide pane that
   * mounts one render later still knows the phone column just handed over.
   */
  const applied = useRef("");
  // No dependency list: the wide work tab pane is painted by a child that can
  // mount a render after the presentation flips, so the handoff looks again on
  // every commit and leaves after one query while the box stays the same.
  useLayoutEffect(() => {
    handoff.current = () => {
      const element = resolver.current();
      const last = listening.current;
      if (last?.element !== element) {
        if (last) {
          last.element.removeEventListener("scroll", last.record);
          last.cancel();
          listening.current = null;
        }
        if (!element) return;
        const record = () => {
          // The swap empties the outgoing box in the same commit and clamps its
          // offset to zero, and that scroll event would overwrite the offset
          // being handed over. A box with nothing to scroll has no offset worth
          // keeping, so its events are ignored.
          if (!element.isConnected) return;
          if (element.scrollHeight <= element.clientHeight + 1) return;
          // A resize can clamp and dispatch before either the native resize
          // listener or a React commit begins the restore. That event belongs to
          // the old geometry too, so it must not replace the user's last offset.
          if (applied.current !== "" && applied.current !== geometryNow())
            return;
          const current = listening.current;
          // While the restore is still growing or clamping the new box, all of
          // its native events belong to that operation, including intermediate
          // offsets as layout settles. None is a new user-chosen offset.
          if (current?.element === element && current.restoring) return;
          // A restore that has to clamp still remembers the original target.
          // Its programmatic scroll event is not the person choosing the shorter
          // layout's maximum. The marker remains after the restore loop ends,
          // because native scroll events are asynchronous, and a real gesture
          // clears it before any subsequent native offset is recorded.
          if (
            current?.element === element &&
            current.restoredTop === element.scrollTop
          )
            return;
          if (current?.element === element) current.restoredTop = null;
          rememberWorkLayerScroll(keyRef.current, element.scrollTop);
        };
        element.addEventListener("scroll", record, { passive: true });
        listening.current = {
          element,
          record,
          cancel: () => {},
          restoredTop: null,
          restoring: false,
        };
      }
      const current = listening.current;
      if (!current) return;
      const geometry = geometryNow();
      const swapped = applied.current !== "" && applied.current !== geometry;
      applied.current = geometry;
      if (!swapped) return;
      const remembered = workLayerScrollOffset(keyRef.current) ?? 0;
      // A box that has never held this layer keeps its native resting offset, so
      // a first visit is untouched; only a swap hands an offset across.
      if (remembered > 0) {
        current.cancel();
        current.restoring = true;
        current.cancel = restoreLayerScroll(
          element,
          remembered,
          () => keyRef.current,
          {
            onPosition: (top) => {
              if (listening.current?.element === element) {
                listening.current.restoredTop = top;
              }
            },
            onInteraction: () => {
              if (listening.current?.element === element) {
                listening.current.restoredTop = null;
                listening.current.restoring = false;
              }
            },
            onSettled: () => {
              if (listening.current?.element === element) {
                listening.current.restoring = false;
              }
            },
          },
        );
      }
    };
    handoff.current();
  });
  useLayoutEffect(() => {
    const resize = () => handoff.current();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  // A listener must never outlive the shell that attached it.
  useLayoutEffect(
    () => () => {
      const last = listening.current;
      if (!last) return;
      last.element.removeEventListener("scroll", last.record);
      last.cancel();
      listening.current = null;
    },
    [],
  );
}

/**
 * The shell keeps one scroll container per presentation, so the register's
 * position is saved on the way in and restored on the way out, and the
 * page that becomes visible reclaims focus. Layers render in a fixed order,
 * so depth is the only coordinate needed.
 */
function useLayerScrollMemory(
  rootRef: RefObject<HTMLDivElement | null>,
  depth: number,
) {
  const scrollMemory = useRef<number[]>([]);
  const previousDepth = useRef(0);
  const depthRef = useRef(depth);
  depthRef.current = depth;
  const liveRef = useRef(false);
  const restoreRef = useRef<{
    cancel: () => void;
    active: boolean;
    restoredTop: number | null;
  }>({
    cancel: () => {},
    active: false,
    restoredTop: null,
  });
  useLayoutEffect(
    () => () => {
      restoreRef.current.cancel();
      restoreRef.current.cancel = () => {};
      restoreRef.current.active = false;
      restoreRef.current.restoredTop = null;
    },
    [],
  );
  useLayoutEffect(() => {
    const previous = previousDepth.current;
    previousDepth.current = depth;
    if (depth === previous) return;
    restoreRef.current.cancel();
    restoreRef.current.cancel = () => {};
    restoreRef.current.active = false;
    restoreRef.current.restoredTop = null;
    const container = nearestScrollContainer(rootRef.current);
    if (depth > previous) {
      for (let slot = previous; slot < depth; slot += 1) {
        scrollMemory.current[slot] ??= container?.scrollTop ?? 0;
      }
      if (container) container.scrollTop = 0;
      return;
    }
    const restore = scrollMemory.current[depth] ?? 0;
    scrollMemory.current.length = depth + 1;
    if (!container) return;
    if (restore <= 0) {
      container.scrollTop = 0;
      return;
    }
    // Retry for a few frames when returning to a register: the shell's bottom
    // clearance attributes follow `deferredHref` and host observers, so the
    // first synchronous write can temporarily clamp to a shorter padding.
    restoreRef.current.active = true;
    restoreRef.current.cancel = restoreLayerScroll(
      container,
      restore,
      () => String(depthRef.current),
      {
        onPosition: (top) => {
          restoreRef.current.restoredTop = top;
        },
        onInteraction: () => {
          restoreRef.current.restoredTop = null;
          restoreRef.current.active = false;
        },
        onSettled: () => {
          restoreRef.current.active = false;
        },
      },
    );
  }, [rootRef, depth]);

  useLayoutEffect(() => {
    const container = nearestScrollContainer(rootRef.current);
    if (!container) return;
    let active = true;
    liveRef.current = true;
    // Resolve the visible layer node once per depth so scroll frames never
    // walk the DOM or force layout with getClientRects().
    let visiblePage: HTMLElement | null =
      depth === 0
        ? rootRef.current
        : (container.querySelector<HTMLElement>(
            `[data-work-layer="${depth - 1}"]:not([hidden])`,
          ) ??
          container.querySelector<HTMLElement>(
            `[data-work-layer="${depth - 1}"]`,
          ));
    const resolveVisiblePage = () => {
      if (visiblePage?.isConnected) return visiblePage;
      visiblePage =
        depth === 0
          ? rootRef.current
          : (container.querySelector<HTMLElement>(
              `[data-work-layer="${depth - 1}"]:not([hidden])`,
            ) ??
            container.querySelector<HTMLElement>(
              `[data-work-layer="${depth - 1}"]`,
            ));
      return visiblePage;
    };
    const retainedHost = container.closest<HTMLElement>(
      ".settings-retained-workspace",
    );
    const isSurfaceLive = () => {
      if (
        !active ||
        !liveRef.current ||
        container.hidden ||
        container.hasAttribute("inert") ||
        retainedHost?.hidden ||
        retainedHost?.hasAttribute("inert")
      ) {
        return false;
      }
      const page = resolveVisiblePage();
      return Boolean(page && !page.hidden);
    };
    const rememberOnScroll = () => {
      if (!isSurfaceLive() || restoreRef.current.active) return;
      if (restoreRef.current.restoredTop === container.scrollTop) return;
      restoreRef.current.restoredTop = null;
      scrollMemory.current[depth] = container.scrollTop;
    };
    const rememberOnPopstate = () => {
      if (
        !isSurfaceLive() ||
        restoreRef.current.active ||
        container.closest("[hidden]") !== null
      ) {
        return;
      }
      scrollMemory.current[depth] = container.scrollTop;
    };
    // Capture before a task hides the register: a shorter page can clamp
    // native scrollTop to zero before the next layout effect runs.
    if (
      isSurfaceLive() &&
      !restoreRef.current.active &&
      container.closest("[hidden]") === null &&
      (visiblePage?.getClientRects().length ?? 0) > 0
    ) {
      scrollMemory.current[depth] = container.scrollTop;
    }
    container.addEventListener("scroll", rememberOnScroll, { passive: true });
    container.addEventListener("pointerdown", rememberOnScroll, true);
    container.addEventListener("keydown", rememberOnScroll, true);
    window.addEventListener("popstate", rememberOnPopstate);
    return () => {
      active = false;
      liveRef.current = false;
      container.removeEventListener("scroll", rememberOnScroll);
      container.removeEventListener("pointerdown", rememberOnScroll, true);
      container.removeEventListener("keydown", rememberOnScroll, true);
      window.removeEventListener("popstate", rememberOnPopstate);
    };
  }, [rootRef, depth]);
}

export function useWorkLayerMemory(
  rootRef: RefObject<HTMLDivElement | null>,
  depth: number,
  suppressFocus?: () => boolean,
) {
  useLayerScrollMemory(rootRef, depth);

  // Focus the page that is now on top (a register or the parent task page),
  // unless a confirmation dialog owns focus or row-focus recovery is pending.
  const focusDepth = useRef(0);
  useLayoutEffect(() => {
    const previous = focusDepth.current;
    focusDepth.current = depth;
    if (depth >= previous) return;
    if (hasOpenWorkDialog() || suppressFocus?.()) return;
    const container = nearestScrollContainer(rootRef.current);
    const target =
      Array.from(
        container?.querySelectorAll<HTMLElement>(
          "[data-work-page] .page-title",
        ) ?? [],
      ).find((element) => element.getClientRects().length > 0) ??
      container?.querySelector<HTMLElement>(".page-title");
    target?.focus({ preventScroll: true });
  }, [rootRef, depth, suppressFocus]);
}

/**
 * Pushes a layer, or replaces the whole stack (used after a save lands, so
 * Back never re-enters the submitted form). Closing a nested layer returns
 * to its immediate parent; the parent's draft and scroll position are
 * retained because it stays mounted, hidden.
 */
export function useWorkLayers<Layer>(
  stack: ReturnType<typeof createWorkLayers<Layer>>,
  setParams: (
    next: URLSearchParams | ((current: URLSearchParams) => URLSearchParams),
    options?: { replace?: boolean },
  ) => void,
) {
  const appendLayer = useCallback(
    (layer: Layer) => {
      setParams(
        (current) =>
          stack.withLayers(current, [
            ...stack.parse(current.get(WORK_LAYER_PARAM)),
            layer,
          ]),
        { replace: false },
      );
      reestablishSaveTrap();
    },
    [setParams, stack],
  );
  const closeLayers = useCallback(
    (index: number) => {
      setParams(
        (current) =>
          stack.withLayers(
            current,
            stack.parse(current.get(WORK_LAYER_PARAM)).slice(0, index),
          ),
        { replace: true },
      );
      reestablishSaveTrap();
    },
    [setParams, stack],
  );
  /** Replaces the stack with `next`; Back never returns to the closed pages. */
  const replaceLayers = useCallback(
    (next: readonly Layer[]) => {
      setParams((current) => stack.withLayers(current, next), {
        replace: true,
      });
      reestablishSaveTrap();
    },
    [setParams, stack],
  );
  return { appendLayer, closeLayers, replaceLayers };
}
