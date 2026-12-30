import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import { createSampleApi } from "../fixtures/sample-api";
import { serveSampleApi } from "./fixtures/serve-api";
import { colorRecipeTiles, pickTareItems, registerRows } from "./fixtures/app";

let sampleApi: ReturnType<typeof createSampleApi>;

test.beforeEach(async ({ page }) => {
  sampleApi = createSampleApi();
  await serveSampleApi(page, sampleApi);
});

test("failed initial loading can retry into an actionable empty list and list links support Back", async ({
  page,
}) => {
  let release: () => void = () => undefined;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const failLoad = async (route: Route) => {
    await pending;
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "internal_server_error" }),
    });
  };
  await page.route("**/api/masters/color/register?*", failLoad);
  await page.goto("/masters?list=color");
  await expect(
    page.getByRole("status", { name: "Loading colors" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add color", exact: true }),
  ).toBeDisabled();
  release();
  await expect(
    page.getByText("Something went wrong on our side. Try again in a moment."),
  ).toBeVisible();
  await page.unroute("**/api/masters/color/register?*", failLoad);
  await page.route(
    "**/api/masters/color/register?*",
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          records: [],
          count: 0,
          total: 0,
          nextCursor: null,
          prevCursor: null,
        }),
      }),
    { times: 1 },
  );
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByText("No colors yet", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add color", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Add color", exact: true }),
  ).toHaveCount(1);
  const tare = page
    .getByRole("navigation", { name: "Master lists" })
    .getByRole("link", { name: "Tare items", exact: true });
  await tare.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Tare items", exact: true }),
  ).toBeVisible();
  await page.goBack();
  await expect(
    page
      .getByRole("navigation", { name: "Master lists" })
      .getByRole("link", { name: "Colors", exact: true }),
  ).toHaveAttribute("aria-current", "page");
});

test("color recipes open as a list and keep both layouts virtualized", async ({
  page,
}) => {
  const total = 160;
  const records = Array.from({ length: total }, (_, index) => ({
    id: `bulk-recipe-${index}`,
    qualityId: "quality-1",
    denier: `${100 + (index % 20)}/48`,
    colorId: `bulk-color-${index}`,
    colorName: `Bulk shade ${String(index).padStart(3, "0")}`,
    note: `Bulk recipe note ${index}`,
    swatchHex: "#3d82b5",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  }));
  await page.route("**/api/color-recipes", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items: records }),
    });
  });
  await page.goto("/color-recipes");
  const list = page.locator(".color-recipe-grid");
  await expect(list).toHaveAttribute("data-view", "list");
  await expect(colorRecipeTiles(page).first()).toBeVisible();
  await expect.poll(() => colorRecipeTiles(page).count()).toBeLessThan(total);

  await page.getByRole("button", { name: "Grid", exact: true }).click();
  await expect(list).toHaveAttribute("data-view", "grid");
  await expect
    .poll(() =>
      page
        .locator(".color-recipe-grid-row")
        .first()
        .evaluate(
          (element) =>
            getComputedStyle(element).gridTemplateColumns.split(" ").length,
        ),
    )
    .toBeGreaterThan(1);
  await expect.poll(() => colorRecipeTiles(page).count()).toBeLessThan(total);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
  ).toBe(true);

  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(list).toHaveAttribute("data-view", "list");
});

test("seeded color recipes show woven yarn swatches and keep Scan color phone-only", async ({
  page,
  isMobile,
}) => {
  await page.goto("/color-recipes");
  const rows = colorRecipeTiles(page);
  await expect(rows).toHaveCount(3);
  const strips = rows.locator(".yarn-swatch");
  await expect(strips).toHaveCount(3);
  for (let index = 0; index < 3; index += 1) {
    await expect(strips.nth(index)).toBeVisible();
  }
  const strip = await strips.first().evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      background: style.backgroundImage,
      height: element.getBoundingClientRect().height,
      width: element.getBoundingClientRect().width,
    };
  });
  expect(strip.background).toContain("linear-gradient");
  expect(strip.height).toBeGreaterThanOrEqual(16);
  expect(strip.width).toBeGreaterThanOrEqual(48);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
  ).toBe(true);

  const form = page.locator('[data-work-page="color-recipe-form"]');
  const scan = form.getByRole("button", { name: "Scan color", exact: true });

  await page.getByRole("button", { name: "Add recipe", exact: true }).click();
  await expect(form).toBeVisible();
  if (isMobile) await expect(scan).toBeVisible();
  else await expect(scan).toHaveCount(0);
  await form.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(form).toBeHidden();

  await rows
    .filter({ hasText: "150/48" })
    .getByRole("button", { name: "Edit 150/48 · Maroon", exact: true })
    .click();
  await expect(form).toBeVisible();
  await expect(
    form.getByRole("group", { name: "Color swatch", exact: true }),
  ).toBeVisible();
  await expect(
    form.locator(".color-recipe-form-swatch.yarn-swatch"),
  ).toBeVisible();
  await expect(
    form.getByRole("button", { name: "Remove", exact: true }),
  ).toBeVisible();
  if (isMobile) await expect(scan).toBeVisible();
  else await expect(scan).toHaveCount(0);
});

async function solidPng(page: Page, hex: string) {
  const base64 = await page.evaluate((color) => {
    const canvas = document.createElement("canvas");
    canvas.width = 120;
    canvas.height = 120;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("2d canvas unavailable");
    context.fillStyle = color;
    context.fillRect(0, 0, canvas.width, canvas.height);
    return (canvas.toDataURL("image/png").split(",")[1] ?? "").trim();
  }, hex);
  return Buffer.from(base64, "base64");
}

async function stripCardPng(page: Page) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 240;
    canvas.height = 120;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("2d canvas unavailable");
    context.fillStyle = "#f0f0ee";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#b4373a";
    context.fillRect(20, 10, 90, 100);
    context.fillStyle = "#2f5aa8";
    context.fillRect(150, 10, 70, 100);
    return (canvas.toDataURL("image/png").split(",")[1] ?? "").trim();
  });
  return Buffer.from(base64, "base64");
}

async function yarnScenePng(
  page: Page,
  baseHex: string,
  cast: "neutral" | "warm" | "cool" = "neutral",
) {
  const base64 = await page.evaluate(
    ({ baseHex: hex, cast: light }) => {
      const width = 320;
      const height = 240;
      const base = Number.parseInt(hex.slice(1), 16);
      const baseRgb = [(base >> 16) & 255, (base >> 8) & 255, base & 255];
      const gains =
        light === "warm"
          ? [1.14, 1, 0.78]
          : light === "cool"
            ? [0.82, 0.98, 1.16]
            : [1, 1, 1];
      const srgbToLinear = (value: number) => {
        const v = Math.min(1, Math.max(0, value / 255));
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      const linearToSrgb = (value: number) => {
        const v = Math.min(1, Math.max(0, value));
        return (
          (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255
        );
      };
      const clamp = (value: number) =>
        Math.max(0, Math.min(255, Math.round(value)));
      const grain = (x: number, y: number, seed: number) => {
        const value =
          Math.sin(x * 12.9898 + y * 78.233 + seed * 37.719) * 43758.5453;
        return value - Math.floor(value);
      };
      const applyCast = (rgb: number[]) => {
        const linear = rgb.map(
          (value, index) => srgbToLinear(value) * (gains[index] ?? 1),
        );
        return [
          clamp(linearToSrgb(linear[0] ?? 0)),
          clamp(linearToSrgb(linear[1] ?? 0)),
          clamp(linearToSrgb(linear[2] ?? 0)),
        ];
      };
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("2d canvas unavailable");
      const image = context.createImageData(width, height);
      const background = [214, 212, 206];
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const inYarn = ((x - 168) / 104) ** 2 + ((y - 122) / 82) ** 2 <= 1;
          let rgb: number[];
          if (inYarn) {
            const phase =
              y * 1.05 + 0.28 * Math.sin(x * 0.085 + 0.4) + x * 0.06;
            const strand = Math.sin(phase);
            const value = grain(x, y, 3);
            const factor =
              strand < -0.52
                ? 0.56 + 0.12 * value
                : strand > 0.8
                  ? 1.04 + 0.06 * value
                  : 0.95 + 0.1 * value;
            rgb = baseRgb.map((channel) => (channel ?? 0) * factor);
            const sheen = grain(x, y, 11);
            if (sheen > 0.935) {
              const mix = 0.35 + 0.45 * grain(x, y, 12);
              rgb = rgb.map((channel) => channel + (255 - channel) * mix);
            } else if (sheen > 0.9) {
              rgb = rgb.map(
                (channel, index) =>
                  channel + ([250, 246, 238][index]! - channel) * 0.22,
              );
            }
          } else if (y > 190) {
            const value = 0.88 + 0.16 * grain(x * 0.1, y * 0.9, 32);
            rgb = [132 * value, 90 * value, 55 * value];
          } else if (x > 285) {
            const value = grain(x, y, 33) * 8 - 4;
            rgb = [56 + value, 88 + value, 126 + value];
          } else if (x < 105 && y > 110) {
            const value = grain(x, y, 35) * 6 - 3;
            rgb = [201 + value, 146 + value, 112 + value];
          } else if (y < 26 && x > 70 && x < 290) {
            const value = grain(x, y, 36) * 4 - 2;
            rgb = [48 + value, 50 + value, 56 + value];
          } else {
            const value = grain(x, y, 37) * 8 - 4;
            rgb = [
              background[0]! + value,
              background[1]! + value,
              background[2]! + value,
            ];
          }
          const casted = applyCast(rgb);
          const offset = (y * width + x) * 4;
          image.data[offset] = casted[0] ?? 0;
          image.data[offset + 1] = casted[1] ?? 0;
          image.data[offset + 2] = casted[2] ?? 0;
          image.data[offset + 3] = 255;
        }
      }
      context.putImageData(image, 0, 0);
      return (canvas.toDataURL("image/png").split(",")[1] ?? "").trim();
    },
    { baseHex, cast },
  );
  return Buffer.from(base64, "base64");
}

/**
 * Fake live camera feed for the yarn scanner: a canvas stream showing a
 * centered textured yarn hank on a busy table with two alternating exposures.
 */
async function installFakeYarnCamera(
  page: Page,
  baseHex: string,
  cast: "neutral" | "warm" | "cool" = "neutral",
) {
  await page.addInitScript(
    ({ baseHex: hex, cast: light }) => {
      const width = 320;
      const height = 320;
      const base = Number.parseInt(hex.slice(1), 16);
      const baseRgb = [(base >> 16) & 255, (base >> 8) & 255, base & 255];
      const gains =
        light === "warm"
          ? [1.14, 1, 0.78]
          : light === "cool"
            ? [0.82, 0.98, 1.16]
            : [1, 1, 1];
      const srgbToLinear = (value: number) => {
        const v = Math.min(1, Math.max(0, value / 255));
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      const linearToSrgb = (value: number) => {
        const v = Math.min(1, Math.max(0, value));
        return (
          (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255
        );
      };
      const clamp = (value: number) =>
        Math.max(0, Math.min(255, Math.round(value)));
      const grain = (x: number, y: number, seed: number) => {
        const value =
          Math.sin(x * 12.9898 + y * 78.233 + seed * 37.719) * 43758.5453;
        return value - Math.floor(value);
      };
      const applyCast = (rgb: number[], exposure: number) => {
        const linear = rgb.map(
          (value, index) =>
            srgbToLinear(value) * (gains[index] ?? 1) * exposure,
        );
        return [
          clamp(linearToSrgb(linear[0] ?? 0)),
          clamp(linearToSrgb(linear[1] ?? 0)),
          clamp(linearToSrgb(linear[2] ?? 0)),
        ];
      };
      const render = (exposure: number) => {
        const data = new Uint8ClampedArray(width * height * 4);
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const inYarn = ((x - 160) / 88) ** 2 + ((y - 160) / 88) ** 2 <= 1;
            let rgb: number[];
            if (inYarn) {
              const phase =
                y * 1.05 + 0.28 * Math.sin(x * 0.085 + 0.4) + x * 0.06;
              const strand = Math.sin(phase);
              const value = grain(x, y, 3);
              const factor =
                strand < -0.52
                  ? 0.56 + 0.12 * value
                  : strand > 0.8
                    ? 1.04 + 0.06 * value
                    : 0.95 + 0.1 * value;
              rgb = baseRgb.map((channel) => (channel ?? 0) * factor);
              const sheen = grain(x, y, 11);
              if (sheen > 0.935) {
                const mix = 0.35 + 0.45 * grain(x, y, 12);
                rgb = rgb.map((channel) => channel + (255 - channel) * mix);
              }
            } else if (y > 250) {
              const value = 0.88 + 0.16 * grain(x * 0.1, y * 0.9, 32);
              rgb = [132 * value, 90 * value, 55 * value];
            } else if (x > 270) {
              const value = grain(x, y, 33) * 8 - 4;
              rgb = [56 + value, 88 + value, 126 + value];
            } else if (x < 55 && y > 190) {
              const value = grain(x, y, 35) * 6 - 3;
              rgb = [201 + value, 146 + value, 112 + value];
            } else {
              const value = grain(x, y, 37) * 6 - 3;
              rgb = [214 + value, 212 + value, 206 + value];
            }
            const casted = applyCast(rgb, exposure);
            const offset = (y * width + x) * 4;
            data[offset] = casted[0] ?? 0;
            data[offset + 1] = casted[1] ?? 0;
            data[offset + 2] = casted[2] ?? 0;
            data[offset + 3] = 255;
          }
        }
        return data;
      };
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) return;
      const frames = [render(0.98), render(1.02)];
      let frameIndex = 0;
      const draw = () => {
        context.putImageData(
          new ImageData(frames[frameIndex % frames.length]!, width, height),
          0,
          0,
        );
        frameIndex += 1;
      };
      draw();
      window.setInterval(draw, 250);
      const stream = canvas.captureStream(10);
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
        configurable: true,
        value: async () => stream,
      });
    },
    { baseHex, cast },
  );
}

function hexToRgbCss(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255})`;
}

function maxHexChannelDiff(firstHex: string, secondHex: string): number {
  const first = Number.parseInt(firstHex.slice(1), 16);
  const second = Number.parseInt(secondHex.slice(1), 16);
  return Math.max(
    Math.abs(((first >> 16) & 255) - ((second >> 16) & 255)),
    Math.abs(((first >> 8) & 255) - ((second >> 8) & 255)),
    Math.abs((first & 255) - (second & 255)),
  );
}

async function nudgeSlider(
  page: Page,
  slider: Locator,
  key: "ArrowRight" | "ArrowLeft",
  times: number,
) {
  await slider.focus();
  for (let step = 0; step < times; step += 1) {
    await page.keyboard.press(key);
  }
}

test("phone color scanner auto-detects a photo, adjusts shade, saves the swatch and Remove clears it", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Color scanning is phone-only.");
  await page.goto("/color-recipes");
  const rows = colorRecipeTiles(page);
  await expect(rows).toHaveCount(3);
  await rows
    .filter({ hasText: "150/48" })
    .getByRole("button", { name: "Edit 150/48 · Maroon", exact: true })
    .click();
  const form = page.locator('[data-work-page="color-recipe-form"]');
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: "Scan color", exact: true }).click();

  const scanner = page.getByRole("dialog", {
    name: "Scan yarn color",
    exact: true,
  });
  await expect(scanner).toBeVisible();
  await expect(
    scanner.getByRole("button", { name: "Camera", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await scanner.getByRole("button", { name: "Photo", exact: true }).click();
  await expect(
    scanner.getByRole("button", { name: "Choose photo", exact: true }),
  ).toBeVisible();
  await scanner.locator('input[type="file"]').setInputFiles({
    name: "solid-swatch.png",
    mimeType: "image/png",
    buffer: await solidPng(page, "#c67736"),
  });
  const frame = scanner.locator(".yarn-photo-frame");
  await expect(frame).toBeVisible();

  // The photo is read automatically as soon as it loads, with a preview mask.
  const hexLabel = scanner.locator(".yarn-scanner-result-hex");
  await expect(hexLabel).toHaveText("#c67736");
  await expect(
    scanner.locator(".yarn-scanner-result .yarn-swatch"),
  ).toBeVisible();
  await expect(scanner.locator(".yarn-scanner-photo-status")).toHaveText(
    "Auto-detected",
  );
  const maskSize = await scanner
    .locator(".yarn-photo-mask")
    .evaluate((element) => {
      const canvas = element as HTMLCanvasElement;
      return { width: canvas.width, height: canvas.height };
    });
  expect(maskSize.width).toBeGreaterThan(0);
  expect(maskSize.height).toBeGreaterThan(0);

  const shade = scanner.getByRole("slider", { name: "Shade", exact: true });
  await expect(shade).toBeVisible();
  await expect(shade).toHaveValue("0");
  await expect(scanner.getByRole("slider")).toHaveCount(1);
  for (const removed of [
    "Reset",
    "Tune",
    "Auto",
    "Tap white card",
    "Reset light",
  ]) {
    await expect(
      scanner.getByRole("button", { name: removed, exact: true }),
    ).toHaveCount(0);
  }

  // One shade slider shifts the preview and returns to the automatic result.
  await nudgeSlider(page, shade, "ArrowRight", 10);
  await expect(shade).toHaveValue("10");
  await expect(hexLabel).not.toHaveText("#c67736");
  await nudgeSlider(page, shade, "ArrowLeft", 10);
  await expect(shade).toHaveValue("0");
  await expect(hexLabel).toHaveText("#c67736");

  // Save an adjusted shade and confirm the exact adjusted hex is stored.
  await nudgeSlider(page, shade, "ArrowRight", 10);
  await expect(hexLabel).toHaveText(/^#[0-9a-f]{6}$/);
  const adjustedHex = (await hexLabel.textContent())?.trim() ?? "";
  expect(adjustedHex).not.toBe("#c67736");
  await expect(scanner.locator(".yarn-scanner-result .yarn-swatch")).toHaveCSS(
    "background-color",
    hexToRgbCss(adjustedHex),
  );

  await scanner.getByRole("button", { name: "Use color", exact: true }).click();
  await expect(scanner).toBeHidden();
  await expect(form.locator(".color-recipe-form-swatch.yarn-swatch")).toHaveCSS(
    "background-color",
    hexToRgbCss(adjustedHex),
  );
  await form.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(form).toBeHidden();

  const savedRow = rows.filter({ hasText: "150/48" });
  await expect(savedRow.locator(".yarn-swatch")).toHaveCSS(
    "background-color",
    hexToRgbCss(adjustedHex),
  );
  const savedList = (await (
    await sampleApi.request("http://localhost/api/color-recipes")
  ).json()) as { items: Array<{ id: string; swatchHex: string | null }> };
  expect(
    savedList.items.find((item) => item.id === "test-recipe-1")?.swatchHex,
  ).toBe(adjustedHex);

  await savedRow
    .getByRole("button", { name: "Edit 150/48 · Maroon", exact: true })
    .click();
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(
    form.getByRole("button", { name: "Scan color", exact: true }),
  ).toBeVisible();
  await expect(form.locator(".color-recipe-form-swatch")).toHaveCount(0);
  await form.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(form).toBeHidden();
  await expect(savedRow.locator(".yarn-swatch")).toHaveCount(0);

  const clearedList = (await (
    await sampleApi.request("http://localhost/api/color-recipes")
  ).json()) as { items: Array<{ id: string; swatchHex: string | null }> };
  expect(
    clearedList.items.find((item) => item.id === "test-recipe-1")?.swatchHex,
  ).toBeNull();
});

test("phone color scanner auto-detects a multi-strip card and Change photo reads another", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Color scanning is phone-only.");
  await page.goto("/color-recipes");
  await expect(colorRecipeTiles(page)).toHaveCount(3);
  await page.getByRole("button", { name: "Add recipe", exact: true }).click();
  const form = page.locator('[data-work-page="color-recipe-form"]');
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: "Scan color", exact: true }).click();
  const scanner = page.getByRole("dialog", {
    name: "Scan yarn color",
    exact: true,
  });
  await expect(scanner).toBeVisible();
  await scanner.getByRole("button", { name: "Photo", exact: true }).click();
  await scanner.locator('input[type="file"]').setInputFiles({
    name: "strip-card.png",
    mimeType: "image/png",
    buffer: await stripCardPng(page),
  });
  await expect(scanner.locator(".yarn-photo-frame")).toBeVisible();
  const hexLabel = scanner.locator(".yarn-scanner-result-hex");
  await expect(hexLabel).toHaveText("#b4373a");
  await expect(
    scanner.getByRole("button", { name: "Auto", exact: true }),
  ).toHaveCount(0);
  await expect(scanner.getByRole("slider")).toHaveCount(1);

  await scanner.locator('input[type="file"]').setInputFiles({
    name: "blue-swatch.png",
    mimeType: "image/png",
    buffer: await solidPng(page, "#2f5aa8"),
  });
  await expect(hexLabel).toHaveText("#2f5aa8");
  await expect(
    scanner.getByRole("slider", { name: "Shade", exact: true }),
  ).toHaveValue("0");
  await page.keyboard.press("Escape");
  await expect(scanner).toBeHidden();
});

test("phone yarn scanner keeps focus and zero overflow in light and dark", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "phone",
    "Runs once at the 390 by 844 phone viewport.",
  );
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const scanLayout = () =>
    page.evaluate(() => {
      const scanner = document.querySelector<HTMLElement>(".yarn-scanner");
      if (!scanner) return null;
      const box = (selector: string) => {
        const element = scanner.querySelector<HTMLElement>(selector);
        if (!element) return null;
        const rect = element.getBoundingClientRect();
        return {
          top: rect.top,
          bottom: rect.bottom,
          left: rect.left,
          right: rect.right,
          width: rect.width,
          height: rect.height,
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
          scrollHeight: element.scrollHeight,
          clientHeight: element.clientHeight,
        };
      };
      const scannerRect = scanner.getBoundingClientRect();
      return {
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        pageOverflow:
          document.documentElement.scrollWidth > window.innerWidth + 1,
        scanner: {
          top: scannerRect.top,
          bottom: scannerRect.bottom,
          left: scannerRect.left,
          right: scannerRect.right,
          scrollWidth: scanner.scrollWidth,
          clientWidth: scanner.clientWidth,
          scrollHeight: scanner.scrollHeight,
          clientHeight: scanner.clientHeight,
        },
        header: box(".camera-scanner-header"),
        tabs: box(".yarn-scanner-tabs"),
        stage: box(".yarn-photo-stage"),
        photoFrame: box(".yarn-photo-frame"),
        tools: box(".yarn-scanner-photo-tools"),
        adjust: box(".yarn-scanner-adjust"),
        footer: box(".yarn-scanner-footer"),
        useColor: box(".yarn-scanner-use"),
      };
    });
  const expectFits = (
    layout: NonNullable<Awaited<ReturnType<typeof scanLayout>>>,
  ) => {
    expect(layout.pageOverflow).toBe(false);
    expect(layout.scanner.scrollWidth).toBeLessThanOrEqual(
      layout.scanner.clientWidth + 1,
    );
    expect(layout.scanner.scrollHeight).toBeLessThanOrEqual(
      layout.scanner.clientHeight + 1,
    );
    for (const box of [
      layout.header,
      layout.tabs,
      layout.stage,
      layout.photoFrame,
      layout.tools,
      layout.adjust,
      layout.footer,
      layout.useColor,
    ]) {
      expect(box).not.toBeNull();
      if (!box) continue;
      expect(box.left).toBeGreaterThanOrEqual(-1);
      expect(box.right).toBeLessThanOrEqual(layout.viewportWidth + 1);
      expect(box.top).toBeGreaterThanOrEqual(-1);
      expect(box.bottom).toBeLessThanOrEqual(layout.viewportHeight + 1);
      expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth + 1);
      expect(box.width).toBeGreaterThan(0);
      expect(box.height).toBeGreaterThan(0);
    }
    expect(layout.stage?.height ?? 0).toBeGreaterThan(120);
    expect(layout.photoFrame?.width ?? 0).toBeGreaterThan(80);
    expect(layout.photoFrame?.height ?? 0).toBeGreaterThan(80);
  };

  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/color-recipes");
    await expect(colorRecipeTiles(page)).toHaveCount(3);
    await page.getByRole("button", { name: "Add recipe", exact: true }).click();
    const form = page.locator('[data-work-page="color-recipe-form"]');
    await expect(form).toBeVisible();
    const scan = form.getByRole("button", { name: "Scan color", exact: true });
    await scan.click();
    const scanner = page.getByRole("dialog", {
      name: "Scan yarn color",
      exact: true,
    });
    await expect(scanner).toBeVisible();
    expect(
      await page.evaluate(() =>
        document.documentElement.classList.contains("dark"),
      ),
    ).toBe(theme === "dark");

    await expect
      .poll(() =>
        scanner.evaluate((element) => element.contains(document.activeElement)),
      )
      .toBe(true);
    for (let step = 0; step < 8; step += 1) {
      await page.keyboard.press("Tab");
      await expect
        .poll(() =>
          scanner.evaluate((element) =>
            element.contains(document.activeElement),
          ),
        )
        .toBe(true);
    }
    await page.keyboard.press("Shift+Tab");
    await expect
      .poll(() =>
        scanner.evaluate((element) => element.contains(document.activeElement)),
      )
      .toBe(true);

    await scanner.getByRole("button", { name: "Photo", exact: true }).click();
    await expect(
      scanner.getByRole("button", { name: "Photo", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await scanner.locator('input[type="file"]').setInputFiles({
      name: "theme-swatch.png",
      mimeType: "image/png",
      buffer: await solidPng(page, "#2f89c5"),
    });
    await expect(scanner.locator(".yarn-photo-frame")).toBeVisible();
    await expect(scanner.locator(".yarn-scanner-result-hex")).toHaveText(
      "#2f89c5",
    );
    await expect(
      scanner.getByRole("button", { name: "Use color", exact: true }),
    ).toBeEnabled();

    const layout = await scanLayout();
    expect(layout).not.toBeNull();
    if (layout) expectFits(layout);

    await page.keyboard.press("Escape");
    await expect(scanner).toBeHidden();
    await expect(form).toBeVisible();
    await expect(scan).toBeFocused();
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(form).toBeHidden();
  }
  expect(errors).toEqual([]);
});

test("phone yarn scanner fits a 360 by 640 screen with the single shade slider", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "phone",
    "Runs once in the phone project at 360 by 640.",
  );
  await page.setViewportSize({ width: 360, height: 640 });
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/color-recipes");
    await expect(colorRecipeTiles(page)).toHaveCount(3);
    await page.getByRole("button", { name: "Add recipe", exact: true }).click();
    const form = page.locator('[data-work-page="color-recipe-form"]');
    await expect(form).toBeVisible();
    await form.getByRole("button", { name: "Scan color", exact: true }).click();
    const scanner = page.getByRole("dialog", {
      name: "Scan yarn color",
      exact: true,
    });
    await expect(scanner).toBeVisible();
    await scanner.getByRole("button", { name: "Photo", exact: true }).click();
    await scanner.locator('input[type="file"]').setInputFiles({
      name: "small-swatch.png",
      mimeType: "image/png",
      buffer: await solidPng(page, "#2f89c5"),
    });
    await expect(scanner.locator(".yarn-photo-frame")).toBeVisible();
    await expect(scanner.locator(".yarn-scanner-result-hex")).toHaveText(
      "#2f89c5",
    );
    await expect(scanner.getByRole("slider")).toHaveCount(1);
    const measure = () =>
      scanner.evaluate((element) => {
        const stage = element.querySelector<HTMLElement>(".yarn-photo-stage");
        const photoFrame =
          element.querySelector<HTMLElement>(".yarn-photo-frame");
        const adjust = element.querySelector<HTMLElement>(
          ".yarn-scanner-adjust",
        );
        const shadeRow = element.querySelector<HTMLElement>(
          ".yarn-scanner-shade-row",
        );
        return {
          pageOverflow:
            document.documentElement.scrollWidth > window.innerWidth + 1,
          scannerOverflowX: element.scrollWidth > element.clientWidth + 1,
          scannerOverflowY: element.scrollHeight > element.clientHeight + 1,
          stageHeight: stage?.getBoundingClientRect().height ?? 0,
          frameWidth: photoFrame?.getBoundingClientRect().width ?? 0,
          frameHeight: photoFrame?.getBoundingClientRect().height ?? 0,
          adjustOverflowX: adjust
            ? adjust.scrollWidth > adjust.clientWidth + 1
            : false,
          shadeOverflowX: shadeRow
            ? shadeRow.scrollWidth > shadeRow.clientWidth + 1
            : false,
        };
      });
    const layout = await measure();
    expect(layout.pageOverflow).toBe(false);
    expect(layout.scannerOverflowX).toBe(false);
    expect(layout.scannerOverflowY).toBe(false);
    expect(layout.adjustOverflowX).toBe(false);
    expect(layout.shadeOverflowX).toBe(false);
    expect(layout.stageHeight).toBeGreaterThan(120);
    expect(layout.frameWidth).toBeGreaterThan(80);
    expect(layout.frameHeight).toBeGreaterThan(80);

    await page.keyboard.press("Escape");
    await expect(scanner).toBeHidden();
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(form).toBeHidden();
  }
});

test("phone yarn scanner reads a live fake camera feed and stays steady in light and dark", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "phone",
    "Runs once at the 390 by 844 phone viewport.",
  );
  await installFakeYarnCamera(page, "#b4373a", "neutral");
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/color-recipes");
    await expect(colorRecipeTiles(page)).toHaveCount(3);
    await page.getByRole("button", { name: "Add recipe", exact: true }).click();
    const form = page.locator('[data-work-page="color-recipe-form"]');
    await expect(form).toBeVisible();
    await form.getByRole("button", { name: "Scan color", exact: true }).click();
    const scanner = page.getByRole("dialog", {
      name: "Scan yarn color",
      exact: true,
    });
    await expect(scanner).toBeVisible();
    const stage = scanner.locator(".yarn-scanner-stage");
    await expect(stage).toHaveAttribute("data-camera-state", "ready");
    const hexLabel = scanner.locator(".yarn-scanner-result-hex");
    await expect
      .poll(async () => {
        const hex = (await hexLabel.textContent())?.trim() ?? "";
        return /^#[0-9a-f]{6}$/.test(hex)
          ? maxHexChannelDiff(hex, "#b4373a")
          : 999;
      })
      .toBeLessThan(45);
    await expect(
      scanner.getByRole("slider", { name: "Shade", exact: true }),
    ).toHaveValue("0");
    await expect(scanner.getByRole("slider")).toHaveCount(1);
    await expect(
      scanner.getByRole("button", { name: "Use color", exact: true }),
    ).toBeEnabled();
    const firstHex = (await hexLabel.textContent())?.trim() ?? "";
    await page.waitForTimeout(700);
    const secondHex = (await hexLabel.textContent())?.trim() ?? "";
    expect(maxHexChannelDiff(firstHex, secondHex)).toBeLessThanOrEqual(24);
    expect(maxHexChannelDiff(secondHex, "#b4373a")).toBeLessThan(45);

    await page.keyboard.press("Escape");
    await expect(scanner).toBeHidden();
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(form).toBeHidden();
  }
});

async function fits(page: Page) {
  const overflow = await page
    .locator(
      // The list switcher scrolls sideways on phone by design.
      ".master-field-grid, .master-subsection, .master-table td, .receipt-card, .color-recipe-tile, .work-page-form",
    )
    .evaluateAll((elements) =>
      elements
        .filter(
          (element) =>
            element.getClientRects().length &&
            element.scrollWidth > element.clientWidth + 1,
        )
        .map((element) => ({
          text: element.textContent,
          width: element.clientWidth,
          scroll: element.scrollWidth,
          children: [...element.children].map((child) => ({
            tag: child.tagName,
            cls: child.className,
            width: child.clientWidth,
            scroll: child.scrollWidth,
            rect: child.getBoundingClientRect().toJSON(),
          })),
        })),
    );
  expect(overflow).toEqual([]);
}

async function expectCompanySwitcher(page: Page, name: string) {
  const phone = (page.viewportSize()?.width ?? 1440) < 768;
  if (phone) {
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  }
  await expect(
    page.getByRole("combobox", {
      name: `Company: ${name}`,
      exact: true,
    }),
  ).toBeVisible();
  if (phone) {
    await page.keyboard.press("Escape");
    await expect(page.locator(".shell-nav-drawer")).toBeHidden();
  }
}

test("company details validate, survive a failed save and update the switcher", async ({
  page,
}) => {
  await page.goto("/masters");
  await page
    .getByRole("button", { name: "Edit Kataria Syntex", exact: true })
    .click();
  const form = page.locator('[data-work-page="master-form"]');
  // Save stays enabled on every edit, like the other work forms.
  await expect(
    form.getByRole("button", { name: "Save changes" }),
  ).toBeEnabled();
  await form.getByLabel("Name", { exact: true }).fill("  Kataria Syntex  ");
  await expect(
    form.getByRole("button", { name: "Save changes" }),
  ).toBeEnabled();
  await form.getByLabel("Name", { exact: true }).fill("Kataria Syntex Trading");
  await expect(
    form.getByRole("button", { name: "Save changes" }),
  ).toBeEnabled();
  await form.getByLabel("Address", { exact: true }).fill("Factory road, Surat");
  await form.getByLabel("Phone number 1", { exact: true }).fill("9876543210");
  await form.getByRole("button", { name: "Add phone", exact: true }).click();
  await form.getByLabel("Phone number 2", { exact: true }).fill("9876543211");
  await form
    .getByLabel("Email", { exact: true })
    .fill("accounts@katariasyntex.com");
  await form
    .getByLabel("Website", { exact: true })
    .fill("https://katariasyntex.com");
  await form.getByLabel("GST number", { exact: true }).fill("BAD");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(
    page.locator(".toast-slot", { hasText: "Enter a 15-character GSTIN." }),
  ).toBeVisible();
  await expect(form.getByLabel("GST number", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await form.getByLabel("GST number", { exact: true }).fill("24ABCDE1234F1Z5");
  await form.getByLabel("PAN number", { exact: true }).fill("ABCDE1234F");
  await page.route(
    "**/api/masters/company/*",
    async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "internal_server_error" }),
      });
    },
    { times: 1 },
  );
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(
    page.locator(".toast-slot", {
      hasText: "Something went wrong on our side. Try again in a moment.",
    }),
  ).toBeVisible();
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue(
    "Kataria Syntex Trading",
  );
  await fits(page);
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form).not.toBeVisible();
  await expect(
    page.getByText("9876543210, 9876543211 · accounts@katariasyntex.com"),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Edit Kataria Syntex Trading", exact: true })
    .click();
  await expect(form.getByLabel("Phone number 1", { exact: true })).toHaveValue(
    "9876543210",
  );
  await expect(form.getByLabel("Phone number 2", { exact: true })).toHaveValue(
    "9876543211",
  );
  await expect(form.getByLabel("Email", { exact: true })).toHaveValue(
    "accounts@katariasyntex.com",
  );
  await expect(form.getByLabel("Website", { exact: true })).toHaveValue(
    "https://katariasyntex.com",
  );
  await form.getByRole("button", { name: "Close", exact: true }).click();
  await expect(form).not.toBeVisible();
  await expectCompanySwitcher(page, "Kataria Syntex Trading");
});

test("a party's addresses add, edit, remove and persist as plain text", async ({
  page,
}) => {
  await page.goto("/masters?list=party");
  await page.getByRole("button", { name: "Add party", exact: true }).click();
  const form = page.locator('[data-work-page="master-form"]');
  await form.getByLabel("Name", { exact: true }).fill("Surat Dyeing Works");
  for (const [index, address] of ["Factory road", "Ring road"].entries()) {
    await form
      .getByRole("button", { name: "Add address", exact: true })
      .click();
    const field = form.getByLabel(`Address ${index + 1}`, { exact: true });
    await expect(field).toBeFocused();
    await field.fill(address);
  }
  await fits(page);
  await form.getByRole("button", { name: "Add party", exact: true }).click();
  await expect(form).not.toBeVisible();

  const edit = page.getByRole("button", {
    name: "Edit Surat Dyeing Works",
    exact: true,
  });
  await edit.click();
  const first = form.getByLabel("Address 1", { exact: true });
  const second = form.getByLabel("Address 2", { exact: true });
  await expect(first).toHaveValue("Factory road");
  await expect(second).toHaveValue("Ring road");
  await second.fill("Ring road updated");
  await form
    .getByRole("button", { name: "Remove address 1", exact: true })
    .click();
  await expect(second).toHaveCount(0);
  await form.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(form).not.toBeVisible();

  await edit.click();
  await expect(first).toHaveValue("Ring road updated");
  await expect(second).toHaveCount(0);
});

test("the Colors form saves and renames a color by its name", async ({
  page,
}) => {
  await page.goto("/masters?list=color");
  await page.getByRole("button", { name: "Add color", exact: true }).click();
  const form = page.locator('[data-work-page="master-form"]');
  await expect(
    form.getByRole("heading", { name: "Add color", exact: true }),
  ).toBeVisible();
  const nameField = form.getByLabel("Name", { exact: true });
  await expect(nameField).toBeVisible();
  await expect(nameField).toHaveAttribute("maxlength", "120");
  await nameField.fill("Test Maroon 2");
  await fits(page);
  await form.getByRole("button", { name: "Add color", exact: true }).click();
  await expect(form).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Edit Test Maroon 2", exact: true }),
  ).toBeVisible();

  // The edit form renames the color.
  await page
    .getByRole("button", { name: "Edit Test Maroon 2", exact: true })
    .click();
  const edit = page.locator('[data-work-page="master-form"]');
  await expect(
    edit.getByRole("heading", { name: "Edit color", exact: true }),
  ).toBeVisible();
  await expect(edit.getByLabel("Name", { exact: true })).toHaveValue(
    "Test Maroon 2",
  );
  await edit.getByLabel("Name", { exact: true }).fill("Test Maroon 3");
  await edit.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(edit).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Edit Test Maroon 3", exact: true }),
  ).toBeVisible();
});

test("tare item master saves a kg weight and applies-to choice", async ({
  page,
}) => {
  await page.goto("/masters?list=tare_item");
  await page
    .getByRole("button", { name: "Add tare item", exact: true })
    .click();
  const form = page.locator('[data-work-page="master-form"]');
  const name = form.getByLabel("Name", { exact: true });
  const weight = form.getByRole("textbox", {
    name: "Weight (kg)",
    exact: true,
  });
  await expect(weight).toHaveAttribute("inputmode", "decimal");
  const appliesTo = form.getByRole("radiogroup", {
    name: "Applies to",
    exact: true,
  });
  const perCone = appliesTo.getByRole("radio", {
    name: "Per cone",
    exact: true,
  });
  const perRow = appliesTo.getByRole("radio", {
    name: "Per row",
    exact: true,
  });
  await expect(perCone).toBeChecked();
  await expect(perRow).not.toBeChecked();
  // The tick-wise choice keeps native radio keyboard behavior.
  await perCone.focus();
  await page.keyboard.press("ArrowDown");
  await expect(perRow).toBeChecked();
  await expect(perCone).not.toBeChecked();
  await perCone.click();
  await expect(perCone).toBeChecked();
  await name.fill("Measured tube");
  await weight.fill("0.025");
  await perRow.click();
  await expect(perRow).toBeChecked();
  await expect(perCone).not.toBeChecked();
  await fits(page);
  await form.getByRole("button", { name: "Add tare item" }).click();
  await expect(form).not.toBeVisible();
  const savedRow = registerRows(page).filter({ hasText: "Measured tube" });
  await expect(savedRow).toHaveCount(1);
  await expect(savedRow).toContainText("0.025 kg · Per row");
  await expect(savedRow).not.toContainText("25 g");
  await page
    .getByRole("button", { name: "Edit Measured tube", exact: true })
    .click();
  const edit = page.locator('[data-work-page="master-form"]');
  await expect(
    edit.getByRole("textbox", { name: "Weight (kg)", exact: true }),
  ).toHaveValue("0.025");
  await expect(
    edit
      .getByRole("radiogroup", { name: "Applies to", exact: true })
      .getByRole("radio", { name: "Per row", exact: true }),
  ).toBeChecked();
  await edit.getByRole("button", { name: "Close", exact: true }).click();
  await expect(edit).toBeHidden();

  // A blank weight saves and reads as 0 kg with the default Per cone.
  await page
    .getByRole("button", { name: "Add tare item", exact: true })
    .click();
  const blankForm = page.locator('[data-work-page="master-form"]');
  await blankForm.getByLabel("Name", { exact: true }).fill("Unmeasured tube");
  await blankForm.getByRole("button", { name: "Add tare item" }).click();
  await expect(blankForm).not.toBeVisible();
  const blankRow = registerRows(page).filter({ hasText: "Unmeasured tube" });
  await expect(blankRow).toHaveCount(1);
  await expect(blankRow).toContainText("0 kg · Per cone");
  await expect(blankRow).not.toContainText("0 g");
});

test("denier creation updates entry pickers and master searches show an empty result", async ({
  page,
  isMobile,
}) => {
  await page.goto("/masters?list=quality");
  await page
    .getByRole("button", { name: "Add denier / quality", exact: true })
    .click();
  const form = page.locator('[data-work-page="master-form"]');
  const nameField = form.getByLabel("Name", { exact: true });
  await expect(nameField).toHaveAttribute("maxlength", "120");
  await nameField.fill("600/192");
  await form.getByRole("button", { name: "Add denier / quality" }).click();
  await expect(form).not.toBeVisible();
  if (!isMobile) {
    // An empty result is what the wide list's own field reaches; phone has no
    // field to type in, so the list keeps every denier.
    const search = page.getByRole("searchbox");
    await search.fill("not-a-denier");
    await expect(
      page.getByText("No matching records", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Clear all", exact: true }).click();
  }
  await expect(
    page.getByRole("button", { name: "Edit 600/192", exact: true }),
  ).toBeVisible();
  await page.goto("/challans?task=new");
  const challanForm = page.locator('[data-work-page="challan-form"]');
  await expect(challanForm).toBeVisible();
  // The new denier reaches the challan picker: wide types into the field,
  // phone picks the name from the opened list.
  const denier = challanForm.getByRole("combobox", {
    name: "Denier, New yarn 1",
    exact: true,
  });
  if (isMobile) await denier.click();
  else await denier.fill("600");
  await expect(
    page.getByRole("option", { name: "600/192", exact: true }),
  ).toBeVisible();
});

test("masters remain within the viewport across skins, modes and doubled text", async ({
  page,
}, testInfo) => {
  await page.goto("/masters?list=party");
  await page
    .getByRole("button", {
      name: "Edit Mahavir Polyester and Yarn Trading",
      exact: true,
    })
    .click();
  const form = page.locator('[data-work-page="master-form"]');
  await form
    .getByLabel("Name", { exact: true })
    .fill("Long party name, Industrial estate, Ring road, Surat, Gujarat");
  for (const skin of ["indigo", "blue", "green", "slate", "black"]) {
    for (const dark of [false, true]) {
      await page.evaluate(
        ({ skin, dark }) => {
          document.documentElement.dataset.skin = skin;
          document.documentElement.classList.toggle("dark", dark);
        },
        { skin, dark },
      );
      await fits(page);
    }
  }
  await page.screenshot({ path: testInfo.outputPath("masters.png") });
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  await fits(page);
  await expect(
    form.getByRole("button", { name: "Save changes" }),
  ).toBeVisible();
});

async function expectActiveMasterTabVisible(page: Page, label: string) {
  const link = page
    .getByRole("navigation", { name: "Master lists" })
    .getByRole("link", { name: label, exact: true });
  await expect(link).toHaveAttribute("aria-current", "page");
  await expect
    .poll(async () => {
      return page.evaluate(() => {
        const strip = document.querySelector(".master-list-nav");
        const active = strip?.querySelector('a[aria-current="page"]');
        if (!strip || !active) return null;
        const sr = strip.getBoundingClientRect();
        const ar = active.getBoundingClientRect();
        return {
          inStripLeft: ar.left >= sr.left - 1,
          inStripRight: ar.right <= sr.right + 1,
          inViewportLeft: ar.left >= -1,
          inViewportRight: ar.right <= window.innerWidth + 1,
        };
      });
    })
    .toEqual({
      inStripLeft: true,
      inStripRight: true,
      inViewportLeft: true,
      inViewportRight: true,
    });
}

test("narrow 320px dark 20 px text keeps active master tab visible on direct load and Back and keeps the card three-dot menu on the title row", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "narrow-phone",
    "Covers the narrow 320px phone layout at 20 px text.",
  );
  await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => {
    localStorage.setItem("threads-text-size.v1", "20");
  });

  // Direct load Colors: active tab is visible and Maroon's card keeps its
  // three-dot menu on the title row beside the name. A color holds only its
  // name, so the card carries no details line.
  await page.goto("/masters?list=color");
  await expect(
    page.getByRole("button", { name: "Edit Maroon", exact: true }),
  ).toBeVisible();
  await expectActiveMasterTabVisible(page, "Colors");

  const colorLayout = await page.evaluate(() => {
    const cards = [...document.querySelectorAll(".receipt-card")];
    const maroon = cards.find((card) => card.textContent?.includes("Maroon"));
    const title = maroon?.querySelector(".receipt-title");
    // Every card action lives inside the one three-dot trigger now.
    const more = maroon?.querySelector(".register-more-button");
    const titleRect = title?.getBoundingClientRect();
    const moreRect = more?.getBoundingClientRect();
    const cardRect = maroon?.getBoundingClientRect();
    const cardRects = cards
      .map((card) => card.getBoundingClientRect())
      .sort((a, b) => a.top - b.top);
    const overlaps = cardRects.some(
      (rect, idx) => idx > 0 && rect.top < cardRects[idx - 1].bottom - 1,
    );
    return {
      pageOverflow:
        document.documentElement.scrollWidth > window.innerWidth + 1,
      cardOverflow: maroon ? maroon.scrollWidth > maroon.clientWidth + 1 : true,
      hasDetailsLine: Boolean(maroon?.querySelector(".master-card-info")),
      // The menu shares the title row: their boxes overlap vertically and
      // the menu hugs the card's right padding instead of sitting in a
      // footer row below the name.
      menuOnTitleRow:
        moreRect && titleRect
          ? moreRect.top < titleRect.bottom - 1 &&
            moreRect.bottom > titleRect.top + 1
          : false,
      menuRightAligned:
        moreRect && cardRect ? cardRect.right - moreRect.right <= 16 : false,
      menuHeight: moreRect?.height ?? 0,
      overlaps,
    };
  });
  expect(colorLayout.pageOverflow).toBe(false);
  expect(colorLayout.cardOverflow).toBe(false);
  expect(colorLayout.hasDetailsLine).toBe(false);
  expect(colorLayout.menuOnTitleRow).toBe(true);
  expect(colorLayout.menuRightAligned).toBe(true);
  expect(colorLayout.menuHeight).toBeGreaterThanOrEqual(44);
  expect(colorLayout.overlaps).toBe(false);

  // Scroll the main view down, open Edit Maroon, then close it: main scroll stays restored and Colors stays visible.
  const scrolledBefore = await page.evaluate(() => {
    const scroller =
      document.querySelector<HTMLElement>(".app-main") ??
      document.scrollingElement;
    if (!scroller) return 0;
    scroller.scrollTop = 90;
    return scroller.scrollTop;
  });
  await page.getByRole("button", { name: "Edit Maroon", exact: true }).click();
  await expect(page.locator('[data-work-page="master-form"]')).toBeVisible();
  await page
    .locator('[data-work-page="master-form"]')
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await expect(page.locator('[data-work-page="master-form"]')).toBeHidden();
  await expectActiveMasterTabVisible(page, "Colors");
  const scrolledAfter = await page.evaluate(() => {
    const scroller =
      document.querySelector<HTMLElement>(".app-main") ??
      document.scrollingElement;
    return scroller?.scrollTop ?? 0;
  });
  if (scrolledBefore > 0) {
    expect(Math.abs(scrolledAfter - scrolledBefore)).toBeLessThanOrEqual(4);
  }

  // Direct load Tare items and navigate Back to Colors: active tab stays visible on both.
  await page.goto("/masters?list=tare_item");
  await expect(
    page.getByRole("heading", { name: "Tare items", exact: true }),
  ).toBeVisible();
  await expectActiveMasterTabVisible(page, "Tare items");
  const tareLayout = await page.evaluate(() => {
    const cards = [...document.querySelectorAll(".receipt-card")];
    const first = cards[0];
    const title = first?.querySelector(".receipt-title");
    const info = first?.querySelector(".master-card-info");
    // Every card action lives inside the one three-dot trigger now.
    const more = first?.querySelector(".register-more-button");
    const titleRect = title?.getBoundingClientRect();
    const infoRect = info?.getBoundingClientRect();
    const moreRect = more?.getBoundingClientRect();
    const cardRects = cards
      .map((card) => card.getBoundingClientRect())
      .sort((a, b) => a.top - b.top);
    return {
      pageOverflow:
        document.documentElement.scrollWidth > window.innerWidth + 1,
      cardOverflow: first ? first.scrollWidth > first.clientWidth + 1 : true,
      // The menu sits on the title row beside the name and its weight line,
      // and the text block never runs under it.
      menuOnTitleRow:
        moreRect && titleRect
          ? moreRect.top < titleRect.bottom - 1 &&
            moreRect.bottom > titleRect.top + 1
          : false,
      textClearOfMenu:
        moreRect && infoRect ? infoRect.right <= moreRect.left + 1 : false,
      menuHeight: moreRect?.height ?? 0,
      overlaps: cardRects.some(
        (rect, idx) => idx > 0 && rect.top < cardRects[idx - 1].bottom - 1,
      ),
    };
  });
  expect(tareLayout.pageOverflow).toBe(false);
  expect(tareLayout.cardOverflow).toBe(false);
  expect(tareLayout.menuOnTitleRow).toBe(true);
  expect(tareLayout.textClearOfMenu).toBe(true);
  expect(tareLayout.menuHeight).toBeGreaterThanOrEqual(44);
  expect(tareLayout.overlaps).toBe(false);

  await page.goBack();
  await expectActiveMasterTabVisible(page, "Colors");
});

test("master tabs stay visible across viewports and keyboard navigation", async ({
  page,
}) => {
  await page.goto("/masters?list=color");
  await expect(
    page.getByRole("button", { name: "Edit Maroon", exact: true }),
  ).toBeVisible();
  await expectActiveMasterTabVisible(page, "Colors");

  // Keyboard navigation between Colors and Tare items keeps the active tab visible.
  const nav = page.getByRole("navigation", { name: "Master lists" });
  const colorLink = nav.getByRole("link", { name: "Colors", exact: true });
  const qualityLink = nav.getByRole("link", {
    name: "Denier / quality",
    exact: true,
  });
  await colorLink.focus();
  await page.keyboard.press("Tab");
  await expect(qualityLink).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    nav.getByRole("link", { name: "Tare items", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Tare items", exact: true }),
  ).toBeVisible();
  await expectActiveMasterTabVisible(page, "Tare items");

  await page.keyboard.press("Shift+Tab");
  await expect(qualityLink).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(colorLink).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Colors", exact: true }),
  ).toBeVisible();
  await expectActiveMasterTabVisible(page, "Colors");
});

test("wide masters puts the chips above one row of search, sort and Add; phone keeps its floating controls", async ({
  page,
  isMobile,
}) => {
  await page.goto("/masters");
  await expect(
    page.getByRole("button", { name: "Edit Kataria Syntex", exact: true }),
  ).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Master lists" });
  const chips = page.locator(".master-list-nav");
  const card = page.locator(".master-register");
  if (isMobile) {
    // Phone keeps its own layout: no inline toolbar, the floating Sort circle
    // beside Search and the floating Add action, with the chips above the card.
    await expect(page.locator(".register-toolbar")).toHaveCount(0);
    await expect(page.locator(".register-search")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Sort", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Add company", exact: true }),
    ).toBeVisible();
    const navBox = await nav.boundingBox();
    const cardBox = await card.boundingBox();
    expect(navBox).not.toBeNull();
    expect(cardBox).not.toBeNull();
    expect((navBox?.y ?? 0) + (navBox?.height ?? 0)).toBeLessThanOrEqual(
      (cardBox?.y ?? 0) + 1,
    );
    return;
  }
  // Wide: the chip tabs sit above one controls row holding the search field,
  // the full sort select and the Add action.
  const toolbar = page.locator(".register-toolbar");
  await expect(toolbar).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search companies" });
  const searchField = page.locator(".register-search");
  const sort = page.getByRole("combobox", {
    name: "Sort records",
    exact: true,
  });
  const add = page.getByRole("button", { name: "Add company", exact: true });
  const heading = page.locator(".register-heading");
  await expect(search).toBeVisible();
  await expect(sort).toBeVisible();
  await expect(sort).toContainText("Name: A to Z");
  await expect(add).toBeVisible();
  await expect(page.locator(".register-result-count")).toHaveText(
    "2 companies",
  );
  // The page transition settles before the boxes are compared.
  await expect
    .poll(async () => {
      const [listBox, searchBox] = await Promise.all([
        card.boundingBox(),
        searchField.boundingBox(),
      ]);
      return listBox && searchBox
        ? Math.abs(searchBox.x - listBox.x)
        : Number.POSITIVE_INFINITY;
    })
    .toBeLessThanOrEqual(1);
  const [navBox, searchBox, sortBox, headingBox, addBox, cardBox] =
    await Promise.all([
      chips.boundingBox(),
      searchField.boundingBox(),
      sort.boundingBox(),
      heading.boundingBox(),
      add.boundingBox(),
      card.boundingBox(),
    ]);
  if (!navBox || !searchBox || !sortBox || !headingBox || !addBox || !cardBox)
    throw new Error("Expected the Masters layout boxes");
  // The chips row sits above the controls row, which sits above the card.
  expect(navBox.y + navBox.height).toBeLessThanOrEqual(searchBox.y + 1);
  expect(searchBox.y + searchBox.height).toBeLessThanOrEqual(cardBox.y + 1);
  // Search, sort, count pill and Add share one row.
  const centers = [searchBox, sortBox, headingBox, addBox].map(
    (box) => box.y + box.height / 2,
  );
  for (const center of centers)
    expect(Math.abs(center - centers[0])).toBeLessThanOrEqual(1.5);
  // The row shares the card's two edges: search starts on its left edge and
  // Add ends on its right edge.
  expect(Math.abs(searchBox.x - cardBox.x)).toBeLessThanOrEqual(1);
  expect(
    Math.abs(addBox.x + addBox.width - (cardBox.x + cardBox.width)),
  ).toBeLessThanOrEqual(1);
  // The full sort select reorders the list.
  await sort.click();
  await page.getByRole("option", { name: "Name: Z to A", exact: true }).click();
  await expect(sort).toContainText("Name: Z to A");
  await expect(page.locator(".data-table tbody tr").first()).toContainText(
    "Second test company",
  );
});

test("masters bounds cache to five pages and restores earlier records on upward scroll", async ({
  page,
}) => {
  const allColors = Array.from({ length: 264 }, (_, index) => ({
    kind: "color" as const,
    id: `color-${index}`,
    name: `Shade ${String(index + 1).padStart(3, "0")}`,
  }));
  await page.route("**/api/masters/color/register?*", async (route) => {
    const url = new URL(route.request().url());
    const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
    const direction = url.searchParams.get("direction") === "desc" ? -1 : 1;
    const cursorRaw = url.searchParams.get("cursor");
    const cursor = cursorRaw
      ? (JSON.parse(cursorRaw) as { id: string; edge?: "prev" })
      : null;
    const matching = allColors
      .filter((row) => !q || row.name.toLowerCase().includes(q))
      .sort((a, b) => direction * a.name.localeCompare(b.name));
    const reverse = cursor?.edge === "prev";
    const foundIndex = cursor
      ? matching.findIndex((row) => row.id === cursor.id)
      : -1;
    const end = reverse
      ? Math.max(0, foundIndex)
      : Math.min(
          matching.length,
          (foundIndex === -1 ? 0 : foundIndex + 1) + 50,
        );
    const start = reverse
      ? Math.max(0, end - 50)
      : foundIndex === -1
        ? 0
        : foundIndex + 1;
    const records = matching.slice(start, end);
    const first = records[0];
    const last = records.at(-1);
    const scope = "s".repeat(43);
    await route.fulfill({
      json: {
        records,
        count: matching.length,
        total: allColors.length,
        nextCursor:
          last && end < matching.length
            ? { scope, id: last.id, name: last.name.toLowerCase() }
            : null,
        prevCursor:
          first && start > 0
            ? {
                scope,
                id: first.id,
                name: first.name.toLowerCase(),
                edge: "prev",
              }
            : null,
      },
    });
  });
  await page.goto("/masters?list=color");
  const end = page.locator(".register-server-end");
  await expect(end).toHaveAttribute("data-shown", "50");
  await expect(end).toHaveAttribute("data-total", "264");
  // The register states no total at its end: the heading pill owns the count.
  await expect(page.locator(".register-reveal-end")).toHaveCount(0);
  await expect(end).toHaveText("");
  await expect(page.getByText(/Showing (?:all )?\d+/)).toHaveCount(0);
  const scrollRegion = page.locator(".shell-scroll:visible").first();
  for (const shown of ["100", "150", "200", "250", "214"]) {
    await scrollRegion.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await expect(end).toHaveAttribute("data-shown", shown);
    await expect(end).toHaveAttribute("data-total", "264");
  }
  const prevResponse = page.waitForResponse(
    (res) =>
      res.url().includes("/api/masters/color/register") &&
      res.url().includes("edge") &&
      res.status() === 200,
  );
  await scrollRegion.evaluate((node) => {
    node.scrollTop = 0;
  });
  await prevResponse;
  await expect(end).toHaveAttribute("data-shown", "250");
});

test("a quality saves by name alone and a case and whitespace variant is refused as a duplicate", async ({
  page,
  isMobile,
}) => {
  await page.goto("/masters?list=quality");
  await page
    .getByRole("button", { name: "Add denier / quality", exact: true })
    .click();
  const form = page.locator('[data-work-page="master-form"]');
  await form.getByLabel("Name", { exact: true }).fill("3/30 SPUN");
  await fits(page);
  await form.getByRole("button", { name: "Add denier / quality" }).click();
  await expect(form).not.toBeVisible();
  if (!isMobile) {
    // The wide field finds the new record by its own name.
    const search = page.getByRole("searchbox");
    await search.fill("3/30");
    await expect(
      page.getByRole("button", { name: "Edit 3/30 SPUN", exact: true }),
    ).toBeVisible();
    await search.fill("");
  }
  // The duplicate check folds case and whitespace, so the same name in
  // another spelling is refused instead of saved twice.
  await page
    .getByRole("button", { name: "Add denier / quality", exact: true })
    .click();
  const duplicate = page.locator('[data-work-page="master-form"]');
  await duplicate.getByLabel("Name", { exact: true }).fill("  3/30   spun ");
  await duplicate.getByRole("button", { name: "Add denier / quality" }).click();
  await expect(
    page.locator(".toast-slot", {
      hasText:
        "This name already exists in the master lists. Open that record or use another name.",
    }),
  ).toBeVisible();
  await expect(duplicate.getByLabel("Name", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
});

test("a deleted master waits in the shared Recycle bin without a firm label and restores", async ({
  page,
}) => {
  await page.goto("/masters?list=color");
  await page.getByRole("button", { name: "Add color", exact: true }).click();
  const form = page.locator('[data-work-page="master-form"]');
  await form.getByLabel("Name", { exact: true }).fill("Bin test color");
  await form.getByRole("button", { name: "Add color", exact: true }).click();
  await expect(form).toBeHidden();

  await page
    .getByRole("button", {
      name: "More actions for Bin test color",
      exact: true,
    })
    .click();
  await page
    .getByRole("menuitem", { name: "Delete Bin test color", exact: true })
    .or(
      page.getByRole("button", {
        name: "Delete Bin test color",
        exact: true,
      }),
    )
    .first()
    .click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Move to Recycle bin?");
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Edit Bin test color", exact: true }),
  ).toHaveCount(0);

  await page.goto("/recycle-bin");
  const binRow = registerRows(page).filter({ hasText: "Bin test color" });
  await expect(binRow).toHaveCount(1);
  await expect(binRow).toContainText("Color");
  await expect(binRow).toContainText("Master record");
  // Masters are shared across firms, so the row carries no firm label.
  await expect(binRow).not.toContainText("Kataria Syntex");
  await expect(binRow).not.toContainText("Second test company");

  await binRow
    .getByRole("button", {
      name: "More actions for Bin test color",
      exact: true,
    })
    .click();
  await page
    .getByRole("menuitem", { name: "Restore Bin test color", exact: true })
    .or(
      page.getByRole("button", {
        name: "Restore Bin test color",
        exact: true,
      }),
    )
    .first()
    .click();
  await expect(binRow).toHaveCount(0);

  await page.goto("/masters?list=color");
  await expect(
    page.getByRole("button", { name: "Edit Bin test color", exact: true }),
  ).toBeVisible();
});

test("deleting the last active firm is blocked with a clear message", async ({
  page,
}) => {
  await page.goto("/masters?list=company");
  await page
    .getByRole("button", {
      name: "More actions for Second test company",
      exact: true,
    })
    .click();
  await page
    .getByRole("menuitem", { name: "Delete Second test company", exact: true })
    .or(
      page.getByRole("button", {
        name: "Delete Second test company",
        exact: true,
      }),
    )
    .first()
    .click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Move to Recycle bin?");
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Edit Second test company", exact: true }),
  ).toHaveCount(0);

  await page
    .getByRole("button", {
      name: "More actions for Kataria Syntex",
      exact: true,
    })
    .click();
  await page
    .getByRole("menuitem", { name: "Delete Kataria Syntex", exact: true })
    .or(
      page.getByRole("button", {
        name: "Delete Kataria Syntex",
        exact: true,
      }),
    )
    .first()
    .click();
  const lastConfirm = page.getByRole("alertdialog");
  await expect(lastConfirm).toContainText("Move to Recycle bin?");
  await lastConfirm
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(
    page.locator(".toast-slot", {
      hasText:
        "Keep at least one active firm. Add another firm before deleting this one.",
    }),
  ).toBeVisible();
  // The firm stays and the confirm dialog stays open to retry or cancel.
  await expect(lastConfirm).toBeVisible();
  await lastConfirm
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(lastConfirm).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Edit Kataria Syntex", exact: true }),
  ).toBeVisible();
});

test("entry pickers list quality and color names, and the tare strip lists every tare item", async ({
  page,
  isMobile,
}) => {
  await page.goto("/challans?task=new");
  const challanForm = page.locator('[data-work-page="challan-form"]');
  await expect(challanForm).toBeVisible();
  // The denier picker matches the quality names as they are saved. Wide types
  // into the field; phone opens the sheet and picks from the listed names.
  const denier = challanForm.getByRole("combobox", {
    name: "Denier, New yarn 1",
    exact: true,
  });
  if (isMobile) {
    await denier.click();
    await expect(
      page.getByRole("option", { name: "2/40 SPUN", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("option", { name: "300 LICHI", exact: true }),
    ).toBeVisible();
  } else {
    await denier.fill("spun");
    await expect(
      page.getByRole("option", { name: "2/40 SPUN", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("option", { name: "40/1 SPUN", exact: true }),
    ).toBeVisible();
    await denier.fill("300");
    await expect(
      page.getByRole("option", { name: "300/96", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("option", { name: "300 LICHI", exact: true }),
    ).toBeVisible();
  }
  await page.keyboard.press("Escape");
  // The color picker lists the Colors list names.
  const color = challanForm.getByRole("combobox", {
    name: "Color, New yarn 1",
    exact: true,
  });
  if (isMobile) await color.click();
  else await color.fill("mar");
  await expect(
    page.getByRole("option", { name: "Maroon", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  // The shared Tare items list shows every tare item with its kg weight and
  // applies-to.
  const tareStrip = challanForm.getByRole("button", { name: /^Tare items/ });
  await tareStrip.click();
  for (const name of [
    /^Paper tube · 0\.025 kg · Per cone$/,
    /^PVC tube · 0\.042 kg · Per cone$/,
    /^Carton · 1\.86 kg · Per row$/,
    /^Blank tube · 0 kg · Per cone$/,
  ]) {
    await expect(page.getByRole("checkbox", { name })).toBeVisible();
  }
  if (isMobile) {
    await page
      .getByRole("dialog", { name: "Tare items", exact: true })
      .getByRole("button", { name: "Done", exact: true })
      .click();
  } else {
    await page.keyboard.press("Escape");
  }

  // A tare item added through the simplified form joins the shared strip.
  await page.goto("/masters?list=tare_item");
  await page
    .getByRole("button", { name: "Add tare item", exact: true })
    .click();
  const tare = page.locator('[data-work-page="master-form"]');
  await tare.getByLabel("Name", { exact: true }).fill("Test cone 42");
  await tare
    .getByRole("textbox", { name: "Weight (kg)", exact: true })
    .fill("0.042");
  await expect(
    tare
      .getByRole("radiogroup", { name: "Applies to", exact: true })
      .getByRole("radio", { name: "Per cone", exact: true }),
  ).toBeChecked();
  await fits(page);
  await tare.getByRole("button", { name: "Add tare item" }).click();
  await expect(tare).not.toBeVisible();
  // Wide narrows tare items with its own field; phone taps the new cone's
  // card, which leads the list by name.
  if (!isMobile) await page.getByRole("searchbox").fill("test cone");
  await expect(
    page.getByRole("button", { name: "Edit Test cone 42", exact: true }),
  ).toBeVisible();

  await page.goto("/challans?task=new");
  const nextForm = page.locator('[data-work-page="challan-form"]');
  await expect(nextForm).toBeVisible();
  await pickTareItems(
    page,
    nextForm,
    [/^Test cone 42 · 0\.042 kg · Per cone$/],
    isMobile,
  );
  await expect(
    nextForm.getByRole("button", { name: /^Tare items/ }),
  ).toHaveText("Tare items (1)");
});

test("a wide list is as wide as its words, keeps that while searched and slides on a switch", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Phone lists already fill the screen");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const card = page.locator(".master-register");
  const width = async () => Math.round((await card.boundingBox())?.width ?? 0);
  /** The width once it has stopped moving. */
  const settled = async () => {
    let last = -1;
    await expect
      .poll(async () => {
        const now = await width();
        const still = now === last;
        last = now;
        return still;
      })
      .toBe(true);
    return last;
  };
  const open = async (name: string, row: string) => {
    await page
      .getByRole("navigation", { name: "Master lists" })
      .getByRole("link", { name, exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: `Edit ${row}`, exact: true }),
    ).toBeVisible();
  };
  await page.goto("/masters?list=color");
  await expect(
    page.getByRole("button", { name: "Edit RED", exact: true }),
  ).toBeVisible();
  const colors = await settled();
  const room = (await page.locator(".master-list-nav").boundingBox())?.width;
  expect(
    colors,
    "a one-word list leaves the page's far side empty",
  ).toBeLessThan((room ?? 0) * 0.7);
  await page.getByRole("searchbox", { name: "Search colors" }).fill("re");
  await expect(page.locator(".data-table tbody tr[data-index]")).toHaveCount(1);
  expect(await settled(), "searching never resizes it").toBe(colors);

  // The edge slides: it passes through widths between the two lists.
  await page.evaluate(() => {
    const seen: number[] = [];
    Object.assign(window, { __widths: seen });
    const look = () => {
      const node = document.querySelector(".master-register");
      if (node) seen.push(Math.round(node.getBoundingClientRect().width));
      if (seen.length < 60) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  /** How far the list's middle and the first tab stand from the page's. */
  const places = async () => {
    const [list, row, tab] = await Promise.all([
      card.boundingBox(),
      page.locator(".master-list-nav").boundingBox(),
      page.locator(".master-list-nav a").first().boundingBox(),
    ]);
    if (!list || !row || !tab) throw new Error("Expected the list and tabs");
    return {
      offCentre: Math.abs(list.x + list.width / 2 - row.x - row.width / 2),
      tab: tab.x,
    };
  };
  const before = await places();
  expect(before.offCentre, "the list stands in the middle").toBeLessThan(1.5);
  await open("Parties", "Shah Textiles");
  const parties = await settled();
  const after = await places();
  expect(after.offCentre, "both edges move equally").toBeLessThan(1.5);
  expect(Math.abs(after.tab - before.tab), "the tabs stay still").toBeLessThan(
    1,
  );
  expect(parties, "phone, GSTIN and addresses need more room").toBeGreaterThan(
    colors,
  );
  const seen = await page.evaluate(
    () => (window as unknown as { __widths: number[] }).__widths,
  );
  expect(
    seen.filter((value) => value > colors + 4 && value < parties - 4).length,
    "the edge slides instead of jumping",
  ).toBeGreaterThan(0);
  const long = page.getByRole("button", {
    name: "Edit Mahavir Polyester and Yarn Trading",
    exact: true,
  });
  expect(
    (await long.boundingBox())?.height,
    "the longest name stays on one line",
  ).toBeLessThan(30);
  await open("Colors", "RED");
  expect(await settled()).toBe(colors);

  // The keyboard ring around a chip is whole.
  expect(
    await page
      .locator(".master-list-nav")
      .evaluate((node) => getComputedStyle(node).maskImage),
  ).toBe("none");
  const row = await page.locator(".master-list-nav").boundingBox();
  const frame = await page.locator(".shell-page-frame").boundingBox();
  expect(
    (row?.x ?? 0) - (frame?.x ?? 0),
    "the page frame leaves room for the ring on its own edge",
  ).toBeGreaterThanOrEqual(5);
});
