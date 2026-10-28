import { expect, test, type CDPSession, type Page } from "@playwright/test";
import { createDemoApi } from "../../scripts/demo/api";

test.use({ reducedMotion: "no-preference" });

const menuName = {
  name: "Open navigation",
  exact: true,
  includeHidden: true,
} as const;

async function pageOffset(page: Page) {
  return page
    .locator(".app-shell-col")
    .evaluate((element) => element.getBoundingClientRect().x);
}

async function touch(
  cdp: CDPSession,
  x: number,
  type: "touchStart" | "touchMove" | "touchEnd" = "touchMove",
) {
  await cdp.send("Input.dispatchTouchEvent", {
    type,
    touchPoints: type === "touchEnd" ? [] : [{ x, y: 350 }],
  });
}

async function nextFrames(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

test.beforeEach(async ({ page }) => {
  const api = createDemoApi();
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const response = await api.request(request.url(), {
      method: request.method(),
      headers: { "Content-Type": "application/json" },
      body: request.postData() ?? undefined,
    });
    await route.fulfill({
      status: response.status,
      contentType: "application/json",
      body: await response.text(),
    });
  });
  await page.goto("/raw-material");
  await expect(
    page.getByRole("heading", { name: "Raw material", exact: true }),
  ).toBeVisible();
});

for (const mode of ["light", "dark"] as const) {
  test(`${mode} phone navigation slides without animating its clip and retains dismissal and focus`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Phone navigation");
    await page.emulateMedia({ colorScheme: mode });
    const header = page.locator(".mobile-shell-header");
    await expect(header.locator(".mobile-shell-topic")).toHaveText(
      "Raw material",
    );
    await expect(header.getByRole("button")).toHaveCount(2);
    const title = page.getByRole("heading", {
      name: "Raw material",
      exact: true,
    });
    await expect(title).toHaveCount(1);
    expect(
      await title.evaluate((element) => element.getBoundingClientRect().width),
    ).toBe(1);
    await expect(
      page.getByText("Yarn received from suppliers.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "New entry", exact: true }),
    ).toBeVisible();
    const scroll = page.locator(".shell-scroll");
    expect(
      await scroll.evaluate((element) => element.getBoundingClientRect().top),
    ).toBe(0);
    const initialTop = await header.evaluate(
      (element) => element.getBoundingClientRect().top,
    );
    await scroll.evaluate((element) => {
      element.scrollTop = 260;
    });
    await nextFrames(page);
    expect(
      await header.evaluate((element) => element.getBoundingClientRect().top),
    ).toBe(initialTop);
    expect(
      await header.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const underneath = document.elementFromPoint(
          rect.right - 4,
          rect.bottom - 2,
        );
        return (
          underneath !== null &&
          document.querySelector(".shell-main")?.contains(underneath)
        );
      }),
    ).toBe(true);
    const drawer = page.getByRole("dialog", { name: "Main navigation" });
    const menu = page.getByRole("button", menuName);
    await expect(drawer).toBeHidden();

    const motion = await menu.evaluate(async (button) => {
      if (!(button instanceof HTMLButtonElement))
        throw new Error("Missing menu button");
      const content = document.querySelector(".app-shell-col");
      if (!content) throw new Error("Missing page");
      const radius = getComputedStyle(content).borderTopLeftRadius;
      button.click();
      const deadline = performance.now() + 2_000;
      let properties: string[] = [];
      while (!properties.length && performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
        properties = content
          .getAnimations()
          .filter((animation) => animation instanceof CSSTransition)
          .map((animation) => animation.transitionProperty);
      }
      return {
        properties,
        radiusBefore: radius,
        radiusAfter: getComputedStyle(content).borderTopLeftRadius,
      };
    });
    expect(motion.properties).toEqual(["transform"]);
    expect(motion.radiusBefore).toBe("0px");
    expect(parseFloat(motion.radiusAfter)).toBeGreaterThan(0);
    await expect(drawer).toBeVisible();
    const width = await drawer.evaluate((element) => element.clientWidth);
    await expect.poll(() => pageOffset(page)).toBeCloseTo(width, 0);
    await expect(menu).toHaveAttribute("aria-expanded", "true");

    for (let index = 0; index < 12; index++) {
      await page.keyboard.press(index % 2 ? "Tab" : "Shift+Tab");
      expect(
        await drawer.evaluate((element) =>
          element.contains(document.activeElement),
        ),
      ).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(menu).toBeFocused();
    await expect.poll(() => pageOffset(page)).toBe(0);
    await expect(page.locator(".app-shell-col")).toHaveCSS(
      "border-radius",
      "0px",
    );

    await menu.click();
    await expect.poll(() => pageOffset(page)).toBeCloseTo(width, 0);
    await page.mouse.click((page.viewportSize()?.width ?? 390) - 10, 350);
    await expect(drawer).toBeHidden();
    await expect(menu).toBeFocused();

    await menu.click();
    await drawer.getByRole("button", { name: "Close navigation" }).click();
    await expect(drawer).toBeHidden();
    await expect(menu).toBeFocused();

    await menu.click();
    await page.keyboard.press("Control+k");
    await expect(drawer).toBeHidden();
    await expect(page.locator(".shell-search-dialog")).toBeVisible();
    await page.keyboard.press("Escape");

    await menu.click();
    await drawer.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(drawer).toBeHidden();
    await expect(header.locator(".mobile-shell-topic")).toHaveText("Settings");
    await expect(
      page.getByRole("heading", { name: "Settings", exact: true }),
    ).toBeVisible();
    await page.getByRole("link", { name: /Appearance/ }).click();
    await expect(header.locator(".mobile-shell-topic")).toHaveText("Settings");
    const sectionTitle = page.getByRole("heading", {
      name: "Appearance",
      exact: true,
    });
    await expect(sectionTitle).toBeVisible();
    expect(
      await sectionTitle.evaluate(
        (element) => element.getBoundingClientRect().width,
      ),
    ).toBeGreaterThan(1);
  });
}

test("phone swipes follow the finger in both directions and cancel without jumping", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Touch navigation");
  const cdp = await page.context().newCDPSession(page);
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await touch(cdp, 8, "touchStart");
  let previous = 0;
  for (const x of [30, 60, 100, 150, 210, 260]) {
    await touch(cdp, x);
    await nextFrames(page);
    const offset = await pageOffset(page);
    expect(offset).toBeGreaterThanOrEqual(previous);
    expect(offset).toBeLessThanOrEqual(x);
    previous = offset;
  }
  expect(previous).toBeGreaterThan(150);
  await touch(cdp, 260, "touchEnd");
  await expect(drawer).toBeVisible();
  const width = await drawer.evaluate((element) => element.clientWidth);
  await expect.poll(() => pageOffset(page)).toBeCloseTo(width, 0);

  await touch(cdp, 230, "touchStart");
  previous = width;
  for (const x of [210, 180, 140, 100, 50, 10]) {
    await touch(cdp, x);
    await nextFrames(page);
    const offset = await pageOffset(page);
    expect(offset).toBeLessThanOrEqual(previous);
    previous = offset;
  }
  expect(previous).toBeLessThan(width - 100);
  await touch(cdp, 10, "touchEnd");
  await expect(drawer).toBeHidden();
  await expect.poll(() => pageOffset(page)).toBe(0);

  await touch(cdp, 8, "touchStart");
  await touch(cdp, 50);
  await nextFrames(page);
  await touch(cdp, 70);
  await nextFrames(page);
  await touch(cdp, 8);
  await nextFrames(page);
  await touch(cdp, 8, "touchEnd");
  await expect(drawer).toBeHidden();
  await expect.poll(() => pageOffset(page)).toBe(0);
  await expect(page.locator(".app-shell-col")).toHaveCSS(
    "border-radius",
    "0px",
  );
  await cdp.detach();
});

test("phone navigation respects reduced motion, scrolls on short screens and resets at the wide breakpoint", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone navigation");
  await page.setViewportSize({
    width: page.viewportSize()?.width ?? 390,
    height: 480,
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const menu = page.getByRole("button", menuName);
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await menu.click();
  await expect(drawer).toBeVisible();
  expect(
    await page
      .locator(".app-shell-col")
      .evaluate((element) => element.getAnimations().length),
  ).toBe(0);
  const lastLink = drawer.getByRole("link", { name: "Recycle bin" });
  await lastLink.scrollIntoViewIfNeeded();
  await expect(lastLink).toBeInViewport();
  await expect(
    drawer.getByRole("button", { name: "Close navigation" }),
  ).toBeInViewport();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(drawer).toBeHidden();
  await expect(page.locator(".shell-sidebar")).toBeVisible();
  await expect(page.locator(".app-shell-col")).toHaveCSS("transform", "none");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await menu.click();
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
});

test("wide navigation retains its expanded sidebar and compact rail", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide navigation");
  const sidebar = page.locator(".shell-sidebar");
  await expect(sidebar).toBeVisible();
  expect(
    await page
      .getByRole("heading", { name: "Raw material", exact: true })
      .evaluate((element) => element.getBoundingClientRect().width),
  ).toBeGreaterThan(1);
  await expect(page.getByRole("button", menuName)).toBeHidden();
  await page
    .getByRole("button", { name: "Collapse sidebar", exact: true })
    .click();
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-sidebar",
    "rail",
  );
  await page.keyboard.press("Control+b");
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-sidebar",
    "expanded",
  );
  await expect(page.locator(".app-shell-col")).toHaveCSS("transform", "none");
});
