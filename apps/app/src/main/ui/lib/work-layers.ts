/**
 * Layer stacks for business registers whose substantial tasks open as
 * dedicated work pages instead of dialogs (job work, worker arrivals,
 * masters). Each stack lives in the `task` search parameter of its route,
 * oldest layer first; the top layer is the page the user sees.
 *
 * The URL is the single source of truth, same model as
 * `work-task-stack.ts`, which stays raw-material specific. Browser/Android
 * Back and Forward walk the open layers naturally; opening a layer pushes a
 * history entry and closing replaces the top one, so a closed layer never
 * traps Back.
 */

import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import { hasOpenWorkDialog } from "@/ui/components/work-tabs";
import { nearestScrollContainer } from "@/ui/components/work-page";
import { reestablishSaveTrap } from "@/ui/lib/save-guard";

export const WORK_LAYER_PARAM = "task";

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
 * The shell keeps one scroll container per presentation, so the register's
 * position is saved on the way in and restored on the way out, and the
 * page that becomes visible reclaims focus. Layers render in a fixed order,
 * so depth is the only coordinate needed.
 */
export function useLayerScrollMemory(
  rootRef: RefObject<HTMLDivElement | null>,
  depth: number,
) {
  const scrollMemory = useRef<number[]>([]);
  const previousDepth = useRef(0);
  const liveRef = useRef(false);
  useLayoutEffect(() => {
    const previous = previousDepth.current;
    previousDepth.current = depth;
    if (depth === previous) return;
    const container = nearestScrollContainer(rootRef.current);
    if (depth > previous) {
      for (let slot = previous; slot < depth; slot += 1) {
        scrollMemory.current[slot] ??= container?.scrollTop ?? 0;
      }
      if (container) container.scrollTop = 0;
      return;
    }
    const restore = scrollMemory.current[depth] ?? 0;
    if (container) container.scrollTop = restore;
    scrollMemory.current.length = depth + 1;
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
      if (!isSurfaceLive()) return;
      scrollMemory.current[depth] = container.scrollTop;
    };
    const rememberOnPopstate = () => {
      if (!isSurfaceLive() || container.closest("[hidden]") !== null) return;
      scrollMemory.current[depth] = container.scrollTop;
    };
    // Capture before a task hides the register: a shorter page can clamp
    // native scrollTop to zero before the next layout effect runs.
    if (
      isSurfaceLive() &&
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

  // Focus the page that is now on top — a register or the parent task page —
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

/**
 * Opens a floating sheet as a history entry, so Back closes it, and closes it
 * by replacing that entry, so Back never reopens it. Only the sheet parameter
 * changes: the page the sheet floats over keeps its layers and its scroll,
 * and no page transition runs behind the sheet.
 */
export function useOverlaySheet<Sheet>(
  sheetStack: ReturnType<typeof createOverlaySheet<Sheet>>,
  setParams: (
    next: URLSearchParams | ((current: URLSearchParams) => URLSearchParams),
    options?: { replace?: boolean },
  ) => void,
) {
  const openSheet = useCallback(
    (sheet: Sheet) => {
      setParams((current) => sheetStack.withSheet(current, sheet), {
        replace: false,
      });
      reestablishSaveTrap();
    },
    [setParams, sheetStack],
  );
  const closeSheet = useCallback(() => {
    setParams((current) => sheetStack.withSheet(current, null), {
      replace: true,
    });
    reestablishSaveTrap();
  }, [setParams, sheetStack]);
  return { openSheet, closeSheet };
}
