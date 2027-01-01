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

test.use({ reducedMotion: "no-preference" });

const menuName = {
  name: "Open navigation",
  exact: true,
  includeHidden: true,
} as const;

async function drawerRight(page: Page) {
  return page
    .locator(".shell-nav-drawer")
    .evaluate((element) => element.getBoundingClientRect().right);
}

async function pageColumnState(page: Page) {
  return page.locator(".app-shell-col").evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const before = getComputedStyle(element, "::before");
    const after = getComputedStyle(element, "::after");
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      topLeft: style.borderTopLeftRadius,
      bottomLeft: style.borderBottomLeftRadius,
      topRight: style.borderTopRightRadius,
      bottomRight: style.borderBottomRightRadius,
      transform: style.transform,
      shadow: style.boxShadow,
      willChange: style.willChange,
      beforeContent: before.content,
      afterContent: after.content,
      hasActive: element.hasAttribute("data-active"),
    };
  });
}

function expectedDrawerWidth(viewportWidth: number) {
  return Math.min(viewportWidth * 0.85, 360);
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

/** One finger along these points, released at the end. */
async function dragAlong(
  page: Page,
  cdp: CDPSession,
  points: readonly { x: number; y: number }[],
) {
  for (const [index, point] of points.entries()) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: index === 0 ? "touchStart" : "touchMove",
      touchPoints: [point],
    });
    if (index > 0) await nextFrames(page);
  }
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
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

/** One sampled frame of a close: the single navigation circle stays opaque
 *  and the page column never turns into a card while the panel slides shut. */
type NavFrame = {
  circles: number;
  triggerOpacity: number;
  drawerRight: number;
  drawerOpen: boolean;
  drawerEnding: boolean;
  colRadiusLeft: number;
  colShadow: string;
  colTransform: string;
  colWillChange: string;
};

/** Starts a per-frame recorder of the drawer panel, page column and menu circle. */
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
      const drawer = document.querySelector(".shell-nav-drawer");
      if (!trigger || !column || !drawer) throw new Error("Missing shell");
      const style = getComputedStyle(column);
      frames.push({
        circles: painted(trigger) ? 1 : 0,
        triggerOpacity: Number(getComputedStyle(trigger).opacity),
        drawerRight: drawer.getBoundingClientRect().right,
        drawerOpen: drawer.hasAttribute("data-open"),
        drawerEnding: drawer.hasAttribute("data-ending-style"),
        colRadiusLeft: Number.parseFloat(style.borderTopLeftRadius) || 0,
        colShadow: style.boxShadow,
        colTransform: style.transform,
        colWillChange: style.willChange,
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

/** One close route, asserted on every frame it was logged for: the menu circle
 *  stays opaque, the page column stays completely flat and still, and the panel
 *  stays closed across 60+ frames after landing. */
function expectSettledClose(frames: NavFrame[]) {
  expect(frames.length, "the log holds the whole close").toBeGreaterThan(65);
  for (const [index, frame] of frames.entries()) {
    expect(
      frame.circles,
      `frame ${index} keeps the one navigation circle painted`,
    ).toBe(1);
    expect(
      frame.triggerOpacity,
      `frame ${index} keeps the Menu circle opaque`,
    ).toBe(1);
    expect(frame.colRadiusLeft, `frame ${index} keeps square column`).toBe(0);
    expect(frame.colShadow, `frame ${index} keeps no column shadow`).toBe(
      "none",
    );
    expect(frame.colTransform, `frame ${index} keeps no column transform`).toBe(
      "none",
    );
    expect(
      frame.colWillChange,
      `frame ${index} keeps no column will-change`,
    ).toBe("auto");
  }
  const atRest = (frame: NavFrame) =>
    !frame.drawerOpen && !frame.drawerEnding && frame.drawerRight <= 0;
  let landed = -1;
  for (const [index, frame] of frames.entries()) {
    if (!atRest(frame)) landed = index;
  }
  expect(landed, "the drawer lands inside the log").toBeGreaterThan(-1);
  const settled = frames.slice(landed + 1);
  expect(
    settled.length,
    "the landed drawer stays closed across 60+ frames",
  ).toBeGreaterThanOrEqual(60);
  for (const frame of settled) {
    expect(frame.triggerOpacity).toBe(1);
    expect(frame.drawerOpen).toBe(false);
    expect(frame.drawerEnding).toBe(false);
    expect(frame.drawerRight).toBeLessThanOrEqual(0);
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
    page.locator(
      ".data-table tbody tr[data-index], .receipt-card:not(.register-loading-card)",
    ),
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
    ["Home", "/"],
    ["Orders", "/orders"],
  ]) {
    if (isMobile) await page.getByRole("button", menuName).click();
    await page
      .getByRole("link", { name, exact: true })
      .filter({ visible: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`${path === "/" ? "/$" : path}`));
    if (isMobile)
      await expect(
        page.getByRole("dialog", { name: "Main navigation" }),
      ).toBeHidden();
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
] as const;

/** Every Manage row, in navigation order, with the route it opens. */
const MANAGE_NAV = [
  ["Masters", "/masters"],
  ["Color recipes", "/color-recipes"],
  ["Recycle bin", "/recycle-bin"],
  ["Logs", "/logs"],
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
    sidebar.getByRole("link", { name: "Challans", exact: true }),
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

/** Verifies the sliding panel matches `min(85vw, 360px)`, uses rounded right
 *  corners with a right hairline, and sits above the full-viewport scrim. */
async function expectOverlayPanelShape(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const scrim = document.querySelector(".shell-drawer-scrim");
        return scrim ? Number(getComputedStyle(scrim).opacity) : -1;
      }),
    )
    .toBeCloseTo(1, 2);
  const shape = await page.evaluate(() => {
    const panel = document.querySelector(".shell-nav-drawer");
    const scrim = document.querySelector(".shell-drawer-scrim");
    if (!panel || !scrim) return null;
    const pStyle = getComputedStyle(panel);
    const sStyle = getComputedStyle(scrim);
    const pRect = panel.getBoundingClientRect();
    const sRect = scrim.getBoundingClientRect();
    return {
      panelWidth: pRect.width,
      panelLeft: pRect.left,
      panelHeight: pRect.height,
      panelZ: Number(pStyle.zIndex) || 0,
      scrimZ: Number(sStyle.zIndex) || 0,
      scrimWidth: sRect.width,
      scrimHeight: sRect.height,
      topLeft: Number.parseFloat(pStyle.borderTopLeftRadius) || 0,
      bottomLeft: Number.parseFloat(pStyle.borderBottomLeftRadius) || 0,
      topRight: Number.parseFloat(pStyle.borderTopRightRadius) || 0,
      bottomRight: Number.parseFloat(pStyle.borderBottomRightRadius) || 0,
      borderRightWidth: Number.parseFloat(pStyle.borderRightWidth) || 0,
      boxShadow: pStyle.boxShadow,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };
  });
  expect(shape).not.toBeNull();
  expect(
    Math.abs(shape!.panelWidth - expectedDrawerWidth(shape!.viewportWidth)),
  ).toBeLessThanOrEqual(1);
  expect(shape!.panelLeft).toBeCloseTo(0, 0);
  expect(shape!.panelHeight).toBeCloseTo(shape!.viewportHeight, 0);
  expect(shape!.panelZ).toBeGreaterThan(shape!.scrimZ);
  expect(shape!.scrimWidth).toBeCloseTo(shape!.viewportWidth, 0);
  expect(shape!.scrimHeight).toBeCloseTo(shape!.viewportHeight, 0);
  expect(shape!.topLeft).toBe(0);
  expect(shape!.bottomLeft).toBe(0);
  expect(shape!.topRight).toBe(20);
  expect(shape!.bottomRight).toBe(20);
  expect(shape!.borderRightWidth).toBe(1);
  expect(shape!.boxShadow).toBe("none");
}

test("phone menu leaves the page column box and radius identical before, during and after open", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone navigation");
  await page.setViewportSize({ width: 390, height: 844 });
  const before = await pageColumnState(page);
  expect(before.topLeft).toBe("0px");
  expect(before.bottomLeft).toBe("0px");
  expect(before.transform).toBe("none");
  expect(before.shadow).toBe("none");
  expect(before.willChange).toBe("auto");
  expect(before.beforeContent).toBe("none");
  expect(before.afterContent).toBe("none");
  expect(before.hasActive).toBe(false);

  const menu = page.getByRole("button", menuName).filter({ visible: true });
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await menu.click();
  await expect(drawer).toBeVisible();
  const width = await drawer.evaluate((el) => el.getBoundingClientRect().width);
  await expect.poll(() => drawerRight(page)).toBeCloseTo(width, 0);

  const during = await pageColumnState(page);
  expect(during).toEqual(before);
  await expectOverlayPanelShape(page);

  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect.poll(() => drawerRight(page)).toBeLessThanOrEqual(0);
  const after = await pageColumnState(page);
  expect(after).toEqual(before);
});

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
  const width = await drawer.evaluate(
    (element) => element.getBoundingClientRect().width,
  );
  await expect.poll(() => drawerRight(page)).toBeCloseTo(width, 0);
  await expectOverlayPanelShape(page);

  // Pinned top: wordmark and company pill (outside the scroller). Middle:
  // Workspace and Manage rows straight on canvas. Pinned bottom: Settings
  // circle left of Search capsule.
  const header = drawer.locator(".shell-drawer-header");
  await expect(header.locator(".threads-wordmark")).toBeVisible();
  await expect(header.locator("a, button")).toHaveCount(0);
  const companyInScroller = await drawer
    .locator(".shell-drawer-scroll .shell-drawer-company")
    .count();
  expect(companyInScroller).toBe(0);
  const bottomBar = drawer.locator(".shell-drawer-bottom");
  const searchButton = bottomBar.getByRole("button", {
    name: "Search",
    exact: true,
  });
  await expect(searchButton).toBeVisible();
  const settingsLink = bottomBar.getByRole("link", {
    name: "Settings",
    exact: true,
  });
  await expect(settingsLink).toBeVisible();
  const settingsBox = await settingsLink.boundingBox();
  const searchBox = await searchButton.boundingBox();
  expect(settingsBox && searchBox).toBeTruthy();
  expect(settingsBox!.x + settingsBox!.width).toBeLessThan(searchBox!.x);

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
  // Gently rounded like a field, never a full pill, and the same as a row.
  expect(pillShape.radius).toBeGreaterThan(8);
  expect(pillShape.radius).toBeLessThan(pillShape.height / 2 - 4);
  await expect(drawer.locator(".shell-nav-link").first()).toHaveCSS(
    "border-top-left-radius",
    `${pillShape.radius}px`,
  );
  // Settings and Search are round, like the phone's floating buttons.
  for (const control of [settingsLink, searchButton])
    expect(
      await control.evaluate(
        (el) =>
          Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) >=
          el.getBoundingClientRect().height / 2,
      ),
    ).toBe(true);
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
  await expect.poll(() => drawerRight(page)).toBeLessThanOrEqual(0);

  // Scrim tap closes the menu and returns focus to the Menu circle.
  await menu.click();
  await expect.poll(() => drawerRight(page)).toBeCloseTo(width, 0);
  const tapX = (page.viewportSize()?.width ?? 390) - 10;
  const hitScrim = await page.evaluate(
    (x) =>
      document
        .elementFromPoint(x, 350)
        ?.classList.contains("shell-drawer-scrim") ?? false,
    tapX,
  );
  expect(hitScrim).toBe(true);
  await page.mouse.click(tapX, 350);
  await expect(drawer).toBeHidden();
  await expect(menu).toBeFocused();
  await expect(page).toHaveURL(/\/orders$/);

  await menu.click();
  await page.keyboard.press("Control+k");
  await expect(drawer).toBeHidden();
  const searchBoxInput = page
    .locator(".phone-search-bar")
    .getByRole("combobox", { name: "Search", exact: true });
  await expect(searchBoxInput).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(searchBoxInput).toBeHidden();

  await menu.click();
  await settingsLink.click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(drawer).toBeHidden();
  await expect(
    page.locator(".mobile-shell-header .shell-page-topic"),
  ).toHaveText("Settings");
});

test("every phone close keeps the one circle, leaves the page untouched and skips focus after swipe", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone navigation");
  await page.setViewportSize({ width: 390, height: 844 });
  const menu = page.locator(".mobile-nav-trigger");
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  const cdp = await page.context().newCDPSession(page);
  const open = async () => {
    await menu.click();
    await expect(drawer).toBeVisible();
    const width = await drawer.evaluate(
      (element) => element.getBoundingClientRect().width,
    );
    await expect.poll(() => drawerRight(page)).toBeCloseTo(width, 0);
    await expect(menu).toHaveCSS("opacity", "1");
    await expectOverlayPanelShape(page);
    return width;
  };
  const settle = async () => {
    await expect(drawer).toBeHidden();
    await expect.poll(() => drawerRight(page)).toBeLessThanOrEqual(0);
    await expect(menu).toHaveCSS("opacity", "1");
    await waitNavFrames(page, 68);
  };

  await open();
  await startNavLog(page);
  await page.keyboard.press("Escape");
  await settle();
  expectSettledClose(await stopNavLog(page));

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
  expect(await drawerRight(page)).toBeLessThanOrEqual(1);
  await touch(cdp, -10, "touchEnd");
  await settle();
  expectSettledClose(await stopNavLog(page));
  // After a swipe close, focus is not forced back to the Menu circle.
  await expect(menu).not.toBeFocused();
  await cdp.detach();
});

test("tapping the scrim during opening dismisses navigation without activating the page", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone navigation");
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  const position = await page
    .getByRole("button", menuName)
    .filter({ visible: true })
    .evaluate(async (button) => {
      const popup = document.querySelector(".shell-nav-drawer");
      if (!(button instanceof HTMLButtonElement) || !popup)
        throw new Error("Missing shell");
      button.click();
      const deadline = performance.now() + 2_000;
      while (performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
        const slide = popup
          .getAnimations()
          .find(
            (animation) =>
              animation instanceof CSSTransition &&
              animation.transitionProperty === "transform",
          );
        if (slide) {
          slide.pause();
          slide.currentTime = 40;
          const rect = popup.getBoundingClientRect();
          return {
            right: rect.right,
            width: rect.width,
          };
        }
      }
      throw new Error("Navigation did not start moving");
    });
  expect(position.right).toBeGreaterThan(0);
  expect(position.right).toBeLessThan(position.width);
  await page.mouse.click(
    (position.right + (page.viewportSize()?.width ?? 390)) / 2,
    350,
  );
  await expect(drawer).toBeHidden();
  await expect.poll(() => drawerRight(page)).toBeLessThanOrEqual(0);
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
  const scrim = page.locator(".shell-drawer-scrim");
  const col = page.locator(".app-shell-col");
  await touch(cdp, 8, "touchStart");
  let previous = -2;
  let previousOpacity = 0;
  for (const x of [30, 60, 100, 150, 210, 260]) {
    await touch(cdp, x);
    await nextFrames(page);
    const right = await drawerRight(page);
    const opacity = await scrim.evaluate((el) =>
      Number(getComputedStyle(el).opacity),
    );
    expect(right).toBeGreaterThanOrEqual(previous);
    expect(right).toBeLessThanOrEqual(x + 1);
    expect(opacity).toBeGreaterThanOrEqual(previousOpacity);
    expect(opacity).toBeLessThanOrEqual(1);
    expect(await col.evaluate((el) => el.getBoundingClientRect().x)).toBe(0);
    previous = right;
    previousOpacity = opacity;
  }
  expect(previous).toBeGreaterThan(150);
  // Swipe-opened menu marks itself so arrival stagger stays skipped.
  await expect(drawer).toHaveAttribute("data-swipe-open", "true");
  await touch(cdp, 260, "touchEnd");
  await expect(drawer).toBeVisible();
  const width = await drawer.evaluate(
    (element) => element.getBoundingClientRect().width,
  );
  await expect.poll(() => drawerRight(page)).toBeCloseTo(width, 0);
  await touch(cdp, 230, "touchStart");
  previous = width;
  previousOpacity = 1;
  for (const x of [210, 180, 140, 100, 50, 10]) {
    await touch(cdp, x);
    await nextFrames(page);
    const right = await drawerRight(page);
    const opacity = await scrim.evaluate((el) =>
      Number(getComputedStyle(el).opacity),
    );
    expect(right).toBeLessThanOrEqual(previous);
    expect(opacity).toBeLessThanOrEqual(previousOpacity);
    expect(await col.evaluate((el) => el.getBoundingClientRect().x)).toBe(0);
    previous = right;
    previousOpacity = opacity;
  }
  expect(previous).toBeLessThan(width - 100);
  await touch(cdp, 10, "touchEnd");
  await expect(drawer).toBeHidden();
  await expect.poll(() => drawerRight(page)).toBeLessThanOrEqual(0);

  await touch(cdp, 8, "touchStart");
  await touch(cdp, 50);
  await nextFrames(page);
  await touch(cdp, 70);
  await nextFrames(page);
  await touch(cdp, 8);
  await nextFrames(page);
  await touch(cdp, 8, "touchEnd");
  await expect(drawer).toBeHidden();
  await expect.poll(() => drawerRight(page)).toBeLessThanOrEqual(0);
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
    const width = await drawer.evaluate(
      (element) => element.getBoundingClientRect().width,
    );
    await expect.poll(() => drawerRight(page)).toBeCloseTo(width, 0);
    if (changeWhileClosing) {
      await page.keyboard.press("Escape");
      await page.emulateMedia({ reducedMotion: "reduce" });
    } else {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.keyboard.press("Escape");
    }
    await expect(drawer).toBeHidden();
    await expect.poll(() => drawerRight(page)).toBeLessThanOrEqual(0);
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
    await drawer.evaluate((element) => element.getAnimations().length),
  ).toBe(0);
  expect(
    await drawer.locator(".shell-drawer-company").evaluate((element) => {
      const style = getComputedStyle(element);
      return { opacity: style.opacity, transform: style.transform };
    }),
  ).toEqual({ opacity: "1", transform: "none" });
  // One scroller between the pinned company pill and the pinned bottom bar.
  const body = drawer.locator(".shell-drawer-scroll");
  const manageLink = drawer
    .locator(".shell-navigation")
    .getByRole("link", { name: "Users", exact: true });
  await manageLink.scrollIntoViewIfNeeded();
  await expect(manageLink).toBeInViewport();
  await expect
    .poll(() => body.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  // The wordmark, company pill and bottom bar stay pinned while the rows scroll.
  await expect(
    drawer.locator(".shell-drawer-header .threads-wordmark"),
  ).toBeInViewport();
  await expect(
    drawer
      .locator(".shell-drawer-company")
      .getByRole("combobox", { name: /^Company: / }),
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

test("the closed sidebar shortens the logo and gives its room to the tabs", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide navigation");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const top = () =>
    page.evaluate(() => {
      const box = (selector: string) => {
        const rect = [...document.querySelectorAll(selector)]
          .find((element) => element.getClientRects().length > 0)
          ?.getBoundingClientRect();
        if (!rect) throw new Error(`${selector} is not on screen`);
        return rect;
      };
      const shown = (selector: string) => {
        const element = document.querySelector(selector);
        return element ? getComputedStyle(element).opacity : null;
      };
      const mark = box(".shell-sidebar .threads-mark");
      const rail = box(".shell-nav-link svg");
      return {
        name: shown(".shell-sidebar .threads-wordmark"),
        letter: shown(".shell-sidebar .threads-mark"),
        nameRight: box(".shell-sidebar .threads-wordmark").right,
        letterRight: mark.right,
        offAxis: Math.abs(
          mark.left + mark.width / 2 - (rail.left + rail.width / 2),
        ),
        icons: box(".shell-search-trigger").left,
        toggle: box(".shell-sidebar-toggle").right,
        offRow: Math.abs(
          mark.top +
            mark.height / 2 -
            (box(".shell-search-trigger").top +
              box(".shell-search-trigger").height / 2),
        ),
        tabs: box('.shell-topbar [role="tab"]').left,
      };
    });
  for (const size of ["16", "20"]) {
    await page.evaluate(
      (value) => localStorage.setItem("threads-text-size.v1", value),
      size,
    );
    await page.goto("/masters");
    const open = page.getByRole("button", { name: "Open sidebar" });
    const close = page.getByRole("button", { name: "Close sidebar" });
    await expect(close).toBeVisible();
    const before = await top();
    expect([before.name, before.letter]).toEqual(["1", "0"]);
    expect(before.icons - before.nameRight).toBeGreaterThanOrEqual(10);
    expect(before.tabs).toBeGreaterThan(before.toggle);

    await close.click();
    await expect(open).toBeVisible();
    const closed = await top();
    expect([closed.name, closed.letter]).toEqual(["0", "1"]);
    expect(closed.offAxis).toBeLessThan(1);
    expect(closed.icons - closed.letterRight).toBeGreaterThanOrEqual(8);
    expect(closed.tabs).toBeGreaterThan(closed.toggle);
    expect(closed.tabs).toBeLessThan(before.tabs - 60);

    // The macOS title bar moves the whole row down together.
    await page.evaluate(() =>
      document.documentElement.style.setProperty("--tl-inset", "2.25rem"),
    );
    expect((await top()).offRow).toBeLessThan(1);

    // A page loaded closed starts there, and opening puts everything back.
    await page.reload();
    await expect(open).toBeVisible();
    expect(await top()).toEqual(closed);
    await open.click();
    await expect(close).toBeVisible();
    expect(await top()).toEqual(before);
  }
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
  await expectOverlayPanelShape(page);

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
  const width = await drawer.evaluate(
    (element) => element.getBoundingClientRect().width,
  );
  await expect.poll(() => drawerRight(page)).toBeCloseTo(width, 0);

  const scroller = drawer.locator(".shell-drawer-scroll");
  expect(
    await scroller.evaluate((el) => el.scrollHeight - el.clientHeight),
    "the menu overflows vertically at 360x640",
  ).toBeGreaterThan(0);
  const readPinned = () =>
    drawer.evaluate(() => {
      const box = (selector: string) => {
        const rect = document.querySelector(selector)?.getBoundingClientRect();
        return rect ? { top: rect.top, bottom: rect.bottom } : null;
      };
      return {
        header: box(".shell-drawer-header"),
        company: box(".shell-drawer-company"),
        bottom: box(".shell-drawer-bottom"),
      };
    });

  const pinned = await readPinned();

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
    const ys: number[] = [];
    for (let y = startY; y >= endY; y -= 16) ys.push(y);
    await dragAlong(
      page,
      cdp,
      ys.map((y) => ({ x, y })),
    );
    await nextFrames(page);
  };

  // Drag up starting directly on navigation rows until the scroller hits its end.
  await dragUpFromRow("Challans");
  let remaining = await scroller.evaluate(
    (el) => el.scrollHeight - el.clientHeight - el.scrollTop,
  );
  if (remaining > 1) {
    await dragUpFromRow("Logs");
    remaining = await scroller.evaluate(
      (el) => el.scrollHeight - el.clientHeight - el.scrollTop,
    );
  }
  expect(
    remaining,
    "the menu scroller reached its bottom end",
  ).toBeLessThanOrEqual(1);
  expect(await readPinned(), "the top and bottom parts stay put").toEqual(
    pinned,
  );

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
  await expect.poll(() => drawerRight(page)).toBeLessThanOrEqual(0);
  await cdp.detach();
});

test("phone swipe opens from anywhere on the page, preserves scroll/strip drags and taps", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Touch navigation");
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  const cdp = await page.context().newCDPSession(page);
  const swipeRight = (startX: number, y = 420) =>
    dragAlong(
      page,
      cdp,
      [0, 24, 56, 96, 144, 196, 250].map((dx) => ({ x: startX + dx, y })),
    );

  // A right swipe opens the menu wherever it starts, the middle included.
  for (const startX of [6, 40, 130, 200]) {
    await swipeRight(startX);
    await expect(drawer, `swipe from x=${startX} opens the menu`).toBeVisible();
    const width = await drawer.evaluate(
      (element) => element.getBoundingClientRect().width,
    );
    await expect.poll(() => drawerRight(page)).toBeCloseTo(width, 0);
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect.poll(() => drawerRight(page)).toBeLessThanOrEqual(0);
  }

  // A slanted drag is a scroll, not a swipe.
  await dragAlong(
    page,
    cdp,
    [0, 20, 60, 110, 170].map((step) => ({
      x: 150 + step * 0.8,
      y: 520 - step,
    })),
  );
  await expect(drawer).toBeHidden();

  // Vertical drag near the edge scrolls instead of opening the menu.
  await dragAlong(
    page,
    cdp,
    [420, 360, 300, 220, 140].map((y) => ({ x: 20, y })),
  );
  await expect(drawer).toBeHidden();
  expect(await drawerRight(page)).toBeLessThanOrEqual(0);

  // A scrolled sideways filter strip keeps its own horizontal drag.
  const strip = page.locator(".register-section-chips").first();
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
        expect(await drawerRight(page)).toBeLessThanOrEqual(0);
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

test("phone floating controls stay put behind the scrim while the drawer is open", async ({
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
  const closedCol = await pageColumnState(page);
  const closedMenu = await centre(menu);
  const closedFilter = await centre(filter);
  const closedAction = await centre(action);

  await page.getByRole("button", menuName).click();
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await expect(drawer).toBeVisible();
  const width = await drawer.evaluate(
    (element) => element.getBoundingClientRect().width,
  );
  await expect.poll(() => drawerRight(page)).toBeCloseTo(width, 0);

  expect(await pageColumnState(page)).toEqual(closedCol);
  for (const [control, before] of [
    [menu, closedMenu],
    [filter, closedFilter],
    [action, closedAction],
  ] as const) {
    await expect(control).toHaveCSS("opacity", "1");
    const after = await centre(control);
    expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
  }
  // The scrim sits above floating page controls on the exposed right strip.
  const rightEdgeActionHit = await page.evaluate(() => {
    const btn = Array.from(
      document.querySelectorAll<HTMLElement>(".page-primary-action"),
    ).find((node) => node.getClientRects().length > 0);
    if (!btn) return null;
    const rect = btn.getBoundingClientRect();
    return document
      .elementFromPoint(rect.right - 4, rect.top + rect.height / 2)
      ?.classList.contains("shell-drawer-scrim");
  });
  expect(rightEdgeActionHit).toBe(true);

  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect.poll(() => drawerRight(page)).toBeLessThanOrEqual(0);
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

test("phone menu keeps aligned rails, icon axis, text axis, Settings left of Search and bottom line at 320, 360 and 390", async ({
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
      .poll(() => drawerRight(page))
      .toBeCloseTo(
        await drawer.evaluate((el) => el.getBoundingClientRect().width),
        0,
      );

    // The company and page groups settle in after the panel.
    await drawer.evaluate((element) =>
      Promise.all(
        element
          .getAnimations({ subtree: true })
          // Scroll-driven fades never finish; only timed motion does.
          .filter((motion) => motion instanceof CSSTransition)
          .map((motion) => motion.finished.catch(() => undefined)),
      ).then(() => undefined),
    );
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
      const settingsBtn = box(".shell-drawer-bottom .mobile-drawer-settings");
      const searchBtn = box(".shell-drawer-bottom .shell-drawer-search");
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
        settingsLeft: settingsBtn?.left ?? 0,
        settingsRight: settingsBtn?.right ?? 0,
        settingsBottom: settingsBtn?.bottom ?? 0,
        searchLeft: searchBtn?.left ?? 0,
        searchRight: searchBtn?.right ?? 0,
        searchBottom: searchBtn?.bottom ?? 0,
        searchTextClipped: searchSpan
          ? searchSpan.scrollWidth > searchSpan.clientWidth + 1
          : true,
        sectionLabels,
        rowIcons,
        rowLabels,
      };
    });

    expect(
      Math.abs(metrics.drawerWidth - expectedDrawerWidth(width)),
    ).toBeLessThanOrEqual(1);
    expect(spread([metrics.companyLeft, metrics.settingsLeft])).toBeLessThan(1);
    expect(spread([metrics.companyRight, metrics.searchRight])).toBeLessThan(1);
    expect(metrics.settingsRight).toBeLessThan(metrics.searchLeft);
    expect(
      Math.abs(metrics.companyLeft - (metrics.drawerLeft + 18)),
    ).toBeLessThan(1);
    expect(
      Math.abs(metrics.drawerRight - metrics.companyRight - 18),
    ).toBeLessThan(1);
    expect(
      spread([
        metrics.companyMarkCenter,
        ...metrics.rowIcons.map((icon) => icon.center),
      ]),
    ).toBeLessThan(1);
    expect(
      spread([
        metrics.companyNameLeft,
        metrics.companyNoteLeft,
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

test("Home keeps room for its Filter circle and has no floating Search circle", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone layout");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".mobile-search-circle")).toHaveCount(0);
  await expect(page.locator(".mobile-filter-circle")).toHaveCount(1);
  await expect(page.locator(".shell-scroll .shell-main")).toHaveCSS(
    "padding-bottom",
    "80px",
  );
});
