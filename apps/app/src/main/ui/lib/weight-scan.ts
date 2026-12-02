/**
 * Camera weight-scan rules that need no camera: when a live reading is steady
 * enough to lock, and whether a locked reading fits a weight field. The rules
 * are owned by spec.md "Weight scanning".
 */

export type ScannedReading = { text: string; kg: number };

/** A crop in whole source pixels. */
export type FrameBox = { x: number; y: number; width: number; height: number };

/** The same reading must repeat in this many reads in a row... */
const LOCK_MATCHING_READS = 3;
/** ...spread over at least this long, so a settling scale is not locked early. */
export const LOCK_MIN_SPAN_MS = 300;
/** A gap longer than this between matching reads starts the count again. */
export const LOCK_MAX_GAP_MS = 1000;
/** With no reading for this long, show the "Can't read the display" help. */
export const NO_READ_HELP_MS = 4000;
/** Frames are sampled at most this often. */
export const SCAN_INTERVAL_MS = 75;

/** Largest weight any stock form accepts, from spec.md receipt bounds. */
const MAX_KG = 100_000_000;

type ReadingLock = {
  /** Feed one reader result. `reading` is null for an unreadable frame. */
  push(reading: ScannedReading | null, time: number): ReadingLockState;
  reset(): void;
};

type ReadingLockState = {
  live: ScannedReading | null;
  locked: ScannedReading | null;
};

/**
 * Locks a reading once the display shows the same digits in
 * LOCK_MATCHING_READS reads in a row over at least LOCK_MIN_SPAN_MS. A
 * different reading restarts the count; unreadable frames neither count nor
 * reset it, unless the gap grows past LOCK_MAX_GAP_MS.
 */
export function createReadingLock(): ReadingLock {
  let live: ScannedReading | null = null;
  let locked: ScannedReading | null = null;
  let matches = 0;
  let firstAt = 0;
  let lastAt = 0;
  return {
    push(reading, time) {
      if (locked) return { live, locked };
      if (!reading) return { live, locked };
      const same =
        live !== null &&
        live.text === reading.text &&
        time - lastAt <= LOCK_MAX_GAP_MS;
      if (same) matches += 1;
      else {
        matches = 1;
        firstAt = time;
      }
      live = reading;
      lastAt = time;
      if (matches >= LOCK_MATCHING_READS && time - firstAt >= LOCK_MIN_SPAN_MS)
        locked = reading;
      return { live, locked };
    },
    reset() {
      live = null;
      locked = null;
      matches = 0;
      firstAt = 0;
      lastAt = 0;
    },
  };
}

/**
 * The guide box in whole source pixels, clamped to the frame, or null when the
 * box is too small to hold a display.
 */
export function guideCropBox(
  frame: { width: number; height: number },
  region: FrameBox | null,
): FrameBox | null {
  if (!region) return null;
  const x = Math.max(0, Math.floor(region.x));
  const y = Math.max(0, Math.floor(region.y));
  const right = Math.min(frame.width, Math.ceil(region.x + region.width));
  const bottom = Math.min(frame.height, Math.ceil(region.y + region.height));
  const width = right - x;
  const height = bottom - y;
  return width >= 12 && height >= 12 ? { x, y, width, height } : null;
}

export type FrameCapture<Frame> = {
  /**
   * The next camera frame: cropped to the guide box when the browser can do
   * that, otherwise the whole video. `cropped` says whether the box is already
   * applied.
   */
  capture(
    source: CanvasImageSource,
    box: FrameBox | null,
  ): Promise<{ frame: Frame; cropped: boolean }>;
};

/**
 * Grabs frames for reading. Cropping to the guide box while grabbing avoids
 * copying the whole camera picture, so each scan is quicker. A browser that
 * cannot crop (or refuses this video) is remembered by this capture helper and
 * gets the whole frame instead.
 */
export function createFrameCapture<Frame>({
  createBitmap,
}: {
  createBitmap: (source: CanvasImageSource, box?: FrameBox) => Promise<Frame>;
}): FrameCapture<Frame> {
  let cropSupported = true;
  return {
    async capture(source, box) {
      if (cropSupported && box) {
        try {
          return { frame: await createBitmap(source, box), cropped: true };
        } catch {
          cropSupported = false;
        }
      }
      return { frame: await createBitmap(source), cropped: false };
    },
  };
}

export type WeightUnit = "kg" | "g";

export type FittedWeight = {
  /** Text to put in the field, in the field's unit. */
  value: string;
  /** Why the value cannot be saved as it is; null when it fits. */
  problem: string | null;
};

function trimDisplay(text: string): string {
  const trimmed = text.trim().replace(/^(-?)0+(?=\d)/, "$1");
  return trimmed.startsWith(".") ? `0${trimmed}` : trimmed;
}

/**
 * Converts a scale reading (always kg) into the field's unit without rounding.
 * A value the forms would reject still fills the field, with the reason, so
 * staff can correct it there.
 */
export function fitScannedWeight(
  reading: ScannedReading,
  unit: WeightUnit = "kg",
): FittedWeight {
  const kgText = trimDisplay(reading.text);
  const grams = reading.kg * 1000;
  const wholeGrams = Math.abs(grams - Math.round(grams)) < 1e-6;
  const value =
    unit === "kg"
      ? kgText
      : wholeGrams
        ? String(Math.round(grams))
        : String(Number(grams.toFixed(6)));
  if (!Number.isFinite(reading.kg))
    return { value: "", problem: "The reading is not a number." };
  if (reading.kg < 0)
    return {
      value,
      problem:
        "The scale shows a negative weight. Zero the scale or correct the weight in the field.",
    };
  if (reading.kg > MAX_KG)
    return {
      value,
      problem: "This weight is too large to save. Correct it in the field.",
    };
  if (!wholeGrams)
    return {
      value,
      problem:
        "Weights are saved to 3 decimal places (1 gram). Correct the last digits in the field.",
    };
  return { value, problem: null };
}
