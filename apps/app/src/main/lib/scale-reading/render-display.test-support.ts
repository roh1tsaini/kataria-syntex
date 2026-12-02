/**
 * Draws seven-segment displays into plain pixels, so unit tests can read real
 * frames without a browser canvas. Test support only.
 */

export type DisplayPixels = {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
};

export type DisplayTone = "green" | "red" | "blue" | "white" | "lcd";

type Color = readonly [number, number, number];
type Box = [number, number, number, number];

/** The frame's blank background, so a second display can be drawn over it. */
const background: Color = [119, 119, 117];

const palettes: Record<DisplayTone, { lit: Color; off: Color; panel: Color }> =
  {
    green: { lit: [107, 255, 124], off: [38, 58, 42], panel: [17, 26, 18] },
    red: { lit: [255, 96, 74], off: [56, 38, 38], panel: [28, 17, 16] },
    blue: { lit: [100, 152, 255], off: [39, 49, 73], panel: [16, 23, 42] },
    white: { lit: [238, 238, 240], off: [48, 52, 58], panel: [24, 25, 30] },
    lcd: { lit: [22, 25, 28], off: [178, 193, 179], panel: [208, 223, 205] },
  };

/** Segment strokes in digit units: start x, start y, end x, end y. */
const segments: Record<string, [number, number, number, number]> = {
  a: [0.15, 0.06, 0.85, 0.06],
  b: [0.91, 0.12, 0.91, 0.44],
  c: [0.91, 0.56, 0.91, 0.88],
  d: [0.15, 0.94, 0.85, 0.94],
  e: [0.09, 0.56, 0.09, 0.88],
  f: [0.09, 0.12, 0.09, 0.44],
  g: [0.15, 0.5, 0.85, 0.5],
};

const layouts: Record<string, string> = {
  "0": "abcdef",
  "1": "bc",
  "2": "abdeg",
  "3": "abcdg",
  "4": "bcfg",
  "5": "acdfg",
  "6": "acdefg",
  "7": "abc",
  "8": "abcdefg",
  "9": "abcdfg",
  "-": "g",
};

export type DisplayOptions = {
  /** Digits to show, e.g. "18.400". */
  text: string;
  tone?: DisplayTone;
  width?: number;
  height?: number;
  digitHeight?: number;
  /** Tilt in radians. */
  tilt?: number;
  /** Slant as a shear: 0.12 leans the digits. */
  slant?: number;
  /** Moves the whole display inside the frame. */
  offsetX?: number;
  offsetY?: number;
};

export function renderDisplay({
  text,
  tone = "green",
  width = 640,
  height = 360,
  digitHeight = 96,
  tilt = 0,
  slant = 0,
  offsetX = 0,
  offsetY = 0,
}: DisplayOptions): DisplayPixels {
  const { lit, off, panel } = palettes[tone];
  // The decimal point shares its digit's slot, sitting just past the digit.
  const digitFrom = text.indexOf(".");
  const glyphs = [...text.replace(".", "")];
  const dotAfter = digitFrom < 0 ? -1 : digitFrom - 1;
  const digitWidth = digitHeight * 0.56;
  const pitch = digitWidth + digitHeight * 0.25;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    pixels[i * 4] = background[0];
    pixels[i * 4 + 1] = background[1];
    pixels[i * 4 + 2] = background[2];
    pixels[i * 4 + 3] = 255;
  }
  const centreX = width / 2 + offsetX;
  const centreY = height / 2 + offsetY;
  const left = centreX - (glyphs.length * pitch) / 2;
  const top = centreY - digitHeight / 2;
  const half = digitHeight * 0.095;
  const place = (x: number, y: number): [number, number] => {
    const dx = x - centreX;
    const dy = y - centreY;
    return [
      centreX + dx * Math.cos(tilt) - dy * Math.sin(tilt),
      centreY + dx * Math.sin(tilt) + dy * Math.cos(tilt),
    ];
  };
  const panelLeft = left - pitch;
  const panelRight = left + glyphs.length * pitch + pitch * 0.4;
  const panelTop = top - digitHeight * 0.38;
  const panelBottom = top + digitHeight * 1.38;
  const corners = [
    place(panelLeft, panelTop),
    place(panelRight, panelTop),
    place(panelLeft, panelBottom),
    place(panelRight, panelBottom),
  ];
  const bounds: Box = [
    Math.min(...corners.map(([x]) => x)),
    Math.min(...corners.map(([, y]) => y)),
    Math.max(...corners.map(([x]) => x)),
    Math.max(...corners.map(([, y]) => y)),
  ];
  const inverse = (x: number, y: number): [number, number] => {
    const dx = x - centreX;
    const dy = y - centreY;
    return [
      centreX + dx * Math.cos(-tilt) - dy * Math.sin(-tilt),
      centreY + dx * Math.sin(-tilt) + dy * Math.cos(-tilt),
    ];
  };
  paint(
    pixels,
    width,
    height,
    (x, y) => {
      const [panelX, panelY] = inverse(x, y);
      return panelX >= panelLeft &&
        panelX <= panelRight &&
        panelY >= panelTop &&
        panelY <= panelBottom
        ? 1
        : 0;
    },
    panel,
    bounds,
  );
  for (const [index, glyph] of glyphs.entries()) {
    const cellX = left + index * pitch;
    if (index === dotAfter) {
      const dot = place(
        cellX + digitWidth + digitHeight * 0.096 + slant * digitHeight * 0.92,
        top + digitHeight * 0.92,
      );
      disc(pixels, width, height, dot[0], dot[1], digitHeight * 0.046, lit);
    }
    const active = layouts[glyph] ?? "";
    for (const [key, [x1, y1, x2, y2]] of Object.entries(segments)) {
      const start = place(
        cellX + x1 * digitWidth + slant * (y1 * digitHeight),
        top + y1 * digitHeight,
      );
      const end = place(
        cellX + x2 * digitWidth + slant * (y2 * digitHeight),
        top + y2 * digitHeight,
      );
      line(
        pixels,
        width,
        height,
        start[0],
        start[1],
        end[0],
        end[1],
        half,
        active.includes(key) ? lit : off,
      );
    }
  }
  return { width, height, pixels };
}

/**
 * Draws several displays into one frame, each where its own offset puts it, so a
 * test can check a frame that holds a second display beside the remembered one.
 */
export function renderDisplays(displays: DisplayOptions[]): DisplayPixels {
  const [first, ...rest] = displays;
  const frame = renderDisplay(first);
  for (const display of rest) {
    const layer = renderDisplay({
      ...display,
      width: frame.width,
      height: frame.height,
    });
    for (let i = 0; i < layer.pixels.length; i += 4) {
      if (
        layer.pixels[i] === background[0] &&
        layer.pixels[i + 1] === background[1] &&
        layer.pixels[i + 2] === background[2]
      )
        continue;
      frame.pixels[i] = layer.pixels[i];
      frame.pixels[i + 1] = layer.pixels[i + 1];
      frame.pixels[i + 2] = layer.pixels[i + 2];
      frame.pixels[i + 3] = layer.pixels[i + 3];
    }
  }
  return frame;
}

function shade(
  pixels: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
  color: Color,
  cover: number,
) {
  const i = 4 * (y * width + x);
  pixels[i] += (color[0] - pixels[i]) * cover;
  pixels[i + 1] += (color[1] - pixels[i + 1]) * cover;
  pixels[i + 2] += (color[2] - pixels[i + 2]) * cover;
}

/** Paints every pixel in `box` with the coverage the shape reports. */
function paint(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  cover: (x: number, y: number) => number,
  color: Color,
  box: Box,
) {
  const [left, top, right, bottom] = box;
  const startX = Math.max(0, Math.floor(left));
  const startY = Math.max(0, Math.floor(top));
  const endX = Math.min(width - 1, Math.ceil(right));
  const endY = Math.min(height - 1, Math.ceil(bottom));
  for (let y = startY; y <= endY; y++) {
    for (let x = startX; x <= endX; x++) {
      const amount = Math.min(1, Math.max(0, cover(x + 0.5, y + 0.5)));
      if (amount > 0) shade(pixels, width, x, y, color, amount);
    }
  }
}

function line(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  half: number,
  color: Color,
) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSquared = dx * dx + dy * dy || 1;
  paint(
    pixels,
    width,
    height,
    (x, y) => {
      const along = Math.max(
        0,
        Math.min(1, ((x - x1) * dx + (y - y1) * dy) / lengthSquared),
      );
      const offsetX = x - (x1 + along * dx);
      const offsetY = y - (y1 + along * dy);
      return half + 0.5 - Math.sqrt(offsetX * offsetX + offsetY * offsetY);
    },
    color,
    [
      Math.min(x1, x2) - half - 2,
      Math.min(y1, y2) - half - 2,
      Math.max(x1, x2) + half + 2,
      Math.max(y1, y2) + half + 2,
    ],
  );
}

function disc(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  centreX: number,
  centreY: number,
  radius: number,
  color: Color,
) {
  paint(
    pixels,
    width,
    height,
    (x, y) => radius + 0.5 - Math.sqrt((x - centreX) ** 2 + (y - centreY) ** 2),
    color,
    [
      centreX - radius - 2,
      centreY - radius - 2,
      centreX + radius + 2,
      centreY + radius + 2,
    ],
  );
}
