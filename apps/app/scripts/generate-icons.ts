/**
 * Generates every raster icon from the master SVG (resources/icon.svg):
 * - public/favicon.svg: copied verbatim
 * - public/apple-touch-icon.png: home-screen/bookmark icon (180px)
 * - resources/icon.png: 1024px source for electron-builder
 * - apps/android mipmap-* launcher icons: the legacy rounded-square tile, its
 *   circular crop, and the adaptive foreground (108dp canvas, monogram only,
 *   inside the 66dp safe circle every launcher mask preserves)
 * - apps/android splash screens: every res/drawable* splash.png regenerated at
 *   its exact pixel dimensions (flat #141210 field, centred copper monogram)
 * Run: bun run icons
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import sharp from "sharp";

const svg = readFileSync("resources/icon.svg");
const svgText = svg.toString("utf8");

mkdirSync("public", { recursive: true });
mkdirSync("resources", { recursive: true });

writeFileSync("public/favicon.svg", svg);

const jobs: Array<[string, Buffer | string, number]> = [
  ["public/apple-touch-icon.png", svg, 180],
  ["resources/icon.png", svg, 1024],
];

for (const [out, input, size] of jobs) {
  await sharp(Buffer.from(input))
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(out);
  console.log(out);
}

// Android launcher icons. The adaptive foreground reuses the master SVG's own
// defs and monogram group, so the glyph outlines stay single-sourced.
const ANDROID_RES = "../android/android/app/src/main/res";
const defs = svgText.match(/<defs>[\s\S]*?<\/defs>/)?.[0];
const monogram = svgText.match(/<g id="monogram"[\s\S]*?<\/g>/)?.[0];
if (!defs || !monogram) {
  throw new Error("resources/icon.svg is missing its defs or monogram group.");
}

// Monogram geometry in the 512 tile, derived from the Comfortaa Bold outlines
// in resources/icon.svg: the ink centre is (256, 254) and no ink lies further
// than 192.05 tile units from it. The foreground scale maps that to a 32dp
// radius, inside the 33dp safe radius of the 108dp adaptive canvas.
const FOREGROUND_SCALE = 32 / 192.05;
const foregroundSvg = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108">${defs}` +
    `<g transform="translate(54 54) scale(${FOREGROUND_SCALE}) translate(-256 -254)">${monogram}</g></svg>`,
);

/** White circle used as a dest-in mask for the round launcher icon. */
function circleMask(size: number): Promise<Buffer> {
  return sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">` +
        `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/></svg>`,
    ),
  )
    .png()
    .toBuffer();
}

// [density, legacy launcher px, adaptive foreground px (108dp at that density)]
const DENSITIES = [
  ["mdpi", 48, 108],
  ["hdpi", 72, 162],
  ["xhdpi", 96, 216],
  ["xxhdpi", 144, 324],
  ["xxxhdpi", 192, 432],
] as const;

for (const [density, legacy, foreground] of DENSITIES) {
  const dir = `${ANDROID_RES}/mipmap-${density}`;
  mkdirSync(dir, { recursive: true });
  await sharp(Buffer.from(svg))
    .resize(legacy, legacy)
    .png({ compressionLevel: 9 })
    .toFile(`${dir}/ic_launcher.png`);
  const tile = await sharp(Buffer.from(svg))
    .resize(legacy * 4, legacy * 4)
    .png()
    .toBuffer();
  const masked = await sharp(tile)
    .composite([{ input: await circleMask(legacy * 4), blend: "dest-in" }])
    .png()
    .toBuffer();
  await sharp(masked)
    .resize(legacy, legacy)
    .png({ compressionLevel: 9 })
    .toFile(`${dir}/ic_launcher_round.png`);
  await sharp(Buffer.from(foregroundSvg))
    .resize(foreground, foreground)
    .png({ compressionLevel: 9 })
    .toFile(`${dir}/ic_launcher_foreground.png`);
  console.log(
    `${dir}/ic_launcher.png, ic_launcher_round.png, ic_launcher_foreground.png`,
  );
}

// Android splash screens. Every existing drawable*/splash.png is regenerated
// at its exact pixel dimensions: a flat #141210 field (the
// ic_launcher_background color) with the copper monogram centred, its ink
// height at a fifth of the shorter screen edge. The monogram ink measures
// 232.5 x 330 tile units around (256, 254), so the scale maps those 330 units
// to the target height and the translate centres the ink, not the tile.
const SPLASH_BACKGROUND = "#141210";
/** Monogram ink height as a fraction of min(width, height). */
const SPLASH_INK_HEIGHT_RATIO = 0.2;
/** Monogram ink bbox height in the 512 tile, measured from the outlines. */
const MONOGRAM_INK_HEIGHT = 330;

let splashes = 0;
for (const entry of readdirSync(ANDROID_RES, { withFileTypes: true })) {
  if (!entry.isDirectory() || !entry.name.startsWith("drawable")) continue;
  const splash = `${ANDROID_RES}/${entry.name}/splash.png`;
  if (!existsSync(splash)) continue;
  const { width, height } = await sharp(splash).metadata();
  if (!width || !height) {
    throw new Error(`Could not read the dimensions of ${splash}.`);
  }
  const scale =
    (SPLASH_INK_HEIGHT_RATIO * Math.min(width, height)) / MONOGRAM_INK_HEIGHT;
  const png = await sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
        defs +
        `<rect width="${width}" height="${height}" fill="${SPLASH_BACKGROUND}"/>` +
        `<g transform="translate(${width / 2} ${height / 2}) scale(${scale}) translate(-256 -254)">${monogram}</g>` +
        `</svg>`,
    ),
  )
    .png({ compressionLevel: 9 })
    .toBuffer();
  const rendered = await sharp(png).metadata();
  if (rendered.width !== width || rendered.height !== height) {
    throw new Error(
      `${splash} rendered at ${rendered.width}x${rendered.height}, expected ${width}x${height}.`,
    );
  }
  writeFileSync(splash, png);
  splashes += 1;
  console.log(`${splash} (${width}x${height})`);
}
if (splashes === 0) {
  throw new Error(`No drawable*/splash.png files found under ${ANDROID_RES}.`);
}
