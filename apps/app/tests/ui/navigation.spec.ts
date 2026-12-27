import {
  expect,
  test,
  type CDPSession,
  type Locator,
  type Page,
} from "@playwright/test";
import { createDemoApi } from "../../scripts/demo/api";
import { serveDemoApi } from "./fixtures/demo-api";
import { openTab } from "./fixtures/work-tab";

test.use({ reducedMotion: "no-preference" });

const menuName = {
  name: "Open navigation",
  exact: true,
  includeHidden: true,
} as const;

/** The surface a circle paints: the tokens that make the one circle in
 *  the corner, read from the live cascade. The three colors land on rgba through
 *  a 1x1 canvas, so a skin that serializes the same paint as `rgb()`,
 *  `oklab(...)` or `color(srgb ...)` cannot fail on its own spelling, while any
 *  real color difference still shows. */
async function circleGlass(locator: Locator) {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element);
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Missing 2d context");
    const rgba = (value: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      return `rgba(${r}, ${g}, ${b}, ${a})`;
    };
    return {
      backgroundColor: rgba(style.backgroundColor),
      borderTopColor: rgba(style.borderTopColor),
      color: rgba(style.color),
      boxShadow: style.boxShadow,
      backdropFilter: style.backdropFilter,
    };
  });
}

/** Whether an element paints an opaque fill. The color lands on rgba through a
 *  1x1 canvas, so a skin that serializes the same paint as `rgb()`,
 *  `oklab(...)` or `color(srgb ...)` cannot change the answer. */
async function paintsOpaqueFill(locator: Locator) {
  return locator.evaluate((element) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Missing 2d context");
    context.fillStyle = getComputedStyle(element).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    return context.getImageData(0, 0, 1, 1).data[3] === 255;
  });
}

async function pageOffset(page: Page) {
  return page
    .locator(".app-shell-col")
    .evaluate((element) => element.getBoundingClientRect().x);
}

/** The swipe mirror as written into the DOM: each cap takes its own copy,
 *  and the column keeps none because it carries no shadow layer. */
async function cornerMirror(page: Page) {
  return page.evaluate(() => {
    const scale = (selector: string) => {
      const node = document.querySelector(selector);
      return node instanceof HTMLElement
        ? node.style.getPropertyValue("--drawer-corner-scale")
        : "";
    };
    return {
      top: scale(".app-shell-corner-top"),
      bottom: scale(".app-shell-corner-bottom"),
      column: scale(".app-shell-col"),
    };
  });
}

/** The phone's two top circles in DOM order: the pinned navigation toggle (or a
 *  work page's Back circle) first, then Calculator. The toggle lives in the shell
 *  layer beside the sliding page, so both hosts are read as one row. */
function topHeaderCircles(page: Page) {
  return page.locator(
    ".mobile-nav-host .mobile-shell-circle, .mobile-shell-header .mobile-shell-circle",
  );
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
  const api = createDemoApi();
  await serveDemoApi(page, api);
  await page.goto("/orders");
  await expect(page.locator("h1.page-title").first()).toBeVisible();
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`sidebar navigation preserves the shell and slide with ${reducedMotion} motion`, async ({
    page,
    isMobile,
  }) => {
    await page.emulateMedia({ reducedMotion });
    for (const [name, path] of [
      ["Masters", "/masters"],
      ["Color recipes", "/color-recipes"],
      ["Job work", "/job-work"],
      ["Tracker", "/tracker"],
      ["Home", "/"],
      ["Orders", "/orders"],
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
            // Corner cap width in pixels: the sheet stays square and the
            // caps carry the rounding.
            capWidth:
              document
                .querySelector(".app-shell-corner-top")
                ?.getBoundingClientRect().width ?? 0,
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
        // The corners ride the slide 1:1, so a page still off its closed edge is
        // still rounded; only the frame that reaches the edge lands square.
        if (isMobile && frame.x > 2) expect(frame.capWidth).toBeGreaterThan(0);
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
      await expect(page.locator(".app-shell-root")).toBeVisible();
    }
  });
}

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

test("page navigation morphs size without fading the incoming page", async ({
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

  const transition = await page
    .getByRole("link", { name: "Masters", exact: true })
    .filter({ visible: true })
    .evaluate(async (element) => {
      if (!(element instanceof HTMLAnchorElement))
        throw new Error("Missing route link");
      const stage = document.querySelector(".shell-page-stage");
      if (!stage) throw new Error("Missing page stage");
      let sawExitGhost = false;
      let sawHeightMorph = false;
      let liveFaded = false;
      const checkOverlap = () => {
        const ghost = stage.querySelector<HTMLElement>(
          ".shell-transition-ghost",
        );
        const live = stage.querySelector<HTMLElement>(
          ".shell-page-frame:not(.shell-page-exit)",
        );
        if (ghost) sawExitGhost = true;
        const transition = stage.querySelector(".shell-page-transition");
        if (
          transition
            ?.getAnimations()
            .some(
              (animation) =>
                animation.effect instanceof KeyframeEffect &&
                animation.effect
                  .getKeyframes()
                  .some((frame) => frame.height !== undefined),
            )
        ) {
          sawHeightMorph = true;
        }
        if (ghost && live) {
          const liveOpacity = Number(getComputedStyle(live).opacity);
          if (liveOpacity < 0.98) liveFaded = true;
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
      const transition = stage.querySelector(".shell-page-transition");
      const live = stage.querySelector(
        ".shell-page-frame:not(.shell-page-exit)",
      );
      const heightSettled =
        transition && live
          ? Math.abs(
              transition.getBoundingClientRect().height -
                live.getBoundingClientRect().height,
            ) < 1
          : false;
      return {
        sawExitGhost,
        sawHeightMorph,
        liveFaded,
        heightSettled,
        reachedDestination: newPageAt !== null,
      };
    });

  expect(transition.reachedDestination).toBe(true);
  // Wide route changes crossfade the outgoing page while the incoming page
  // stays fully opaque. Phone route changes remain instant.
  expect(transition.sawExitGhost).toBe(!isMobile);
  expect(transition.sawHeightMorph).toBe(!isMobile);
  expect(transition.liveFaded).toBe(false);
  expect(transition.heightSettled).toBe(true);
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

for (const mode of ["light", "dark"] as const) {
  test(`${mode} phone navigation blends its corners and shadow with the slide and retains dismissal and focus`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Phone navigation");
    await page.emulateMedia({ colorScheme: mode });
    const header = page.locator(".mobile-shell-header");
    const topic = header.locator(".shell-page-topic");
    await expect(topic).toHaveText("Orders");
    await expect(topic).toBeVisible();
    await expect(header).toHaveAttribute("data-scrolled", "false");
    // Two circles: the pinned navigation toggle at the start edge and Calculator
    // at the end edge, mirroring it. The toggle lives in the shell layer beside
    // the sliding page, so both hosts are read as one row. Search is the
    // bottom-left circle instead.
    await expect(topHeaderCircles(page)).toHaveCount(2);
    const title = page.locator("h1.page-title").first();
    await expect(title).toHaveCount(1);
    // On phone the in-page h1 is visually clipped to a 1px screen-reader label
    // while the centered phone header renders the visible title.
    expect(
      await title.evaluate((element) => element.getBoundingClientRect().width),
    ).toBeLessThanOrEqual(1.5);
    await expect(
      page.getByRole("button", { name: "New order", exact: true }),
    ).toBeVisible();
    const scroll = page.locator(".shell-scroll");
    const backdrop = page.locator(".mobile-shell-header-backdrop");
    // The phone sheet stacks below the header instead of sliding under it:
    // the scroll's top edge is the header's bottom edge on the app bar's exact
    // 68px, and the sheet wears the overlay radius across its top corners with
    // a square bottom edge. The header paints no divider and no scroll veil,
    // at rest or scrolled, and never overlaps the page content.
    const rest = await page.evaluate(() => {
      const headerEl = document.querySelector(".mobile-shell-header");
      const scrollEl = document.querySelector(".shell-scroll");
      const mainEl = document.querySelector(".shell-main");
      if (!headerEl || !scrollEl || !mainEl) throw new Error("Missing shell");
      const headerRect = headerEl.getBoundingClientRect();
      const scrollRect = scrollEl.getBoundingClientRect();
      const scrollStyle = getComputedStyle(scrollEl);
      return {
        headerTop: headerRect.top,
        headerBottom: headerRect.bottom,
        scrollTop: scrollRect.top,
        mainTop: mainEl.getBoundingClientRect().top,
        headerBorderBottomWidth: getComputedStyle(headerEl).borderBottomWidth,
        radii: [
          scrollStyle.borderTopLeftRadius,
          scrollStyle.borderTopRightRadius,
          scrollStyle.borderBottomLeftRadius,
          scrollStyle.borderBottomRightRadius,
        ],
      };
    });
    expect(
      Math.abs(rest.scrollTop - rest.headerBottom),
      "the sheet starts on the header's bottom edge",
    ).toBeLessThanOrEqual(0.5);
    expect(
      rest.scrollTop,
      "the header band keeps the app bar's exact height",
    ).toBe(68);
    expect(rest.radii, "the sheet rounds only its top corners").toEqual([
      "28px",
      "28px",
      "0px",
      "0px",
    ]);
    expect(
      rest.headerBorderBottomWidth,
      "the header paints no divider under itself",
    ).toBe("0px");
    expect(
      rest.headerBottom <= rest.mainTop,
      "the header never overlaps the page content",
    ).toBe(true);
    await expect(backdrop).toHaveCSS("opacity", "0");
    const initialTop = rest.headerTop;
    await scroll.evaluate((element) => {
      element.scrollTop = 260;
    });
    await nextFrames(page);
    await expect(header).toHaveAttribute("data-scrolled", "true");
    await expect(topic).toHaveAttribute("data-visible", "true");
    await expect(topic).toBeVisible();
    expect(
      await header.evaluate((element) => element.getBoundingClientRect().top),
    ).toBe(initialTop);
    await expect(backdrop).toHaveCSS("opacity", "0");
    expect(
      await header.evaluate(
        (element) => getComputedStyle(element).borderBottomWidth,
      ),
    ).toBe("0px");
    // Scrolled, the top of the sheet hit-tests to the sheet's own content,
    // never to the header, and the header band never hit-tests to the page.
    const hitTest = await page.evaluate(() => {
      const headerEl = document.querySelector(".mobile-shell-header");
      const scrollEl = document.querySelector(".shell-scroll");
      const mainEl = document.querySelector(".shell-main");
      if (!headerEl || !scrollEl || !mainEl) throw new Error("Missing shell");
      const scrollRect = scrollEl.getBoundingClientRect();
      const headerRect = headerEl.getBoundingClientRect();
      const inSheet = document.elementFromPoint(
        scrollRect.left + scrollRect.width / 2,
        scrollRect.top + 8,
      );
      const inBand = document.elementFromPoint(
        headerRect.left + headerRect.width / 2,
        headerRect.bottom - 2,
      );
      return {
        sheetHitInside: inSheet !== null && scrollEl.contains(inSheet),
        sheetHitInHeader: inSheet !== null && headerEl.contains(inSheet),
        bandHitInMain: inBand !== null && mainEl.contains(inBand),
      };
    });
    expect(
      hitTest.sheetHitInside,
      "the sheet's top edge hit-tests to its own content",
    ).toBe(true);
    expect(
      hitTest.sheetHitInHeader,
      "the header never covers the sheet's top edge",
    ).toBe(false);
    expect(
      hitTest.bandHitInMain,
      "the header band never hit-tests to the page content",
    ).toBe(false);
    const drawer = page.getByRole("dialog", { name: "Main navigation" });
    const menu = page.getByRole("button", menuName).filter({ visible: true });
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
      return { properties, radiusBefore: radius };
    });
    // Only `transform` animates on the full-viewport page column, on the
    // drawer's own curve: the sheet stays square with its raster cached,
    // and the rounded left corners ride the same slide on the two corner
    // caps, so no corner notch lingers on the last frames of a close, while
    // the right edge stays square throughout. The closed page is still
    // square.
    expect([...motion.properties].sort()).toEqual(["transform"]);
    expect(motion.radiusBefore).toBe("0px");
    await expect(drawer).toBeVisible();
    const width = await drawer.evaluate((element) => element.clientWidth);
    await expect.poll(() => pageOffset(page)).toBeCloseTo(width, 0);
    // The rounded left corners land with the slide, so a settled-open page
    // holds the drawer's own navigation radius.
    await expect
      .poll(() =>
        page
          .locator(".app-shell-corner-top")
          .evaluate((element) => element.getBoundingClientRect().width),
      )
      .toBeGreaterThan(38);
    // The page slides right as one full-height sheet: it keeps the viewport's own
    // height, so nothing detaches from the top or bottom edge, while
    // `pageOffset` above stays the exact translate distance. Only its left
    // corners round; the right edge stays square against the window.
    const pageRect = await page
      .locator(".app-shell-col")
      .evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          top: rect.top,
          bottom: rect.bottom,
          viewportHeight: window.innerHeight,
          radiusTopLeft: parseFloat(style.borderTopLeftRadius),
          radiusTopRight: parseFloat(style.borderTopRightRadius),
          radiusBottomLeft: parseFloat(style.borderBottomLeftRadius),
          radiusBottomRight: parseFloat(style.borderBottomRightRadius),
          cornerTop:
            document
              .querySelector(".app-shell-corner-top")
              ?.getBoundingClientRect().width ?? 0,
          cornerBottom:
            document
              .querySelector(".app-shell-corner-bottom")
              ?.getBoundingClientRect().width ?? 0,
        };
      });
    // Subpixel-safe like the `bottom` check below: a device pixel ratio that
    // leaves the sheet a fraction off must not fail the full-height contract.
    expect(Math.abs(pageRect.top)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(pageRect.bottom - pageRect.viewportHeight),
    ).toBeLessThanOrEqual(1);
    // The sheet itself stays square; the caps carry the left rounding.
    expect(pageRect.radiusTopLeft).toBe(0);
    expect(pageRect.radiusBottomLeft).toBe(0);
    expect(pageRect.radiusTopRight).toBe(0);
    expect(pageRect.radiusBottomRight).toBe(0);
    expect(pageRect.cornerTop).toBeGreaterThan(38);
    expect(pageRect.cornerBottom).toBeGreaterThan(38);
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
    // The closed page is the plain page again: full height, no radius, no shadow
    // and no transform, so nothing inside it gains a containing block, and the
    // one navigation circle is back on the page.
    const closedPage = await page
      .locator(".app-shell-col")
      .evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          top: rect.top,
          bottom: rect.bottom,
          viewportHeight: window.innerHeight,
          radius: style.borderRadius,
          shadow: style.boxShadow,
          transform: style.transform,
        };
      });
    expect(Math.abs(closedPage.top)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(closedPage.bottom - closedPage.viewportHeight),
    ).toBeLessThanOrEqual(1);
    expect(closedPage.radius).toBe("0px");
    expect(closedPage.shadow).toBe("none");
    expect(closedPage.transform).toBe("none");
    await expect(menu).toHaveCSS("opacity", "1");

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
    // Search is its own full-screen page now, with the results above the bar.
    await expect(page.locator(".phone-search-results")).toBeVisible();
    await expect(page.locator(".phone-search-surface")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(searchBar).toBeHidden();
    await expect(menu).toHaveCSS("opacity", "1");

    // Search has one entry point on phone, the bottom-left circle, so the
    // drawer's list starts on the navigation groups and holds no Search row.
    await menu.click();
    await expect(
      drawer.getByRole("button", { name: "Search", exact: true }),
    ).toHaveCount(0);
    const settingsLink = drawer
      .locator(".shell-sidebar-footer")
      .getByRole("link", { name: "Settings", exact: true });
    await expect(settingsLink).toBeVisible();
    await expect(drawer.locator("[data-account-menu-trigger]")).toHaveCount(0);
    await settingsLink.click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(drawer).toBeHidden();
    await expect(topic).toHaveText("Settings");
    await expect(topic).toHaveAttribute("data-visible", "true");
    await expect(header).toHaveAttribute("data-scrolled", "false");
    const settingsTitle = page.getByRole("heading", {
      name: "Settings",
      exact: true,
    });
    await expect(settingsTitle).toHaveCount(1);
    expect(
      await settingsTitle.evaluate(
        (element) => element.getBoundingClientRect().width,
      ),
    ).toBeLessThanOrEqual(1.5);
    await page.getByRole("link", { name: /Appearance/ }).click();
    await expect(topic).toHaveText("Appearance");
    await expect(topic).toHaveAttribute("data-visible", "true");
    const sectionTitle = page.getByRole("heading", {
      name: "Appearance",
      exact: true,
    });
    await expect(sectionTitle).toHaveCount(1);
    expect(
      await sectionTitle.evaluate(
        (element) => element.getBoundingClientRect().width,
      ),
    ).toBeLessThanOrEqual(1.5);
  });
}

test("phone navigation keeps one inline circle at the page's top-left corner", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone navigation");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/orders");
  const menu = page.locator(".mobile-nav-trigger");
  await expect(menu).toHaveCSS("opacity", "1");
  const restingGlass = await circleGlass(menu);
  const closed = await menu.boundingBox();
  if (!closed) throw new Error("Missing navigation circle");
  expect(closed.width).toBeCloseTo(44, 0);
  expect(closed.height).toBeCloseTo(44, 0);
  await menu.click();
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await expect(drawer).toBeVisible();
  // The pinned trigger steps aside on the drawer's first settled frame so the
  // drawer's Close can own its exact spot: never two panel-left circles side by
  // side, and never a gap between them.
  await expect(menu).toHaveCSS("opacity", "0");
  await expect(menu).toHaveCSS("pointer-events", "none");
  const close = drawer.locator(".shell-drawer-close");
  await expect(close).toHaveAttribute("aria-label", "Close navigation");
  // The drawer's Close takes the shared styled label the wide toggles wear and
  // keeps no native `title`, so the shell shows one tooltip system.
  await expect(close).not.toHaveAttribute("title");
  await expect(close).toHaveCSS("opacity", "1");
  // The settled Close is flat: it wears the company pill's opaque card fill and
  // hairline with no backdrop filter, so the corner never blurs the drawer's
  // header behind it. The pinned page toggle wears the same solid surface in
  // flight and only hands the spot over on the settled frame.
  await page.mouse.move(1, 1);
  expect(restingGlass.backdropFilter).toBe("none");
  const closeGlass = await circleGlass(close);
  expect(closeGlass.backdropFilter).toBe("none");
  expect(await paintsOpaqueFill(close)).toBe(true);
  // The Close circle, footer Settings circle and company pill share one opaque
  // fill and one hairline.
  const pillGlass = await circleGlass(
    drawer.locator(".company-switcher-drawer"),
  );
  const settingsGlass = await circleGlass(
    drawer.locator(".mobile-drawer-settings"),
  );
  expect(closeGlass.backgroundColor).toBe(pillGlass.backgroundColor);
  expect(closeGlass.borderTopColor).toBe(pillGlass.borderTopColor);
  expect(settingsGlass.backgroundColor).toBe(pillGlass.backgroundColor);
  expect(settingsGlass.borderTopColor).toBe(pillGlass.borderTopColor);
  expect(
    await paintsOpaqueFill(drawer.locator(".shell-drawer-header")),
    "the settled drawer's own opaque header is what sits behind the corner",
  ).toBe(true);
  // Solid surfaces are the unconditional default now, so the toggle paints the
  // same flat surface in that corner and the Close still states no filter.
  await close.click();
  await expect(drawer).toBeHidden();
  await page.mouse.move(1, 1);
  const solidResting = await circleGlass(menu);
  await menu.click();
  await expect(drawer).toBeVisible();
  await expect(close).toHaveCSS("opacity", "1");
  await page.mouse.move(1, 1);
  expect(solidResting.backdropFilter).toBe("none");
  expect((await circleGlass(close)).backdropFilter).toBe("none");
  expect(await paintsOpaqueFill(close)).toBe(true);
  const opened = await close.boundingBox();
  if (!opened) throw new Error("Missing drawer close circle");
  // The same circle to the pixel: same corner, same 44px box.
  expect(Math.abs(opened.x - closed.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(opened.y - closed.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(opened.width - closed.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(opened.height - closed.height)).toBeLessThanOrEqual(1);
  expect(opened.width).toBeCloseTo(44, 0);
  expect(opened.height).toBeCloseTo(44, 0);
  // The one circle on screen is really on top: a tap on that spot closes the
  // modal drawer instead of landing on the page behind it.
  expect(
    await close.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(
        rect.x + rect.width / 2,
        rect.y + rect.height / 2,
      );
      return hit !== null && element.contains(hit);
    }),
  ).toBe(true);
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
        ).filter((element) => {
          const style = getComputedStyle(element);
          return (
            element.getClientRects().length > 0 &&
            style.visibility === "visible" &&
            style.opacity !== "0"
          );
        }).length,
    ),
  ).toBe(1);
  await close.click();
  await expect(drawer).toBeHidden();
  await expect(menu).toHaveCSS("opacity", "1");
  await expect(menu).toBeFocused();
});

test("phone corner circle keeps its solid surface in flight and lands without a filter", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone navigation");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/orders");
  const menu = page.locator(".mobile-nav-trigger");
  await expect(menu).toHaveCSS("opacity", "1");
  // Sample every frame from the tap through the landing and back to a closed
  // page: the circle that owns the corner keeps its solid surface while the
  // page travels, and the settled drawer hands that spot to a circle with no
  // filter pass at all.
  const frames = await menu.evaluate(async (button) => {
    const column = document.querySelector<HTMLElement>(".app-shell-col");
    const trigger = document.querySelector<HTMLElement>(".mobile-nav-trigger");
    const settled = document.querySelector<HTMLElement>(".shell-drawer-close");
    if (
      !(button instanceof HTMLButtonElement) ||
      !column ||
      !trigger ||
      !settled
    )
      throw new Error("Missing shell");
    const sample = () => {
      const triggerStyle = getComputedStyle(trigger);
      const closeStyle = getComputedStyle(settled);
      return {
        x: column.getBoundingClientRect().x,
        triggerPainted: Number(triggerStyle.opacity) !== 0,
        triggerFilter: triggerStyle.backdropFilter,
        closePainted: Number(closeStyle.opacity) !== 0,
        closeFilter: closeStyle.backdropFilter,
      };
    };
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
    const opening = await record(600);
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    const closing = await record(600);
    return { opening, closing };
  });
  // The landed open frame is the widest, so the travel is every frame between
  // the closed page and the drawer's own width.
  const width = Math.max(...frames.opening.map((frame) => frame.x));
  expect(width).toBeGreaterThan(150);
  const travelling = [...frames.opening, ...frames.closing].filter(
    (frame) => frame.x > 1 && frame.x < width - 2,
  );
  expect(travelling.length).toBeGreaterThan(0);
  for (const frame of travelling) {
    // The pinned toggle owns the corner for every frame of a register's slide,
    // and its solid surface stays there instead of waiting for the landing.
    expect(frame.triggerPainted).toBe(true);
    expect(frame.triggerFilter).toBe("none");
  }
  const landedOpen = frames.opening.filter((frame) => frame.x >= width - 2);
  expect(landedOpen.length).toBeGreaterThan(0);
  const settled = landedOpen[landedOpen.length - 1];
  expect(settled.closePainted).toBe(true);
  expect(settled.closeFilter).toBe("none");
  expect(settled.triggerFilter).toBe("none");
  // The open page keeps its solid surface, so the close that follows still
  // travels on the same flat circle and lands on the plain one.
  const landedClosed = frames.closing[frames.closing.length - 1];
  expect(landedClosed.x).toBeLessThan(1);
  expect(landedClosed.triggerPainted).toBe(true);
  expect(landedClosed.triggerFilter).toBe("none");
});

test("phone drawer clears its page effects with the slide", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone navigation");
  const menu = page.getByRole("button", menuName).filter({ visible: true });
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  // One real open and close measures the drawer width, so the frames recorded
  // below animate a known travel instead of racing its first measurement.
  await page.getByRole("button", menuName).filter({ visible: true }).click();
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  const frames = await menu.evaluate(async (button) => {
    const content = document.querySelector<HTMLElement>(".app-shell-col");
    if (!(button instanceof HTMLButtonElement) || !content)
      throw new Error("Missing shell");
    const sample = () => ({
      x: content.getBoundingClientRect().x,
      opacity: Number(getComputedStyle(content, "::after").opacity),
      // Corner cap width in pixels: the sheet stays square and the caps
      // carry the rounding.
      capWidth:
        document.querySelector(".app-shell-corner-top")?.getBoundingClientRect()
          .width ?? 0,
      shadow: getComputedStyle(content).boxShadow,
      blur: getComputedStyle(content, "::after").backdropFilter,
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
  // The peeking page strip is dimmed flatly from the first moving frame and
  // never blurs: the scrim carries no backdrop filter in any drawer state, so
  // content under the strip stays crisp through the slide and after it. The
  // dim must still really paint: `::after` fades on one opacity, so a frame
  // that has moved while its scrim sits at `0` is the bug this catches.
  // The slide and the scrim share one duration and one curve, and the scrim
  // reaches full opacity exactly when the sheet reaches the drawer's width, so
  // any moved frame carries a proportional, strictly positive opacity.
  const movingIn = frames.opening.filter((frame) => frame.x > 1);
  expect(movingIn.length).toBeGreaterThan(0);
  for (const frame of movingIn) {
    expect(frame.blur).toBe("none");
    expect(frame.opacity).toBeGreaterThan(0);
  }
  expect(frames.closing.some((frame) => frame.x > 1)).toBe(true);
  // The rounded corners ride the same curve as the slide, so the sheet is
  // already square by the time its edge reaches the window: no corner notch is
  // left painted on the last frames of a close.
  const closingFrames = frames.closing.filter((frame) => frame.x <= 2);
  expect(closingFrames.length).toBeGreaterThan(0);
  for (const frame of closingFrames) {
    expect(frame.capWidth).toBeLessThanOrEqual(2);
  }
  const settled = frames.closing.filter((frame) => frame.x < 0.01);
  expect(settled.length).toBeGreaterThan(0);
  for (const frame of settled.slice(2)) {
    expect(frame.opacity).toBe(0);
    expect(frame.capWidth).toBe(0);
    expect(frame.shadow).toBe("none");
  }
  // A closed page keeps no dim and no filter alive.
  const landed = settled[settled.length - 1];
  expect(landed.opacity).toBe(0);
  expect(landed.blur).toBe("none");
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
  await expect(page.locator(".app-shell-col")).toHaveCSS(
    "border-radius",
    "0px",
  );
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
  // A custom property inherits, so the mirror lands on each cap on its own:
  // writing it on the shell root or on the column would restyle the whole
  // page per frame.
  const mirrored = await cornerMirror(page);
  expect(Number(mirrored.top)).toBeGreaterThan(0);
  expect(Number(mirrored.top)).toBeLessThan(1);
  expect(mirrored.bottom).toBe(mirrored.top);
  expect(mirrored.column).toBe("");
  await touch(cdp, 260, "touchEnd");
  await expect(drawer).toBeVisible();
  const width = await drawer.evaluate((element) => element.clientWidth);
  await expect.poll(() => pageOffset(page)).toBeCloseTo(width, 0);
  // The release hands the caps back to their tap states, so no
  // inline mirror survives the gesture.
  await expect
    .poll(async () => {
      const settled = await cornerMirror(page);
      return [settled.top, settled.bottom, settled.column];
    })
    .toEqual(["", "", ""]);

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
  const menu = page.getByRole("button", menuName).filter({ visible: true });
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
  expect(
    await drawer
      .locator(".shell-navigation")
      .evaluate((element) => element.scrollTop),
  ).toBe(0);
  await expect(
    footer.getByRole("button", { name: "Calculator", exact: true }),
  ).toHaveCount(0);

  // The header holds the drawer's top edge on the popup, scrolled all the way
  // down to Settings, and the body below it is what moves, so the Close circle
  // and wordmark never sit over a row. The company pill is in the footer.
  const header = drawer.locator(".shell-drawer-header");
  const close = header.getByRole("button", {
    name: "Close navigation",
    exact: true,
  });
  const company = footer.getByRole("combobox", { name: /^Company: / });
  await expect(close).toBeInViewport();
  await expect(company).toBeInViewport();
  const geometry = await header.evaluate((element) => {
    const popup = element.closest(".shell-nav-drawer");
    const scroller = popup?.querySelector(".shell-drawer-scroll");
    if (!popup || !scroller) throw new Error("Missing drawer body");
    const headerBox = element.getBoundingClientRect();
    return {
      position: getComputedStyle(element).position,
      headerTop: headerBox.top,
      headerBottom: headerBox.bottom,
      headerHeight: headerBox.height,
      popupTop: popup.getBoundingClientRect().top,
      popupScrollTop: popup.scrollTop,
      bodyTop: scroller.getBoundingClientRect().top,
      bodyScrollTop: scroller.scrollTop,
      bodyScrollPaddingTop: getComputedStyle(scroller).scrollPaddingTop,
    };
  });
  expect(geometry.position).not.toBe("sticky");
  expect(Math.abs(geometry.headerTop - geometry.popupTop)).toBeLessThanOrEqual(
    1,
  );
  expect(geometry.popupScrollTop).toBe(0);
  expect(geometry.bodyScrollTop).toBeGreaterThan(0);
  // The body starts at the header's own bottom edge, so its rows stop there
  // instead of running under the header.
  expect(
    Math.abs(geometry.bodyTop - geometry.headerBottom),
  ).toBeLessThanOrEqual(1);
  // No fade band reserves room at the body's top edge: a focused row or a
  // scroll into view lands against the plain clip.
  expect(geometry.bodyScrollPaddingTop).toBe("auto");

  // The wordmark sits pinned in the drawer header beside the Close circle, and
  // scrolling back up lands on the grouped navigation at the top of the body.
  const brand = header.locator(".shell-drawer-brand");
  await expect(brand).toHaveCount(1);
  const top = drawer.locator(".shell-navigation");
  await expect(top).toHaveCount(1);
  await top.evaluate((element) => element.scrollIntoView({ block: "start" }));
  await expect
    .poll(() => body.evaluate((element) => Math.round(element.scrollTop)))
    .toBe(0);
  await expect(close).toBeInViewport();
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

test("sidebar scroll edges stay crisp with no fade or shadow", async ({
  page,
  isMobile,
}) => {
  /** The plain clip and flat surface of one scroller. */
  const edge = (target: Locator) =>
    target.evaluate((element) => {
      const style = getComputedStyle(element);
      return { mask: style.maskImage, shadow: style.boxShadow };
    });
  const scrollTo = (target: Locator, where: "top" | "mid" | "bottom") =>
    target.evaluate((element, at) => {
      const max = element.scrollHeight - element.clientHeight;
      element.scrollTop = at === "top" ? 0 : at === "bottom" ? max : max / 2;
      return max;
    }, where);

  if (isMobile) {
    // A short phone scrolls the drawer body, and the header sits on the popup
    // above it.
    await page.setViewportSize({ width: 360, height: 360 });
    await page.getByRole("button", menuName).click();
    const drawer = page.getByRole("dialog", { name: "Main navigation" });
    await expect(drawer).toBeVisible();
    const body = drawer.locator(".shell-drawer-scroll");
    await expect(body).not.toHaveClass(/scroll-edge-fade/);
    const bodyEdge = await edge(body);
    expect(bodyEdge.mask, "the drawer body paints no vignette").toBe("none");
    expect(bodyEdge.shadow, "the drawer body casts no shadow").toBe("none");
    expect(
      await page.evaluate(
        () =>
          document.querySelector(
            ".shell-drawer-scroll .shell-drawer-header",
          ) !== null,
      ),
      "the company header and Close circle never sit inside the scroller",
    ).toBe(false);
    await expect(drawer.locator(".shell-drawer-header")).toHaveCSS(
      "mask-image",
      "none",
    );
    expect(await scrollTo(body, "top")).toBeGreaterThan(64);
    expect(await scrollTo(body, "mid")).toBeGreaterThan(0);
    expect(
      await body.evaluate((element) => element.scrollTop),
      "the body still scrolls",
    ).toBeGreaterThan(0);
    // The popup never scrolls: the body below the header owns the whole list.
    expect(await drawer.evaluate((element) => element.scrollTop)).toBe(0);
    const popupEdge = await edge(drawer);
    expect(popupEdge.mask, "the drawer popup paints no vignette").toBe("none");
    expect(popupEdge.shadow, "the drawer popup casts no shadow").toBe("none");
    return;
  }

  // The wide sidebar scrolls its own navigation column between a fixed top row
  // and a footer that stays outside the scroller.
  await page.setViewportSize({ width: 1440, height: 360 });
  await page.goto("/");
  await expect(
    page.locator('[role="status"][aria-label="Loading app…"]'),
  ).toHaveCount(0);
  const nav = page.locator(".shell-navigation");
  await expect(nav).toBeVisible();
  await expect(nav).not.toHaveClass(/scroll-edge-fade/);
  const navEdge = await edge(nav);
  expect(navEdge.mask, "the sidebar paints no vignette").toBe("none");
  expect(navEdge.shadow, "the sidebar casts no shadow").toBe("none");
  expect(
    await page.evaluate(
      () =>
        document.querySelector(".shell-navigation .shell-sidebar-footer") !==
        null,
    ),
    "the footer stays outside the scrolling column",
  ).toBe(false);
  // A short window cuts rows off, and the column still scrolls without a band.
  expect(await scrollTo(nav, "top")).toBeGreaterThan(64);
  expect(await scrollTo(nav, "mid")).toBeGreaterThan(0);
  expect(
    await nav.evaluate((element) => element.scrollTop),
    "the column still scrolls",
  ).toBeGreaterThan(0);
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
  await expect
    .poll(() =>
      page
        .locator(".shell-sidebar")
        .evaluate((element) => element.getBoundingClientRect().width),
    )
    .toBe(252);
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
  // A wide tabbed page carries the visible title on the active work tab and
  // clips the top-level `.page-title` to a 1px screen-reader label, so the tab
  // is what a reader names the page by and the `h1` must stay reachable.
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const activeTab = strip.getByRole("tab", {
    name: "Orders",
    exact: true,
  });
  await expect(activeTab).toBeVisible();
  await expect(activeTab).toHaveAttribute("aria-selected", "true");
  const heading = page.getByRole("heading", {
    name: "Orders",
    exact: true,
    level: 1,
  });
  await expect(heading).toHaveCount(1);
  const headingBox = await heading.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  });
  expect(headingBox.width).toBeLessThanOrEqual(1);
  expect(headingBox.height).toBeLessThanOrEqual(1);
  await expect(page.getByRole("button", menuName)).toBeHidden();
  await expect(open).toHaveCount(0);
  const brandBox = await page.locator(".shell-brand-row").boundingBox();
  const closeBox = await close.boundingBox();
  if (!brandBox || !closeBox) throw new Error("Missing sidebar geometry");
  // The open/close control lives in the sidebar's top row, not at its foot.
  expect(closeBox.y + closeBox.height).toBeLessThanOrEqual(
    brandBox.y + brandBox.height,
  );
  // The open sidebar wears the full lowercase wordmark on the brand row's
  // start edge, clear of the toggle parked at the row's right end.
  const wordmarkOpen = sidebar.getByRole("img", {
    name: "threads.",
    exact: true,
  });
  await expect(wordmarkOpen).toBeVisible();
  // The brand wordmark is the one weight above 600 in the app (design.md
  // Section 2.2): bold 700 everywhere it paints.
  await expect(wordmarkOpen).toHaveCSS("font-weight", "700");
  const wordmarkOpenBox = await wordmarkOpen.boundingBox();
  if (!wordmarkOpenBox) throw new Error("Missing wordmark geometry");
  expect(
    Math.abs(wordmarkOpenBox.x - (brandBox.x + 12)),
    "the wordmark starts on the brand row's own padding edge",
  ).toBeLessThanOrEqual(1);
  const searchBtn = sidebar.locator(".shell-search-trigger");
  const searchBox = await searchBtn.boundingBox();
  if (!searchBox) throw new Error("Missing sidebar search button geometry");
  expect(
    wordmarkOpenBox.x + wordmarkOpenBox.width,
    "the wordmark clears the Search and toggle pair",
  ).toBeLessThanOrEqual(searchBox.x);
  expect(
    searchBox.x + searchBox.width,
    "the Search icon sits left of the close toggle on the same row",
  ).toBeLessThanOrEqual(closeBox.x);
  expect(Math.abs(searchBox.y - closeBox.y)).toBeLessThanOrEqual(1);
  const workPanel = page.locator(".app-shell-col > .shell-workspace");
  const readWorkLeft = () =>
    workPanel.evaluate((element) => element.getBoundingClientRect().left);
  const readTabsLeft = () =>
    page
      .locator(".work-tabs")
      .evaluate((element) => element.getBoundingClientRect().left);
  const readTopBar = () =>
    page.evaluate(() => {
      const read = (selector: string) => {
        const rect = document.querySelector(selector)?.getBoundingClientRect();
        if (!rect) throw new Error(`Missing ${selector}`);
        return {
          x: Math.round(rect.x * 10) / 10,
          y: Math.round(rect.y * 10) / 10,
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
        };
      };
      return {
        brandRow: read(".shell-brand-row"),
        wordmark: read(".shell-brand-wordmark"),
        search: read(".shell-search-trigger"),
        toggle: read(".shell-sidebar-toggle"),
        topbar: read(".shell-topbar"),
        tabs: read(".work-tabs"),
      };
    });
  const openTopBar = await readTopBar();
  expect(await readWorkLeft()).toBe(252);
  expect(await readTabsLeft()).toBe(258);
  await close.click();
  await expect(root).toHaveAttribute("data-sidebar", "closed");
  await expect(sidebar).toBeVisible();
  await expect
    .poll(() =>
      sidebar.evaluate((element) => element.getBoundingClientRect().width),
    )
    .toBe(209);
  await expect(open).toBeFocused();
  await expect(open).not.toHaveAttribute("title");
  await open.hover();
  await expect(page.locator(".ui-tooltip")).toHaveText(/Ctrl or Cmd \+ B/);
  await page.mouse.move(0, 0);
  // The panel below the top row narrows to the icon rail and the page expands
  // beside it. The wordmark stays put while Search, the toggle and the tabs
  // move in beside it with even gaps.
  const sidebarContent = sidebar.locator(".shell-sidebar-content");
  await expect(sidebarContent).toBeVisible();
  await expect(sidebarContent).not.toHaveAttribute("inert", "");
  await expect(
    sidebar.getByRole("link", { name: "Orders", exact: true }),
  ).toBeVisible();
  await expect(sidebar.locator(".company-switcher-rail")).toBeVisible();
  await expect(sidebar.locator(".company-switcher-sidebar")).toHaveCount(0);
  await expect(
    sidebar.getByRole("img", { name: "threads.", exact: true }),
  ).toBeVisible();
  await expect(searchBtn).toBeVisible();
  const closedTopBar = await readTopBar();
  expect(closedTopBar.wordmark).toEqual(openTopBar.wordmark);
  expect(closedTopBar.search.x).toBeLessThan(openTopBar.search.x);
  const gaps = [
    closedTopBar.search.x -
      (closedTopBar.wordmark.x + closedTopBar.wordmark.width),
    closedTopBar.tabs.x - (closedTopBar.toggle.x + closedTopBar.toggle.width),
  ];
  for (const gap of gaps) expect(Math.abs(gap - 12)).toBeLessThanOrEqual(1.5);
  expect(await readWorkLeft()).toBe(61);
  expect(await readTabsLeft()).toBe(215);
  expect(await page.evaluate(() => localStorage.getItem("ks-sidebar.v1"))).toBe(
    "closed",
  );
  await page.reload();
  await expect(root).toHaveAttribute("data-sidebar", "closed");
  await expect(sidebar).toBeVisible();
  await expect(open).toBeVisible();
  await expect(sidebarContent).toBeVisible();
  await expect(sidebar.locator(".company-switcher-rail")).toBeVisible();
  await expect(
    sidebar.getByRole("img", { name: "threads.", exact: true }),
  ).toBeVisible();
  expect(await readWorkLeft()).toBe(61);
  expect(await readTabsLeft()).toBe(215);
  await open.click();
  await expect(root).toHaveAttribute("data-sidebar", "open");
  await expect(close).toBeFocused();
  await expect(sidebarContent).toBeVisible();
  await expect.poll(readWorkLeft).toBe(252);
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
  await settings.getByRole("link", { name: "Account", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Account", exact: true }),
  ).toBeVisible();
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

test("a drawer opened by a key under a still pointer never pops a tooltip", async ({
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
  const box = await menu.boundingBox();
  if (!box) throw new Error("Missing menu circle");
  // Park the pointer on the circle, then open the drawer with the keyboard:
  // the Close circle lands on the same pixels without the pointer moving.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await menu.focus();
  await page.keyboard.press("Enter");
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  await expect(drawer).toBeVisible();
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

test("a real pointer move still opens a hover tooltip", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "A hovering pointer");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/orders");
  const company = page
    .locator(".shell-sidebar")
    .getByRole("combobox", { name: /^Company:/ });
  await company.hover();
  await expect(page.locator(".ui-tooltip")).toHaveText(/^Company: .+$/);
  await page.mouse.move(0, 0);
  await expect(page.locator(".ui-tooltip")).toHaveCount(0);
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

test("wide shell keeps balanced proportions and moves the sidebar without a jump", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide shell only");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1440, height: 900 });

  // Balanced PC proportions with three open tabs.
  await openTab(page, "Masters");
  await openTab(page, "Color recipes");
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  await expect(strip.getByRole("tab")).toHaveCount(3);
  await strip.getByRole("tab", { name: "Color recipes", exact: true }).click();
  await expect(page).toHaveURL(/\/color-recipes$/);
  await expect(page.locator(".work-tab-slot[data-entering]")).toHaveCount(0);

  // Two flat sides: the tabs and the page share the work side, and the page's
  // own top border divides them.
  const workArea = await page.locator(".app-shell-col").evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      borderRadius: style.borderRadius,
      borderTopWidth: style.borderTopWidth,
      marginTop: style.marginTop,
    };
  });
  expect(workArea).toEqual({
    borderRadius: "0px",
    borderTopWidth: "0px",
    marginTop: "0px",
  });
  const topbar = await page.locator(".shell-topbar").evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return {
      top: rect.top,
      height: rect.height,
      borderBottomWidth: getComputedStyle(element).borderBottomWidth,
    };
  });
  expect(topbar).toEqual({ top: 0, height: 48, borderBottomWidth: "0px" });
  const brandRow = await page
    .locator(".shell-brand-row")
    .evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { top: rect.top, height: rect.height };
    });
  expect(brandRow, "the sidebar top row shares the tab strip's line").toEqual({
    top: 0,
    height: 48,
  });
  const workPanel = await page
    .locator(".app-shell-col > .shell-workspace")
    .evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        top: rect.top,
        left: rect.left,
        bottom: rect.bottom,
        borderTopLeftRadius: style.borderTopLeftRadius,
        borderBottomRightRadius: style.borderBottomRightRadius,
        marginTop: style.marginTop,
        marginRight: style.marginRight,
        marginBottom: style.marginBottom,
        borderTopWidth: style.borderTopWidth,
        background: style.backgroundColor,
      };
    });
  expect(workPanel).toMatchObject({
    borderTopLeftRadius: "0px",
    borderBottomRightRadius: "0px",
    marginTop: "0px",
    marginRight: "0px",
    marginBottom: "0px",
    borderTopWidth: "1px",
  });
  expect(
    Math.abs(workPanel.top - (topbar.top + topbar.height)),
    "the work area starts on the tab strip's bottom edge",
  ).toBeLessThanOrEqual(1);
  const sidebarSurface = await page
    .locator(".shell-sidebar-panel")
    .evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        top: rect.top,
        left: rect.left,
        right: rect.right,
        bottom: rect.bottom,
        borderTopLeftRadius: style.borderTopLeftRadius,
        borderBottomRightRadius: style.borderBottomRightRadius,
        borderTopWidth: style.borderTopWidth,
        borderRightWidth: style.borderRightWidth,
        borderBottomWidth: style.borderBottomWidth,
        borderLeftWidth: style.borderLeftWidth,
        background: style.backgroundColor,
        boxShadow: style.boxShadow,
        backdropFilter: style.backdropFilter,
      };
    });
  expect(sidebarSurface).toMatchObject({
    top: 0,
    left: 0,
    borderTopLeftRadius: "0px",
    borderBottomRightRadius: "0px",
    borderTopWidth: "0px",
    borderRightWidth: "1px",
    borderBottomWidth: "0px",
    borderLeftWidth: "0px",
    boxShadow: "none",
    backdropFilter: "none",
  });
  expect(sidebarSurface.bottom).toBe(page.viewportSize()?.height);
  expect(workPanel.left, "the two sides touch").toBe(sidebarSurface.right);
  expect(workPanel.bottom).toBe(page.viewportSize()?.height);
  const sidebarTop = await page
    .locator(".shell-sidebar-top")
    .evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        top: rect.top,
        left: rect.left,
        right: rect.right,
        height: rect.height,
        background: style.backgroundColor,
      };
    });
  expect(sidebarTop).toMatchObject({
    top: 0,
    left: 0,
    right: 251,
    height: 48,
  });
  const shellColors = await page.evaluate(() => {
    const root = document.querySelector(".app-shell-root");
    if (!root) throw new Error("Missing shell root");
    const probe = document.createElement("div");
    root.append(probe);
    probe.style.backgroundColor = "var(--sidebar)";
    const sidebarTone = getComputedStyle(probe).backgroundColor;
    probe.style.backgroundColor = "var(--background)";
    const backgroundTone = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return {
      root: getComputedStyle(root).backgroundColor,
      sidebarTone,
      backgroundTone,
    };
  });
  expect(shellColors.root).toBe(shellColors.backgroundTone);
  expect(sidebarSurface.background).toBe(shellColors.sidebarTone);
  expect(shellColors.sidebarTone).not.toBe(shellColors.backgroundTone);
  expect(workPanel.background).toBe(shellColors.backgroundTone);

  const firstTab = await page
    .locator(".work-tab")
    .first()
    .evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      radius: getComputedStyle(element).borderTopLeftRadius,
    }));
  expect(firstTab).toEqual({ height: 36, radius: "8px" });
  const closeBox = await strip.locator(".work-tab-close").first().boundingBox();
  expect(closeBox?.width).toBe(24);
  expect(closeBox?.height).toBe(24);
  const closeGlyph = await strip
    .locator(".work-tab-close svg")
    .first()
    .boundingBox();
  expect(closeGlyph?.width).toBe(14);
  expect(closeGlyph?.height).toBe(14);
  const addBox = await page.locator(".work-tab-add").evaluate((element) => ({
    width: element.getBoundingClientRect().width,
    height: element.getBoundingClientRect().height,
    radius: getComputedStyle(element).borderTopLeftRadius,
  }));
  expect(addBox).toEqual({ width: 36, height: 36, radius: "8px" });
  const navLink = await page
    .locator(".shell-sidebar .shell-nav-link")
    .first()
    .evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      fontSize: getComputedStyle(element).fontSize,
      radius: getComputedStyle(element).borderTopLeftRadius,
    }));
  expect(navLink).toEqual({ height: 36, fontSize: "14px", radius: "8px" });

  const companyLabel = page.locator(
    ".company-switcher-sidebar .company-switcher-label",
  );
  await expect(companyLabel).toBeVisible();
  const labelMetrics = await companyLabel.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }));
  expect(labelMetrics.scrollWidth).toBeLessThanOrEqual(
    labelMetrics.clientWidth + 1,
  );

  await page
    .locator(".shell-sidebar-footer")
    .getByRole("link", { name: "Settings", exact: true })
    .click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(settings).toBeVisible();
  await expect
    .poll(() =>
      settings.evaluate((element) => {
        const style = getComputedStyle(element);
        return (
          style.transform === "none" &&
          !element
            .getAnimations()
            .some((animation) => animation.playState === "running")
        );
      }),
    )
    .toBe(true);
  const settingsItem = settings
    .locator(".settings-dialog-navigation .settings-nav-item")
    .first();
  await expect(settingsItem).toBeVisible();
  const settingsMetrics = await settingsItem.evaluate((element) => ({
    height: element.getBoundingClientRect().height,
    fontSize: getComputedStyle(element).fontSize,
    radius: getComputedStyle(element).borderTopLeftRadius,
  }));
  expect(settingsMetrics).toEqual({
    height: 38,
    fontSize: "14px",
    radius: "8px",
  });
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  await expect(page).toHaveURL(/\/color-recipes$/);

  const sidebar = page.locator(".shell-sidebar");
  const sidebarContent = sidebar.locator(".shell-sidebar-content");
  const brandWordmark = sidebar.locator(".shell-brand-wordmark");
  const searchButton = sidebar.locator(".shell-search-trigger");
  const toggleButton = sidebar.locator(".shell-sidebar-toggle");
  const workPanelLocator = page.locator(".app-shell-col > .shell-workspace");
  const openCompanyBox = await sidebar
    .locator(".shell-company-row .company-switcher")
    .boundingBox();
  if (!openCompanyBox) throw new Error("Missing open company switcher");
  const readSidebarWidth = () =>
    sidebar.evaluate((element) => element.getBoundingClientRect().width);
  const readWorkLeft = () =>
    workPanelLocator.evaluate(
      (element) => element.getBoundingClientRect().left,
    );
  const readTabsLeft = () =>
    page
      .locator(".work-tabs")
      .evaluate((element) => element.getBoundingClientRect().left);
  const readTopBar = () =>
    page.evaluate(() => {
      const read = (selector: string) => {
        const rect = document.querySelector(selector)?.getBoundingClientRect();
        if (!rect) throw new Error(`Missing ${selector}`);
        return {
          x: Math.round(rect.x * 10) / 10,
          y: Math.round(rect.y * 10) / 10,
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
        };
      };
      return {
        brandRow: read(".shell-brand-row"),
        wordmark: read(".shell-brand-wordmark"),
        search: read(".shell-search-trigger"),
        toggle: read(".shell-sidebar-toggle"),
        topbar: read(".shell-topbar"),
        tabs: read(".work-tabs"),
      };
    });
  const openTopBar = await readTopBar();
  const openSidebarWidth = await readSidebarWidth();
  expect(openSidebarWidth).toBe(252);
  expect(await readWorkLeft()).toBe(252);
  expect(await readTabsLeft()).toBe(258);

  const startSampler = () =>
    page.evaluate(() => {
      const host = window as unknown as {
        __sidebarMotion?: {
          done: boolean;
          frames: {
            t: number;
            workLeft: number;
            tabsLeft: number;
            wordmarkLeft: number;
            searchLeft: number;
            toggleLeft: number;
          }[];
        };
      };
      const frames: {
        t: number;
        workLeft: number;
        tabsLeft: number;
        wordmarkLeft: number;
        searchLeft: number;
        toggleLeft: number;
      }[] = [];
      const state = { done: false, frames };
      host.__sidebarMotion = state;
      const leftOf = (selector: string) => {
        const value = document
          .querySelector(selector)
          ?.getBoundingClientRect().left;
        if (value === undefined) throw new Error(`Missing ${selector}`);
        return value;
      };
      const initialWork = leftOf(".app-shell-col > .shell-workspace");
      let stopAt: number | null = null;
      const hardStop = performance.now() + 5000;
      const tick = () => {
        const now = performance.now();
        const workLeft = leftOf(".app-shell-col > .shell-workspace");
        const tabsLeft = leftOf(".work-tabs");
        const wordmarkLeft = leftOf(".shell-brand-wordmark");
        const searchLeft = leftOf(".shell-search-trigger");
        const toggleLeft = leftOf(".shell-sidebar-toggle");
        if (stopAt === null && workLeft !== initialWork) stopAt = now + 420;
        frames.push({
          t: now,
          workLeft,
          tabsLeft,
          wordmarkLeft,
          searchLeft,
          toggleLeft,
        });
        if ((stopAt !== null && now >= stopAt) || now >= hardStop) {
          state.done = true;
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  const waitForSampler = () =>
    page.waitForFunction(() => {
      const host = window as unknown as {
        __sidebarMotion?: { done: boolean };
      };
      return host.__sidebarMotion?.done === true;
    });
  const readSampler = () =>
    page.evaluate(() => {
      const host = window as unknown as {
        __sidebarMotion?: {
          frames: {
            workLeft: number;
            tabsLeft: number;
            wordmarkLeft: number;
            searchLeft: number;
            toggleLeft: number;
          }[];
        };
      };
      return host.__sidebarMotion?.frames ?? [];
    });
  // The wordmark never moves; Search, the toggle and the tabs travel together
  // between their open and closed places without overshooting either.
  const expectTopBarGlides = (
    frames: {
      tabsLeft: number;
      wordmarkLeft: number;
      searchLeft: number;
      toggleLeft: number;
    }[],
  ) => {
    for (const frame of frames) {
      expect(
        Math.abs(frame.wordmarkLeft - openTopBar.wordmark.x),
      ).toBeLessThanOrEqual(1);
      expect(frame.tabsLeft).toBeGreaterThanOrEqual(214.5);
      expect(frame.tabsLeft).toBeLessThanOrEqual(258.5);
      expect(frame.searchLeft).toBeLessThanOrEqual(openTopBar.search.x + 0.5);
      expect(frame.toggleLeft).toBeLessThan(frame.tabsLeft - 36);
    }
  };

  // Closing narrows the sidebar panel to the icon rail, the page expands
  // beside it and the top row tightens around the wordmark.
  await startSampler();
  await page
    .getByRole("button", { name: "Close sidebar", exact: true })
    .click();
  await waitForSampler();
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-sidebar",
    "closed",
  );
  await expect.poll(readSidebarWidth).toBe(209);
  const closeFrames = await readSampler();
  expect(closeFrames.length).toBeGreaterThan(0);
  const closingWork = closeFrames.map((frame) => frame.workLeft);
  expect(Math.max(...closingWork)).toBeLessThanOrEqual(252.5);
  expect(Math.min(...closingWork)).toBeGreaterThanOrEqual(60.5);
  for (let index = 1; index < closeFrames.length; index += 1) {
    expect(closeFrames[index].workLeft).toBeLessThanOrEqual(
      closeFrames[index - 1].workLeft + 0.5,
    );
  }
  expectTopBarGlides(closeFrames);
  expect(await readWorkLeft()).toBe(61);
  expect(await readTabsLeft()).toBe(215);
  await expect(sidebarContent).toBeVisible();
  await expect(sidebarContent).not.toHaveAttribute("inert", "");
  await expect(
    sidebar.getByRole("link", { name: "Orders", exact: true }),
  ).toBeVisible();
  await expect(sidebar.locator(".company-switcher-rail")).toBeVisible();
  await expect(sidebar.locator(".company-switcher-sidebar")).toHaveCount(0);
  await expect(brandWordmark).toBeVisible();
  await expect(
    sidebar.getByRole("img", { name: "threads.", exact: true }),
  ).toBeVisible();
  await expect(searchButton).toBeVisible();
  await expect(toggleButton).toBeVisible();

  // Opening restores the panel and returns the work area to its open edge
  // while the top row returns to its open places.
  const closedWorkLeft = await readWorkLeft();
  await startSampler();
  await page.getByRole("button", { name: "Open sidebar", exact: true }).click();
  await waitForSampler();
  await expect(page.locator(".app-shell-root")).toHaveAttribute(
    "data-sidebar",
    "open",
  );
  const openFrames = await readSampler();
  expect(openFrames.length).toBeGreaterThan(0);
  const openingWork = openFrames.map((frame) => frame.workLeft);
  expect(Math.min(...openingWork)).toBeGreaterThanOrEqual(closedWorkLeft - 0.5);
  expect(Math.max(...openingWork)).toBeLessThanOrEqual(252.5);
  for (let index = 1; index < openFrames.length; index += 1) {
    expect(openFrames[index].workLeft).toBeGreaterThanOrEqual(
      openFrames[index - 1].workLeft - 0.5,
    );
  }
  expectTopBarGlides(openFrames);
  await expect
    .poll(async () => Math.abs((await readWorkLeft()) - 252))
    .toBeLessThanOrEqual(1);
  await expect
    .poll(async () => Math.abs((await readSidebarWidth()) - openSidebarWidth))
    .toBeLessThanOrEqual(0.5);
  await expect.poll(readTopBar).toEqual(openTopBar);
  await expect(sidebarContent).toBeVisible();
  await expect(sidebarContent).not.toHaveAttribute("inert", "");
  const reopenedCompanyBox = await sidebar
    .locator(".shell-company-row .company-switcher-sidebar")
    .boundingBox();
  if (!reopenedCompanyBox) throw new Error("Missing reopened company switcher");
  expect(
    Math.abs(reopenedCompanyBox.y - openCompanyBox.y),
    "the company switcher returns to the same y when the sidebar opens",
  ).toBeLessThanOrEqual(1);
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
  await expect(card.locator('kbd[data-slot="kbd"]')).toHaveCount(7);
});

test("a settled phone drawer dims the peeking page with a flat tint and no blur", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone navigation");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/orders");
  const root = page.locator(".app-shell-root");
  const pageColumn = page.locator(".app-shell-col");
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  const scrim = () =>
    pageColumn.evaluate((element) => {
      const style = getComputedStyle(element, "::after");
      return {
        width: Number.parseFloat(style.width),
        right: Number.parseFloat(style.insetInlineEnd),
        blur: style.backdropFilter,
        background: style.backgroundColor,
        opacity: Number(style.opacity),
        columnWidth: element.clientWidth,
      };
    });

  // A closed drawer keeps no filter alive and dims the whole column.
  await expect(pageColumn).toHaveCSS("transform", "none");
  // The boot skeleton draws its own page column, so wait for the real shell.
  await expect(
    page.locator('.mobile-search-circle[aria-label="Search"]:not(:disabled)'),
  ).toBeVisible();
  await expect.poll(async () => (await scrim()).right).toBe(0);
  const closed = await scrim();
  expect(closed.blur).toBe("none");
  expect(closed.opacity).toBe(0);
  expect(closed.right).toBe(0);
  expect(closed.width).toBe(closed.columnWidth);

  await page.locator(".mobile-nav-trigger").click();
  await expect(drawer).toBeVisible();
  await expect(root).toHaveAttribute("data-drawer-settled", "true");
  await expect.poll(async () => (await scrim()).opacity).toBe(1);
  const settled = await scrim();
  // The settled scrim still covers the whole column with a flat tint: it never
  // shrinks to a strip and never blurs the page behind the open sheet.
  expect(settled.blur).toBe("none");
  expect(settled.background).not.toBe("rgba(0, 0, 0, 0)");
  expect(settled.width).toBe(settled.columnWidth);
  expect(settled.right).toBe(0);

  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(pageColumn).toHaveCSS("transform", "none");
  await expect.poll(async () => (await scrim()).opacity).toBe(0);
  const landed = await scrim();
  expect(landed.opacity).toBe(0);
  expect(landed.blur).toBe("none");
  expect(landed.width).toBe(landed.columnWidth);
});

/** The one box every phone floating control is held to, in CSS pixels. */
const FLOATING_CONTROL = 44;
/** The phone gutter: every floating control's outer margin is this wide. */
const PHONE_GUTTER = 18;

/** A floating control's viewport box plus the centre the drawer fade scales
 *  about, so a sideways shift stays measurable while the control is dimmed. */
type FloatBox = {
  x: number;
  y: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
  centerX: number;
  centerY: number;
};

async function floatBox(locator: Locator): Promise<FloatBox> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("The floating control is on screen");
  return {
    ...box,
    right: box.x + box.width,
    bottom: box.y + box.height,
    centerX: box.x + box.width / 2,
    centerY: box.y + box.height / 2,
  };
}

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
          scale === 1 &&
          action.getBoundingClientRect().height > 0
        );
      }),
    )
    .toBe(true);
}

/** Scrolls in small steps so each one dispatches its own scroll event. */
async function scrollThePage(page: Page, to: number) {
  const scroll = page.locator(".shell-scroll:visible").first();
  for (let top = 0; top < to; top += 40) {
    await scroll.evaluate(
      (element, value) => {
        element.scrollTop = value;
      },
      Math.min(top + 40, to),
    );
    await page.waitForTimeout(24);
  }
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 360, height: 740 },
]) {
  test.describe(`phone floating controls hold one pixel lock at ${viewport.width}`, () => {
    test.use({
      viewport,
      isMobile: true,
      hasTouch: true,
      reducedMotion: "no-preference",
    });

    test("the drawer hands the corner to a Close circle on the toggle's exact pixels", async ({
      page,
    }) => {
      const menu = page.locator(".mobile-nav-trigger");
      await expect(menu).toHaveCSS("opacity", "1");
      const closed = await floatBox(menu);
      // The page toggle owns the corner at the one shared header inset.
      expect(closed.x).toBeCloseTo(PHONE_GUTTER, 0);
      expect(closed.y).toBeCloseTo(12, 0);
      expect(closed.width).toBeCloseTo(FLOATING_CONTROL, 0);
      expect(closed.height).toBeCloseTo(FLOATING_CONTROL, 0);

      // The top-right Calculator circle is the same box on the same line.
      const calculator = await floatBox(
        page.locator(".mobile-calculator-trigger"),
      );
      expect(calculator.y).toBeCloseTo(closed.y, 0);
      expect(calculator.width).toBeCloseTo(closed.width, 0);
      expect(calculator.height).toBeCloseTo(closed.height, 0);
      expect(calculator.right).toBeCloseTo(viewport.width - PHONE_GUTTER, 0);

      // The bottom-left Search circle's resting box, measured before the
      // drawer opens and dims it, so the drawer footer's Settings circle can
      // be compared against its exact pixels.
      const searchClosed = await floatBox(
        page.locator(".mobile-search-circle"),
      );

      await menu.click();
      const drawer = page.getByRole("dialog", { name: "Main navigation" });
      await expect(drawer).toBeVisible();
      await expect(page.locator(".app-shell-root")).toHaveAttribute(
        "data-drawer-settled",
        "true",
      );
      const close = drawer.locator(".shell-drawer-close");
      await expect(close).toHaveCSS("opacity", "1");
      const opened = await floatBox(close);
      // One circle in one spot: the drawer's Close lands on the toggle's own
      // pixels, within half a pixel on every edge.
      expect(Math.abs(opened.x - closed.x)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(opened.y - closed.y)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(opened.width - closed.width)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(opened.height - closed.height)).toBeLessThanOrEqual(0.5);
      expect(opened.height).toBeGreaterThanOrEqual(FLOATING_CONTROL);

      // The company pill keeps the nav rows' right edge.
      const pill = await floatBox(drawer.locator(".company-switcher-drawer"));
      const row = await floatBox(
        drawer.locator(".shell-nav-link").filter({ visible: true }).first(),
      );
      expect(Math.abs(pill.right - row.right)).toBeLessThanOrEqual(1);
      expect(pill.height).toBeGreaterThanOrEqual(FLOATING_CONTROL);

      // The pill's own peer on the bottom line is the footer's Settings
      // circle, not the header's Close circle, so every parallelism check
      // below reads the Settings circle's box.
      const settings = drawer
        .locator(".shell-sidebar-footer")
        .getByRole("link", { name: "Settings", exact: true });
      const settingsCircleBox = await floatBox(settings);

      // The pill is a full-round capsule parallel to the Settings circle in
      // the footer: the same height and vertical baseline, the same opaque
      // fill and hairline, and a curvature at least as round as the circle
      // beside it.
      const pillSurface = await circleGlass(
        drawer.locator(".company-switcher-drawer"),
      );
      const settingsSurface = await circleGlass(settings);
      const curvature = await drawer.evaluate((element) => {
        const radius = (selector: string) => {
          const node = element.querySelector<HTMLElement>(selector);
          return node
            ? parseFloat(getComputedStyle(node).borderTopLeftRadius)
            : Number.NaN;
        };
        return {
          pill: radius(".company-switcher-drawer"),
          settings: radius(".mobile-drawer-settings"),
        };
      });
      expect(curvature.pill).toBeGreaterThanOrEqual(pill.height / 2);
      expect(curvature.settings).toBeGreaterThanOrEqual(
        settingsCircleBox.height / 2,
      );
      expect(
        Math.abs(pill.height - settingsCircleBox.height),
      ).toBeLessThanOrEqual(0.5);
      expect(Math.abs(pill.y - settingsCircleBox.y)).toBeLessThanOrEqual(0.5);
      expect(pillSurface.backgroundColor).toBe(settingsSurface.backgroundColor);
      expect(pillSurface.borderTopColor).toBe(settingsSurface.borderTopColor);

      // One vertical rail: the Close circle starts on the nav rows' own start
      // edge, and the Close glyph, every nav icon and every section label share
      // one icon column.
      expect(Math.abs(opened.x - row.x)).toBeLessThanOrEqual(1);
      const rail = await drawer.evaluate((element) => {
        const left = (node: Element | null | undefined) =>
          node?.getBoundingClientRect().left ?? Number.NaN;
        const closeIcon = left(
          element.querySelector(".shell-drawer-close svg"),
        );
        return {
          closeIcon,
          icons: Array.from(
            element.querySelectorAll(".shell-nav-link svg"),
          ).map((icon) => left(icon)),
          labels: Array.from(
            element.querySelectorAll(".shell-section-label"),
          ).map((label) => left(label)),
        };
      });
      expect(Number.isFinite(rail.closeIcon)).toBe(true);
      for (const left of [...rail.icons, ...rail.labels]) {
        expect(
          Math.abs(left - rail.closeIcon),
          `the item at ${left}px plumb-lines with the Close glyph`,
        ).toBeLessThanOrEqual(1);
      }

      // The drawer opens on the full lowercase wordmark beside the Close
      // circle in the header: it starts clear of the circle's own box, not on
      // the Close circle's x rail.
      const wordmark = drawer.getByRole("img", {
        name: "threads.",
        exact: true,
      });
      await expect(wordmark).toBeVisible();
      const wordmarkBox = await floatBox(wordmark);
      expect(
        wordmarkBox.x,
        "the drawer wordmark sits beside the Close circle, not on its rail",
      ).toBeGreaterThanOrEqual(opened.x + opened.width);

      // The peeking page dims flatly while the drawer is open: no blur.
      expect(
        await page
          .locator(".app-shell-col")
          .evaluate(
            (element) => getComputedStyle(element, "::after").backdropFilter,
          ),
      ).toBe("none");

      // Every row and Settings stay reachable at this viewport's height.
      await settings.scrollIntoViewIfNeeded();
      await expect(settings).toBeInViewport();

      // The drawer footer's Settings link is a circular icon button, not a
      // full-width row: the same 44px box as the Menu and Search circles,
      // with a full-round radius and only the Settings glyph inside.
      const settingsBox = await floatBox(settings);
      expect(settingsBox.width).toBeCloseTo(FLOATING_CONTROL, 0);
      expect(settingsBox.height).toBeCloseTo(FLOATING_CONTROL, 0);
      const settingsRadius = await settings.evaluate((element) =>
        parseFloat(getComputedStyle(element).borderTopLeftRadius),
      );
      expect(settingsRadius).toBeGreaterThanOrEqual(settingsBox.height / 2);
      await expect(settings.locator("span")).toHaveCount(0);

      // Scroll the drawer body to its very bottom so the footer's
      // `margin-top: auto` and `padding-block-end` place the circle on its
      // final resting pixels against the drawer's bottom edge.
      const body = drawer.locator(".shell-drawer-scroll");
      await body.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      const settingsAtBottom = await floatBox(settings);

      // Horizontal: the Settings circle shares the Menu circle's and the
      // Search circle's left rail at
      // `max(var(--gutter), var(--safe-area-inset-left))` (18px).
      expect(Math.abs(settingsAtBottom.x - closed.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(settingsAtBottom.x - searchClosed.x)).toBeLessThanOrEqual(
        1,
      );

      // Bottom: the Settings circle's bottom edge lands on the Search
      // circle's exact bottom baseline at
      // `calc(var(--space-group) + var(--safe-area-inset-bottom))` (20px).
      expect(
        Math.abs(settingsAtBottom.bottom - searchClosed.bottom),
      ).toBeLessThanOrEqual(1);
    });

    test("the bottom floating controls never drift while the drawer slides", async ({
      page,
    }) => {
      const circle = page.locator(".mobile-search-circle");
      const action = page
        .locator(".page-primary-action")
        .filter({ visible: true });
      await expect(action).toHaveCount(1);
      await waitForRestingAction(page);
      const closed = {
        circle: await floatBox(circle),
        action: await floatBox(action),
      };
      // One size, one baseline, one outer margin on both sides of the page.
      expect(closed.circle.height).toBeCloseTo(FLOATING_CONTROL, 0);
      expect(closed.action.height).toBeCloseTo(FLOATING_CONTROL, 0);
      expect(closed.circle.x).toBeCloseTo(PHONE_GUTTER, 0);
      expect(closed.action.right).toBeCloseTo(viewport.width - PHONE_GUTTER, 0);
      expect(
        Math.abs(closed.circle.bottom - closed.action.bottom),
      ).toBeLessThanOrEqual(0.5);

      // Opening the drawer only dims the pair in place: the page column takes a
      // transform, and a fixed control inside it would ride 320px sideways onto
      // the dimmed strip. Their centres, which the fade's own scale never moves,
      // are what a drift would show.
      await page.locator(".mobile-nav-trigger").click();
      const drawer = page.getByRole("dialog", { name: "Main navigation" });
      await expect(drawer).toBeVisible();
      await expect(page.locator(".app-shell-root")).toHaveAttribute(
        "data-drawer-settled",
        "true",
      );
      await expect(circle).toHaveCSS("opacity", "0");
      await expect
        .poll(async () => (await floatBox(circle)).centerX)
        .toBeCloseTo(closed.circle.centerX, 0);
      const moving = await floatBox(circle);
      expect(
        Math.abs(moving.centerX - closed.circle.centerX),
      ).toBeLessThanOrEqual(0.5);
      expect(
        Math.abs(moving.centerY - closed.circle.centerY),
      ).toBeLessThanOrEqual(0.5);
      expect(
        await action.evaluate((element) =>
          Number(getComputedStyle(element).opacity),
        ),
      ).toBe(0);

      await page.keyboard.press("Escape");
      await expect(drawer).toBeHidden();
      await expect(circle).toHaveCSS("opacity", "1");
      const restored = await floatBox(circle);
      expect(restored.x).toBeCloseTo(closed.circle.x, 0);
      expect(restored.bottom).toBeCloseTo(closed.circle.bottom, 0);

      // Folding the action closes it to the same circle, on the same baseline.
      await scrollThePage(page, 320);
      await expect
        .poll(async () =>
          Math.abs((await floatBox(action)).width - FLOATING_CONTROL),
        )
        .toBeLessThanOrEqual(1.5);
      const folded = await floatBox(action);
      expect(folded.height).toBeCloseTo(FLOATING_CONTROL, 0);
      expect(Math.abs(folded.right - closed.action.right)).toBeLessThanOrEqual(
        0.5,
      );
      expect(
        Math.abs(folded.bottom - closed.action.bottom),
      ).toBeLessThanOrEqual(0.5);
      expect(Math.abs(folded.bottom - restored.bottom)).toBeLessThanOrEqual(
        0.5,
      );
    });
  });
}

test("the floating clearances stay generous at 16 px and 20 px text", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone chrome");
  /** The app writes these two on the root for a chosen text size. */
  const setTextSize = (size: number) =>
    page.evaluate((value) => {
      document.documentElement.dataset.textSize = String(value);
      document.documentElement.style.setProperty(
        "--text-scale",
        String(value / 16),
      );
    }, size);
  /** The clearances resolved to used pixels, the way a page reads them. */
  const clearances = () =>
    page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.position = "absolute";
      probe.style.visibility = "hidden";
      document.body.append(probe);
      const px = (value: string) => {
        probe.style.width = value;
        return probe.getBoundingClientRect().width;
      };
      const measured = {
        float: px("var(--shell-float-clearance)"),
        fab: px("var(--shell-fab-clearance)"),
        control: px("var(--control-h)"),
        group: px("var(--space-group)"),
      };
      probe.remove();
      return measured;
    });

  for (const size of [16, 20]) {
    await setTextSize(size);
    const measured = await clearances();
    // A page always reserves the control's own height plus the gap under it, so
    // the bottom floating line never covers its last row at either size.
    expect(
      measured.float,
      `${size} px keeps the floating clearance`,
    ).toBeGreaterThanOrEqual(measured.control + measured.group);
    expect(
      measured.fab,
      `${size} px keeps the action clearance`,
    ).toBeGreaterThanOrEqual(measured.control + measured.group);
  }
  await setTextSize(16);
});

test("the floating control family grows together at 20 px text", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone chrome");
  await page.addInitScript(() => {
    localStorage.setItem("kataria-text-size.v1", "20");
  });
  await page.goto("/orders");
  await expect(page.locator("html")).toHaveAttribute("data-text-size", "20");
  await waitForRestingAction(page);
  await expect(page.locator(".mobile-search-circle")).toHaveCSS("opacity", "1");
  const circle = await floatBox(page.locator(".mobile-search-circle"));
  const action = await floatBox(
    page.locator(".page-primary-action").filter({ visible: true }),
  );
  const menu = await floatBox(page.locator(".mobile-nav-trigger"));
  // The family's box follows the text size setting with the 44px floor, so at
  // 20 px every floating control is one 55px square on the same margins, and a
  // circle keeps its glyph at the share it holds at 16 px.
  const control = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.cssText = "position:absolute;visibility:hidden";
    probe.style.height = "var(--control-h)";
    probe.style.width = "var(--control-h)";
    document.body.append(probe);
    const box = probe.getBoundingClientRect();
    probe.remove();
    return { width: box.width, height: box.height };
  });
  expect(control.height).toBeCloseTo(55, 1);
  for (const box of [circle, action, menu]) {
    expect(box.height).toBeCloseTo(control.height, 1);
  }
  for (const box of [circle, menu]) {
    expect(box.width).toBeCloseTo(control.width, 1);
    expect(box.width).toBeCloseTo(box.height, 1);
  }
  expect(circle.x).toBeCloseTo(PHONE_GUTTER, 0);
  expect(menu.x).toBeCloseTo(PHONE_GUTTER, 0);
  expect(Math.abs(circle.bottom - action.bottom)).toBeLessThanOrEqual(0.5);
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
