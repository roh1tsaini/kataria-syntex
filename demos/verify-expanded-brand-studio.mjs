import { chromium } from "playwright";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const sourceHtmlPath = resolve("design-compare/brand-identity-compare.html");
const directory = resolve("demos/brand-studio-expanded-review");
mkdirSync(directory, { recursive: true });
const detached = resolve(directory, "standalone.html");
copyFileSync(sourceHtmlPath, detached);

const builtHtml = readFileSync(sourceHtmlPath, "utf8");
const expectedFontFaces = (builtHtml.match(/@font-face\s*\{/g) ?? []).length;
assert(expectedFontFaces > 0, "Expected at least one embedded @font-face rule");

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
const requests = [];
const errors = [];
page.on("request", (request) => {
  if (/^https?:/.test(request.url())) requests.push(request.url());
});
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});

await page.goto(pathToFileURL(detached).href);
await page.evaluate(() => document.fonts.ready);

const inventory = await page.evaluate(() => ({
  categories: [...(data.categories ?? [...new Set(data.directions.map((d) => d.category))])],
  directions: data.directions.map((value) => ({ ...value })),
  palettes: Object.keys(data.palettes),
  logos: Object.keys(data.logos),
  fonts: Object.keys(data.fonts),
  cards: Object.keys(data.cards),
  layouts: Object.keys(data.layouts),
  faces: [...document.fonts].map((font) => ({ family: font.family, status: font.status })),
}));

assert(inventory.directions.length > 0, "Expected directions > 0");
assert(inventory.palettes.length > 0, "Expected palettes > 0");
assert(inventory.logos.length > 0, "Expected logos > 0");
assert(inventory.fonts.length > 0, "Expected fonts > 0");
assert(inventory.cards.length > 0, "Expected cards > 0");
assert(inventory.layouts.length > 0, "Expected layouts > 0");
assert.equal(inventory.faces.length, expectedFontFaces, `Font face count mismatch: got ${inventory.faces.length}, expected ${expectedFontFaces}`);
assert(
  inventory.faces.every((font) => font.status === "loaded"),
  `Unloaded fonts: ${JSON.stringify(inventory.faces.filter((font) => font.status !== "loaded"))}`,
);

assert.equal(await page.locator("details.direction").count(), inventory.directions.length);
assert.equal(await page.locator(".overview > a").count(), inventory.directions.length);
assert.equal(await page.locator("#lettering .lettering-row").count(), inventory.logos.length);
assert.equal(await page.locator("#typography .font-card").count(), inventory.fonts.length);
assert.equal(await page.locator("details.direction[open]").count(), 1);

const secondDirection = inventory.directions[1] ?? inventory.directions[0];
const thirdDirection = inventory.directions[2] ?? secondDirection;
const testLogo = inventory.logos[inventory.logos.length - 1];
const testFont = inventory.fonts[inventory.fonts.length - 1];

// Overview tile opens its board
await page.locator(`.overview a[href="#${secondDirection.id}"]`).click();
assert.equal(await page.locator(`#${secondDirection.id}`).getAttribute("open"), "");

// Category filters hide non-matching tiles & groups and All restores everything
for (const category of inventory.categories) {
  const expectedCount = inventory.directions.filter((d) => d.category === category).length;
  await page.locator(`.filter-button[data-filter="${category}"]`).click();
  assert.equal(await page.locator(`.filter-button[data-filter="${category}"]`).getAttribute("aria-pressed"), "true");
  const visibleState = await page.evaluate(() => ({
    tiles: [...document.querySelectorAll(".overview > a")].filter((el) => !el.hidden).length,
    groups: [...document.querySelectorAll(".direction-group")].filter((el) => !el.hidden).map((el) => el.dataset.category),
  }));
  assert.equal(visibleState.tiles, expectedCount, `Filter ${category}: expected ${expectedCount} tiles, got ${visibleState.tiles}`);
  assert.deepEqual(visibleState.groups, [category], `Filter ${category}: unexpected visible groups`);
}
await page.locator('.filter-button[data-filter="all"]').click();
assert.equal(await page.locator('.filter-button[data-filter="all"]').getAttribute("aria-pressed"), "true");
const restoredState = await page.evaluate(() => ({
  tiles: [...document.querySelectorAll(".overview > a")].filter((el) => !el.hidden).length,
  groups: [...document.querySelectorAll(".direction-group")].filter((el) => !el.hidden).length,
}));
assert.equal(restoredState.tiles, inventory.directions.length);
assert.equal(restoredState.groups, inventory.categories.length);

// Collapse all and Expand all
await page.locator("#collapse-all").click();
assert.equal(await page.locator("details.direction[open]").count(), 0);
await page.locator("#expand-all").click();
assert.equal(await page.locator("details.direction[open]").count(), inventory.directions.length);

// SVG ID uniqueness, <use> resolution, and K/S pair identity
const svgCheck = await page.evaluate(() => {
  const ids = [...document.querySelectorAll("[id]")].map((element) => element.id);
  const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i);
  const missing = [...document.querySelectorAll("use")]
    .map((element) => element.getAttribute("href"))
    .filter((href) => !href || !document.getElementById(href.slice(1)));
  const pairs = Object.keys(data.logos).map((key) => {
    const full = [...document.getElementById("full-" + key).querySelectorAll("use")].map((node) => node.getAttribute("href"));
    const short = [...document.getElementById("short-" + key).querySelectorAll("use")].map((node) => node.getAttribute("href"));
    return { key, fullCount: full.length, shortCount: short.length, same: full.length >= 8 && short.length >= 2 && full[0] === short[0] && full[7] === short[1] };
  });
  return { duplicates, missing, pairs };
});
assert.deepEqual(svgCheck.duplicates, []);
assert.deepEqual(svgCheck.missing, []);
assert(
  svgCheck.pairs.every((pair) => pair.same),
  `Mismatched K/S pairs: ${JSON.stringify(svgCheck.pairs.filter((pair) => !pair.same))}`,
);

// Every direction preset updates mixer accurately including mono-proof logos
for (const direction of inventory.directions) {
  await page.selectOption("#mix-direction", direction.id);
  const actual = await page.evaluate(() => ({
    palette: document.getElementById("mix-palette").value,
    logo: document.getElementById("mix-logo").value,
    font: document.getElementById("mix-font").value,
    card: document.querySelector("#mix-preview .card-front").dataset.card,
    layout: document.querySelector("#mix-preview .website").dataset.layout,
    monoFull: document.querySelector("#mix-preview .mono-proof svg.full-logo use")?.getAttribute("href"),
    monoShort: document.querySelector("#mix-preview .mono-proof svg.short-logo use")?.getAttribute("href"),
    summary: document.getElementById("selection-text").value,
  }));
  for (const key of ["palette", "logo", "font", "card", "layout"]) assert.equal(actual[key], direction[key]);
  assert.equal(actual.monoFull, `#full-${direction.logo}`);
  assert.equal(actual.monoShort, `#short-${direction.logo}`);
  assert(actual.summary.includes("Category: " + direction.category));
}

// Every individual select updates custom mix cleanly
for (const [field, values] of Object.entries({
  palette: inventory.palettes,
  logo: inventory.logos,
  font: inventory.fonts,
  card: inventory.cards,
  layout: inventory.layouts,
})) {
  for (const value of values) {
    await page.selectOption("#mix-" + field, value);
    const actual = await page.evaluate((currentField) => ({
      custom: document.getElementById("mix-direction").value,
      state: state[currentField],
      logos: [...document.querySelectorAll("#mix-preview svg.logo use")].map((node) => node.getAttribute("href")),
      display: document.getElementById("mix-preview").style.getPropertyValue("--display"),
    }), field);
    assert.equal(actual.custom, "custom");
    assert.equal(actual.state, value);
    if (field === "logo") assert(actual.logos.every((href) => href.endsWith("-" + value)));
    if (field === "font") assert(actual.display.length > 2);
  }
}

// "Use in mixer" buttons in #lettering and #typography
await page.locator(`[data-use-logo="${testLogo}"]`).click();
assert.equal(await page.locator("#mix-logo").inputValue(), testLogo);
assert.equal(await page.locator("#mix-direction").inputValue(), "custom");
assert.equal(await page.evaluate(() => document.activeElement.id), "mix-logo");
assert(
  await page.evaluate(
    (logo) => [...document.querySelectorAll("#mix-preview svg.logo use")].every((node) => node.getAttribute("href").endsWith("-" + logo)),
    testLogo,
  ),
);

await page.locator(`[data-use-font="${testFont}"]`).click();
assert.equal(await page.locator("#mix-font").inputValue(), testFont);
assert.equal(await page.locator("#mix-direction").inputValue(), "custom");
assert.equal(await page.evaluate(() => document.activeElement.id), "mix-font");

// "Try this combination" button inside a direction board
await page.locator(`[data-start="${thirdDirection.id}"]`).click();
assert.equal(await page.locator("#mix-direction").inputValue(), thirdDirection.id);
assert.equal(await page.evaluate(() => document.activeElement.id), "mix-direction");

// Contrast >= 4.5:1 across all palettes x all layouts x both themes, plus all card styles, open boards, and overview tiles
const contrast = [];
const dimensions = [];
for (const theme of ["light", "dark"]) {
  await page.evaluate((nextTheme) => {
    document.documentElement.dataset.theme = nextTheme;
  }, theme);

  // Verify 1-colour print proof stays pure black ink on solid white paper regardless of theme
  const monoColors = await page.evaluate(() => {
    const el = document.querySelector("#mix-preview .mono-proof");
    const style = getComputedStyle(el);
    return { bg: style.backgroundColor, fg: style.color };
  });
  assert.equal(monoColors.bg, "rgb(255, 255, 255)", `${theme}: mono-proof must stay solid white`);
  assert.equal(monoColors.fg, "rgb(17, 17, 17)", `${theme}: mono-proof must stay black ink`);

  const overviewAndBoardsContrast = await page.evaluate(() => {
    const channels = (value) => {
      if (value.startsWith("color(srgb")) {
        return value.match(/[\d.]+/g).slice(0, 3).map((v) => Number(v) * 255);
      }
      return value.match(/[\d.]+/g).slice(0, 3).map(Number);
    };
    const luminance = (value) =>
      channels(value)
        .map((v) => {
          const n = v / 255;
          return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
        })
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const background = (element) => {
      const colour = getComputedStyle(element).backgroundColor;
      return (colour === "rgba(0, 0, 0, 0)" || colour === "transparent") && element.parentElement ? background(element.parentElement) : colour;
    };
    const items = [
      ...document.querySelectorAll(
        ".overview > a, .overview .overview-name, .overview .overview-category, .overview .short-logo, details.direction .logo-sheet, details.direction .mono-proof",
      ),
    ];
    return Math.min(
      ...items.map((element) => {
        const fg = luminance(getComputedStyle(element).color);
        const bg = luminance(background(element));
        return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      }),
    );
  });
  assert(overviewAndBoardsContrast >= 4.5, `${theme}/overview-and-boards: ${overviewAndBoardsContrast}`);
  contrast.push({ theme, palette: "overview-and-boards", layout: "tiles", minimum: overviewAndBoardsContrast });

  for (const palette of inventory.palettes) {
    await page.selectOption("#mix-palette", palette);
    for (const card of inventory.cards) {
      await page.selectOption("#mix-card", card);
      const cardContrast = await page.evaluate(() => {
        const channels = (value) => {
          if (value.startsWith("color(srgb")) {
            return value.match(/[\d.]+/g).slice(0, 3).map((v) => Number(v) * 255);
          }
          return value.match(/[\d.]+/g).slice(0, 3).map(Number);
        };
        const luminance = (value) =>
          channels(value)
            .map((v) => {
              const n = v / 255;
              return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
            })
            .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
        const background = (element) => {
          const colour = getComputedStyle(element).backgroundColor;
          return (colour === "rgba(0, 0, 0, 0)" || colour === "transparent") && element.parentElement ? background(element.parentElement) : colour;
        };
        const nodes = [...document.querySelectorAll("#mix-preview .card-front, #mix-preview .card-front .card-trade, #mix-preview .card-front svg")];
        return Math.min(
          ...nodes.map((element) => {
            const fg = luminance(getComputedStyle(element).color);
            const bg = luminance(background(element));
            return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
          }),
        );
      });
      assert(cardContrast >= 4.5, `${theme}/${palette}/card-${card}: ${cardContrast}`);
    }

    for (const layout of inventory.layouts) {
      await page.selectOption("#mix-layout", layout);
      const minimum = await page.evaluate(() => {
        const selectors = [
          ".card-face",
          ".card-front",
          ".card-back",
          ".mono-proof",
          ".mono-proof-label",
          ".site-action",
          ".paper-header",
          ".avatar",
          ".email-signature",
          ".social-banner",
          ".social-line",
          ".social-place",
          ".shade-face",
          ".envelope-face",
          ".hero-copy h4",
          ".hero-copy p",
        ];
        const channels = (value) => {
          if (value.startsWith("color(srgb")) {
            return value.match(/[\d.]+/g).slice(0, 3).map((v) => Number(v) * 255);
          }
          return value.match(/[\d.]+/g).slice(0, 3).map(Number);
        };
        const luminance = (value) =>
          channels(value)
            .map((v) => {
              const n = v / 255;
              return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
            })
            .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
        const background = (element) => {
          const colour = getComputedStyle(element).backgroundColor;
          return (colour === "rgba(0, 0, 0, 0)" || colour === "transparent") && element.parentElement ? background(element.parentElement) : colour;
        };
        const checks = selectors.flatMap((selector) =>
          [...document.querySelectorAll("#mix-preview " + selector)].map((element) => {
            const fg = luminance(getComputedStyle(element).color);
            const bg = luminance(background(element));
            return { selector, ratio: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) };
          }),
        );
        return Math.min(...checks.map((c) => c.ratio));
      });
      assert(minimum >= 4.5, `${theme}/${palette}/${layout}: ${minimum}`);
      contrast.push({ theme, palette, layout, minimum });
    }
  }

  // Zero horizontal overflow, zero clipped text, and card captions strictly below card faces
  for (const width of [320, 360, 390, 768, 850, 1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    const layoutAudit = await page.evaluate(() => {
      const clipped = [...document.querySelectorAll("p,h1,h2,h3,h4,summary,label,button,a,figcaption")]
        .filter((node) => node.getClientRects().length && node.scrollWidth > node.clientWidth + 2 && getComputedStyle(node).display !== "inline")
        .map((node) => ({ tag: node.tagName, text: node.textContent.slice(0, 50), client: node.clientWidth, scroll: node.scrollWidth }));
      const overlappingCaptions = [...document.querySelectorAll(".card-figure")]
        .filter((figure) => {
          const face = figure.querySelector(".card-face");
          const caption = figure.querySelector("figcaption");
          return face && caption && caption.getBoundingClientRect().top < face.getBoundingClientRect().bottom - 1;
        })
        .length;
      return {
        width: innerWidth,
        scroll: document.documentElement.scrollWidth,
        clipped,
        overlappingCaptions,
      };
    });
    assert(layoutAudit.scroll <= width, `${theme}/${width} overflow: ${JSON.stringify(layoutAudit)}`);
    assert.deepEqual(layoutAudit.clipped, [], `${theme}/${width} clipped: ${JSON.stringify(layoutAudit.clipped)}`);
    assert.equal(layoutAudit.overlappingCaptions, 0, `${theme}/${width} card captions overlap card face`);
    dimensions.push({ theme, width, overflow: layoutAudit.scroll - width });
  }
}

// Phone toggle & theme toggle
await page.setViewportSize({ width: 1440, height: 1000 });
await page.locator("#phone-toggle").click();
assert(await page.locator(".website").evaluateAll((sites) => sites.every((site) => site.dataset.phone === "true" && site.getBoundingClientRect().width <= 360)));
await page.locator("#phone-toggle").click();
assert(await page.locator(".website").evaluateAll((sites) => sites.every((site) => site.dataset.phone === "false")));
await page.locator("#theme-toggle").click();
assert.equal(await page.locator("#theme-toggle").getAttribute("aria-pressed"), "false");

// SVG & text downloads (dynamic direction and ink check)
await page.selectOption("#mix-direction", secondDirection.id);
await page.selectOption("#mix-logo", testLogo);
const expectedInk = await page.evaluate(() => data.palettes[state.palette].ink);
const downloads = [];
for (const kind of ["full", "short"]) {
  const pending = page.waitForEvent("download");
  await page.locator(`[data-download="${kind}"]`).click();
  const download = await pending;
  const destination = resolve(directory, download.suggestedFilename());
  await download.saveAs(destination);
  const content = readFileSync(destination, "utf8");
  assert(content.includes(`style="color:${expectedInk}"`), `Expected SVG ink ${expectedInk}`);
  const valid = await page.evaluate((svgText) => {
    const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
    return !doc.querySelector("parsererror") && [...doc.querySelectorAll("use")].every((node) => doc.getElementById(node.getAttribute("href").slice(1)));
  }, content);
  assert(valid, `Invalid exported ${kind} SVG`);
  downloads.push(download.suggestedFilename());
}

const pendingText = page.waitForEvent("download");
await page.locator("#save-choices").click();
const text = await pendingText;
await text.saveAs(resolve(directory, text.suggestedFilename()));
assert(readFileSync(resolve(directory, text.suggestedFilename()), "utf8").includes("\nCategory: Custom mix\n"));

// Clipboard fallback & focus ring
await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true }));
await page.locator("#copy-choices").click();
assert((await page.locator("#status").textContent()).includes("Choices selected"));
const selected = await page.locator("#selection-text").evaluate((element) => element.selectionEnd - element.selectionStart === element.value.length);
assert(selected);
await page.locator("#mix-palette").focus();
assert.equal(await page.locator("#mix-palette").evaluate((element) => getComputedStyle(element).outlineStyle), "solid");

// Reference review screenshots
await page.evaluate(() => {
  document.documentElement.dataset.theme = "light";
  document.querySelectorAll("details.direction").forEach((board, index) => {
    board.open = index === 0;
  });
  window.scrollTo(0, 0);
});
await page.screenshot({ path: resolve(directory, "desktop-final.png") });
await page.locator("#mix-preview").screenshot({ path: resolve(directory, "mix-final.png") });
await page.setViewportSize({ width: 320, height: 900 });
await page.selectOption("#mix-layout", "poster");
await page.locator("#mix-preview").screenshot({ path: resolve(directory, "mix-320.png") });
await page.evaluate(() => {
  document.documentElement.dataset.theme = "dark";
});
await page.locator("#mix-preview").screenshot({ path: resolve(directory, "mix-320-dark.png") });

// Progressive enhancement: native <details> works without JavaScript
const noJs = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 360, height: 900 } });
await noJs.goto(pathToFileURL(detached).href);
await noJs.locator(`#${thirdDirection.id} summary`).click();
assert.equal(await noJs.locator(`#${thirdDirection.id}`).getAttribute("open"), "");
assert.equal(await noJs.locator(`#${thirdDirection.id} .website`).isVisible(), true);
await noJs.close();

assert.deepEqual(requests, []);
assert.deepEqual(errors, []);

const report = {
  counts: {
    categories: inventory.categories.length,
    directions: inventory.directions.length,
    palettes: inventory.palettes.length,
    logos: inventory.logos.length,
    fontPairings: inventory.fonts.length,
    fontFamilies: inventory.faces.length,
    cardStyles: inventory.cards.length,
    websiteLayouts: inventory.layouts.length,
  },
  minimumSampleContrast: Math.min(...contrast.map((entry) => entry.minimum)),
  dimensions,
  downloads,
  externalRequests: requests,
  browserErrors: errors,
  svgPairs: svgCheck.pairs,
  offline: true,
  nativeDetailsWithoutJavaScript: true,
};
writeFileSync(resolve(directory, "verification.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
await browser.close();
