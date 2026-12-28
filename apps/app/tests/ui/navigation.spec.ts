import {
  expect,
  test,
  type CDPSession,
  type Locator,
  type Page,
} from "@playwright/test";
import { createSampleApi } from "../fixtures/sample-api";
import { serveSampleApi } from "./fixtures/serve-api";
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

/** One sampled frame of a close: the navigation circles on screen, whether the
 *  one on screen is really on top, and the page's resting shape. */
type NavFrame = {
  circles: number;
  triggerOpacity: number;
  topmost: boolean;
  moving: boolean;
  // Top corner cap width in pixels (40 at settled open, 0 closed).
  capWidth: number;
  shadow: string;
  transform: string;
};

/** Starts a per-frame recorder of the navigation circles and the page's
 *  shape. It samples every frame until `stopNavLog`, so a close is logged from
 *  the action itself instead of from after it has already settled. */
async function startNavLog(page: Page) {
  await page.evaluate(() => {
    const host = window as unknown as {
      navLog?: NavFrame[];
      navStop?: () => void;
    };
    const frames: NavFrame[] = [];
    let running = true;
    /** A circle counts only while it paints: an unrendered or transparent one
     *  is the missing icon this log exists to catch. */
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
      const close = document.querySelector(".shell-drawer-close");
      const column = document.querySelector(".app-shell-col");
      if (!trigger || !column) throw new Error("Missing shell");
      const style = getComputedStyle(column);
      const shown = [trigger, close].filter(painted);
      const circle = shown[0] ?? trigger;
      const box = circle.getBoundingClientRect();
      // The circle a person sees has to be the topmost thing at its own centre:
      // one painted under the sliding page reads as a missing icon. Only a
      // hit-testable circle can speak for the frame - while a finger owns the
      // gesture the circle is deliberately transparent to the pointer.
      const reachable = getComputedStyle(circle).pointerEvents !== "none";
      const hit = document.elementFromPoint(
        box.x + box.width / 2,
        box.y + box.height / 2,
      );
      frames.push({
        circles: shown.length,
        triggerOpacity: Number(getComputedStyle(trigger).opacity),
        topmost: !reachable || (hit !== null && circle.contains(hit)),
        moving: column.classList.contains("drawer-moving"),
        // The rounded corners ride on the corner caps now, so the logged
        // capWidth is the top cap's scaled width in pixels.
        capWidth:
          document
            .querySelector(".app-shell-corner-top")
            ?.getBoundingClientRect().width ?? 0,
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

/** One close route, asserted on every frame it was logged for: exactly one
 *  navigation circle in the corner, never none and never two, sitting on top of
 *  the sliding page, then a plain landed page that keeps the pinned trigger at
 *  full strength for the 60+ frames it was held for. */
function expectSettledClose(frames: NavFrame[]) {
  expect(frames.length, "the log holds the whole close").toBeGreaterThan(65);
  expect(frames[0].circles, "the open drawer owns the one circle").toBe(1);
  for (const [index, frame] of frames.entries()) {
    // One circle on every single frame: the corner is never empty, so the icon
    // never disappears and pops back in once the slide is over.
    expect(
      frame.circles,
      `frame ${index} paints ${frame.circles} navigation circles`,
    ).toBe(1);
    expect(
      frame.topmost,
      `frame ${index} paints its circle under the sliding page`,
    ).toBe(true);
  }
  const atRest = (frame: NavFrame) =>
    !frame.moving &&
    frame.capWidth === 0 &&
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
  // The handoff back to the page's own circle has no fade to ride: it is at full
  // strength on the landing frame itself.
  expect(
    settled[0].triggerOpacity,
    "the trigger is back the moment the page lands",
  ).toBe(1);
  const shown = frames.findIndex((frame) => frame.triggerOpacity === 1);
  expect(shown, "the close hands the corner back").toBeGreaterThan(-1);
  // The trigger only ever steps aside once, for the drawer that owns the corner
  // at the start of the log: a phantom `drawer-moving` that hid it again, or a
  // second fade out of the drawer's exit, shows up here as a dip.
  for (const [index, frame] of frames.slice(shown).entries()) {
    expect(
      frame.triggerOpacity,
      `frame ${shown + index} fades the pinned trigger`,
    ).toBe(1);
  }
  expect(
    settled.length,
    "the trigger stays back across 60+ frames",
  ).toBeGreaterThanOrEqual(60);
  for (const frame of settled) {
    expect(frame.triggerOpacity).toBe(1);
    expect(frame.moving).toBe(false);
    expect(frame.capWidth).toBe(0);
    expect(frame.shadow).toBe("none");
    expect(frame.transform).toBe("none");
  }
}

test.beforeEach(async ({ page }) => {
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

/** Asserts one navigation surface lists both groups in order. */
async function expectNavigationGroups(scope: Locator) {
  const sections = scope.locator(".shell-nav-section");
  await expect(sections).toHaveCount(2);
  await expect(sections.locator(".shell-section-label")).toHaveText([
    "Workspace",
    "Manage",
  ]);
  for (const [index, rows] of [WORKSPACE_NAV, MANAGE_NAV].entries()) {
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
    await expectNavigationGroups(drawer);
    return;
  }
  const sidebar = page.locator(".shell-sidebar");
  await expectNavigationGroups(sidebar);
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
  await expectNavigationGroups(sidebar);
  await expect(
    sidebar.getByRole("link", { name: "Job work", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Open sidebar", exact: true }).click();
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-sidebar",
    "open",
  );
  await expectNavigationGroups(sidebar);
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

test("phone drawer traps focus and hands it back on every way out", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone navigation");
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  const menu = page.getByRole("button", menuName).filter({ visible: true });
  const closed = await menu.boundingBox();
  if (!closed) throw new Error("Missing navigation circle");

  await menu.click();
  await expect(drawer).toBeVisible();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  const width = await drawer.evaluate((element) => element.clientWidth);
  await expect.poll(() => pageOffset(page)).toBeCloseTo(width, 0);
  // Close sits where the menu button was, so the same spot opens and closes.
  const close = drawer.getByRole("button", { name: "Close navigation" });
  await expect
    .poll(async () => {
      const box = await close.boundingBox();
      return box
        ? Math.max(Math.abs(box.x - closed.x), Math.abs(box.y - closed.y))
        : null;
    })
    .toBeLessThanOrEqual(1);
  for (let index = 0; index < 12; index++) {
    await page.keyboard.press(index % 2 ? "Tab" : "Shift+Tab");
    // Base UI briefly focuses an inert boundary guard before redirecting
    // into the drawer. Each keypress must settle on a drawer control.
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

  await menu.click();
  await close.click();
  await expect(drawer).toBeHidden();
  await expect(menu).toBeFocused();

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
  await drawer
    .locator(".shell-sidebar-footer")
    .getByRole("link", { name: "Settings", exact: true })
    .click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(drawer).toBeHidden();
  await expect(
    page.locator(".mobile-shell-header .shell-page-topic"),
  ).toHaveText("Settings");
});

test("every phone close keeps one navigation circle and lands on the plain page", async ({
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
    // The settled drawer owns the corner: the pinned trigger steps aside on the
    // handoff frame, and the page drops the mid-slide flag as it lands.
    await expect(menu).toHaveCSS("opacity", "0");
    await expect(pageColumn).not.toHaveClass(/drawer-moving/);
    return width;
  };
  // The close is over only once the page has landed and the trigger is back;
  // the recorder then keeps sampling that settled page.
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

  await open();
  await startNavLog(page);
  await drawer.getByRole("button", { name: "Close navigation" }).click();
  await settle();
  expectSettledClose(await stopNavLog(page));

  // A dismiss swipe dragged the whole way home: the page reaches its closed edge
  // while the drawer's own Close is still on screen for its exit, so the trigger
  // has to stay aside until the drawer itself is gone.
  const width = await open();
  await startNavLog(page);
  await touch(cdp, width - 2, "touchStart");
  // A real finger reports many small moves. Chrome holds the first touchmove
  // until the touch slop passes, and Base UI resets its drag origin at that
  // first delivered move (absorbing the slop travel so the page does not
  // jump), so coarse synthetic jumps would strand the page short of its
  // closed edge by the whole jump. Walk in 8px steps, as a finger does, and
  // carry the finger past the edge by more than the slop it absorbs.
  for (let x = width - 10; x >= -32; x -= 8) {
    await touch(cdp, x);
    await nextFrames(page);
  }
  // The page is home before the finger lifts, so this route is the swipe-dismiss
  // branch rather than a drag released short of the closed edge.
  expect(await pageOffset(page)).toBeLessThanOrEqual(1);
  await touch(cdp, -10, "touchEnd");
  await settle();
  expectSettledClose(await stopNavLog(page));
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
  // The whole phone sidebar body is one scroll container: the groups and the
  // Settings footer scroll with it, never with the list inside it, so Settings
  // reaches the viewport instead of being pinned. The drawer's header sits on
  // the popup above that body, so no row ever slides behind the Close circle or
  // wordmark. The company pill scrolls with the footer, and Calculator is not
  // in the drawer at all: it left for the phone header's own top-right circle.
  const body = drawer.locator(".shell-drawer-scroll");
  const footer = drawer.locator(".shell-sidebar-footer");
  const settingsLink = footer.getByRole("link", {
    name: "Settings",
    exact: true,
  });
  await settingsLink.scrollIntoViewIfNeeded();
  await expect(settingsLink).toBeInViewport();
  await expect
    .poll(() => body.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  // Close stays on screen while the rows scroll under the header.
  await expect(
    drawer.getByRole("button", { name: "Close navigation", exact: true }),
  ).toBeInViewport();
  await expect(
    footer.getByRole("combobox", { name: /^Company: / }),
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

test("a drawer opening under a still pointer never pops a tooltip", async ({
  page,
  isMobile,
}) => {
  // A hovering window at phone width: a touch phone has no hover label at all,
  // so only this context can catch the layout-induced one.
  test.skip(isMobile, "A hovering pointer at phone width");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/orders");
  const menu = page.locator(".mobile-nav-host .mobile-nav-trigger");
  await expect(menu).toBeVisible();
  await menu.click();
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await expect(drawer).toBeVisible();
  // The Close circle lands on the Menu circle's exact pixels under a pointer
  // that never moved: that layout-induced enter may not arm a hover label.
  await page.waitForTimeout(700);
  await expect(page.locator(".ui-tooltip")).toHaveCount(0);
  // A real pointer move over the same circle still opens its label.
  await page.mouse.move(10, 300);
  await drawer.locator(".shell-drawer-close").hover();
  await expect(page.locator(".ui-tooltip")).toHaveText("Close navigation");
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
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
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
  const card = page.locator(".appearance-shortcuts");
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
  await expect(card.locator(".appearance-shortcut-list > li")).toHaveCount(4);
  await expect(card.locator(".appearance-shortcut-label")).toHaveText([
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

test("phone bottom controls fade in place while the drawer is open", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone chrome");
  const circle = page.locator(".mobile-search-circle");
  const action = page.locator(".page-primary-action").filter({ visible: true });
  await expect(action).toHaveCount(1);
  await waitForRestingAction(page);
  const closed = await centre(circle);

  // The page column takes a transform while the drawer slides, and a fixed
  // control inside it would ride sideways onto the dimmed strip.
  await page.getByRole("button", menuName).click();
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await expect(drawer).toBeVisible();
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-drawer-settled",
    "true",
  );
  await expect(circle).toHaveCSS("opacity", "0");
  await expect(action).toHaveCSS("opacity", "0");
  await expect
    .poll(async () => Math.abs((await centre(circle)).x - closed.x))
    .toBeLessThanOrEqual(1);

  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(circle).toHaveCSS("opacity", "1");
  await expect(action).toHaveCSS("opacity", "1");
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
