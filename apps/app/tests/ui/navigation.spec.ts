import {
  expect,
  test,
  type CDPSession,
  type Locator,
  type Page,
} from "@playwright/test";
import { createSampleApi } from "../fixtures/sample-api";
import { serveSampleApi } from "./fixtures/serve-api";
import { skipWarmWorkspace } from "./fixtures/hold";
import { openTab } from "./fixtures/work-tab";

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

/** One sampled frame of a close: the page column's shape and its single
 *  navigation circle, which travels on the card at full opacity. */
type NavFrame = {
  circles: number;
  triggerOpacity: number;
  moving: boolean;
  radiusLeft: number;
  overflow: string;
  shadow: string;
  transform: string;
};

/** Starts a per-frame recorder of the page column and its navigation circle. */
async function startNavLog(page: Page) {
  await page.evaluate(() => {
    const host = window as unknown as {
      navLog?: NavFrame[];
      navStop?: () => void;
    };
    const frames: NavFrame[] = [];
    let running = true;
    const painted = (element: Element | null) => {
      if (!element) return false;
      const style = getComputedStyle(element);
      return (
        element.getClientRects().length > 0 &&
        style.visibility === "visible" &&
        style.opacity !== "0"
      );
    };
    const sample = () => {
      const trigger = document.querySelector(".mobile-nav-trigger");
      const column = document.querySelector(".app-shell-col");
      if (!trigger || !column) throw new Error("Missing shell");
      const style = getComputedStyle(column);
      frames.push({
        circles: painted(trigger) ? 1 : 0,
        triggerOpacity: Number(getComputedStyle(trigger).opacity),
        moving: column.classList.contains("drawer-moving"),
        radiusLeft: Number.parseFloat(style.borderTopLeftRadius) || 0,
        overflow: style.overflow,
        shadow: style.boxShadow,
        transform: style.transform,
      });
    };
    sample();
    const tick = () => {
      if (!running) return;
      sample();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    host.navLog = frames;
    host.navStop = () => {
      running = false;
    };
  });
}

/** How many frames the recorder has logged so far, without stopping it. */
async function navFrameCount(page: Page) {
  return page.evaluate(
    () => (window as unknown as { navLog?: unknown[] }).navLog?.length ?? 0,
  );
}

/** Stops the recorder and returns every frame it saw. */
async function stopNavLog(page: Page) {
  return page.evaluate(() => {
    const host = window as unknown as {
      navLog?: NavFrame[];
      navStop?: () => void;
    };
    host.navStop?.();
    return host.navLog ?? [];
  });
}

/** Waits for `count` more logged frames, so the settled page is sampled by
 *  frames instead of by a wall clock. */
async function waitNavFrames(page: Page, count: number) {
  const target = (await navFrameCount(page)) + count;
  await page.waitForFunction(
    (want) =>
      ((window as unknown as { navLog?: unknown[] }).navLog?.length ?? 0) >=
      want,
    target,
  );
}

/** One close route, asserted on every frame it was logged for: the one Menu
 *  circle stays at full strength on the page card, and the landed page drops
 *  its transform, rounded left corners, clip and shadow. */
function expectSettledClose(frames: NavFrame[]) {
  expect(frames.length, "the log holds the whole close").toBeGreaterThan(65);
  for (const [index, frame] of frames.entries()) {
    expect(
      frame.circles,
      `frame ${index} keeps the one navigation circle painted`,
    ).toBe(1);
    expect(
      frame.triggerOpacity,
      `frame ${index} keeps the Menu circle opaque on the card`,
    ).toBe(1);
  }
  const atRest = (frame: NavFrame) =>
    !frame.moving &&
    frame.radiusLeft === 0 &&
    frame.overflow !== "clip" &&
    frame.shadow === "none" &&
    frame.transform === "none";
  let landed = -1;
  for (const [index, frame] of frames.entries()) {
    if (!atRest(frame)) landed = index;
  }
  expect(landed, "the page lands inside the log").toBeGreaterThan(-1);
  const settled = frames.slice(landed + 1);
  expect(
    settled.length,
    "the landed page holds its shape across 60+ frames",
  ).toBeGreaterThanOrEqual(60);
  for (const frame of settled) {
    expect(frame.triggerOpacity).toBe(1);
    expect(frame.moving).toBe(false);
    expect(frame.radiusLeft).toBe(0);
    expect(frame.overflow).not.toBe("clip");
    expect(frame.shadow).toBe("none");
    expect(frame.transform).toBe("none");
  }
}

test.beforeEach(async ({ page }, testInfo) => {
  if (
    testInfo.title ===
    "a delayed destination keeps the shell visible while loading"
  ) {
    await skipWarmWorkspace(page);
  }
  const api = createSampleApi();
  await serveSampleApi(page, api);
  await page.goto("/orders");
  // Loaded rows mean the real shell has replaced the boot frame.
  await expect(
    page.locator(".order-row-line[data-row-id], .order-row-card[data-row-id]"),
  ).not.toHaveCount(0);
});

test("sidebar and drawer links keep the shell while pages change", async ({
  page,
  isMobile,
}) => {
  await page.locator(".app-shell-col").evaluate((element) => {
    element.setAttribute("data-shell-identity", "original");
  });
  for (const [name, path] of [
    ["Masters", "/masters"],
    ["Color recipes", "/color-recipes"],
    ["Job work", "/job-work"],
    ["Tracker", "/tracker"],
    ["Home", "/"],
    ["Orders", "/orders"],
  ]) {
    if (isMobile) await page.getByRole("button", menuName).click();
    await page
      .getByRole("link", { name, exact: true })
      .filter({ visible: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`${path === "/" ? "/$" : path}`));
    if (isMobile) await expect.poll(() => pageOffset(page)).toBe(0);
    await expect(page.locator(".app-shell-col")).toHaveAttribute(
      "data-shell-identity",
      "original",
    );
    await expect(page.locator("#main-content > :visible")).not.toHaveCount(0);
  }
});

/** Every Workspace row, in navigation order, with the route it opens. */
const WORKSPACE_NAV = [
  ["Home", "/"],
  ["Orders", "/orders"],
  ["Job work", "/job-work"],
  ["Challans", "/challans"],
  ["Tracker", "/tracker"],
] as const;

/** Every Manage row, in navigation order, with the route it opens. */
const MANAGE_NAV = [
  ["Masters", "/masters"],
  ["Color recipes", "/color-recipes"],
  ["Recycle bin", "/recycle-bin"],
  ["History", "/history"],
  ["Users", "/users"],
] as const;

const MANAGE_NAV_WIDE = [
  ...MANAGE_NAV,
  ["Download app", "/downloads"],
] as const;

/** Asserts one navigation surface lists both groups in order. */
async function expectNavigationGroups(scope: Locator, wide: boolean) {
  const sections = scope.locator(".shell-nav-section");
  await expect(sections).toHaveCount(2);
  await expect(sections.locator(".shell-section-label")).toHaveText([
    "Workspace",
    "Manage",
  ]);
  const manage = wide ? MANAGE_NAV_WIDE : MANAGE_NAV;
  for (const [index, rows] of [WORKSPACE_NAV, manage].entries()) {
    const links = sections.nth(index).getByRole("link");
    await expect(links).toHaveCount(rows.length);
    for (const [row, [name, path]] of rows.entries()) {
      const link = links.nth(row);
      await expect(link).toHaveText(name);
      await expect(link).toHaveAttribute("href", path);
    }
  }
}

test("navigation lists Workspace and Manage groups in the wide sidebar and phone drawer", async ({
  page,
  isMobile,
}) => {
  if (isMobile) {
    const drawer = page.getByRole("dialog", { name: "Main navigation" });
    await page.getByRole("button", menuName).filter({ visible: true }).click();
    await expect(drawer).toBeVisible();
    await expectNavigationGroups(drawer, false);
    return;
  }
  const sidebar = page.locator(".shell-sidebar");
  await expectNavigationGroups(sidebar, true);
  // Closing the sidebar narrows the panel to the icon rail: every link stays
  // mounted and visible as an icon, and reopening restores the full rows.
  await page
    .getByRole("button", { name: "Close sidebar", exact: true })
    .click();
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-sidebar",
    "closed",
  );
  const sidebarContent = sidebar.locator(".shell-sidebar-content");
  await expect(sidebarContent).toBeVisible();
  await expect(sidebarContent).not.toHaveAttribute("inert", "");
  await expectNavigationGroups(sidebar, true);
  await expect(
    sidebar.getByRole("link", { name: "Job work", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Open sidebar", exact: true }).click();
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-sidebar",
    "open",
  );
  await expectNavigationGroups(sidebar, true);
  await expect(
    sidebar.getByRole("link", { name: "Job work", exact: true }),
  ).toBeVisible();
  await expect(
    sidebar.getByRole("link", { name: "Tracker", exact: true }),
  ).toBeVisible();
});

test("page navigation swaps pages without overlap and starts at the top", async ({
  page,
  isMobile,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/orders");
  await expect(
    page.getByRole("heading", { name: "Orders", exact: true, level: 1 }),
  ).toBeVisible();
  const scroll = page.locator(".shell-scroll");
  await scroll.evaluate((element) => {
    element.scrollTop = 200;
  });
  if (isMobile) await page.getByRole("button", menuName).click();

  const motion = await page
    .getByRole("link", { name: "Masters", exact: true })
    .filter({ visible: true })
    .evaluate(async (element) => {
      if (!(element instanceof HTMLAnchorElement))
        throw new Error("Missing route link");
      const stage = document.querySelector(".shell-page-stage");
      if (!stage) throw new Error("Missing page stage");
      let sawGhost = false;
      let arrivedAt: number | null = null;
      element.click();
      const deadline = performance.now() + 5_000;
      while (performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
        if (stage.querySelector(".shell-transition-ghost")) sawGhost = true;
        const frame = stage.querySelector(".shell-page-frame");
        if (frame?.querySelector("h1")?.textContent !== "Masters") continue;
        arrivedAt ??= performance.now();
        if (performance.now() - arrivedAt >= 350) break;
      }
      const frame = stage.querySelector(".shell-page-frame");
      return {
        arrived: arrivedAt !== null,
        sawGhost,
        resting: frame ? getComputedStyle(frame).transform : "missing",
      };
    });

  expect(motion.arrived, "the page arrived").toBe(true);
  expect(motion.sawGhost, "the old page never overlaps the new one").toBe(
    false,
  );
  expect(motion.resting, "no resting transform").toBe("none");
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
  // The static UI-test build serves the page as a hashed asset chunk, not
  // its dev-server source path; hold that chunk (not masters-api, which the
  // boot already read) so the destination stays unloaded below.
  await page.route(
    (url) =>
      /^\/assets\/masters-[^/]+\.js$/.test(url.pathname) &&
      !url.pathname.includes("masters-api"),
    async (route) => {
      requested();
      await gate;
      await route.continue();
    },
  );
  if (isMobile) await page.getByRole("button", menuName).click();
  await page
    .getByRole("link", { name: "Masters", exact: true })
    .filter({ visible: true })
    .click();
  try {
    await requestStarted;
    // The shell stays on screen in some form while the destination chunk
    // loads: either the old page or the boot frame, never a blank window.
    await expect(page.locator(".app-shell-root")).toBeVisible();
    await expect(page.locator("#main-content > :visible")).not.toHaveCount(0);
  } finally {
    release();
  }
  await expect(
    page.getByRole("heading", { name: "Masters", exact: true }),
  ).toBeVisible();
});

/** The page strip beside the open menu is its Menu circle plus equal margins. */
async function expectCenteredMenuCircle(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const menu = document.querySelector(".shell-nav-drawer");
        const circle = document.querySelector(
          ".mobile-nav-host .mobile-shell-circle",
        );
        if (!menu || !circle) return null;
        const box = circle.getBoundingClientRect();
        const before = box.left - menu.getBoundingClientRect().right;
        const after = window.innerWidth - box.right;
        return before >= 12 && Math.abs(before - after) <= 1;
      }),
    )
    .toBe(true);
}

test("phone drawer traps focus, sits straight on canvas and hands focus back on non-swipe exits", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone navigation");
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  const menu = page.getByRole("button", menuName).filter({ visible: true });

  await menu.click();
  await expect(drawer).toBeVisible();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  const width = await drawer.evaluate((element) => element.clientWidth);
  await expect.poll(() => pageOffset(page)).toBeCloseTo(width, 0);
  await expectCenteredMenuCircle(page);

  // Top row: wordmark only. Below: scrollable company pill (with account note),
  // Workspace and Manage rows straight on canvas. Fixed bottom bar: Search
  // capsule and Settings circle.
  const header = drawer.locator(".shell-drawer-header");
  await expect(header.locator(".threads-wordmark")).toBeVisible();
  await expect(header.locator("a, button")).toHaveCount(0);
  const bottomBar = drawer.locator(".shell-drawer-bottom");
  await expect(
    bottomBar.getByRole("button", { name: "Search", exact: true }),
  ).toBeVisible();
  const settingsLink = bottomBar.getByRole("link", {
    name: "Settings",
    exact: true,
  });
  await expect(settingsLink).toBeVisible();
  const companyPill = drawer
    .locator(".shell-drawer-company")
    .getByRole("combobox", { name: /^Company: / });
  await expect(companyPill).toBeVisible();
  await expect(companyPill.locator(".company-switcher-note")).toContainText(
    " · ",
  );
  const pillShape = await companyPill.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      radius: Number.parseFloat(s.borderTopLeftRadius) || 0,
      height: el.getBoundingClientRect().height,
    };
  });
  expect(pillShape.radius).toBeGreaterThanOrEqual(pillShape.height / 2 - 1);
  // Rows sit straight on the canvas with no white boxes/cards around groups.
  const listBgs = await drawer
    .locator(".shell-nav-list")
    .evaluateAll((els) =>
      els.map((el) => getComputedStyle(el).backgroundColor),
    );
  for (const bg of listBgs) {
    expect(bg).toBe("rgba(0, 0, 0, 0)");
  }
  await expect(
    drawer.locator(".shell-section-label", { hasText: "Workspace" }),
  ).toBeVisible();
  await expect(
    drawer.locator(".shell-section-label", { hasText: "Manage" }),
  ).toBeVisible();
  await expect(
    drawer.getByRole("button", { name: "Close navigation", exact: true }),
  ).toHaveClass(/sr-only/);

  for (let index = 0; index < 12; index++) {
    await page.keyboard.press(index % 2 ? "Tab" : "Shift+Tab");
    await expect
      .poll(() =>
        drawer.evaluate((element) => element.contains(document.activeElement)),
      )
      .toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(menu).toBeFocused();
  await expect.poll(() => pageOffset(page)).toBe(0);

  await menu.click();
  await expect.poll(() => pageOffset(page)).toBeCloseTo(width, 0);
  await page.mouse.click((page.viewportSize()?.width ?? 390) - 10, 350);
  await expect(drawer).toBeHidden();
  await expect(menu).toBeFocused();
  await expect(page).toHaveURL(/\/orders$/);

  await menu.click();
  await page.keyboard.press("Control+k");
  await expect(drawer).toBeHidden();
  const searchBox = page
    .locator(".phone-search-bar")
    .getByRole("combobox", { name: "Search", exact: true });
  await expect(searchBox).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(searchBox).toBeHidden();

  await menu.click();
  await settingsLink.click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(drawer).toBeHidden();
  await expect(
    page.locator(".mobile-shell-header .shell-page-topic"),
  ).toHaveText("Settings");
});

test("every phone close keeps the one circle, uses cheap card styling and skips focus after swipe", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone navigation");
  await page.setViewportSize({ width: 390, height: 844 });
  const menu = page.locator(".mobile-nav-trigger");
  const pageColumn = page.locator(".app-shell-col");
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  const cdp = await page.context().newCDPSession(page);
  const open = async () => {
    await menu.click();
    await expect(drawer).toBeVisible();
    const width = await drawer.evaluate((element) => element.clientWidth);
    await expect.poll(() => pageOffset(page)).toBeCloseTo(width, 0);
    await expect(menu).toHaveCSS("opacity", "1");
    const openStyle = await pageColumn.evaluate((el) => {
      const s = getComputedStyle(el);
      const before = getComputedStyle(el, "::before");
      const scroller = el.querySelector(":scope > .shell-scroll");
      const scrollerStyle = scroller ? getComputedStyle(scroller) : null;
      return {
        overflow: s.overflow,
        willChange: s.willChange,
        shadow: s.boxShadow,
        topLeft: Number.parseFloat(s.borderTopLeftRadius) || 0,
        bottomLeft: Number.parseFloat(s.borderBottomLeftRadius) || 0,
        topRight: Number.parseFloat(s.borderTopRightRadius) || 0,
        scrollerRadius: scrollerStyle?.borderTopLeftRadius ?? "",
        beforeContent: before.content,
      };
    });
    expect(openStyle.overflow).not.toBe("clip");
    expect(openStyle.overflow).not.toBe("hidden");
    expect(openStyle.willChange).toBe("transform");
    expect(openStyle.topLeft).toBeGreaterThan(0);
    expect(openStyle.bottomLeft).toBeGreaterThan(0);
    expect(openStyle.topRight).toBe(0);
    // Hairline ring only, no blurred shadow.
    expect(openStyle.shadow).toMatch(/0px 0px 0px 1px/);
    expect(openStyle.scrollerRadius).toBe("0px");
    expect(openStyle.beforeContent).not.toBe("none");
    return width;
  };
  const settle = async () => {
    await expect(drawer).toBeHidden();
    await expect(pageColumn).toHaveCSS("transform", "none");
    await expect(menu).toHaveCSS("opacity", "1");
    await waitNavFrames(page, 68);
  };

  await open();
  await startNavLog(page);
  await page.keyboard.press("Escape");
  await settle();
  expectSettledClose(await stopNavLog(page));
  await expect(pageColumn).toHaveCSS("will-change", "transform");

  await open();
  await startNavLog(page);
  await page.mouse.click(380, 350);
  await settle();
  expectSettledClose(await stopNavLog(page));

  const width = await open();
  await startNavLog(page);
  await touch(cdp, width - 2, "touchStart");
  for (let x = width - 10; x >= -32; x -= 8) {
    await touch(cdp, x);
    await nextFrames(page);
  }
  expect(await pageOffset(page)).toBeLessThanOrEqual(1);
  await touch(cdp, -10, "touchEnd");
  await settle();
  expectSettledClose(await stopNavLog(page));
  // After a swipe close, focus is not forced back to the Menu circle.
  await expect(menu).not.toBeFocused();
  await cdp.detach();
});

test("tapping the page during opening dismisses navigation without activating the page", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone navigation");
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  // One real open and close measures the drawer width first.
  await page.getByRole("button", menuName).filter({ visible: true }).click();
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  const position = await page
    .getByRole("button", menuName)
    .filter({ visible: true })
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
  await expect(page).toHaveURL(/\/orders$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("phone swipes follow the finger in both directions and cancel without jumping", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Touch navigation");
  const cdp = await page.context().newCDPSession(page);
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  // One real open and close measures the drawer width first.
  await page.getByRole("button", menuName).filter({ visible: true }).click();
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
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
  await cdp.detach();
});

test("phone drawer still closes fully when reduced motion interrupts the slide", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone navigation");
  const menu = page.getByRole("button", menuName).filter({ visible: true });
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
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
  const menu = page.getByRole("button", menuName).filter({ visible: true });
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await menu.click();
  await expect(drawer).toBeVisible();
  expect(
    await page
      .locator(".app-shell-col")
      .evaluate((element) => element.getAnimations().length),
  ).toBe(0);
  // One scroller under the top row holds the company card and both groups.
  const body = drawer.locator(".shell-drawer-scroll");
  const manageLink = drawer
    .locator(".shell-navigation")
    .getByRole("link", { name: "Users", exact: true });
  await manageLink.scrollIntoViewIfNeeded();
  await expect(manageLink).toBeInViewport();
  await expect
    .poll(() => body.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  // The top row and bottom bar stay pinned while the rows scroll between them.
  await expect(
    drawer.locator(".shell-drawer-header .threads-wordmark"),
  ).toBeInViewport();
  await expect(
    drawer
      .locator(".shell-drawer-bottom")
      .getByRole("button", { name: "Search", exact: true }),
  ).toBeInViewport();
  await expect(
    drawer.locator(".shell-drawer-bottom").getByRole("link", {
      name: "Settings",
      exact: true,
    }),
  ).toBeInViewport();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(drawer).toBeHidden();
  await expect(page.locator(".shell-sidebar")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await menu.click();
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
});

test("the wide sidebar starts open at 768px until a choice is saved", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide navigation");
  const root = page.locator(".app-shell-root");
  await page.setViewportSize({ width: 768, height: 700 });
  await expect(root).toHaveAttribute("data-sidebar", "open");
  await expect(page.locator(".shell-sidebar")).toBeVisible();
  await page
    .getByRole("button", { name: "Close sidebar", exact: true })
    .click();
  await page.setViewportSize({ width: 1440, height: 700 });
  await expect(root).toHaveAttribute("data-sidebar", "closed");
  await page.getByRole("button", { name: "Open sidebar", exact: true }).click();
  await page.setViewportSize({ width: 900, height: 700 });
  await expect(root).toHaveAttribute("data-sidebar", "open");
});

test("wide navigation opens and closes the sidebar and remembers it", async ({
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
  const links = sidebar.getByRole("link", { name: "Orders", exact: true });
  const company = sidebar.getByRole("combobox", { name: /^Company:/ });
  await expect(sidebar).toBeVisible();
  await expect(page.getByRole("button", menuName)).toBeHidden();
  await expect(open).toHaveCount(0);

  await close.click();
  await expect(root).toHaveAttribute("data-sidebar", "closed");
  await expect(open).toBeFocused();
  await open.hover();
  await expect(page.locator(".ui-tooltip")).toHaveText(/Ctrl or Cmd \+ B/);
  await page.mouse.move(0, 0);
  // The icon rail keeps every page, the company and Search reachable.
  await expect(links).toBeVisible();
  await expect(company).toBeVisible();
  await expect(sidebar.locator(".shell-search-trigger")).toBeVisible();

  await page.reload();
  await expect(root).toHaveAttribute("data-sidebar", "closed");
  await expect(open).toBeVisible();
  await open.click();
  await expect(root).toHaveAttribute("data-sidebar", "open");
  await expect(close).toBeFocused();
  await page.keyboard.press("Control+b");
  await expect(root).toHaveAttribute("data-sidebar", "closed");
  await expect(open).toBeFocused();
  await page.keyboard.press("Control+b");
  await expect(root).toHaveAttribute("data-sidebar", "open");
  await expect(close).toBeFocused();

  await sidebar
    .locator(".shell-sidebar-footer")
    .getByRole("link", { name: "Settings", exact: true })
    .click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(settings).toBeVisible();
  await settings.getByRole("link", { name: "Account", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
});

test("phone menu scrolls cleanly on a 320px phone at 20px text", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone navigation");
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(() =>
    localStorage.setItem("threads-text-size.v1", "20"),
  );
  await page.goto("/orders");
  await expect(page.locator("html")).toHaveAttribute("data-text-size", "20");
  await page.getByRole("button", menuName).filter({ visible: true }).click();
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await expect(drawer).toBeVisible();
  await expectCenteredMenuCircle(page);

  const scroller = drawer.locator(".shell-drawer-scroll");
  expect(
    await scroller.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  const bottomBar = drawer.locator(".shell-drawer-bottom");
  expect(
    await bottomBar.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await expect(
    drawer.locator(".shell-drawer-header .threads-wordmark"),
  ).toBeInViewport();
  await expect(
    bottomBar.getByRole("button", { name: "Search", exact: true }),
  ).toBeInViewport();
  await expect(
    bottomBar.getByRole("link", { name: "Settings", exact: true }),
  ).toBeInViewport();
  await expect(
    drawer
      .locator(".shell-drawer-company")
      .getByRole("combobox", { name: /^Company: / }),
  ).toBeVisible();
  const lastLink = drawer.locator(".shell-navigation .shell-nav-link").last();
  await lastLink.scrollIntoViewIfNeeded();
  await expect(lastLink).toBeInViewport();
});

test("phone menu scrolls to Users via a real touch drag on a nav row at 360x640 and still closes on left swipe", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Touch navigation");
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/orders");
  await page.getByRole("button", menuName).filter({ visible: true }).click();
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await expect(drawer).toBeVisible();
  const width = await drawer.evaluate((element) => element.clientWidth);
  await expect.poll(() => pageOffset(page)).toBeCloseTo(width, 0);

  const scroller = drawer.locator(".shell-drawer-scroll");
  const navOverflow = await scroller.evaluate(
    (el) => el.scrollHeight - el.clientHeight,
  );
  expect(
    navOverflow,
    "the menu overflows vertically at 360x640",
  ).toBeGreaterThan(0);

  const cdp = await page.context().newCDPSession(page);
  const dragUpFromRow = async (rowName: string) => {
    const row = drawer
      .locator(".shell-navigation")
      .getByRole("link", { name: rowName, exact: true });
    const box = await row.boundingBox();
    if (!box) throw new Error(`Missing navigation row ${rowName}`);
    const x = box.x + box.width / 2;
    const startY = Math.min(box.y + box.height / 2, 580);
    const endY = 60;
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y: startY }],
    });
    for (let y = startY - 16; y >= endY; y -= 16) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x, y }],
      });
      await nextFrames(page);
    }
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await nextFrames(page);
  };

  // Drag up starting directly on navigation rows until the scroller hits its end.
  await dragUpFromRow("Tracker");
  let remaining = await scroller.evaluate(
    (el) => el.scrollHeight - el.clientHeight - el.scrollTop,
  );
  if (remaining > 1) {
    await dragUpFromRow("History");
    remaining = await scroller.evaluate(
      (el) => el.scrollHeight - el.clientHeight - el.scrollTop,
    );
  }
  expect(
    remaining,
    "the menu scroller reached its bottom end",
  ).toBeLessThanOrEqual(1);

  const usersRow = drawer
    .locator(".shell-navigation")
    .getByRole("link", { name: "Users", exact: true });
  const usersBox = await usersRow.boundingBox();
  if (!usersBox) throw new Error("Missing Users row");
  expect(
    usersBox.y,
    "Users row top stays inside the window",
  ).toBeGreaterThanOrEqual(0);
  expect(
    usersBox.y + usersBox.height,
    "Users row bottom stays inside the window",
  ).toBeLessThanOrEqual(640);

  // A left swipe still dismisses the menu cleanly after scrolling.
  await touch(cdp, width - 8, "touchStart");
  for (let x = width - 16; x >= -32; x -= 12) {
    await touch(cdp, x);
    await nextFrames(page);
  }
  await touch(cdp, -16, "touchEnd");
  await expect(drawer).toBeHidden();
  await expect.poll(() => pageOffset(page)).toBe(0);
  await cdp.detach();
});

test("phone swipe opens only within 44px of the left edge, preserves scroll/strip drags and taps", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Touch navigation");
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  const cdp = await page.context().newCDPSession(page);
  const swipeRight = async (startX: number, y = 420) => {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: startX, y }],
    });
    for (const dx of [24, 56, 96, 144, 196, 250]) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: startX + dx, y }],
      });
      await nextFrames(page);
    }
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  };

  // Starting past 44px from the left edge never opens the menu.
  for (const startX of [60, 200]) {
    await swipeRight(startX);
    await expect(drawer).toBeHidden();
    expect(await pageOffset(page), `swipe from x=${startX} stays closed`).toBe(
      0,
    );
  }

  // Starting within 44px of the left edge opens the menu.
  for (const startX of [6, 20, 40]) {
    await swipeRight(startX);
    await expect(drawer, `swipe from x=${startX} opens the menu`).toBeVisible();
    const width = await drawer.evaluate((element) => element.clientWidth);
    await expect.poll(() => pageOffset(page)).toBeCloseTo(width, 0);
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect.poll(() => pageOffset(page)).toBe(0);
  }

  // Vertical drag near the edge scrolls instead of opening the menu.
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: 20, y: 420 }],
  });
  for (const y of [360, 300, 220, 140]) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: 20, y }],
    });
    await nextFrames(page);
  }
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await expect(drawer).toBeHidden();
  expect(await pageOffset(page)).toBe(0);

  // A scrolled sideways filter strip keeps its own horizontal drag.
  const strip = page.locator(".order-rows-need-strip, .chip-scroll").first();
  if (await strip.isVisible()) {
    const stripBox = await strip.boundingBox();
    if (stripBox) {
      await strip.evaluate((el) => {
        el.scrollLeft = 40;
      });
      const beforeLeft = await strip.evaluate((el) => el.scrollLeft);
      if (beforeLeft > 0) {
        const y = stripBox.y + stripBox.height / 2;
        await swipeRight(20, y);
        await expect(drawer).toBeHidden();
        expect(await pageOffset(page)).toBe(0);
      }
    }
  }

  // A tap on a control near the left edge still taps.
  const menu = page.getByRole("button", menuName).filter({ visible: true });
  await menu.tap();
  await expect(drawer).toBeVisible();
  await drawer.getByRole("link", { name: "Masters", exact: true }).click();
  await expect(page).toHaveURL(/\/masters$/);
  await expect(drawer).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "Masters", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Parties", exact: true }).tap();
  await expect(
    page.getByRole("link", { name: "Parties", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(drawer).toBeHidden();
  await cdp.detach();
});

test("leaving a hovered control keeps another control's visible tooltip", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide sidebar");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/orders");
  const toggle = page.locator(".shell-sidebar-toggle");
  const company = page
    .locator(".shell-sidebar")
    .getByRole("combobox", { name: /^Company:/ });
  const tooltip = page.locator(".ui-tooltip");
  await toggle.hover();
  await expect(tooltip).toHaveText(/^Close sidebar/);
  // Keyboard focus moves to the company pill without touching the pointer, so
  // the toggle's label is replaced while the toggle is still hovered.
  // Skip link, Search, Calculator, toggle, then the pill.
  for (let step = 0; step < 5; step += 1) await page.keyboard.press("Tab");
  await expect(company).toBeFocused();
  await expect(tooltip).toHaveText(/^Company: .+$/);
  // Moving off the toggle now must not dismiss the pill's label.
  await page.mouse.move(0, 0);
  await expect(tooltip).toHaveText(/^Company: .+$/);
});

test("a control losing focus keeps another control's pending tooltip", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide sidebar");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/orders");
  const toggle = page.locator(".shell-sidebar-toggle");
  const company = page
    .locator(".shell-sidebar")
    .getByRole("combobox", { name: /^Company:/ });
  const tooltip = page.locator(".ui-tooltip");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.focus();
  await expect(tooltip).toHaveText(/^Close sidebar/);
  // The hover's delay is still running when the toggle loses focus: that must
  // not cancel a timer the toggle does not own.
  await company.hover();
  await toggle.evaluate((element) => (element as HTMLElement).blur());
  await expect(tooltip).toHaveText(/^Company: .+$/);
});

test("a focused control's visible tooltip follows its renamed label", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide sidebar");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/orders");
  const toggle = page.locator(".shell-sidebar-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.focus();
  const tooltip = page.locator(".ui-tooltip");
  await expect(tooltip).toHaveText(/Close sidebar/);
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  // The control is renamed on the same commit, so the visible label may not
  // keep the old words for even one frame.
  const text = await tooltip.textContent();
  expect(text).toContain("Open sidebar");
  expect(text).not.toContain("Close sidebar");
});

test("Escape closing Calculator leaves no stale tooltip", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone Calculator");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/orders");
  const trigger = page.locator(".mobile-calculator-trigger");
  await trigger.focus();
  const tooltip = page.locator(".ui-tooltip");
  await expect(tooltip).toHaveText("Calculator");
  await page.keyboard.press("Enter");
  const calculator = page.locator(".calculator-page");
  await expect(calculator).toHaveAttribute("data-state", "open");
  // The circle is now a way out, and its own name follows it.
  await expect(trigger).toHaveAccessibleName("Close calculator");
  await page.keyboard.press("Escape");
  await expect(calculator).toHaveCount(0);
  // Restoring focus to the circle may name it again, but the way out's own
  // words may never outlive the page they belonged to.
  await expect(tooltip).not.toHaveText("Close calculator");
});

test("the Settings shortcut card lists the shortcuts the shell answers and stays off a phone", async ({
  page,
  isMobile,
}) => {
  // The shortcut card moved with Haptic feedback into the Controls section.
  await page.goto("/settings?section=controls");
  const card = page.locator("#setting-shortcuts");
  // A phone has no keyboard, so the card is hidden there.
  if (isMobile) {
    await expect(card).toBeHidden();
    return;
  }
  await expect(
    card.getByRole("heading", { name: "Keyboard shortcuts", exact: true }),
  ).toBeVisible();
  // The four shortcuts the shell binds, in the card's order: the search
  // launcher, the sidebar toggle, Settings and the new-record key.
  await expect(card.locator(".settings-row")).toHaveCount(4);
  await expect(card.locator(".settings-row-title")).toHaveText([
    "Search",
    "Sidebar",
    "Settings",
    "New record",
  ]);
  await expect(card.locator("kbd")).toHaveText([
    "Ctrl",
    "K",
    "Ctrl",
    "B",
    "Ctrl",
    ",",
    "N",
  ]);
});

/** Waits until the floating action has landed at rest: its enter animation
 *  scales it from 0.95, and a box read mid-flight is not its settled box. */
async function waitForRestingAction(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const action = Array.from(
          document.querySelectorAll<HTMLElement>(".page-primary-action"),
        ).find((node) => node.getClientRects().length > 0);
        if (!action) return false;
        const style = getComputedStyle(action);
        const scale = style.scale === "none" ? 1 : Number(style.scale);
        return (
          Number(style.opacity) >= 0.99 &&
          style.transform === "none" &&
          scale === 1
        );
      }),
    )
    .toBe(true);
}

/** A control's centre, which the drawer fade's own scale never moves. */
async function centre(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("The floating control is on screen");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test("phone floating controls move with the page card while the drawer is open", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone chrome");
  const menu = page.locator(".mobile-nav-trigger");
  await expect(page.locator(".mobile-search-circle")).toHaveCount(0);
  const filter = page.locator(
    ".mobile-filter-action-host .mobile-filter-circle",
  );
  const action = page.locator(".page-primary-action").filter({ visible: true });
  await expect(action).toHaveCount(1);
  await waitForRestingAction(page);
  const closedCol =
    (await page.locator(".app-shell-col").boundingBox())?.x ?? 0;
  const closedMenu = await centre(menu);
  const closedFilter = await centre(filter);
  const closedAction = await centre(action);

  await page.getByRole("button", menuName).click();
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await expect(drawer).toBeVisible();
  const width = await drawer.evaluate((element) => element.clientWidth);
  await expect.poll(() => pageOffset(page)).toBeCloseTo(width, 0);

  const openCol = (await page.locator(".app-shell-col").boundingBox())?.x ?? 0;
  const dx = openCol - closedCol;
  for (const [control, before] of [
    [menu, closedMenu],
    [filter, closedFilter],
    [action, closedAction],
  ] as const) {
    await expect(control).toHaveCSS("opacity", "1");
    const after = await centre(control);
    expect(Math.abs(after.x - before.x - dx)).toBeLessThanOrEqual(1);
  }

  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect.poll(() => pageOffset(page)).toBe(0);
  for (const control of [menu, filter, action]) {
    await expect(control).toHaveCSS("opacity", "1");
  }
});

test("the current navigation row restates itself with the system highlight under forced colors", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await expect(page.locator("h1.page-title").first()).toBeVisible();
  await page.emulateMedia({ forcedColors: "active" });
  const navigation = isMobile
    ? page.getByRole("dialog", { name: "Main navigation" })
    : page.getByRole("complementary", { name: "Sidebar", exact: true });
  if (isMobile) {
    await page.getByRole("button", menuName).click();
    await expect(navigation).toBeVisible();
  } else {
    await expect(navigation).toBeVisible();
  }

  // The system palette is read from a live probe, so the check names the
  // Highlight and HighlightText the browser really paints instead of a copy.
  const read = () =>
    navigation.evaluate((root) => {
      const probe = document.createElement("div");
      probe.style.cssText =
        "position:absolute;left:-9999px;background:Highlight;color:HighlightText;forced-color-adjust:none";
      document.body.append(probe);
      const system = getComputedStyle(probe);
      const highlight = system.backgroundColor;
      const highlightText = system.color;
      probe.remove();
      const row = (element: Element | null | undefined) => {
        if (!element) return null;
        const style = getComputedStyle(element);
        const glyph = element.querySelector("svg");
        return {
          background: style.backgroundColor,
          color: style.color,
          glyph: glyph ? getComputedStyle(glyph).color : null,
        };
      };
      const active = root.querySelector(".shell-nav-link-active");
      const idle = Array.from(root.querySelectorAll(".shell-nav-link")).find(
        (element) => !element.classList.contains("shell-nav-link-active"),
      );
      return {
        highlight,
        highlightText,
        active: row(active),
        idle: row(idle),
      };
    });

  await expect
    .poll(async () => {
      const state = await read();
      return (
        state.active?.background === state.highlight &&
        state.active?.color === state.highlightText
      );
    }, "forced colors reaches the current row")
    .toBe(true);

  const state = await read();
  expect(
    state.active,
    "the sidebar or drawer has a current row",
  ).not.toBeNull();
  expect(state.idle, "the row list has an idle row").not.toBeNull();
  // A tinted fill is dropped by forced colors, which left every row identical.
  // The current row states the selection with the system Highlight instead.
  expect(state.active?.background).toBe(state.highlight);
  expect(state.active?.color).toBe(state.highlightText);
  expect(state.active?.glyph).toBe(state.highlightText);
  expect(state.idle?.background).not.toBe(state.highlight);
  expect(state.idle?.color).not.toBe(state.highlightText);
  expect(state.active?.background).not.toBe(state.idle?.background);
  expect(state.active?.color).not.toBe(state.idle?.color);
});

test("phone menu keeps aligned rails, icon axis, text axis, centered page strip and bottom line at 320, 360 and 390", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone menu layout");
  const spread = (values: number[]) =>
    Math.max(...values) - Math.min(...values);

  for (const [width, height] of [
    [320, 740],
    [360, 740],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/orders");
    await expect(page.locator(".mobile-search-circle")).toHaveCount(0);
    const pageFilter = page.locator(".mobile-filter-circle");
    await expect(pageFilter).toBeVisible();
    // The loading frame draws the same circle, disabled, in the same place.
    await expect(pageFilter).toBeEnabled();
    const closedBottomLine = await pageFilter.evaluate(
      (el) => el.getBoundingClientRect().bottom,
    );
    expect(
      await pageFilter.evaluate((el) => el.getBoundingClientRect().left),
    ).toBeCloseTo(18, 0);

    await page.getByRole("button", menuName).filter({ visible: true }).click();
    const drawer = page.getByRole("dialog", { name: "Main navigation" });
    await expect(drawer).toBeVisible();
    await expect
      .poll(() => pageOffset(page))
      .toBeCloseTo(await drawer.evaluate((el) => el.clientWidth), 0);

    const metrics = await drawer.evaluate(() => {
      const box = (selector: string) =>
        document.querySelector(selector)?.getBoundingClientRect();
      const drawerRect = document
        .querySelector(".shell-nav-drawer")
        ?.getBoundingClientRect();
      const wordmark = box(".shell-drawer-header .threads-wordmark");
      const company = box(".shell-drawer-company .company-switcher-drawer");
      const companyMark = box(".shell-drawer-company .company-switcher-mark");
      const companyName = box(".shell-drawer-company .company-switcher-label");
      const companyNote = box(".shell-drawer-company .company-switcher-note");
      const searchBtn = box(".shell-drawer-bottom .shell-drawer-search");
      const searchIcon = box(".shell-drawer-bottom .shell-drawer-search svg");
      const searchText = box(".shell-drawer-bottom .shell-drawer-search span");
      const settingsBtn = box(".shell-drawer-bottom .mobile-drawer-settings");
      const sectionLabels = [
        ...document.querySelectorAll(".shell-nav-drawer .shell-section-label"),
      ].map((el) => el.getBoundingClientRect().left);
      const rowIcons = [
        ...document.querySelectorAll(".shell-nav-drawer .shell-nav-link svg"),
      ].map((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, center: r.left + r.width / 2 };
      });
      const rowLabels = [
        ...document.querySelectorAll(".shell-nav-drawer .shell-nav-link span"),
      ].map((el) => el.getBoundingClientRect().left);
      const searchSpan = document.querySelector<HTMLElement>(
        ".shell-drawer-bottom .shell-drawer-search span",
      );
      return {
        drawerLeft: drawerRect?.left ?? 0,
        drawerRight: drawerRect?.right ?? 0,
        drawerWidth: drawerRect?.width ?? 0,
        wordmarkLeft: wordmark?.left ?? 0,
        companyLeft: company?.left ?? 0,
        companyRight: company?.right ?? 0,
        companyMarkCenter: companyMark
          ? companyMark.left + companyMark.width / 2
          : 0,
        companyNameLeft: companyName?.left ?? 0,
        companyNoteLeft: companyNote?.left ?? 0,
        searchLeft: searchBtn?.left ?? 0,
        searchBottom: searchBtn?.bottom ?? 0,
        searchIconCenter: searchIcon
          ? searchIcon.left + searchIcon.width / 2
          : 0,
        searchTextLeft: searchText?.left ?? 0,
        searchTextClipped: searchSpan
          ? searchSpan.scrollWidth > searchSpan.clientWidth + 1
          : true,
        settingsRight: settingsBtn?.right ?? 0,
        settingsBottom: settingsBtn?.bottom ?? 0,
        sectionLabels,
        rowIcons,
        rowLabels,
      };
    });

    await expectCenteredMenuCircle(page);
    expect(spread([metrics.companyLeft, metrics.searchLeft])).toBeLessThan(1);
    expect(spread([metrics.companyRight, metrics.settingsRight])).toBeLessThan(
      1,
    );
    expect(
      Math.abs(metrics.companyLeft - (metrics.drawerLeft + 18)),
    ).toBeLessThan(1);
    expect(
      Math.abs(metrics.drawerRight - metrics.companyRight - 18),
    ).toBeLessThan(1);
    expect(
      spread([
        metrics.companyMarkCenter,
        metrics.searchIconCenter,
        ...metrics.rowIcons.map((icon) => icon.center),
      ]),
    ).toBeLessThan(1);
    expect(
      spread([
        metrics.companyNameLeft,
        metrics.companyNoteLeft,
        metrics.searchTextLeft,
        ...metrics.rowLabels,
      ]),
    ).toBeLessThan(1);
    expect(
      spread([
        metrics.wordmarkLeft,
        ...metrics.sectionLabels,
        ...metrics.rowIcons.map((icon) => icon.left),
      ]),
    ).toBeLessThan(1);
    expect(
      Math.abs(metrics.searchBottom - closedBottomLine),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(metrics.settingsBottom - closedBottomLine),
    ).toBeLessThanOrEqual(1);
    expect(metrics.searchTextClipped).toBe(false);

    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
  }
});

test("Search in the phone menu closes the menu, focuses the field and returns focus on close", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone menu flow");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/orders");
  await page.getByRole("button", menuName).filter({ visible: true }).click();
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await expect(drawer).toBeVisible();

  await drawer
    .locator(".shell-drawer-bottom")
    .getByRole("button", { name: "Search", exact: true })
    .click();
  await expect(drawer).toBeHidden();

  const searchDialog = page.getByRole("dialog", { name: "Search" });
  await expect(searchDialog).toBeVisible();
  await expect(
    searchDialog.getByRole("combobox", { name: "Search" }),
  ).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(searchDialog).toBeHidden();
  await expect
    .poll(() =>
      page.evaluate(() =>
        document.activeElement?.classList.contains("mobile-nav-trigger"),
      ),
    )
    .toBe(true);
});

test("Home has no floating Search circle and keeps normal bottom padding", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone layout");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".mobile-search-circle")).toHaveCount(0);
  await expect(page.locator(".mobile-filter-circle")).toHaveCount(0);
  await expect(page.locator(".shell-scroll .shell-main")).toHaveCSS(
    "padding-bottom",
    "28px",
  );
});
