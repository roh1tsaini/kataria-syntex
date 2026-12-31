import { expect, test, type Page } from "@playwright/test";

const stepper = (page: Page) =>
  page.getByRole("group", { name: "Text size", exact: true });
const button = (page: Page, change: "Decrease" | "Increase") =>
  stepper(page).getByRole("button", { name: `${change} Text size` });
const root = (page: Page) => page.locator("html");

async function expectSize(page: Page, size: number) {
  await expect(stepper(page).getByRole("status")).toHaveText(String(size));
  await expect(root(page)).toHaveAttribute("data-text-size", String(size));
  await expect(root(page)).toHaveCSS("--text-scale", String(size / 16));
}

async function chooseSize(page: Page, value: number) {
  const read = async () =>
    Number(await stepper(page).getByRole("status").textContent());
  for (let from = await read(); from !== value; from = await read()) {
    await button(page, from < value ? "Increase" : "Decrease").click();
    await expectSize(page, from < value ? from + 1 : from - 1);
  }
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement("span");
    probe.className = "text-sm";
    document.body.append(probe);
    const tailwind = parseFloat(getComputedStyle(probe).fontSize);
    probe.remove();
    return {
      body: parseFloat(getComputedStyle(document.body).fontSize),
      label: parseFloat(
        getComputedStyle(document.querySelector(".settings-row-title")!)
          .fontSize,
      ),
      tailwind,
    };
  });
}

test("plus and minus step from 12 px to 20 px, apply at once and persist", async ({
  page,
}) => {
  await page.goto("/settings?section=appearance");
  await expectSize(page, 16);
  const original = await measure(page);

  await chooseSize(page, 20);
  await expect(button(page, "Increase")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  const larger = await measure(page);
  expect(larger.body / original.body).toBeCloseTo(1.25, 2);
  expect(larger.label / original.label).toBeCloseTo(1.25, 2);
  expect(larger.tailwind / original.tailwind).toBeCloseTo(1.25, 2);
  expect(
    await page.evaluate(() => localStorage.getItem("threads-text-size.v1")),
  ).toBe("20");

  await page.reload();
  await expectSize(page, 20);
  await page.goto("/masters?list=color");
  expect(
    await page
      .locator(".master-list-nav a")
      .first()
      .evaluate((item) => {
        return parseFloat(getComputedStyle(item).fontSize);
      }),
  ).toBeGreaterThan(original.body);
  if ((page.viewportSize()?.width ?? 0) >= 1280) {
    await expect(
      page
        .locator(".shell-nav-link")
        .filter({ hasText: "Job work" })
        .locator("span")
        .first(),
    ).toHaveCSS("white-space", "normal");
  }

  await page.goto("/settings?section=appearance");
  await chooseSize(page, 12);
  expect(
    await page.evaluate(() => localStorage.getItem("threads-text-size.v1")),
  ).toBe("12");
  await chooseSize(page, 16);
  expect(await measure(page)).toEqual(original);
  expect(
    await page.evaluate(() => localStorage.getItem("threads-text-size.v1")),
  ).toBeNull();
});

test("text size steps with the keyboard and keeps focus at the end", async ({
  page,
}) => {
  await page.goto("/settings?section=appearance");
  await expectSize(page, 16);
  await button(page, "Decrease").focus();
  for (const size of [15, 14, 13, 12, 12]) {
    await page.keyboard.press("Enter");
    await expectSize(page, size);
  }
  await expect(button(page, "Decrease")).toBeFocused();
});

test("text-size changes sync in both directions between tabs", async ({
  page,
  context,
}) => {
  await page.goto("/settings?section=appearance");
  const otherTab = await context.newPage();
  await otherTab.goto("/settings?section=appearance");
  await chooseSize(page, 20);
  await expectSize(otherTab, 20);

  await chooseSize(otherTab, 12);
  await expectSize(page, 12);
});

test("saved text sizes agree before paint and after the theme store starts", async ({
  page,
}) => {
  const fixture = "/tests/ui/fixtures/text-size.html";
  await page.goto(fixture);
  for (const [stored, expected] of [
    ["large", 16],
    ["extra-large", 16],
    ["500", 16],
    ["88", 16],
    ["105.5", 16],
    ["abc", 16],
    ["125", 16],
    ["12", 12],
    ["18", 18],
    ["20", 20],
  ] as const) {
    await page.evaluate((value) => {
      localStorage.setItem("threads-text-size.v1", value);
    }, stored);
    await page.reload();
    const size = String(expected);
    const scale = String(expected / 16);
    const large = String(expected > 16);
    await expect(root(page), stored).toHaveAttribute("data-boot-size", size);
    await expect(root(page), stored).toHaveAttribute("data-boot-scale", scale);
    await expect(root(page), stored).toHaveAttribute("data-boot-large", large);
    await expect(root(page)).toHaveAttribute("data-theme-ready", "");
    await expect(root(page), stored).toHaveAttribute("data-text-size", size);
    await expect(root(page), stored).toHaveCSS("--text-scale", scale);
    expect(
      await root(page).evaluate((element) =>
        element.hasAttribute("data-text-large"),
      ),
      stored,
    ).toBe(expected > 16);
  }
});

test("phone floating controls keep a 44px target and grow with the text size", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone control heights");
  await page.goto("/orders");
  const selectors = [
    ".mobile-nav-host .mobile-nav-trigger",
    ".mobile-shell-header .mobile-calculator-trigger",
    ".mobile-filter-action-host .mobile-filter-circle",
    ".mobile-primary-action-host .page-primary-action",
  ];
  const heights: number[][] = [];
  for (const size of [12, 20]) {
    await page.evaluate((value) => {
      localStorage.setItem("threads-text-size.v1", String(value));
    }, size);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute(
      "data-text-size",
      String(size),
    );
    const measured: number[] = [];
    for (const selector of selectors) {
      const control = page.locator(selector);
      await expect(control).toBeVisible();
      const bounds = await control.boundingBox();
      expect(bounds?.height, `${selector} at ${size}px`).toBeGreaterThanOrEqual(
        43.5,
      );
      measured.push(bounds?.height ?? 0);
    }
    expect(
      await page
        .locator(".mobile-shell-header .shell-page-topic")
        .evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
      `${size} px title fits the header`,
    ).toBe(true);
    heights.push(measured);
  }
  const [small, large] = heights;
  for (const [index, height] of (large ?? []).entries())
    expect(height, selectors[index]).toBeGreaterThan(small?.[index] ?? 0);
  await page.evaluate(() => localStorage.removeItem("threads-text-size.v1"));
});
