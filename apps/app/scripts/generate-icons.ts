/**
 * Generates every raster icon from the master SVG (resources/icon.svg):
 * - public/favicon.svg and resources/tray.png: the tile without its stitched
 *   border, which turns to noise at 16 and 20px
 * - public/apple-touch-icon.png: home-screen/bookmark icon (180px)
 * - resources/icon.png: 1024px source for electron-builder
 * - apps/android mipmap-* launcher icons: the legacy rounded-square tile, and
 *   the round and adaptive icons, whose stitches run in a ring because a round
 *   mask would cut the square border
 * Run: bun run icons
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";

const svg = readFileSync("resources/icon.svg");
const svgText = svg.toString("utf8");
const stitches = svgText.match(/\s*<rect id="stitches"[^>]*\/>/)?.[0];
const monogram = svgText.match(/<g id="monogram"[\s\S]*?<\/g>/)?.[0];
const tileColor = svgText.match(/<rect width="512"[^>]*fill="(#\w+)"/)?.[1];
if (!stitches || !monogram || !tileColor) {
  throw new Error(
    "resources/icon.svg is missing its tile, stitches or letter.",
  );
}
const plainSvg = Buffer.from(svgText.replace(stitches, ""));

mkdirSync("public", { recursive: true });
mkdirSync("resources", { recursive: true });

writeFileSync("public/favicon.svg", plainSvg);

const jobs: Array<[string, Buffer, number]> = [
  ["public/apple-touch-icon.png", svg, 180],
  ["resources/icon.png", svg, 1024],
  ["resources/tray.png", plainSvg, 64],
];

for (const [out, input, size] of jobs) {
  await sharp(input)
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(out);
  console.log(out);
}

// Android launcher icons. The adaptive foreground reuses the master SVG's own
// monogram group, so the outlines stay single-sourced.
const ANDROID_RES = "../android/android/app/src/main/res";

// A launcher may cut the icon to any shape, so the stitches run in a ring that
// stays inside the 33dp safe radius of the 108dp canvas. In the 512 tile no ink
// of the centred monogram lies further than 229.2 units from (256, 256); the
// scale maps that to 24.5dp, inside the ring.
const FOREGROUND_SCALE = 24.5 / 229.2;
const STITCHES = 30;
const foreground =
  `<circle cx="54" cy="54" r="30.5" fill="none" stroke="#fff" stroke-width="1.3" stroke-linecap="round" pathLength="${STITCHES * 10}" stroke-dasharray="6 4"/>` +
  `<g transform="translate(54 54) scale(${FOREGROUND_SCALE}) translate(-256 -256)">${monogram}</g>`;
const foregroundSvg = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108">${foreground}</svg>`,
);
// A launcher shows the middle 72dp.
const roundSvg = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="18 18 72 72"><circle cx="54" cy="54" r="36" fill="${tileColor}"/>${foreground}</svg>`,
);

// [density, legacy launcher px, adaptive foreground px (108dp at that density)]
const DENSITIES = [
  ["mdpi", 48, 108],
  ["hdpi", 72, 162],
  ["xhdpi", 96, 216],
  ["xxhdpi", 144, 324],
  ["xxxhdpi", 192, 432],
] as const;

for (const [density, legacy, adaptive] of DENSITIES) {
  const dir = `${ANDROID_RES}/mipmap-${density}`;
  mkdirSync(dir, { recursive: true });
  await sharp(svg)
    .resize(legacy, legacy)
    .png({ compressionLevel: 9 })
    .toFile(`${dir}/ic_launcher.png`);
  await sharp(roundSvg)
    .resize(legacy, legacy)
    .png({ compressionLevel: 9 })
    .toFile(`${dir}/ic_launcher_round.png`);
  await sharp(foregroundSvg)
    .resize(adaptive, adaptive)
    .png({ compressionLevel: 9 })
    .toFile(`${dir}/ic_launcher_foreground.png`);
  console.log(
    `${dir}/ic_launcher.png, ic_launcher_round.png, ic_launcher_foreground.png`,
  );
}
