import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";
import {
  type LocalRect,
  relativeLocalRect,
  releaseSlide,
  retainLocalRect,
  SLIDING_CHOICE_REST_TRANSFORM,
  slidingTransform,
} from "./sliding-choice";

/**
 * The pill slides because two boxes are compared in the group's own
 * coordinates and the play is deferred by one frame. Both are easy to break
 * silently, so the maths and the source rules are checked without a DOM.
 */

const here = import.meta.dirname;
if (!here) throw new Error("This test needs import.meta.dirname.");

const source = readFileSync(join(here, "sliding-choice.tsx"), "utf8");

type Viewport = { left: number; top: number; width: number; height: number };

/** A laid-out node as the measuring code sees it. */
function node(box: Viewport) {
  return { getBoundingClientRect: () => box };
}

/** A node React has already detached: it reports an empty box. */
const detached = node({ left: 0, top: 0, width: 0, height: 0 });

/* ------------------------------------------------------------------ */
/* Group-relative measurement                                          */
/* ------------------------------------------------------------------ */

test("a page scroll shifts nothing, because both boxes move together", () => {
  // The same segmented control after the shell scrolled by 120px and a
  // scrollbar appeared (the group moved 4px right as the page narrowed).
  const group = node({ left: 22 + 4, top: 40 - 120, width: 180, height: 40 });
  const listPill = node({ left: 24 + 4, top: 44 - 120, width: 86, height: 32 });

  const local = relativeLocalRect(listPill, group);

  expect(local).toEqual({ left: 2, top: 4, width: 86, height: 32 });
});

test("a List to Board switch slides exactly sideways, whatever viewport moved", () => {
  const groupBefore = node({ left: 22, top: 40, width: 180, height: 40 });
  const listPill = node({ left: 24, top: 44, width: 86, height: 32 });
  // Board mounts a taller page: the shell's scroll height and scrollbar change
  // in the same commit and the toggle's viewport box moves down and right.
  const groupAfter = node({ left: 26, top: 52, width: 180, height: 40 });
  const boardPill = node({
    left: 26 + 2 + 86,
    top: 52 + 4,
    width: 86,
    height: 32,
  });

  const previous = relativeLocalRect(listPill, groupBefore);
  const next = relativeLocalRect(boardPill, groupAfter);

  expect(previous).toEqual({ left: 2, top: 4, width: 86, height: 32 });
  expect(next).toEqual({ left: 88, top: 4, width: 86, height: 32 });
  // No vertical drift, and the horizontal travel is the real segment width.
  expect(slidingTransform(previous, next)).toBe(
    "translate3d(-86px, 0px, 0) scale(1, 1)",
  );
});

test("a pill and group that sweep the viewport together plan no motion", () => {
  const box = { left: 30, top: 60, width: 64, height: 32 };
  const shifted = { left: 30, top: 60 - 400, width: 64, height: 32 };
  const previous = relativeLocalRect(node(box), node(box));
  const next = relativeLocalRect(node(shifted), node(shifted));

  expect(slidingTransform(previous, next)).toBeNull();
});

test("an unlaid-out element or group measures as nothing, not as a box", () => {
  const group = node({ left: 22, top: 40, width: 180, height: 40 });

  expect(relativeLocalRect(detached, group)).toBeNull();
  expect(
    relativeLocalRect(
      node({ left: 24, top: 44, width: 86, height: 32 }),
      detached,
    ),
  ).toBeNull();
  expect(
    relativeLocalRect(node({ left: 24, top: 44, width: 0, height: 32 }), group),
  ).toBeNull();
});

/* ------------------------------------------------------------------ */
/* Keeping the last good box                                           */
/* ------------------------------------------------------------------ */

test("a detached 0 by 0 pill never clobbers the saved box", () => {
  const saved: LocalRect = { left: 88, top: 4, width: 86, height: 32 };
  // The outgoing pill is detached before the incoming one is measured, so the
  // read that would otherwise overwrite the baseline returns null.
  const measured = relativeLocalRect(
    detached,
    node({ left: 22, top: 40, width: 180, height: 40 }),
  );

  expect(retainLocalRect(saved, measured)).toEqual(saved);
});

test("a valid measurement replaces the saved box", () => {
  const saved: LocalRect = { left: 88, top: 4, width: 86, height: 32 };
  const measured: LocalRect = { left: 2, top: 4, width: 86, height: 32 };

  expect(retainLocalRect(saved, measured)).toEqual(measured);
});

test("an interrupted slide keeps its mid-flight box as the next baseline", () => {
  // A half-slid pill: 43px of the 86px travel, so the next tap starts there.
  const saved = retainLocalRect(
    null,
    relativeLocalRect(
      node({ left: 24 + 43, top: 44, width: 86, height: 32 }),
      node({ left: 22, top: 40, width: 180, height: 40 }),
    ),
  );

  expect(saved).toEqual({ left: 45, top: 4, width: 86, height: 32 });
});

/* ------------------------------------------------------------------ */
/* Planned transform                                                   */
/* ------------------------------------------------------------------ */

test("identical boxes skip the animation instead of drawing a no-op", () => {
  const box: LocalRect = { left: 88, top: 4, width: 86, height: 32 };

  expect(slidingTransform(box, { ...box })).toBeNull();
  // Sub-pixel noise from a fractional layout is not motion either.
  expect(
    slidingTransform(box, { ...box, left: box.left + 0.4, top: box.top - 0.2 }),
  ).toBeNull();
  expect(
    slidingTransform(box, {
      ...box,
      width: box.width + 0.4,
      height: box.height - 0.3,
    }),
  ).toBeNull();
});

test("a missing box on either side plans nothing", () => {
  const box: LocalRect = { left: 2, top: 4, width: 86, height: 32 };

  expect(slidingTransform(null, box)).toBeNull();
  expect(slidingTransform(box, null)).toBeNull();
  expect(slidingTransform(null, null)).toBeNull();
});

test("a resized pill scales from the old box and composites on translate3d", () => {
  const previous: LocalRect = { left: 2, top: 4, width: 86, height: 32 };
  const next: LocalRect = { left: 88, top: 4, width: 43, height: 16 };

  expect(slidingTransform(previous, next)).toBe(
    "translate3d(-86px, 0px, 0) scale(2, 2)",
  );
  expect(SLIDING_CHOICE_REST_TRANSFORM).toBe(
    "translate3d(0, 0, 0) scale(1, 1)",
  );
});

test("travel above the threshold keeps both axes exact", () => {
  const previous: LocalRect = { left: 2, top: 4, width: 86, height: 32 };
  const next: LocalRect = { left: 88, top: 6, width: 86, height: 32 };

  expect(slidingTransform(previous, next)).toBe(
    "translate3d(-86px, -2px, 0) scale(1, 1)",
  );
});

/* ------------------------------------------------------------------ */
/* Play scheduling                                                     */
/* ------------------------------------------------------------------ */

test("the slide is held at its first frame and started one frame later", () => {
  // A List to Board commit mounts a whole board, so a slide started inside the
  // layout effect would already be halfway done on the first painted frame.
  expect(source).toContain('fill: "backwards"');
  expect(source).toMatch(
    /animation\.pause\(\);\s*\n\s*animation\.currentTime = 0;/,
  );
  expect(source).toMatch(
    /const frame = requestAnimationFrame\(\(\) => \{\s*\n\s*group\.playFrame = 0;\s*\n\s*if \(group\.animation === animation\) animation\.play\(\);/,
  );
  expect(source).toContain("group.playFrame = frame;");
  expect(source).toContain(
    "return () => releaseSlide(group, frame, animation);",
  );
});

test("pending play frames are cancelled with the slide they belong to", () => {
  // One helper stops both, so a new choice, reduced motion, an unmount or a
  // cancelled animation cannot leave a stale frame behind to start it later.
  expect(source).toMatch(
    /function stopSlide\(group: IndicatorState\) \{\s*\n\s*if \(group\.playFrame\) \{\s*\n\s*cancelAnimationFrame\(group\.playFrame\);/,
  );
  expect(source).toContain("if (!node) stopSlide(state.current);");
  expect(source).toContain("if (reduced) stopSlide(group);");
  expect(source).toContain(
    "if (group.animation === animation) group.animation = null;",
  );
});

/** Runs `check` with a recording `cancelAnimationFrame`, then restores it. */
function withCancelledFrames(check: (cancelled: number[]) => void) {
  const cancelled: number[] = [];
  const original = Object.getOwnPropertyDescriptor(
    globalThis,
    "cancelAnimationFrame",
  );
  Object.defineProperty(globalThis, "cancelAnimationFrame", {
    value: (id: number) => cancelled.push(id),
    configurable: true,
  });
  try {
    check(cancelled);
  } finally {
    if (original)
      Object.defineProperty(globalThis, "cancelAnimationFrame", original);
    else Reflect.deleteProperty(globalThis, "cancelAnimationFrame");
  }
}

function fakeAnimation(name: string, cancelled: string[]) {
  return { cancel: () => cancelled.push(name) } as unknown as Animation;
}

type SlideHandle = { playFrame: number; animation: Animation | null };

test("an unmount releases its own pending frame and animation", () => {
  withCancelledFrames((cancelledFrames) => {
    const cancelledAnimations: string[] = [];
    const slide = fakeAnimation("slide", cancelledAnimations);
    const group: SlideHandle = { playFrame: 11, animation: slide };

    releaseSlide(group, 11, slide);

    expect(cancelledFrames).toEqual([11]);
    expect(cancelledAnimations).toEqual(["slide"]);
    expect(group.playFrame).toBe(0);
    expect(group.animation).toBeNull();
  });
});

test("a stale cleanup never kills the next choice's slide", () => {
  withCancelledFrames((cancelledFrames) => {
    const cancelledAnimations: string[] = [];
    const first = fakeAnimation("first", cancelledAnimations);
    const second = fakeAnimation("second", cancelledAnimations);
    const group: SlideHandle = { playFrame: 0, animation: null };
    // Choice A starts its slide.
    group.playFrame = 11;
    group.animation = first;
    // Choice B takes over before A's cleanup runs.
    group.playFrame = 22;
    group.animation = second;

    // A unmounts: its cleanup must leave B's frame and animation alone.
    releaseSlide(group, 11, first);
    expect(cancelledFrames).toEqual([]);
    expect(cancelledAnimations).toEqual([]);
    expect(group.playFrame).toBe(22);
    expect(group.animation).toBe(second);

    // B unmounts: now both are released.
    releaseSlide(group, 22, second);
    expect(cancelledFrames).toEqual([22]);
    expect(cancelledAnimations).toEqual(["second"]);
    expect(group.playFrame).toBe(0);
    expect(group.animation).toBeNull();
  });
});

test("a frame that already played is not cancelled again, but its slide is", () => {
  withCancelledFrames((cancelledFrames) => {
    const cancelledAnimations: string[] = [];
    const slide = fakeAnimation("slide", cancelledAnimations);
    // The play callback ran, so the group no longer holds this frame id.
    const group: SlideHandle = { playFrame: 0, animation: slide };

    releaseSlide(group, 11, slide);

    expect(cancelledFrames).toEqual([]);
    expect(cancelledAnimations).toEqual(["slide"]);
    expect(group.animation).toBeNull();
  });
});

test("measurement, not the viewport delta, feeds the transform", () => {
  // The regression: raw viewport rects subtracted from each other let a
  // scrollbar or a layout shift above the toggle become slide travel.
  expect(source).toContain("relativeLocalRect(element, group.container)");
  expect(source).toContain('data-slot="sliding-choice-group"');
  expect(source).toContain('data-slot="sliding-choice-indicator"');
});
