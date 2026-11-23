type Frame = Pick<DOMRect, "left" | "top" | "width" | "height">;

/** A crop of the camera image in source pixels. */
export type CameraRegion = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** Map a guide over an object-fit: cover video back to source pixels. */
export function cameraScanRegion(
  source: { width: number; height: number },
  video: Frame,
  guide: Frame,
): CameraRegion | null {
  if (
    source.width <= 0 ||
    source.height <= 0 ||
    video.width <= 0 ||
    video.height <= 0 ||
    guide.width <= 0 ||
    guide.height <= 0
  )
    return null;
  const scale = Math.max(
    video.width / source.width,
    video.height / source.height,
  );
  const cropX = (source.width * scale - video.width) / 2;
  const cropY = (source.height * scale - video.height) / 2;
  const x = Math.max(0, (guide.left - video.left + cropX) / scale);
  const y = Math.max(0, (guide.top - video.top + cropY) / scale);
  const width = Math.min(guide.width / scale, source.width - x);
  const height = Math.min(guide.height / scale, source.height - y);
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}
