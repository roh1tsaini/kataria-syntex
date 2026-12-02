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

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`sidebar navigation preserves the shell and slide with ${reducedMotion} motion`, async ({
    page,
    isMobile,
  }) => {
    await page.emulateMedia({ reducedMotion });
    await page.locator(".app-shell-col").evaluate((element) => {
      (window as Window & { savedShellPage?: Element }).savedShellPage =
        element;
    });
    for (const [name, path] of [
      ["Masters", "/masters"],
      ["Job work", "/job-work"],
      ["Home", "/"],
      ["Raw material", "/raw-material"],
    ]) {
      if (isMobile) {
        await page.getByRole("button", menuName).click();
        const width = await page
          .locator(".shell-nav-drawer")
          .evaluate((element) => element.clientWidth);
        await expect.poll(() => pageOffset(page)).toBeCloseTo(width, 0);
      }
      const link = page
        .getByRole("link", { name, exact: true })
        .filter({ visible: true });
      const frames = await link.evaluate(async (element) => {
        if (!(element instanceof HTMLAnchorElement))
          throw new Error("Missing route link");
        const original = document.querySelector(".app-shell-col");
        const sample = () => {
          const shell = document.querySelector(".app-shell-col");
          const main = document.querySelector(".shell-main");
          return {
            sameShell: shell === original,
            contentVisible: Boolean(
              main &&
              [...main.children].some(
                (child) => child.getBoundingClientRect().height > 0,
              ),
            ),
            x: shell?.getBoundingClientRect().x ?? 0,
            radius: shell
              ? parseFloat(getComputedStyle(shell).borderTopLeftRadius)
              : 0,
            dim: shell ? Number(getComputedStyle(shell, "::after").opacity) : 0,
          };
        };
        const result = [sample()];
        element.click();
        const end = performance.now() + 450;
        while (performance.now() < end) {
          await new Promise(requestAnimationFrame);
          result.push(sample());
        }
        return result;
      });
      for (const frame of frames) {
        expect(frame.sameShell).toBe(true);
        expect(frame.contentVisible).toBe(true);
        if (isMobile && frame.x > 1) expect(frame.radius).toBeGreaterThan(0);
      }
      if (isMobile) {
        const first = frames[0];
        if (!first) throw new Error("Missing navigation frames");
        if (reducedMotion === "no-preference") {
          expect(
            frames.some((frame) => frame.x > 1 && frame.x < first.x - 1),
          ).toBe(true);
        }
        await expect.poll(() => pageOffset(page)).toBe(0);
        await expect(page.locator(".app-shell-col")).toHaveCSS(
          "border-radius",
          "0px",
        );
        await expect
          .poll(() =>
            page
              .locator(".app-shell-col")
              .evaluate((element) =>
                Number(getComputedStyle(element, "::after").opacity),
              ),
          )
          .toBe(0);
      }
      await expect(page).toHaveURL(new RegExp(`${path === "/" ? "/$" : path}`));
      expect(
        await page
          .locator(".app-shell-col")
          .evaluate(
            (element) =>
              element ===
              (window as Window & { savedShellPage?: Element }).savedShellPage,
          ),
      ).toBe(true);
    }
  });
}

test("page navigation runs a sequenced fade without overlapping text", async ({
  page,
  isMobile,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const scroll = page.locator(".shell-scroll");
  await scroll.evaluate((element) => {
    element.scrollTop = 200;
  });
  if (isMobile) await page.getByRole("button", menuName).click();

  const transition = await page
    .getByRole("link", { name: "Masters", exact: true })
    .filter({ visible: true })
    .evaluate(async (element) => {
      if (!(element instanceof HTMLAnchorElement))
        throw new Error("Missing route link");
      const stage = document.querySelector(".shell-page-stage");
      if (!stage) throw new Error("Missing page stage");
      let sawExitGhost = false;
      let doubleExposed = false;
      const checkOverlap = () => {
        const ghost = stage.querySelector<HTMLElement>(
          ".shell-transition-ghost",
        );
        const live = stage.querySelector<HTMLElement>(
          ".shell-page-frame:not(.shell-page-exit)",
        );
        if (ghost) sawExitGhost = true;
        if (ghost && live) {
          const ghostOpacity = Number(getComputedStyle(ghost).opacity);
          const liveOpacity = Number(getComputedStyle(live).opacity);
          if (ghostOpacity > 0.1 && liveOpacity > 0.1) doubleExposed = true;
        }
      };
      const observer = new MutationObserver(checkOverlap);
      observer.observe(stage, { childList: true, subtree: true });
      element.click();
      const deadline = performance.now() + 5_000;
      let newPageAt: number | null = null;
      while (performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
        checkOverlap();
        if (
          stage.querySelector(".shell-page-frame:not(.shell-page-exit) h1")
            ?.textContent === "Masters"
        ) {
          newPageAt ??= performance.now();
          if (performance.now() - newPageAt >= 350) break;
        }
      }
      observer.disconnect();
      return {
        sawExitGhost,
        doubleExposed,
        reachedDestination: newPageAt !== null,
      };
    });

  expect(transition.reachedDestination).toBe(true);
  expect(transition.sawExitGhost).toBe(true);
  expect(transition.doubleExposed).toBe(false);
  await expect(
    page.getByRole("heading", { name: "Masters", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".shell-page-frame")).toHaveCount(1);
  await expect
    .poll(() => scroll.evaluate((element) => element.scrollTop))
    .toBe(0);
});

test("a delayed destination keeps the shell visible while loading", async ({
  page,
  isMobile,
}) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requested: () => void = () => {};
  const requestStarted = new Promise<void>((resolve) => {
    requested = resolve;
  });
  await page.route("**/src/main/ui/pages/masters.tsx*", async (route) => {
    requested();
    await gate;
    await route.continue();
  });
  const shell = page.locator(".app-shell-col");
  await shell.evaluate((element) => {
    (window as Window & { savedShellPage?: Element }).savedShellPage = element;
  });
  if (isMobile) await page.getByRole("button", menuName).click();
  await page
    .getByRole("link", { name: "Masters", exact: true })
    .filter({ visible: true })
    .click();
  try {
    await requestStarted;
    await expect(shell).toBeVisible();
    expect(
      await shell.evaluate(
        (element) =>
          element ===
          (window as Window & { savedShellPage?: Element }).savedShellPage,
      ),
    ).toBe(true);
    await expect(page.locator(".shell-main")).toBeVisible();
    await expect(page.locator(".shell-main > :visible")).not.toHaveCount(0);
  } finally {
    release();
  }
  await expect(
    page.getByRole("heading", { name: "Masters", exact: true }),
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
    const topic = header.locator(".shell-page-topic");
    await expect(topic).toHaveText("Raw material");
    await expect(topic).toBeHidden();
    // One circle: the top-right Search circle moved to the drawer and the
    // bottom-left circle.
    await expect(header.getByRole("button")).toHaveCount(1);
    const title = page.getByRole("heading", {
      name: "Raw material",
      exact: true,
    });
    await expect(title).toHaveCount(1);
    expect(
      await title.evaluate((element) => element.getBoundingClientRect().width),
    ).toBeGreaterThan(1);
    await expect(
      page.getByRole("heading", { name: "Raw material", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "New receipt", exact: true }),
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
    await expect(topic).toHaveAttribute("data-visible", "true");
    await expect(topic).toBeVisible();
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
    expect(motion.properties).toContain("transform");
    expect(motion.properties).not.toContain("border-radius");
    expect(motion.properties).not.toContain("box-shadow");
    expect(motion.radiusBefore).toBe("0px");
    expect(parseFloat(motion.radiusAfter)).toBeGreaterThan(0);
    await expect(drawer).toBeVisible();
    const width = await drawer.evaluate((element) => element.clientWidth);
    await expect.poll(() => pageOffset(page)).toBeCloseTo(width, 0);
    // The lifted page is a floating card: it shrinks around its own left edge,
    // so it detaches from the top and bottom of the screen by the same margin
    // while `pageOffset` above stays the exact translate distance, and all four
    // corners round to the navigation radius at once.
    const card = await page.locator(".app-shell-col").evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const root = (element.parentElement ?? element).getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        top: rect.top,
        bottom: rect.bottom,
        viewportHeight: window.innerHeight,
        topGap: rect.top - root.top,
        bottomGap: root.bottom - rect.bottom,
        radiusTopLeft: parseFloat(style.borderTopLeftRadius),
        radiusTopRight: parseFloat(style.borderTopRightRadius),
        radiusBottomLeft: parseFloat(style.borderBottomLeftRadius),
        radiusBottomRight: parseFloat(style.borderBottomRightRadius),
      };
    });
    expect(card.top).toBeGreaterThan(0);
    expect(card.top).toBeLessThan(100);
    expect(card.bottom).toBeLessThan(card.viewportHeight);
    expect(card.topGap).toBeGreaterThan(0);
    expect(Math.abs(card.bottomGap - card.topGap)).toBeLessThanOrEqual(2);
    expect(card.radiusTopLeft).toBeGreaterThan(0);
    expect(card.radiusTopRight).toBeGreaterThan(0);
    expect(card.radiusBottomLeft).toBeGreaterThan(0);
    expect(card.radiusBottomRight).toBeGreaterThan(0);
    await expect(menu).toHaveAttribute("aria-expanded", "true");

    for (let index = 0; index < 12; index++) {
      await page.keyboard.press(index % 2 ? "Tab" : "Shift+Tab");
      // Base UI briefly focuses an inert boundary guard before redirecting
      // into the drawer. Each keypress must settle on a drawer control.
      await expect
        .poll(() =>
          drawer.evaluate((element) =>
            element.contains(document.activeElement),
          ),
        )
        .toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(menu).toBeFocused();
    await expect.poll(() => pageOffset(page)).toBe(0);
    // The closed page is the plain page again: no offset, no top gap, no radius.
    await expect
      .poll(() =>
        page
          .locator(".app-shell-col")
          .evaluate((element) => element.getBoundingClientRect().top),
      )
      .toBe(0);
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
    await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
    const searchBar = page.locator(".phone-search-bar");
    await expect(searchBar).toBeVisible();
    await expect(
      searchBar.getByRole("combobox", { name: "Search", exact: true }),
    ).toBeFocused();
    // Results sit above the bar, and the register's own filter stays folded:
    // this page's circle filters the list, so whole-app search is not it.
    await expect(page.locator(".phone-search-results")).toBeVisible();
    await expect(page.locator(".phone-page-search-bar")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(searchBar).toBeHidden();

    // The drawer's own Search row opens the same whole-app search on a list
    // page, where the bottom-left circle filters the register instead.
    await menu.click();
    await drawer.locator("button.shell-search-trigger").click();
    await expect(drawer).toBeHidden();
    await expect(searchBar).toBeVisible();
    await page.getByRole("button", { name: "Exit search" }).click();
    await expect(searchBar).toBeHidden();
    await expect(menu).toHaveCSS("opacity", "1");

    await menu.click();
    const settingsLink = drawer
      .locator(".shell-sidebar-footer")
      .getByRole("link", { name: "Settings", exact: true });
    await expect(settingsLink).toBeVisible();
    await expect(drawer.locator("[data-account-menu-trigger]")).toHaveCount(0);
    await settingsLink.click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(drawer).toBeHidden();
    await expect(topic).toHaveText("Settings");
    await expect(topic).toHaveAttribute("data-visible", "false");
    await expect(
      page.getByRole("heading", { name: "Settings", exact: true }),
    ).toBeVisible();
    await page.getByRole("link", { name: /Appearance/ }).click();
    await expect(topic).toHaveText("Appearance");
    await expect(topic).toHaveAttribute("data-visible", "false");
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

test("phone navigation keeps one inline circle at the page's top-left corner", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone navigation");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/raw-material");
  const menu = page.locator(".mobile-nav-trigger");
  await expect(menu).toHaveCSS("opacity", "1");
  const closed = await menu.boundingBox();
  if (!closed) throw new Error("Missing navigation circle");
  expect(closed.width).toBeCloseTo(44, 0);
  expect(closed.height).toBeCloseTo(44, 0);
  await menu.click();
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await expect(drawer).toBeVisible();
  // The page's own trigger steps aside so the drawer's Close can sit in its
  // exact spot: never two panel-left circles side by side.
  await expect(menu).toHaveCSS("opacity", "0");
  const close = drawer.locator(".shell-drawer-close");
  await expect(close).toHaveAttribute("aria-label", "Close navigation");
  const opened = await close.boundingBox();
  if (!opened) throw new Error("Missing drawer close circle");
  expect(Math.abs(opened.x - closed.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(opened.y - closed.y)).toBeLessThanOrEqual(2);
  expect(Math.abs(opened.width - 44)).toBeLessThanOrEqual(2);
  expect(Math.abs(opened.height - 44)).toBeLessThanOrEqual(2);
  // Close leads the drawer's own header row, at the page header's gutter.
  const header = drawer.locator(".shell-drawer-header");
  expect(
    await header.evaluate(
      (element) => element.firstElementChild?.className ?? "",
    ),
  ).toContain("shell-drawer-close");
  expect(
    await page.evaluate(
      () =>
        Array.from(
          document.querySelectorAll<HTMLElement>(
            ".mobile-nav-trigger, .shell-drawer-close",
          ),
        ).filter(
          (element) =>
            element.getClientRects().length > 0 &&
            getComputedStyle(element).opacity !== "0",
        ).length,
    ),
  ).toBe(1);
  await close.click();
  await expect(drawer).toBeHidden();
  await expect(menu).toHaveCSS("opacity", "1");
  await expect(menu).toBeFocused();
});

test("phone drawer clears its page effects with the slide", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone navigation");
  const menu = page.getByRole("button", menuName);
  const frames = await menu.evaluate(async (button) => {
    const content = document.querySelector<HTMLElement>(".app-shell-col");
    if (!(button instanceof HTMLButtonElement) || !content)
      throw new Error("Missing shell");
    const sample = () => ({
      x: content.getBoundingClientRect().x,
      opacity: Number(getComputedStyle(content, "::after").opacity),
      radius: parseFloat(getComputedStyle(content).borderTopLeftRadius),
      shadow: getComputedStyle(content).boxShadow,
    });
    const record = async (duration: number) => {
      const result: ReturnType<typeof sample>[] = [];
      const end = performance.now() + duration;
      while (performance.now() < end) {
        await new Promise(requestAnimationFrame);
        result.push(sample());
      }
      return result;
    };
    button.click();
    const startedBy = performance.now() + 2_000;
    while (
      content.getBoundingClientRect().x === 0 &&
      performance.now() < startedBy
    ) {
      await new Promise(requestAnimationFrame);
    }
    const opening = await record(130);
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    const closing = await record(500);
    return { opening, closing };
  });
  expect(frames.opening.some((frame) => frame.x > 1 && frame.opacity > 0)).toBe(
    true,
  );
  expect(frames.closing.some((frame) => frame.x > 1)).toBe(true);
  const settled = frames.closing.filter((frame) => frame.x < 0.01);
  expect(settled.length).toBeGreaterThan(0);
  for (const frame of settled.slice(2)) {
    expect(frame.opacity).toBe(0);
    expect(frame.radius).toBe(0);
    expect(frame.shadow).toBe("none");
  }
});

test("tapping the page during opening dismisses navigation without activating the page", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone navigation");
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  const position = await page
    .getByRole("button", menuName)
    .evaluate(async (button) => {
      const content = document.querySelector(".app-shell-col");
      if (!(button instanceof HTMLButtonElement) || !content)
        throw new Error("Missing shell");
      button.click();
      const deadline = performance.now() + 2_000;
      while (performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
        const slide = content
          .getAnimations()
          .find(
            (animation) =>
              animation instanceof CSSTransition &&
              animation.transitionProperty === "transform",
          );
        if (slide) {
          slide.pause();
          slide.currentTime = 40;
          const popup = document.querySelector(".shell-nav-drawer");
          if (!popup) throw new Error("Missing navigation");
          return {
            x: content.getBoundingClientRect().x,
            width: popup.getBoundingClientRect().width,
          };
        }
      }
      throw new Error("Navigation did not start moving");
    });
  expect(position.x).toBeGreaterThan(0);
  expect(position.x).toBeLessThan(position.width);
  await page.mouse.click((position.x + position.width) / 2, 350);
  await expect(drawer).toBeHidden();
  await expect.poll(() => pageOffset(page)).toBe(0);
  await expect(page.locator(".app-shell-col")).toHaveCSS(
    "border-radius",
    "0px",
  );
  await expect(page).toHaveURL(/\/raw-material$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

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

test("phone closing clears its effects when reduced motion interrupts the slide", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone navigation");
  const menu = page.getByRole("button", menuName);
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  const content = page.locator(".app-shell-col");
  for (const changeWhileClosing of [false, true]) {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await menu.click();
    await expect(drawer).toBeVisible();
    const width = await drawer.evaluate((element) => element.clientWidth);
    await expect.poll(() => pageOffset(page)).toBeCloseTo(width, 0);
    if (changeWhileClosing) {
      await page.keyboard.press("Escape");
      await page.emulateMedia({ reducedMotion: "reduce" });
    } else {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.keyboard.press("Escape");
    }
    await expect(drawer).toBeHidden();
    await expect.poll(() => pageOffset(page)).toBe(0);
    await expect(content).toHaveCSS("border-radius", "0px");
    await expect(content).toHaveCSS("box-shadow", "none");
    expect(
      await content.evaluate(
        (element) => getComputedStyle(element, "::after").opacity,
      ),
    ).toBe("0");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(content).toHaveCSS("border-radius", "0px");
  }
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
  // The whole phone sidebar is one scroll container: the footer items scroll
  // with the page and the drawer itself takes the scroll, never the list inside
  // it, so Settings and Calculator reach the viewport instead of being pinned.
  const settingsLink = drawer
    .locator(".shell-sidebar-footer")
    .getByRole("link", { name: "Settings", exact: true });
  const calculator = drawer.getByRole("button", { name: "Calculator" });
  await settingsLink.scrollIntoViewIfNeeded();
  await expect(settingsLink).toBeInViewport();
  await expect(calculator).toBeInViewport();
  await expect
    .poll(() => drawer.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  expect(
    await drawer
      .locator(".shell-navigation")
      .evaluate((element) => element.scrollTop),
  ).toBe(0);
  const close = drawer.getByRole("button", { name: "Close navigation" });
  await close.scrollIntoViewIfNeeded();
  await expect(close).toBeInViewport();
  await expect
    .poll(() => drawer.evaluate((element) => element.scrollTop))
    .toBe(0);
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

test("the wide sidebar starts closed below 1024px until a choice is saved", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide navigation");
  const root = page.locator(".app-shell-root");
  await page.setViewportSize({ width: 900, height: 700 });
  await expect(root).toHaveAttribute("data-sidebar", "closed");
  await expect(page.locator(".shell-sidebar")).toBeHidden();
  await page.setViewportSize({ width: 1024, height: 700 });
  await expect(root).toHaveAttribute("data-sidebar", "open");
  await page
    .getByRole("button", { name: "Close sidebar", exact: true })
    .click();
  await page.setViewportSize({ width: 1440, height: 700 });
  await expect(root).toHaveAttribute("data-sidebar", "closed");
  await page.getByRole("button", { name: "Open sidebar", exact: true }).click();
  await page.setViewportSize({ width: 900, height: 700 });
  await expect(root).toHaveAttribute("data-sidebar", "open");
});

test("wide navigation opens and closes the whole sidebar from its top controls", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide navigation");
  const root = page.locator(".app-shell-root");
  const sidebar = page.locator(".shell-sidebar");
  const close = page.getByRole("button", {
    name: "Close sidebar",
    exact: true,
  });
  const open = page.getByRole("button", { name: "Open sidebar", exact: true });
  await expect(sidebar).toBeVisible();
  expect(
    await page
      .getByRole("heading", { name: "Raw material", exact: true })
      .evaluate((element) => element.getBoundingClientRect().width),
  ).toBeGreaterThan(1);
  await expect(page.getByRole("button", menuName)).toBeHidden();
  await expect(open).toHaveCount(0);
  const brandBox = await page.locator(".shell-brand-row").boundingBox();
  const closeBox = await close.boundingBox();
  if (!brandBox || !closeBox) throw new Error("Missing sidebar geometry");
  // The open/close control lives in the sidebar's top row, not at its foot.
  expect(closeBox.y + closeBox.height).toBeLessThanOrEqual(
    brandBox.y + brandBox.height,
  );
  await close.click();
  await expect(root).toHaveAttribute("data-sidebar", "closed");
  await expect(sidebar).toBeHidden();
  await expect(sidebar).toHaveAttribute("inert", "");
  await expect(open).toBeFocused();
  await expect(open).toHaveAttribute("title", /Ctrl or Cmd \+ B/);
  await expect(
    page.getByRole("link", { name: "Raw material", exact: true }),
  ).toHaveCount(0);
  const openBox = await open.boundingBox();
  if (!openBox) throw new Error("Missing open control geometry");
  expect(openBox.x).toBeLessThan(40);
  expect(
    Math.abs(
      openBox.y + openBox.height / 2 - (closeBox.y + closeBox.height / 2),
    ),
  ).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => localStorage.getItem("ks-sidebar.v1"))).toBe(
    "closed",
  );
  await page.reload();
  await expect(root).toHaveAttribute("data-sidebar", "closed");
  await expect(sidebar).toBeHidden();
  await open.click();
  await expect(root).toHaveAttribute("data-sidebar", "open");
  await expect(close).toBeFocused();
  await page.keyboard.press("Control+b");
  await expect(root).toHaveAttribute("data-sidebar", "closed");
  await expect(open).toBeFocused();
  await page.keyboard.press("Control+b");
  await expect(root).toHaveAttribute("data-sidebar", "open");
  await expect(close).toBeFocused();
  await expect(sidebar).toBeVisible();
  await expect(page.locator(".app-shell-col")).toHaveCSS("transform", "none");
  const settingsLink = sidebar
    .locator(".shell-sidebar-footer")
    .getByRole("link", { name: "Settings", exact: true });
  await expect(settingsLink).toBeVisible();
  await expect(sidebar.locator("[data-account-menu-trigger]")).toHaveCount(0);
  await settingsLink.click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(settings).toBeVisible();
  await settings.getByRole("link", { name: "Security", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Security", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
});
