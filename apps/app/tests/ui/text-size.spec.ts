import { expect, test, type Page } from "@playwright/test";

const control = (page: Page) => page.getByRole("slider", { name: "Text size" });
const percent = (page: Page) => page.locator(".text-size-value");

async function expectSize(page: Page, value: number) {
  await expect(control(page)).toHaveValue(String(value));
  await expect(percent(page)).toHaveText(`${value}%`);
  await expect(page.locator("html")).toHaveAttribute(
    "data-text-size",
    String(value),
  );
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
        getComputedStyle(document.querySelector(".text-size-control-label")!)
          .fontSize,
      ),
      tailwind,
    };
  });
}

test("minus, plus and the range adjust text live and persist the chosen size", async ({
  page,
}) => {
  await page.goto("/settings?section=appearance");
  await expectSize(page, 100);
  const original = await measure(page);
  const minus = page.getByRole("button", { name: "Decrease text size" });
  const plus = page.getByRole("button", { name: "Increase text size" });

  await plus.click();
  await expectSize(page, 105);
  await minus.click();
  await expectSize(page, 100);
  await control(page).focus();
  await control(page).press("End");
  await expectSize(page, 150);
  await expect(control(page)).toHaveAttribute("aria-valuetext", "150 percent");
  await expect(plus).toBeDisabled();
  const larger = await measure(page);
  expect(larger.body / original.body).toBeCloseTo(1.5, 2);
  expect(larger.label / original.label).toBeCloseTo(1.5, 2);
  expect(larger.tailwind / original.tailwind).toBeCloseTo(1.5, 2);
  expect(
    await page.evaluate(() => localStorage.getItem("kataria-text-size.v1")),
  ).toBe("150");

  await page.reload();
  await expectSize(page, 150);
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
        .filter({ hasText: "Receive from job worker" })
        .locator("span")
        .first(),
    ).toHaveCSS("white-space", "normal");
  }

  await page.goto("/settings?section=appearance");
  await control(page).focus();
  await control(page).press("Home");
  await expectSize(page, 90);
  await expect(minus).toBeDisabled();
  await control(page).press("ArrowRight");
  await expectSize(page, 95);

  // The track is draggable, not just a decorative progress bar.
  const track = await control(page).boundingBox();
  if (!track) throw new Error("Text-size range has no bounding box");
  await page.mouse.move(track.x + 13, track.y + track.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    track.x + track.width * 0.73,
    track.y + track.height / 2,
    { steps: 8 },
  );
  await page.mouse.up();
  await expect
    .poll(() => control(page).inputValue().then(Number))
    .toBeGreaterThan(105);

  await control(page).focus();
  await control(page).press("Home");
  await plus.click();
  await plus.click();
  await expectSize(page, 100);
  expect(await measure(page)).toEqual(original);
  expect(
    await page.evaluate(() => localStorage.getItem("kataria-text-size.v1")),
  ).toBeNull();
});

test("text-size changes sync to other tabs and retired stored values fall back to 100", async ({
  page,
  context,
}) => {
  await page.goto("/settings?section=appearance");
  const otherTab = await context.newPage();
  await otherTab.goto("/settings?section=appearance");
  await control(page).focus();
  await control(page).press("End");
  await expectSize(otherTab, 150);

  await control(otherTab).focus();
  await control(otherTab).press("Home");
  await expectSize(page, 90);
  await otherTab.close();

  // theme-init.js applies the boot value before first paint; useTheme reads
  // the same key after mount. Retired aliases and out-of-range values must
  // give the same 100% answer in both places.
  for (const stored of ["large", "extra-large", "500", "88", "105.5", "abc"]) {
    await page.evaluate((value) => {
      localStorage.setItem("kataria-text-size.v1", value);
    }, stored);
    await page.reload();
    await expectSize(page, 100);
    const boot = await page.evaluate(() => ({
      textSize: document.documentElement.dataset.textSize ?? null,
      scale: document.documentElement.style.getPropertyValue("--text-scale"),
      large: document.documentElement.hasAttribute("data-text-large"),
    }));
    expect(boot.textSize, `boot value after storing ${stored}`).toBe("100");
    expect(boot.scale, `boot scale after storing ${stored}`).toBe("1");
    expect(boot.large, `boot scale flag after storing ${stored}`).toBe(false);
  }

  // A well-formed stored percentage is honoured on the next boot.
  await page.evaluate(() => {
    localStorage.setItem("kataria-text-size.v1", "125");
  });
  await page.reload();
  await expectSize(page, 125);
});

test("the slider remains usable without horizontal overflow at 150%", async ({
  page,
}) => {
  await page.goto("/settings?section=appearance");
  await control(page).focus();
  await control(page).press("End");
  await expectSize(page, 150);
  const overflowing = await page
    .locator(
      ".text-size-control, .text-size-stepper, .text-size-range, .appearance-section",
    )
    .evaluateAll((elements) =>
      elements
        .filter((element) => element.scrollWidth > element.clientWidth + 1)
        .map((element) => element.className),
    );
  expect(overflowing).toEqual([]);
  await expect(
    page.getByRole("button", { name: "Decrease text size" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Increase text size" }),
  ).toBeVisible();
  const width = page.viewportSize()?.width ?? 1280;
  for (const name of ["Decrease text size", "Increase text size"]) {
    const bounds = await page.getByRole("button", { name }).boundingBox();
    expect(bounds?.width).toBeGreaterThanOrEqual(width < 768 ? 44 : 40);
    expect(bounds?.height).toBeGreaterThanOrEqual(width < 768 ? 44 : 40);
  }
});
