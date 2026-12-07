import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/app";

/** One measured element box: its offset from the viewport top-left. */
type Box = { top: number; left: number; height: number };
type BootFrame = {
  pageTitle: Box | null;
  metricStrip: Box | null;
  registerHeading: Box | null;
  toolbar: Box | null;
  register: Box | null;
};

/** Bounding box of the first node a selector paints. Retained work-tab
 * panes and hidden layers keep extra matches in the DOM, so a hidden match
 * must never shadow the visible page's chrome. */
async function frameBoxes(page: Page): Promise<BootFrame> {
  return page.evaluate(() => {
    const box = (selector: string): Box | null => {
      for (const node of document.querySelectorAll(selector)) {
        if (!node.getClientRects().length) continue;
        const rect = node.getBoundingClientRect();
        return { top: rect.top, left: rect.left, height: rect.height };
      }
      return null;
    };
    return {
      pageTitle: box(".page-title"),
      metricStrip: box(".metric-strip"),
      // The register's heading line carries the phone's compact Filter or Sort
      // button, so it holds its own row from the boot frame on.
      registerHeading: box(".register-heading"),
      toolbar: box(".register-toolbar"),
      register: box(".ui-register"),
    };
  });
}

function hold() {
  let release = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

/** The absolute drift of one measure between the boot frame and the loaded
 * page. Both boxes must exist: a cold boot that loses chrome between the
 * skeleton and the shell is a layout jump whatever the numbers say. */
function drift(
  name: string,
  before: Box | null,
  after: Box | null,
  measure: "top" | "left" | "height",
): number {
  expect(
    before,
    `${name} paints while the boot skeleton is on screen`,
  ).not.toBeNull();
  expect(
    after,
    `${name} stays mounted once the register has loaded`,
  ).not.toBeNull();
  if (!before || !after) return Number.POSITIVE_INFINITY;
  return Math.abs(after[measure] - before[measure]);
}

/**
 * Cold boot holds its geometry. While the lazy app-shell chunk is in flight
 * the `ShellBootSkeleton` paints, styled only by the eager stylesheets; the
 * shell and register that replace it must land on the same boxes. The
 * 47px PVC tubes phone jump lived exactly in that handoff, so the metric
 * strip's height is measured straight across the swap: the boot skeleton's
 * reserved strip (placeholder bars and its reserved notes line) against the
 * loaded strip holding real figures and notes.
 */
/**
 * One cold-boot route per toolbar shape. `viewSwitch` says whether the
 * register shows a List/Board switch: a register that has one puts its phone
 * controls on a `.register-toolbar` row, and a register without one keeps the
 * compact Filter or Sort button on the `.register-heading` line instead. Those
 * two shapes hold their own frames, so each route is measured against the one
 * it really paints.
 */
for (const { path, viewSwitch } of [
  { path: "/pvc-tubes", viewSwitch: false },
  { path: "/raw-material", viewSwitch: true },
]) {
  test(`cold boot on ${path} holds the boot frame until the loaded register`, async ({
    page,
  }) => {
    const phone = (page.viewportSize()?.width ?? 0) < 768;
    const chunk = hold();
    let held = 0;
    // Holding the shell chunk keeps the Suspense fallback
    // (`ShellBootSkeleton`) on screen, so the boot frame can be measured
    // before the shell ever mounts. The dev server serves the source module,
    // and the static demo server serves the built `assets/app-shell-<hash>.js`,
    // so the route matches both. The demo API still answers auth, which is
    // all the boot skeleton needs to show the signed-in shape.
    await page.route(
      /\/(?:src\/main\/ui\/components\/app-shell|assets\/app-shell-[^/]+\.js)/,
      async (route) => {
        held += 1;
        await chunk.promise;
        await route.continue();
      },
    );

    await page.goto(path);
    const boot = page.locator('[role="status"][aria-label="Loading app"]');
    await expect(boot).toBeVisible();
    expect(
      held,
      "the cold boot holds the shell chunk itself, not a served page",
    ).toBeGreaterThan(0);

    // `shell.css` is an eager import of main.tsx: the boot skeleton must
    // paint with the shell's own flex column, not an unstyled stack of divs.
    const bootDisplay = await page.evaluate(() => {
      const root = document.querySelector(".app-shell-root");
      return root === null ? null : getComputedStyle(root).display;
    });
    expect(bootDisplay, "the boot shell paints with the eager shell.css").toBe(
      "flex",
    );
    if (phone) {
      // Phone never mounts the wide sidebar's panel, exactly as the loaded
      // shell does; a desktop sidebar in the boot frame would shift the
      // whole page column when the real shell replaces it.
      await expect(page.locator(".shell-sidebar-panel")).toHaveCount(0);
    }

    // The shell's known chrome paints for real while it boots: no
    // `.ui-skeleton` stands in for the sidebar, a header button, the work tab
    // or the page heading, so no grey bar ever turns into text on the handoff.
    for (const region of [
      ".shell-sidebar",
      phone ? ".mobile-shell-header" : ".shell-topbar",
      ".work-tabs",
      ".page-header",
    ]) {
      await expect(
        page.locator(`${region} .ui-skeleton`),
        `${region} paints the shell's real chrome, never a placeholder`,
      ).toHaveCount(0);
    }
    if (!phone) {
      // The strip's one tab is the route's real label and icon, not a bar.
      await expect(
        page.locator(".work-tabs .work-tab"),
        "the boot strip holds the route's real work tab",
      ).toHaveCount(1);
    }
    // The page's own heading is already on screen: the boot frame never shows
    // a grey bar where that title paints a frame later.
    await expect(
      page.locator(".page-title").first(),
      "the real page heading paints during the cold boot",
    ).not.toBeEmpty();

    const bootBoxes = await frameBoxes(page);

    chunk.release();
    await expect(boot).toHaveCount(0);
    await expect(page.locator(".register-loading")).toHaveCount(0);
    // The register can mount before its figures land, so the strip's
    // skeleton bars and the phone notes reserve must clear too: the boxes
    // below are measured against a strip holding real figures and notes.
    await expect(page.locator(".metric-strip .ui-skeleton")).toHaveCount(0);
    await expect(page.locator(".register-loading-reserve")).toHaveCount(0);

    const loadedBoxes = await frameBoxes(page);
    expect(
      drift(
        ".page-title top",
        bootBoxes.pageTitle,
        loadedBoxes.pageTitle,
        "top",
      ),
      "the loaded title lands on the boot skeleton's title",
    ).toBeLessThanOrEqual(2);
    expect(
      drift(
        ".page-title left",
        bootBoxes.pageTitle,
        loadedBoxes.pageTitle,
        "left",
      ),
      "the loaded title keeps the boot skeleton's left edge",
    ).toBeLessThanOrEqual(2);
    expect(
      drift(
        ".metric-strip height",
        bootBoxes.metricStrip,
        loadedBoxes.metricStrip,
        "height",
      ),
      "the loaded summary keeps the boot strip's height",
    ).toBeLessThanOrEqual(2);
    expect(
      drift(
        ".register-heading top",
        bootBoxes.registerHeading,
        loadedBoxes.registerHeading,
        "top",
      ),
      "the loaded heading starts where the boot skeleton's did",
    ).toBeLessThanOrEqual(2);
    expect(
      drift(
        ".register-heading height",
        bootBoxes.registerHeading,
        loadedBoxes.registerHeading,
        "height",
      ),
      "the loaded heading keeps the boot skeleton's height",
    ).toBeLessThanOrEqual(2);
    if (!phone || viewSwitch) {
      expect(
        drift(
          ".register-toolbar top",
          bootBoxes.toolbar,
          loadedBoxes.toolbar,
          "top",
        ),
        "the loaded toolbar starts where the boot skeleton's did",
      ).toBeLessThanOrEqual(2);
    } else {
      // Phone shows a toolbar row only beside a List/Board switch. Without one
      // the Filter or Sort button rides the heading line, so both frames must
      // paint no row at all: the heading drift above is the whole contract.
      expect(
        bootBoxes.toolbar,
        "a phone register without a view switch paints no toolbar row while it boots",
      ).toBeNull();
      expect(
        loadedBoxes.toolbar,
        "the loaded phone register keeps no toolbar row",
      ).toBeNull();
    }
    expect(
      drift(
        ".ui-register top",
        bootBoxes.register,
        loadedBoxes.register,
        "top",
      ),
      "the loaded register card starts where the boot skeleton's did",
    ).toBeLessThanOrEqual(2);
  });
}
