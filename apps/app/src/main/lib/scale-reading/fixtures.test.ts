import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { maxFrameSide, type ScalePixels } from "./frame";
import { recognizeScale, resetScaleHint } from "./recognize";
import type { ScaleRegion } from "./types";

/**
 * Accuracy guard on the owner's real scale photos, read at the frame size the
 * app ships. A display that is read must read exactly; a display cut off by the
 * guide box must never be read as a shorter number.
 */

const photos = [
  { name: "wide", expected: "6.900", box: [402, 539, 604, 640] },
  { name: "close", expected: "18.400", box: [185, 576, 841, 842] },
  { name: "side", expected: "14.880", box: [380, 475, 694, 619] },
  { name: "glare", expected: "17.860", box: [350, 482, 640, 623] },
  { name: "ayaan-close", expected: "97.480", box: [316, 424, 718, 590] },
  { name: "ayaan-wide", expected: "98.700", box: [380, 623, 627, 716] },
] as const;

/** The glare photo is expected to give no reading. */
const unreadable = new Set(["glare"]);

const folder = path.join(
  import.meta.dir,
  "../../../../scripts/scale-reading/fixtures",
);

function guideBox(photo: (typeof photos)[number]): ScaleRegion {
  const [x, y, right, bottom] = photo.box;
  return { x, y, width: right - x, height: bottom - y };
}

/** The frame as the app prepares it: the region cut out, then sized to fit. */
async function framePixels(
  jpeg: Buffer,
  region?: ScaleRegion,
): Promise<ScalePixels> {
  const meta = await sharp(jpeg).metadata();
  const frameWidth = meta.width ?? 0;
  const frameHeight = meta.height ?? 0;
  const x = Math.max(0, Math.floor(region?.x ?? 0));
  const y = Math.max(0, Math.floor(region?.y ?? 0));
  const right = Math.min(
    frameWidth,
    Math.ceil(region ? region.x + region.width : frameWidth),
  );
  const bottom = Math.min(
    frameHeight,
    Math.ceil(region ? region.y + region.height : frameHeight),
  );
  const width = right - x;
  const height = bottom - y;
  const scale = Math.min(1, maxFrameSide / Math.max(width, height));
  const { data, info } = await sharp(jpeg)
    .extract({ left: x, top: y, width, height })
    .resize(Math.round(width * scale), Math.round(height * scale), {
      fit: "fill",
    })
    .ensureAlpha()
    .raw({ depth: "uchar" })
    .toBuffer({ resolveWithObject: true });
  const pixels = new Uint8ClampedArray(data.length);
  pixels.set(data);
  return { width: info.width, height: info.height, pixels };
}

async function read(jpeg: Buffer, region?: ScaleRegion) {
  resetScaleHint();
  return recognizeScale(await framePixels(jpeg, region), undefined, 0);
}

describe("owner photos", () => {
  for (const photo of photos) {
    const jpeg = readFileSync(path.join(folder, photo.name + ".jpg"));

    test(`${photo.name} whole frame`, async () => {
      const result = await read(jpeg);
      if (unreadable.has(photo.name)) {
        expect(result.status).toBe("unreadable");
        return;
      }
      expect(result.status).toBe("read");
      if (result.status === "read")
        expect(result.reading.text).toBe(photo.expected);
    });

    test(`${photo.name} cut to the guide box`, async () => {
      const result = await read(jpeg, guideBox(photo));
      if (unreadable.has(photo.name)) {
        expect(result.status).toBe("unreadable");
        return;
      }
      expect(result.status).toBe("read");
      if (result.status === "read")
        expect(result.reading.text).toBe(photo.expected);
    });

    test(`${photo.name} never reads a clipped guide box`, async () => {
      const box = guideBox(photo);
      const clipped = await read(jpeg, { ...box, x: box.x + box.width * 0.27 });
      // Reading nothing is fine; a shorter number is not.
      if (clipped.status === "read")
        expect(clipped.reading.text).toBe(photo.expected);
    });
  }
});
