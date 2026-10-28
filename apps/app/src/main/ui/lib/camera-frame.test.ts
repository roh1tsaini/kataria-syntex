import { expect, test } from "bun:test";
import { cameraScanRegion } from "./camera-frame";

test("maps the phone guide through a horizontally cropped camera preview", () => {
  expect(
    cameraScanRegion(
      { width: 1280, height: 720 },
      { left: 0, top: 80, width: 360, height: 600 },
      { left: 60, top: 260, width: 240, height: 240 },
    ),
  ).toEqual({ x: 496, y: 216, width: 288, height: 288 });
});

test("maps a wide guide through a vertically cropped camera preview", () => {
  expect(
    cameraScanRegion(
      { width: 720, height: 1280 },
      { left: 0, top: 64, width: 1200, height: 600 },
      { left: 480, top: 244, width: 240, height: 240 },
    ),
  ).toEqual({ x: 288, y: 568, width: 144, height: 144 });
});

test("does not decode an unmeasured or off-screen guide", () => {
  const source = { width: 640, height: 480 };
  const video = { left: 0, top: 0, width: 640, height: 480 };
  expect(cameraScanRegion(source, video, { ...video, width: 0 })).toBeNull();
  expect(cameraScanRegion(source, video, { ...video, left: 700 })).toBeNull();
});
