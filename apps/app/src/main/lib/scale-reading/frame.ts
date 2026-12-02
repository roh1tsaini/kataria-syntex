import type { ScaleFrame, ScaleRegion } from "./types";

/** Longest side a frame is resized to before scanning; smaller is cheaper, larger reads small displays. */
export const maxFrameSide = 1120;

export type ScalePixels = {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
};
type FrameCanvas = HTMLCanvasElement | OffscreenCanvas;

function createCanvas(width: number, height: number): FrameCanvas {
  if (typeof OffscreenCanvas !== "undefined")
    return new OffscreenCanvas(width, height);
  const element = document.createElement("canvas");
  element.width = width;
  element.height = height;
  return element;
}

// Scans read frames continuously, so reuse one output and one source canvas
// instead of allocating fresh backing stores for every frame. Resizing only
// happens when the frame size changes; otherwise the canvas is cleared.
const reused: { output?: FrameCanvas; source?: FrameCanvas } = {};
function canvas(
  slot: keyof typeof reused,
  width: number,
  height: number,
): FrameCanvas {
  const current = reused[slot];
  if (!current) {
    const created = createCanvas(width, height);
    reused[slot] = created;
    return created;
  }
  if (current.width !== width || current.height !== height) {
    current.width = width;
    current.height = height;
  }
  return current;
}

export function framePixels(
  frame: ScaleFrame,
  region?: ScaleRegion,
): ScalePixels | undefined {
  const x = Math.max(0, Math.floor(region?.x ?? 0));
  const y = Math.max(0, Math.floor(region?.y ?? 0));
  const right = Math.min(
    frame.width,
    Math.ceil(region ? region.x + region.width : frame.width),
  );
  const bottom = Math.min(
    frame.height,
    Math.ceil(region ? region.y + region.height : frame.height),
  );
  const width = right - x;
  const height = bottom - y;
  if (!Number.isFinite(width * height) || width < 12 || height < 12) return;

  const scale = Math.min(1, maxFrameSide / Math.max(width, height));
  if (frame instanceof ImageData && scale === 1 && !region) {
    // The original remains usable by the caller after the transfer.
    return { width, height, pixels: frame.data.slice() };
  }
  const output = canvas(
    "output",
    Math.round(width * scale),
    Math.round(height * scale),
  );
  const context = output.getContext("2d", { willReadFrequently: true });
  if (!context || !("getImageData" in context)) return;
  context.clearRect(0, 0, output.width, output.height);
  if (frame instanceof ImageData) {
    if (scale === 1) {
      context.putImageData(frame, -x, -y, x, y, width, height);
    } else {
      const source = canvas("source", width, height);
      const sourceContext = source.getContext("2d");
      if (!sourceContext || !("putImageData" in sourceContext)) return;
      sourceContext.putImageData(frame, -x, -y, x, y, width, height);
      context.drawImage(source, 0, 0, output.width, output.height);
    }
  } else {
    context.drawImage(
      frame,
      x,
      y,
      width,
      height,
      0,
      0,
      output.width,
      output.height,
    );
  }
  return {
    width: output.width,
    height: output.height,
    pixels: context.getImageData(0, 0, output.width, output.height).data,
  };
}
