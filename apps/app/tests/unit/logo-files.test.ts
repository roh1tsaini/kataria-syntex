import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (path: string) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const art = (svg: string) => ({
  box: /viewBox="([^"]+)"/.exec(svg)?.[1],
  path: / d="([^"]+)"/.exec(svg)?.[1],
});

test("the saved logo files are the logo the app draws", () => {
  const drawn = read("src/main/ui/components/brand.tsx")
    .split("<svg")
    .slice(1)
    .map(art);
  expect(drawn).toEqual([
    art(read("resources/logo/threads-full.svg")),
    art(read("resources/logo/threads-short.svg")),
  ]);
});
