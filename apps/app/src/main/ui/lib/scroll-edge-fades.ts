/**
 * States whether a decorated scroll container has anything left to scroll, so
 * the shared `.scroll-edge-fade-x` and `.scroll-edge-fade-y` masks can stand
 * down.
 *
 * The fade itself is CSS: a scroll-driven mask that feathers only the edges
 * that still hold content. This companion covers the one state that timeline
 * cannot report. When a container that had overflow shrinks or reflows until
 * it fits, the scroll timeline goes inactive, and Chromium keeps the last
 * frame of a finished scroll animation, so a start band would stay painted on
 * content that now fits. It also leaves a mask layer on a row that never
 * scrolled in the first place. A fitted container gets `data-scroll-fade`
 * `none`, the mask and its animations are dropped, and the timeline starts
 * fresh from the real offset the next time the content outgrows the box. The
 * same pass measures a native scrollbar's footprint, because a mask paints
 * the scrollbar too: the strip it occupies stays opaque so the thumb a reader
 * reaches for never feathers.
 *
 * The component that owns a container hands it over through `useScrollEdgeFade`
 * and its own ref, on mount and on unmount. A document-wide discovery pass was
 * the wrong shape for this: it scanned the body subtree on every class change
 * and every row that mounted, which is exactly the sweep `AGENTS.md` keeps off
 * the scroll path. One registry and two observers now serve the whole app:
 * a `ResizeObserver` on each container and on the two children at its outer
 * edges, and one `MutationObserver` watching only that container's direct
 * child list. Neither observes a row of a virtual window, because sliding that
 * window changes neither the box nor the row count it reads.
 *
 * Nothing here listens for a scroll. The changes that need a re-statement
 * arrive as an observed box, a mounted child, the fonts settling, or a commit
 * of the component that owns the container (a label nested a level down). All
 * of them queue the container for one shared `createLayoutFrame` pass, which
 * reads every dirty container first and writes only afterwards, so a pass
 * never forces a second layout and an idle page reads no geometry at all.
 */

import {
  useCallback,
  useLayoutEffect,
  useRef,
  type RefCallback,
  type RefObject,
} from "react";
import { createLayoutFrame } from "./layout-frame";

const AXIS_X = "scroll-edge-fade-x";
const AXIS_Y = "scroll-edge-fade-y";
const ATTRIBUTE = "data-scroll-fade";
const NONE = "none";
const STRIP_INLINE = "--scroll-fade-scrollbar-inline";
const STRIP_BLOCK = "--scroll-fade-scrollbar-block";

type Axis = "x" | "y";

/** What the last pass stated on one container. */
type Stated = {
  /** The axis class the container wore, or null when it wore neither. */
  axis: Axis | null;
  /** True while the fitted marker is on the element. */
  fitted: boolean;
  /** The native scrollbar footprint last written to the mask. */
  inline: number | null;
  block: number | null;
  /** The children at the container's outer edges, whose boxes it watches. */
  edges: readonly [Element | null, Element | null];
};

/** Every measurement one container needs, read before any write. */
type Measured = {
  axis: Axis | null;
  fitted: boolean;
  inline: number;
  block: number;
};

/** Containers the app asked for, keyed by the element its component owns. */
const stated = new Map<HTMLElement, Stated>();
/** Containers whose next shared frame re-states them. */
const dirty = new Set<HTMLElement>();
/** The fade container that owns an observed edge box. */
const owners = new WeakMap<Element, HTMLElement>();
let boxes: ResizeObserver | null = null;
let lists: MutationObserver | null = null;
let frame: ReturnType<typeof createLayoutFrame> | null = null;
let fontsWatched = false;

function axisOf(element: Element): Axis | null {
  if (element.classList.contains(AXIS_X)) return "x";
  if (element.classList.contains(AXIS_Y)) return "y";
  return null;
}

/**
 * Reads one container without writing: its overflow on the axis it decorates,
 * and the native scrollbar footprint on both axes. Overlay scrollbars report
 * `0`, so nothing changes where the fade can reach the edge.
 */
function measure(element: HTMLElement, axis: Axis | null): Measured {
  const width = element.scrollWidth - element.clientWidth;
  const height = element.scrollHeight - element.clientHeight;
  return {
    axis,
    fitted: axis === "x" ? width <= 1 : axis === "y" ? height <= 1 : false,
    inline: element.offsetWidth - element.clientWidth,
    block: element.offsetHeight - element.clientHeight,
  };
}

/**
 * Keeps the resize watch on the two children at the container's outer edges.
 * Their boxes track content that changes without mounting a child or resizing
 * the scroller: a font swap or a new text size widens every chip, a nested
 * table grows inside its wrapper, a taller row lands at the end. Two boxes per
 * container, never one per row.
 */
function watchEdges(element: HTMLElement, current: Stated): void {
  const first = element.firstElementChild;
  const last = element.lastElementChild;
  const [watchedFirst, watchedLast] = current.edges;
  if (watchedFirst === first && watchedLast === last) return;
  for (const edge of current.edges) {
    if (!edge || edge === first || edge === last) continue;
    owners.delete(edge);
    boxes?.unobserve(edge);
  }
  current.edges = [first, last];
  for (const edge of [first, last]) {
    if (!edge) continue;
    owners.set(edge, element);
    boxes?.observe(edge);
  }
}

/** States one measured container, writing only what changed. */
function write(element: HTMLElement, current: Stated, next: Measured): void {
  const painted = next.axis !== null && !next.fitted;
  if (painted) {
    if (current.inline !== next.inline) {
      current.inline = next.inline;
      element.style.setProperty(STRIP_INLINE, `${next.inline}px`);
    }
    if (current.block !== next.block) {
      current.block = next.block;
      element.style.setProperty(STRIP_BLOCK, `${next.block}px`);
    }
  } else if (current.inline !== null || current.block !== null) {
    // No mask paints here, so the strip is dead weight on the element.
    current.inline = null;
    current.block = null;
    element.style.removeProperty(STRIP_INLINE);
    element.style.removeProperty(STRIP_BLOCK);
  }
  const fitted = next.axis !== null && next.fitted;
  if (fitted === current.fitted && next.axis === current.axis) return;
  current.fitted = fitted;
  current.axis = next.axis;
  if (fitted) element.setAttribute(ATTRIBUTE, NONE);
  else element.removeAttribute(ATTRIBUTE);
}

/** Re-states every dirty container: all reads first, then every write. */
function syncAll(): void {
  const batch: { element: HTMLElement; current: Stated; next: Measured }[] = [];
  for (const element of dirty) {
    dirty.delete(element);
    const current = stated.get(element);
    if (!current) continue;
    // A popup can be torn down before its cleanup runs, so a departed element
    // is released here rather than observed forever.
    if (!element.isConnected) {
      detach(element);
      continue;
    }
    watchEdges(element, current);
    batch.push({ element, current, next: measure(element, axisOf(element)) });
  }
  for (const { element, current, next } of batch) write(element, current, next);
}

/**
 * Queues one container for the shared pass. Without observer support the pass
 * runs straight away: a fitted container still loses its mask, it just stops
 * following the content.
 */
function mark(element: HTMLElement): void {
  if (!stated.has(element)) return;
  dirty.add(element);
  if (frame) frame.schedule();
  else syncAll();
}

/**
 * A font swap resizes text without mounting a row or resizing the scroller, so
 * the pass runs once more when the fonts settle.
 */
function watchFonts(): void {
  if (fontsWatched || typeof document === "undefined") return;
  fontsWatched = true;
  const fonts = document.fonts as FontFaceSet | undefined;
  if (!fonts) return;
  void fonts.ready
    .then(() => {
      for (const element of stated.keys()) mark(element);
    })
    .catch(() => undefined);
}

/**
 * Creates the two observers and the shared frame on the first container, so a
 * page with no decorated scroller starts none of them.
 */
function observeApp(): boolean {
  if (boxes) return true;
  if (
    typeof ResizeObserver === "undefined" ||
    typeof MutationObserver === "undefined"
  ) {
    return false;
  }
  boxes = new ResizeObserver((entries) => {
    for (const entry of entries) {
      // An edge box reports through the container that watches it.
      const owner = owners.get(entry.target);
      if (owner) mark(owner);
      else if (entry.target instanceof HTMLElement) mark(entry.target);
    }
  });
  lists = new MutationObserver((records) => {
    for (const record of records) {
      const target = record.target;
      if (!(target instanceof HTMLElement)) continue;
      const current = stated.get(target);
      if (!current) continue;
      watchEdges(target, current);
      mark(target);
    }
  });
  frame = createLayoutFrame(syncAll);
  return true;
}

/**
 * `MutationObserver` cannot drop one node, so a release restarts the child-list
 * watch over the containers that are still attached.
 */
function rewatchLists(): void {
  if (!lists) return;
  lists.disconnect();
  for (const element of stated.keys()) {
    lists.observe(element, { childList: true });
  }
}

/** Releases one container and everything this pass wrote onto it. */
function detach(element: HTMLElement): void {
  const current = stated.get(element);
  if (!current) return;
  stated.delete(element);
  dirty.delete(element);
  boxes?.unobserve(element);
  rewatchLists();
  for (const edge of current.edges) {
    if (!edge || owners.get(edge) !== element) continue;
    owners.delete(edge);
    boxes?.unobserve(edge);
  }
  if (current.fitted) element.removeAttribute(ATTRIBUTE);
  if (current.inline !== null || current.block !== null) {
    element.style.removeProperty(STRIP_INLINE);
    element.style.removeProperty(STRIP_BLOCK);
  }
}

/**
 * Attaches one decorated container to the shared pass and returns its release.
 *
 * A component reaches it through `useScrollEdgeFade` or `useScrollEdgeFadeRef`,
 * which own the mount and unmount sides of the pair. Exported so the mount, the
 * re-statement and the cleanup can be checked against a plain element.
 */
export function attachScrollEdgeFade(element: HTMLElement): () => void {
  let current = stated.get(element);
  if (!current) {
    current = {
      axis: null,
      fitted: false,
      inline: null,
      block: null,
      edges: [null, null],
    };
    stated.set(element, current);
  }
  if (observeApp()) {
    boxes?.observe(element);
    lists?.observe(element, { childList: true });
    watchEdges(element, current);
    watchFonts();
  }
  mark(element);
  return () => detach(element);
}

/**
 * Watches one container while the component that owns it is mounted.
 *
 * Every commit of the owning component re-states its container in the next
 * shared frame: a row nested a level down changes no observed box, and a class
 * the component adds or removes (an axis only one form factor wears) is
 * answered without a class observer. A component that swaps the element behind
 * one ref, such as a quick-pick row that replaces a picker, moves the watch to
 * the node it now holds.
 */
function useWatch(ref: RefObject<HTMLElement | null>): void {
  const attached = useRef<HTMLElement | null>(null);
  const release = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === attached.current) {
      if (element) mark(element);
      return;
    }
    release.current?.();
    attached.current = element;
    release.current = element ? attachScrollEdgeFade(element) : null;
  });
  useLayoutEffect(
    () => () => {
      release.current?.();
      release.current = null;
      attached.current = null;
    },
    [],
  );
}

/**
 * Attaches one decorated scroller through the ref the component already holds,
 * so the fade composes with `useHorizontalScrollRestore`, a page scroller, or
 * any other object ref on the same node instead of claiming the `ref`
 * attribute for itself.
 */
export function useScrollEdgeFade(ref: RefObject<HTMLElement | null>): void {
  useWatch(ref);
}

/**
 * Attaches one decorated scroller whose node a callback ref already reaches,
 * such as a chips row that `useSectionChipsScroll` also follows. Returns the
 * ref to put on the element: it hands the node to the caller's ref and to the
 * shared pass in one call, and keeps that identity stable so the other hook
 * never re-attaches its own observers between commits.
 */
export function useScrollEdgeFadeRef(
  existing: RefCallback<HTMLElement>,
): RefCallback<HTMLElement> {
  const node = useRef<HTMLElement | null>(null);
  const ref = useCallback(
    (element: HTMLElement | null) => {
      node.current = element;
      existing(element);
    },
    [existing],
  );
  useWatch(node);
  return ref;
}
