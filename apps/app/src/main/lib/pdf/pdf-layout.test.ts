import { describe, expect, test } from "bun:test";
import {
  clampZoom,
  fitPageZoom,
  fitWidthZoom,
  gestureTransform,
  layoutPages,
  lowestZoom,
  paperSize,
  pictureSize,
  pointAt,
  readingZoom,
  scrollTo,
  stepZoom,
  visibleRange,
  wheelFactor,
  zoomPercent,
  type PdfView,
} from "./pdf-layout";

const phone: PdfView = {
  width: 390,
  height: 640,
  room: { side: 8, top: 12, bottom: 70, gap: 12 },
};
const pc: PdfView = {
  width: 918,
  height: 712,
  room: { side: 24, top: 24, bottom: 74, gap: 16 },
};
const challan = [paperSize("a5-landscape")];
const report = Array.from({ length: 12 }, () => paperSize("a4-portrait"));
const leftCopy = { left: 0, top: 0, width: 0.5, height: 1 };

describe("opening zoom", () => {
  test("paper is its real size at 100 percent", () => {
    expect(paperSize("a5-landscape").width).toBeCloseTo((210 / 25.4) * 96);
    expect(paperSize("a5-portrait").height).toBeCloseTo((210 / 25.4) * 96);
    expect(paperSize("a4-landscape").height).toBeCloseTo((210 / 25.4) * 96);
  });

  test("a phone opens on one copy, from edge to edge", () => {
    const zoom = fitWidthZoom(challan, phone, leftCopy);
    const layout = layoutPages(challan, zoom, phone);
    const scroll = scrollTo(
      layout,
      phone,
      { page: 0, x: 0, y: 0 },
      { x: phone.room.side, y: phone.room.top },
    );
    expect(scroll.left).toBe(0);
    expect((layout.boxes[0]?.width ?? 0) / 2).toBeCloseTo(390 - 16);
    // The second copy is one swipe away.
    expect(layout.width).toBeGreaterThan(700);
  });

  test("a PC opens on the width of the sheet, in the middle", () => {
    const zoom = fitWidthZoom(challan, pc);
    const [box] = layoutPages(challan, zoom, pc).boxes;
    expect(box?.width).toBeCloseTo(918 - 48);
    expect(box?.left).toBeCloseTo(24);
  });

  test("a whole page stands clear of the controls", () => {
    const zoom = fitPageZoom(report, phone);
    const [box] = layoutPages(report.slice(0, 1), zoom, phone).boxes;
    expect((box?.top ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(
      phone.height - phone.room.bottom + 0.01,
    );
  });
});

describe("zoom steps", () => {
  test("steps land on round figures from any zoom", () => {
    expect(stepZoom(0.94, 1, 0.47)).toBe(1);
    expect(stepZoom(0.94, -1, 0.47)).toBe(0.75);
    expect(stepZoom(1, 1, 0.5)).toBe(1.25);
    expect(stepZoom(4, 1, 0.5)).toBeNull();
  });

  test("the last step down is the whole page when that is below 50 percent", () => {
    const lowest = lowestZoom(challan, phone);
    expect(lowest).toBeLessThan(0.5);
    expect(stepZoom(0.5, -1, lowest)).toBe(lowest);
    expect(stepZoom(lowest, -1, lowest)).toBeNull();
    expect(stepZoom(0.5, -1, 0.5)).toBeNull();
  });

  test("a zoom never leaves its range", () => {
    expect(clampZoom(9, challan, pc)).toBe(4);
    expect(clampZoom(0.01, challan, pc)).toBe(0.5);
    expect(readingZoom(0.94)).toBeCloseTo(1.88);
    expect(readingZoom(3)).toBe(4);
    expect(zoomPercent(1.066)).toBe("107%");
  });

  test("one mouse notch is a calm step, and a pinch event a small one", () => {
    expect(wheelFactor(-120, 0)).toBeCloseTo(1.27, 2);
    expect(wheelFactor(3, 1)).toBeCloseTo(wheelFactor(120, 0));
    expect(wheelFactor(-2, 0)).toBeCloseTo(1.02, 2);
  });
});

describe("zooming around a place", () => {
  test("the paper under the fingers stays under them", () => {
    const before = layoutPages(report, 1, pc);
    const scroll = { left: 0, top: 4000 };
    const at = { x: 300, y: 420 };
    const point = pointAt(before, scroll.left + at.x, scroll.top + at.y);
    const after = layoutPages(report, 2.3, pc);
    const next = scrollTo(after, pc, point, at);
    const back = pointAt(after, next.left + at.x, next.top + at.y);
    expect(back.page).toBe(point.page);
    expect(back.x).toBeCloseTo(point.x);
    expect(back.y).toBeCloseTo(point.y);
  });

  test("the gesture's picture and the layout after it are the same place", () => {
    const from = layoutPages(challan, 1, phone);
    const to = layoutPages(challan, 2, phone);
    const fromScroll = { left: 100, top: 0 };
    const toScroll = { left: 500, top: 200 };
    const [a] = from.boxes;
    const [b] = to.boxes;
    if (!a || !b) throw new Error("no boxes");
    const match = /translate3d\((.+)px, (.+)px, 0\) scale\((.+), (.+)\)/.exec(
      gestureTransform(a, fromScroll, b, toScroll),
    );
    const [x, y, scale] = (match ?? []).slice(1).map(Number);
    expect(a.left - fromScroll.left + (x ?? NaN)).toBeCloseTo(b.left - 500);
    expect(a.top - fromScroll.top + (y ?? NaN)).toBeCloseTo(b.top - 200);
    expect(scale).toBeCloseTo(2);
  });

  test("scrolling stops at the edges", () => {
    const layout = layoutPages(challan, 2, pc);
    const corner = { page: 0, x: 1, y: 1 };
    expect(scrollTo(layout, pc, corner, { x: 0, y: 0 })).toEqual({
      left: layout.width - pc.width,
      top: layout.height - pc.height,
    });
  });
});

describe("pages and pictures", () => {
  test("only the pages in view are counted", () => {
    const layout = layoutPages(report, 1, pc);
    expect(visibleRange(layout, pc, { left: 0, top: 0 })).toEqual({
      first: 0,
      last: 0,
      current: 0,
    });
    const end = { left: 0, top: layout.height - pc.height };
    expect(visibleRange(layout, pc, end)).toMatchObject({
      last: 11,
      current: 11,
    });
  });

  test("edges land on whole screen pixels", () => {
    for (const density of [1, 1.25, 2, 3])
      for (const box of layoutPages(report, 1.066, pc, density).boxes)
        for (const edge of [box.left, box.top, box.width, box.height])
          expect(edge * density).toBeCloseTo(Math.round(edge * density));
  });

  test("a deep zoom never asks for more pixels than the cap", () => {
    expect(pictureSize({ width: 400, height: 300 }, 2, 12e6)).toEqual({
      width: 800,
      height: 600,
    });
    const deep = pictureSize({ width: 3175, height: 2240 }, 3, 12e6);
    expect(deep.width * deep.height).toBeLessThan(12.01e6);
    expect(deep.width / deep.height).toBeCloseTo(3175 / 2240, 2);
  });
});
