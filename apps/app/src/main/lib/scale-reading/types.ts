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

export interface ScaleReader {
  read(
    frame: ScaleFrame,
    options?: { region?: ScaleRegion },
  ): Promise<ScaleReadResult>;
  dispose(): void;
}
