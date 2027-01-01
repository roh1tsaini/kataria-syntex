/**
 * Generates every raster icon from the master SVG (resources/icon.svg):
 * - public/favicon.svg: copied verbatim
 * - public/apple-touch-icon.png: home-screen/bookmark icon (180px)
 * - resources/icon.png: 1024px source for electron-builder
 * - apps/android mipmap-* launcher icons: the legacy rounded-square tile, its
 *   circular crop, and the adaptive foreground (108dp canvas, monogram only,
 *   inside the 66dp safe circle every launcher mask preserves)
 * Run: bun run icons
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
