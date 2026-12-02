/** One number read from a scale display. `text` keeps the digits exactly as shown, e.g. "18.400". */
export type ScaleReading = {
  text: string;
  kg: number;
  /** 0 to 1. Only readings at or above the reader's own accept threshold are returned as `reading`. */
  confidence: number;
};

export type ScaleReadResult =
  | { status: "read"; reading: ScaleReading; candidates: ScaleReading[] }
  | { status: "no_display" | "unreadable"; candidates: ScaleReading[] };

export type ScaleFrame =
  ImageBitmap | HTMLCanvasElement | OffscreenCanvas | ImageData;

/** Crop in source pixels, same shape as `cameraScanRegion` returns. */
export type ScaleRegion = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type ScaleReadOptions = {
  /** Crop of the frame to read, in the frame's own pixels. */
  region?: ScaleRegion;
  /**
   * Hands the frame's bitmap to the reader worker instead of copying it, which
   * leaves the caller's bitmap detached. Only set this when the frame is used
   * once and is not needed afterwards.
   */
  transfer?: boolean;
};

export interface ScaleReader {
  read(frame: ScaleFrame, options?: ScaleReadOptions): Promise<ScaleReadResult>;
  /** Drops the reading the reader remembers between frames, so the next frame starts cold. */
  reset?(): void;
  dispose(): void;
}
