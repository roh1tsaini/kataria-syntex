import type { ScaleRegion } from "../../src/main/lib/scale-reading";

export const photos = [
  { name: "wide", expected: "6.900", box: [402, 539, 604, 640] },
  { name: "close", expected: "18.400", box: [185, 576, 841, 842] },
  { name: "side", expected: "14.880", box: [380, 475, 694, 619] },
  { name: "glare", expected: "17.860", box: [350, 482, 640, 623] },
  { name: "ayaan-close", expected: "97.480", box: [316, 424, 718, 590] },
  { name: "ayaan-wide", expected: "98.700", box: [380, 623, 627, 716] },
] as const;

export const variants = [
  { name: "640-jpeg40", width: 640, jpeg: 0.4 },
  { name: "960-jpeg80", width: 960, jpeg: 0.8 },
  { name: "rotate+12", width: 960, angle: 12, jpeg: 0.65 },
  { name: "rotate-12", width: 960, angle: -12, jpeg: 0.65 },
  { name: "perspective", width: 960, skew: 0.22, jpeg: 0.7 },
  { name: "motion", width: 960, motion: 4, jpeg: 0.6 },
  { name: "focus", width: 960, blur: 1.7, jpeg: 0.7 },
  { name: "underexposed", width: 960, exposure: 0.74, jpeg: 0.65 },
  { name: "overexposed", width: 960, exposure: 1.16, jpeg: 0.65 },
  { name: "glare-spot", width: 960, glare: true, jpeg: 0.75 },
  { name: "shifted-guide", width: 960, shift: true, jpeg: 0.65 },
  { name: "clipped-guide", width: 960, clip: true, jpeg: 0.75 },
] satisfies Variant[];

type Variant = {
  name: string;
  width: number;
  jpeg: number;
  angle?: number;
  skew?: number;
  motion?: number;
  blur?: number;
  exposure?: number;
  glare?: boolean;
  shift?: boolean;
  clip?: boolean;
};

type FrameCase = {
  group: string;
  name: string;
  expected: string | null;
  frame: ImageBitmap | HTMLCanvasElement;
  region?: ScaleRegion;
};

function canvas(width: number, height: number) {
  const element = document.createElement("canvas");
  element.width = width;
  element.height = height;
  const context = element.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  return { element, context };
}

async function transformed(
  image: ImageBitmap,
  original: ScaleRegion,
  variant: Variant,
) {
  const scale = variant.width / image.width;
  const output = canvas(variant.width, Math.round(image.height * scale));
  const { element, context } = output;
  const centerX = (original.x + original.width / 2) * scale;
  const centerY = (original.y + original.height / 2) * scale;
  context.fillStyle = "#323232";
  context.fillRect(0, 0, element.width, element.height);
  context.translate(centerX, centerY);
  const angle = ((variant.angle ?? 0) * Math.PI) / 180;
  context.rotate(angle);
  if (variant.exposure) context.filter = `brightness(${variant.exposure})`;
  if (variant.blur) context.filter = `blur(${variant.blur}px)`;
  const draw = (offset: number) => {
    if (!variant.skew) {
      context.drawImage(
        image,
        offset - centerX,
        -centerY,
        element.width,
        element.height,
      );
      return;
    }
    // Rescale each source row around the display center, producing converging verticals.
    for (let y = 0; y < element.height; y++) {
      const stretch = 1 + (variant.skew * (y - centerY)) / element.height;
      const dy = y - centerY;
      context.drawImage(
        image,
        0,
        y / scale,
        image.width,
        1 / scale,
        offset - centerX * stretch,
        dy,
        element.width * stretch,
        1,
      );
    }
  };
  const steps = variant.motion ? 5 : 1;
  for (let i = 0; i < steps; i++) {
    context.globalAlpha = 1 / (i + 1);
    draw((i / Math.max(1, steps - 1) - 0.5) * (variant.motion ?? 0));
  }
  context.globalAlpha = 1;
  context.filter = "none";
  if (variant.glare) {
    const radius = original.height * scale * 0.27;
    const x = -original.width * scale * 0.15;
    const y = original.height * scale * 0.14;
    const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, "rgba(255,255,250,0.76)");
    gradient.addColorStop(1, "rgba(255,255,250,0)");
    context.fillStyle = gradient;
    context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  const jpeg = await new Promise<Blob>((resolve, reject) => {
    element.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(new Error("JPEG encode failed")),
      "image/jpeg",
      variant.jpeg,
    );
  });
  const width = original.width * scale;
  const height = original.height * scale;
  const marginX = Math.abs(Math.sin(angle)) * height * 0.5;
  const marginY = Math.abs(Math.sin(angle)) * width * 0.5;
  return {
    frame: await createImageBitmap(jpeg),
    region: {
      x:
        centerX -
        width / 2 -
        marginX +
        width * (variant.clip ? 0.27 : variant.shift ? 0.04 : 0),
      y: centerY - height / 2 - marginY - height * (variant.shift ? 0.08 : 0),
      width: width + 2 * marginX,
      height: height + 2 * marginY,
    },
  };
}

const layouts = [
  "abcdef",
  "bc",
  "abdeg",
  "abcdg",
  "bcfg",
  "acdfg",
  "acdefg",
  "abc",
  "abcdefg",
  "abcdfg",
];
const strokes = {
  a: [0.15, 0.06, 0.85, 0.06],
  b: [0.91, 0.12, 0.91, 0.44],
  c: [0.91, 0.56, 0.91, 0.88],
  d: [0.15, 0.94, 0.85, 0.94],
  e: [0.09, 0.56, 0.09, 0.88],
  f: [0.09, 0.12, 0.09, 0.44],
  g: [0.15, 0.5, 0.85, 0.5],
};
const palettes = {
  green: { lit: "#6bff7c", off: "#263a2a", panel: "#111a12" },
  red: { lit: "#ff604a", off: "#382626", panel: "#1c1110" },
  blue: { lit: "#6498ff", off: "#273149", panel: "#10172a" },
  white: { lit: "#eeeef0", off: "#30343a", panel: "#18191e" },
  lcd: { lit: "#16191c", off: "#b2c1b3", panel: "#d0dfcd" },
};

function synthetic(
  index: number,
  development: boolean,
  bloom = false,
): FrameCase {
  // Both frame seeds are separate from the digit model's training and validation.
  let state = ((development ? 0xa942f25 : 0x27c94dd3) ^ (index * 911)) >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const modes = Object.keys(palettes) as (keyof typeof palettes)[];
  const tone = modes[index % modes.length];
  const { lit, off, panel } = palettes[tone];
  const { element, context } = canvas(720, 450);
  const digits = index % 2 === 0 ? 5 : 6;
  const places = Math.floor(index / 5) % 4;
  const negative = index % 7 === 0;
  const glyphs = Array.from({ length: digits }, () =>
    String(Math.floor(random() * 10)),
  ).join("");
  const expected =
    (negative ? "-" : "") +
    (places ? glyphs.slice(0, -places) + "." + glyphs.slice(-places) : glyphs);
  const height = 34 + Math.round(random() * 68);
  const width = height * (0.49 + random() * 0.15);
  const pitch = width + height * (0.21 + random() * 0.08);
  const left = 360 - (digits * pitch + (negative ? pitch : 0)) / 2;
  const top = 225 - height / 2;
  const tilt = (random() - 0.5) * 0.36;
  const slant = (random() - 0.5) * 0.29;
  context.fillStyle = "#777775";
  context.fillRect(0, 0, element.width, element.height);
  context.translate(360, 225);
  context.rotate(tilt);
  context.translate(-360, -225);
  context.fillStyle = panel;
  context.fillRect(
    left - pitch * 1.5,
    top - height * 0.38,
    (digits + (negative ? 1 : 0) + 2.2) * pitch,
    height * 1.76,
  );
  for (const [i, glyph] of [...(negative ? "-" : ""), ...glyphs].entries()) {
    const active =
      glyph === "-"
        ? "g"
        : bloom && glyph === "7"
          ? "abcf"
          : layouts[Number(glyph)];
    const x = left + i * pitch;
    context.save();
    context.translate(x, top);
    context.transform(1, 0, slant, 1, 0, 0);
    context.lineWidth = height * (0.078 + random() * 0.034);
    context.lineCap = index % 2 === 0 ? "round" : "square";
    for (const [key, [x1, y1, x2, y2]] of Object.entries(strokes)) {
      context.strokeStyle = active.includes(key) ? lit : off;
      if (bloom && active.includes(key) && tone !== "lcd") {
        context.shadowColor = lit;
        context.shadowBlur = height * (0.12 + random() * 0.15);
      } else context.shadowBlur = 0;
      context.beginPath();
      context.moveTo(x1 * width, y1 * height);
      context.lineTo(x2 * width, y2 * height);
      context.stroke();
    }
    context.shadowBlur = 0;
    const decimal = places > 0 && i === digits + Number(negative) - places - 1;
    context.fillStyle = decimal ? lit : off;
    context.beginPath();
    context.arc(
      width + height * 0.096,
      height * 0.92,
      height * (decimal ? 0.046 : 0.038),
      0,
      2 * Math.PI,
    );
    context.fill();
    context.restore();
  }
  return {
    group: bloom ? "synthetic-bloom" : "synthetic",
    name: tone + "-" + index,
    expected,
    frame: element,
  };
}

export async function prepareCases(development = false) {
  if (development)
    return [
      ...Array.from({ length: 120 }, (_, i) => synthetic(i, true)),
      ...Array.from({ length: 48 }, (_, i) => synthetic(i + 225, true, true)),
    ];
  const cases: FrameCase[] = [];
  for (const photo of photos) {
    const message = await fetch(
      `/scripts/scale-reading/fixtures/${photo.name}.jpg`,
    );
    if (!message.ok) throw new Error(`Could not load ${photo.name}`);
    const frame = await createImageBitmap(await message.blob());
    const [x, y, right, bottom] = photo.box;
    const region = { x, y, width: right - x, height: bottom - y };
    cases.push({
      group: "whole",
      name: photo.name,
      expected: photo.expected,
      frame,
    });
    cases.push({
      group: "guide",
      name: photo.name,
      expected: photo.expected,
      frame,
      region,
    });
    for (const variant of variants) {
      cases.push({
        group: variant.clip ? "clipped" : "augmented",
        name: photo.name + "/" + variant.name,
        expected: variant.clip ? null : photo.expected,
        ...(await transformed(frame, region, variant)),
      });
    }
  }
  for (let i = 0; i < 120; i++) cases.push(synthetic(i, development));
  return cases;
}
