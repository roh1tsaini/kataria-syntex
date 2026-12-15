import { test, expect } from "./fixtures/app";
import type { Locator, Page } from "@playwright/test";
import { beginPointerDrag } from "./fixtures/pointer-drag";
import { choose } from "./fixtures/choose";
import { openTab } from "./fixtures/work-tab";

async function startWork(page: Page) {
  await page.goto("/raw-material");
  // Capture tab identities only after the receipt register is ready for work.
  // This helper only serves the wide tab strip, where the register keeps its
  // own field.
  await expect(
    page.getByRole("searchbox", { name: "Search raw material entries" }),
  ).toBeVisible();
}

/** Forces every running animation in an element to its end, firing the same
 * animationend handlers a natural finish would. */
async function finishAnimations(scope: Locator) {
  await scope.evaluate((element) => {
    for (const motion of element.getAnimations({ subtree: true })) {
      if (motion.playState === "running" || motion.playState === "paused")
        motion.finish();
    }
  });
}

/** Closing the strip's only tab must be one calm instant: the slot, the pill
 * and the + button hold still at full opacity, nothing animates, no focus
 * ring flashes after the mouse click, and a fresh fallback tab with a new id
 * takes the slot. */
async function expectLoneCloseWithoutFlicker(
  page: Page,
  closeName: string,
  closedId: string | null,
) {
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const add = page.getByRole("button", { name: "New work tab", exact: true });
  // Long durations prove the swap plays no motion at all: an opening or
  // replacement animation would still be running when sampled.
  await strip.evaluate((element) => {
    element.style.setProperty("--duration-morph-open", "8s");
    element.style.setProperty("--duration-tab-reorder", "8s");
  });
  const addBefore = await add.boundingBox();
  const slotBefore = await strip.locator(".work-tab-slot").boundingBox();
  const pillBefore = await strip.locator(".work-tab").boundingBox();
  if (!addBefore || !slotBefore || !pillBefore)
    throw new Error("The lone tab is outside the viewport.");
  await strip.getByRole("button", { name: closeName, exact: true }).click();
  // The fresh fallback page is the selected tab in the same slot.
  const home = strip.getByRole("tab", { name: "Home", exact: true });
  await expect(home).toHaveAttribute("aria-selected", "true");
  expect(await home.getAttribute("id")).not.toBe(closedId);
  await expect(strip.getByRole("tab")).toHaveCount(1);
  for (let sample = 0; sample < 3; sample += 1) {
    const steady = await strip.evaluate((element) => {
      const slot = element.querySelector<HTMLElement>(".work-tab-slot");
      const pill = element.querySelector<HTMLElement>(".work-tab");
      const select = element.querySelector<HTMLElement>(".work-tab-select");
      const add = document.querySelector<HTMLButtonElement>(".work-tab-add");
      if (!slot || !pill || !select || !add)
        throw new Error("Missing strip geometry.");
      return {
        entering: slot.hasAttribute("data-entering"),
        replacing: slot.hasAttribute("data-replacing"),
        animations: slot.getAnimations({ subtree: true }).length,
        pillOpacity: getComputedStyle(pill).opacity,
        selectOpacity: getComputedStyle(select).opacity,
        focusInStrip:
          document.activeElement instanceof Node &&
          element.contains(document.activeElement),
        focusVisibleInStrip: element.querySelector(":focus-visible") !== null,
        addX: add.getBoundingClientRect().x,
        slotX: slot.getBoundingClientRect().x,
        slotWidth: slot.getBoundingClientRect().width,
        pillWidth: pill.getBoundingClientRect().width,
      };
    });
    expect(steady.entering).toBe(false);
    expect(steady.replacing).toBe(false);
    // No animation ever runs on the slot or its children.
    expect(steady.animations).toBe(0);
    expect(steady.pillOpacity).toBe("1");
    expect(steady.selectOpacity).toBe("1");
    // A mouse click on Close never flashes a focus ring on the fresh tab.
    expect(steady.focusInStrip).toBe(false);
    expect(steady.focusVisibleInStrip).toBe(false);
    // The slot, the pill and the + hold perfectly still while the page
    // swaps in place.
    expect(Math.abs(steady.addX - addBefore.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(steady.slotX - slotBefore.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(steady.slotWidth - slotBefore.width)).toBeLessThanOrEqual(
      1,
    );
    expect(Math.abs(steady.pillWidth - pillBefore.width)).toBeLessThanOrEqual(
      1,
    );
  }
  const addAfter = await add.boundingBox();
  expect(Math.abs((addAfter?.x ?? -1) - addBefore.x)).toBeLessThanOrEqual(1);
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: sidebar replaces the current tab and preserves other tabs`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Wide work tabs only");
    await page.emulateMedia({ colorScheme: theme });
    await startWork(page);
    const strip = page.getByRole("tablist", { name: "Open work pages" });
    const firstId = await strip.getByRole("tab").first().getAttribute("id");
    await page.getByRole("link", { name: "Masters", exact: true }).click();
    await expect(strip.getByRole("tab")).toHaveCount(1);
    await expect(strip.getByRole("tab")).toHaveAttribute("id", firstId ?? "");
    await expect(strip.getByRole("tab")).toHaveText("Masters");
    await page.getByRole("link", { name: "Raw material", exact: true }).click();
    const search = page.getByRole("searchbox", {
      name: "Search raw material entries",
    });
    await search.fill("FIRST-TAB-FILTER");
    await openTab(page, "Masters");
    const secondId = await strip.getByRole("tab").nth(1).getAttribute("id");
    expect(secondId).not.toBe(firstId);
    await page.getByRole("link", { name: "Orders", exact: true }).click();
    await expect(strip.getByRole("tab")).toHaveCount(2);
    await expect(strip.getByRole("tab").nth(1)).toHaveAttribute(
      "id",
      secondId ?? "",
    );
    await expect(strip.getByRole("tab").nth(1)).toHaveText("Orders");
    await page.getByRole("link", { name: "Raw material", exact: true }).click();
    await expect(strip.getByRole("tab")).toHaveCount(2);
    await expect(strip.getByRole("tab").nth(1)).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(search).toHaveValue("");
    await search.fill("SECOND-TAB-FILTER");
    const controls = await strip.getByRole("tab").evaluateAll((tabs) =>
      tabs.map((tab) => ({
        id: tab.id,
        controls: tab.getAttribute("aria-controls"),
      })),
    );
    expect(new Set(controls.map((tab) => tab.id)).size).toBe(2);
    expect(new Set(controls.map((tab) => tab.controls)).size).toBe(2);
    await strip.getByRole("tab").first().click();
    await expect(search).toHaveValue("FIRST-TAB-FILTER");
    await strip.getByRole("tab").nth(1).click();
    await expect(search).toHaveValue("SECOND-TAB-FILTER");
    await strip
      .getByRole("tab")
      .nth(1)
      .locator("..")
      .getByRole("button", { name: "Close Raw material tab" })
      .click();
    await expect(strip.getByRole("tab")).toHaveCount(1);
    await expect(search).toHaveValue("FIRST-TAB-FILTER");
  });
}

test("only choosing a work page from + creates a tab", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await startWork(page);
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  await page.getByRole("button", { name: "New work tab" }).click();
  const menu = page.getByRole("menu", { name: "New work tab pages" });
  const launcher = page.getByRole("dialog", {
    name: "Search",
    exact: true,
  });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Settings" })).toHaveCount(0);
  await menu.getByRole("menuitem", { name: "Home", exact: true }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(
    menu.getByRole("menuitem", { name: "Orders", exact: true }),
  ).toBeFocused();
  await expect(
    page.getByRole("searchbox", {
      name: "Search raw material entries",
      includeHidden: true,
    }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(launcher).toBeVisible();
  await launcher.getByRole("combobox", { name: "Search" }).fill("Masters");
  await launcher
    .getByRole("option", { name: "Open Masters", exact: true })
    .click();
  await expect(launcher).toBeHidden();
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await expect(strip.getByRole("tab")).toHaveText("Masters");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(launcher).toBeVisible();
  await launcher.getByRole("combobox", { name: "Search" }).fill("Text size");
  await launcher.getByRole("option", { name: /Text size/ }).click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(settings).toBeVisible();
  await expect(page.locator(".work-tab")).toHaveCount(1);
  await settings.getByRole("button", { name: "Close settings" }).click();
  await expect(settings).toBeHidden();
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await expect(strip.getByRole("tab")).toHaveText("Masters");
  await page.getByRole("link", { name: "Raw material", exact: true }).click();
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await page.keyboard.press("Control+k");
  await expect(launcher).toBeVisible();
  await launcher.getByRole("combobox", { name: "Search" }).fill("Raw material");
  await launcher
    .getByRole("option", { name: /Raw material/ })
    .first()
    .click();
  await expect(launcher).toBeHidden();
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await openTab(page, "Raw material");
  await expect(
    strip.getByRole("tab", { name: "Raw material", exact: true }),
  ).toHaveCount(2);
  await expect(page.locator(".shell-tab-pane:visible")).toHaveCount(1);
});

test("Back and Forward replace the current tab without growing the strip", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await startWork(page);
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const firstId = await strip.getByRole("tab").getAttribute("id");
  await page.getByRole("link", { name: "Masters", exact: true }).click();
  await page.getByRole("link", { name: "Orders", exact: true }).click();
  await page.goBack();
  await expect(strip.getByRole("tab")).toHaveText("Masters");
  await page.goBack();
  await expect(strip.getByRole("tab")).toHaveText("Raw material");
  await page.goForward();
  await expect(strip.getByRole("tab")).toHaveText("Masters");
  await expect(strip.getByRole("tab")).toHaveAttribute("id", firstId ?? "");
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await openTab(page, "Orders");
  const secondId = await strip.getByRole("tab").nth(1).getAttribute("id");
  await page.goBack();
  await expect(strip.getByRole("tab")).toHaveCount(2);
  await expect(strip.getByRole("tab").nth(1)).toHaveText("Masters");
  await expect(strip.getByRole("tab").nth(1)).toHaveAttribute(
    "id",
    secondId ?? "",
  );
  await expect(strip.getByRole("tab").nth(1)).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: work tabs retain page searches and scroll on wide layouts only`, async ({
    page,
    isMobile,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({
      width: page.viewportSize()?.width ?? 1440,
      height: 600,
    });
    await page.goto("/raw-material");
    const search = page.getByRole("searchbox", {
      name: "Search raw material entries",
    });
    if (isMobile) {
      await expect(
        page.getByRole("tablist", { name: "Open work pages" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "New work tab" }),
      ).toHaveCount(0);
      await page
        .getByRole("button", { name: "Open navigation", exact: true })
        .click();
      await page
        .getByRole("link", { name: "Masters", exact: true })
        .filter({ visible: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "Masters", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("tablist", { name: "Open work pages" }),
      ).toHaveCount(0);
      return;
    }
    const strip = page.getByRole("tablist", { name: "Open work pages" });
    // Only the wide register keeps its own field; phone keeps none.
    await expect(search).toBeVisible();
    await expect(
      strip.getByRole("tab", { name: "Raw material", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await search.fill("NO-MATCH-TAB-SEARCH");
    await openTab(page, "Masters");
    await expect(
      page.getByRole("heading", { name: "Masters", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".shell-tab-pane:visible")).toHaveCount(1);
    await strip.getByRole("tab", { name: "Raw material", exact: true }).click();
    await expect(search).toHaveValue("NO-MATCH-TAB-SEARCH");
    await search.fill("");
    // Each tab pane keeps its own page scroll position.
    const pane = page.locator(".shell-tab-pane:visible");
    await pane.evaluate((element) => {
      element.scrollTop = 180;
    });
    const savedScroll = await pane.evaluate((element) => element.scrollTop);
    expect(savedScroll).toBeGreaterThan(100);
    await strip.getByRole("tab", { name: "Masters", exact: true }).click();
    await expect(page.locator(".shell-tab-pane:visible")).toHaveCount(1);
    await strip.getByRole("tab", { name: "Raw material", exact: true }).click();
    await expect
      .poll(() => pane.evaluate((element) => element.scrollTop))
      .toBe(savedScroll);
    await expect(strip.getByRole("tab")).toHaveCount(2);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  });
}

test("the active tab names the page while its heading stays for screen readers", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await startWork(page);
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  await expect(
    strip.getByRole("tab", { name: "Raw material", exact: true }),
  ).toHaveAttribute("aria-selected", "true");

  // The page keeps its one level-one heading for assistive technology and focus
  // return, clipped to a 1px label because the active tab already names it.
  const title = page.getByRole("heading", { level: 1, name: "Raw material" });
  const clipped = await title.boundingBox();
  if (!clipped) throw new Error("The tabbed heading is missing.");
  expect(clipped.width).toBeLessThanOrEqual(1);
  expect(clipped.height).toBeLessThanOrEqual(1);

  // A dedicated work page opened in the tab paints its own full heading.
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const heading = page.locator(
    '[data-work-page="receipt"] .work-page-heading .page-title',
  );
  await expect(heading).toBeVisible();
  const full = await heading.boundingBox();
  if (!full) throw new Error("The work page heading is missing.");
  expect(full.width).toBeGreaterThan(10);
  expect(full.height).toBeGreaterThan(10);
});

test("page picker, keyboard selection, reordering and closing tabs", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.goto("/raw-material");
  await expect(
    page.getByRole("heading", { name: "Raw material", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "New work tab", exact: true }).click();
  const picker = page.getByRole("menu", { name: "New work tab pages" });
  await expect(picker).toBeVisible();
  await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
  await picker.getByRole("menuitem", { name: "Masters", exact: true }).click();
  await expect(picker).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "Masters", exact: true }),
  ).toBeVisible();
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  await expect(strip.getByRole("tab")).toHaveCount(2);
  const masters = strip.getByRole("tab", { name: "Masters", exact: true });
  const raw = strip.getByRole("tab", { name: "Raw material", exact: true });
  await masters.focus();
  await page.keyboard.press("Home");
  await expect(raw).toBeFocused();
  await raw.press("Enter");
  await expect(page).toHaveURL(/\/raw-material$/);
  const rawBounds = await raw.boundingBox();
  if (!rawBounds)
    throw new Error("The raw material tab is outside the viewport.");
  const start = await beginPointerDrag(page, masters);
  await page.mouse.move(rawBounds.x + 12, start.y, { steps: 8 });
  await page.mouse.up();
  await expect(strip.getByRole("tab").first()).toHaveText("Masters");
  await strip
    .getByRole("button", { name: "Close Masters tab", exact: true })
    .click();
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await strip
    .getByRole("button", { name: "Close Raw material tab", exact: true })
    .click();
  await expect(
    strip.getByRole("tab", { name: "Home", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.reload();
  await expect(strip.getByRole("tab")).toHaveCount(1);
});

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: a lifted work tab follows the pointer, shifts its neighbours and cancels on Escape`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Wide work tabs only");
    await page.emulateMedia({
      colorScheme: theme,
      reducedMotion: theme === "light" ? "no-preference" : "reduce",
    });
    await startWork(page);
    await openTab(page, "Masters");
    await openTab(page, "Home");
    const strip = page.getByRole("tablist", { name: "Open work pages" });
    const tabs = strip.getByRole("tab");
    const masters = page.getByRole("tab", { name: "Masters", exact: true });
    const realTab = strip.locator(".work-tab").filter({ has: masters });
    const homeTab = strip.locator(".work-tab").filter({
      has: page.getByRole("tab", { name: "Home", exact: true }),
    });
    const lifted = strip.locator('.work-tab[data-dragging="true"]');
    const initial = await realTab.boundingBox();
    const home = await homeTab.boundingBox();
    if (!initial || !home)
      throw new Error("The work tabs are outside the viewport.");

    const start = await beginPointerDrag(page, masters);
    await page.mouse.move(start.x + 40, start.y + 10, { steps: 5 });
    await expect(lifted.getByRole("tab")).toHaveText("Masters");
    await expect
      .poll(async () => {
        const bounds = await lifted.boundingBox();
        return (
          bounds &&
          Math.round(
            bounds.x + bounds.width / 2 - initial.x - initial.width / 2,
          )
        );
      })
      .toBe(40);
    const during = await lifted.boundingBox();
    if (!during) throw new Error("The lifted tab is outside the viewport.");
    expect(during.width).toBeGreaterThan(initial.width);
    expect(during.y + during.height / 2).toBeCloseTo(
      initial.y + initial.height / 2,
    );
    await expect(strip.locator('[data-drag-origin="true"]')).toHaveCount(1);

    // Masters opened as a new tab. Past its own slot edge the lifted tab must
    // still paint whole and on top of the neighbour it passes.
    await page.mouse.move(start.x + initial.width / 2, start.y, { steps: 4 });
    const passing = await lifted.boundingBox();
    if (!passing) throw new Error("The lifted tab is outside the viewport.");
    expect(passing.x + passing.width).toBeGreaterThan(
      initial.x + initial.width + 40,
    );
    const paint = await lifted.evaluate((element, box) => {
      const slot = element.parentElement;
      if (!slot) throw new Error("Missing tab slot");
      const probe = document.elementFromPoint(
        box.x + box.width - 40,
        box.y + box.height / 2,
      );
      return {
        topmost: element.contains(probe),
        slotOverflow: getComputedStyle(slot).overflow,
        slotClip: getComputedStyle(slot).clipPath,
        stripOverflow: getComputedStyle(slot.parentElement ?? slot).overflowY,
        zIndex: getComputedStyle(element).zIndex,
      };
    }, passing);
    expect(paint).toEqual({
      topmost: true,
      slotOverflow: "visible",
      slotClip: "none",
      stripOverflow: "visible",
      zIndex: "3",
    });
    await expect(lifted).toHaveCSS("cursor", "grabbing");

    await page.mouse.move(start.x + home.x - initial.x, start.y, { steps: 8 });
    await expect(homeTab).toHaveAttribute("data-shift", "left");
    await expect(homeTab).toHaveCSS(
      "transition-duration",
      theme === "light" ? "0.15s, 0.1s, 0.1s, 0.1s, 0.1s, 0.1s" : "0s",
    );
    await expect
      .poll(async () => (await homeTab.boundingBox())?.x)
      .toBeLessThan(home.x - 100);
    // The lifted tab stops where the last tab rests, before the + button.
    const stripEnd = await strip.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return bounds.right - parseFloat(getComputedStyle(element).paddingRight);
    });
    await page.mouse.move(stripEnd + 15, start.y);
    await expect
      .poll(async () => {
        const bounds = await lifted.boundingBox();
        return bounds && Math.round(bounds.x + bounds.width - stripEnd);
      })
      .toBe(0);
    await realTab.evaluate((element) => {
      element.addEventListener("transitionrun", (event) => {
        if (
          event instanceof TransitionEvent &&
          event.propertyName === "translate"
        )
          element.setAttribute("data-return-animated", "true");
      });
    });
    await page.keyboard.press("Escape");
    await expect(lifted).toHaveCount(0);
    if (theme === "light")
      await expect(realTab).toHaveAttribute("data-return-animated", "true");
    await page.mouse.move(start.x, start.y);
    await page.mouse.up();
    await expect(tabs).toHaveText(["Raw material", "Masters", "Home"]);
    await expect(page).toHaveURL(/\/$/);
    // Tabs settle back on whole pixels; allow subpixel rounding.
    await expect
      .poll(async () => Math.round((await realTab.boundingBox())?.x ?? -1))
      .toBe(Math.round(initial.x));
    await expect
      .poll(async () => Math.round((await homeTab.boundingBox())?.x ?? -1))
      .toBe(Math.round(home.x));

    await strip.evaluate((element) => {
      const settles: number[] = [];
      element.setAttribute("data-settle-from", "");
      const animate = HTMLElement.prototype.animate;
      HTMLElement.prototype.animate = function (keyframes, options) {
        if (this.dataset.workTabSlot && Array.isArray(keyframes)) {
          settles.push(parseFloat(String(keyframes[0]?.translate ?? "0")));
          element.setAttribute("data-settle-from", settles.join(","));
        }
        return animate.call(this, keyframes, options);
      };
    });
    const retry = await beginPointerDrag(page, masters);
    await page.mouse.move(retry.x + home.x - initial.x - 30, retry.y, {
      steps: 8,
    });
    await page.mouse.up();
    await expect(tabs).toHaveText(["Raw material", "Home", "Masters"]);
    // The dropped tab glides the remaining distance into its new slot.
    const settleFrom = Number(await strip.getAttribute("data-settle-from"));
    if (theme === "light") expect(settleFrom).toBeCloseTo(-30, 0);
    else expect(settleFrom).toBe(0);
    await expect
      .poll(async () => (await realTab.boundingBox())?.x)
      .toBe(home.x);
    await expect(strip).not.toHaveAttribute("data-drag-unclipped", /.*/);
    await expect(strip.locator("[data-tab-settling]")).toHaveCount(0);
    await expect(
      page.getByRole("status").filter({ hasText: "Masters moved" }),
    ).toHaveText("Masters moved to position 3 of 3.");
    await expect(page).toHaveURL(/\/$/);
    await masters.click();
    await expect(page).toHaveURL(/\/masters$/);
  });
}

test("a cancelled pointer returns the lifted tab and keeps the order", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await startWork(page);
  await openTab(page, "Masters");
  await openTab(page, "Home");
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const masters = page.getByRole("tab", { name: "Masters", exact: true });
  const realTab = strip.locator(".work-tab").filter({ has: masters });
  const initial = await realTab.boundingBox();
  if (!initial) throw new Error("The work tabs are outside the viewport.");
  await page.evaluate(() => {
    window.addEventListener(
      "pointerdown",
      (event) =>
        document.documentElement.setAttribute(
          "data-test-pointer",
          String(event.pointerId),
        ),
      { capture: true, once: true },
    );
  });
  const start = await beginPointerDrag(page, masters);
  await page.mouse.move(start.x + initial.width, start.y, { steps: 8 });
  await expect(realTab).toHaveAttribute("data-dragging", "true");
  await page.evaluate(() => {
    const pointerId = Number(
      document.documentElement.getAttribute("data-test-pointer"),
    );
    window.dispatchEvent(
      new PointerEvent("pointercancel", { pointerId, bubbles: true }),
    );
  });
  await expect(strip.locator('.work-tab[data-dragging="true"]')).toHaveCount(0);
  await expect(strip.locator("[data-shift]")).toHaveCount(0);
  await page.mouse.up();
  await expect(strip.getByRole("tab")).toHaveText([
    "Raw material",
    "Masters",
    "Home",
  ]);
  await expect
    .poll(async () => (await realTab.boundingBox())?.x)
    .toBe(initial.x);
  await expect(strip).not.toHaveAttribute("data-drag-unclipped", /.*/);
  await expect(strip.locator("[data-tab-settling]")).toHaveCount(0);
});

test("workspace shows one page with floating tabs and no split actions", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto("/raw-material");
  await openTab(page, "Masters");
  await expect(
    page.getByRole("heading", { name: "Masters", exact: true }),
  ).toBeVisible();
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  await expect(strip.getByRole("tab")).toHaveCount(2);
  await expect(page.locator(".shell-tab-pane:visible")).toHaveCount(1);
  await expect(page.locator("[data-split]")).toHaveCount(0);
  const verticalFit = await page
    .locator(".shell-tab-pane:visible")
    .evaluate((element) => {
      const main = element.closest(".shell-main");
      if (!main) throw new Error("Missing workspace");
      return Math.abs(
        element.getBoundingClientRect().bottom -
          main.getBoundingClientRect().bottom,
      );
    });
  expect(verticalFit).toBeLessThanOrEqual(1);
  await expect(page.locator(".work-tab-unit")).toHaveCount(0);

  await strip
    .getByRole("tab", { name: "Masters", exact: true })
    .click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Split tab" })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("menuitem", { name: "Separate tabs" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");

  const active = page.locator('.work-tab[data-active="true"]');
  const inactive = page.locator('.work-tab:not([data-active="true"])');
  const connected = await active.evaluate((element) => {
    const root = document.querySelector(".app-shell-root");
    const topbar = document.querySelector(".shell-topbar");
    if (!root || !topbar) throw new Error("Missing shell geometry");
    const style = getComputedStyle(element);
    return {
      background: style.backgroundColor,
      pageBackground: getComputedStyle(root).backgroundColor,
      topRadius: parseFloat(style.borderTopLeftRadius),
      bottomRadius: parseFloat(style.borderBottomLeftRadius),
      divider: getComputedStyle(topbar, "::after").backgroundColor,
      zIndex: style.zIndex,
      tabBottom: element.getBoundingClientRect().bottom,
      topbarBottom: topbar.getBoundingClientRect().bottom,
    };
  });
  expect(connected.topRadius).toBeGreaterThan(0);
  expect(connected.bottomRadius).toBeGreaterThan(0);
  expect(connected.background).not.toBe(connected.pageBackground);
  expect(connected.divider).toBe("rgba(0, 0, 0, 0)");
  expect(connected.tabBottom).toBeLessThan(connected.topbarBottom);
  const inactiveBackground = await inactive.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  expect(inactiveBackground).not.toBe(connected.background);

  const paneTop = await page
    .locator(".shell-tab-pane:visible")
    .evaluate((element) => element.getBoundingClientRect().top);
  expect(Math.abs(connected.topbarBottom - paneTop)).toBeLessThanOrEqual(1);
});

test("open forms block tab changes and keep the entered draft", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await startWork(page);
  await openTab(page, "Masters");
  const strip = page.getByRole("tablist", {
    name: "Open work pages",
    includeHidden: true,
  });
  await strip.getByRole("tab", { name: "Raw material", exact: true }).click();
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const form = page.locator(`[data-work-page="receipt"]`);
  await form.getByLabel("Net weight", { exact: false }).fill("42");
  await strip
    .getByRole("tab", { name: "Masters", exact: true, includeHidden: true })
    .evaluate((element) => (element as HTMLButtonElement).click());
  await expect(page).toHaveURL(/\/raw-material\?task=receipt.new/);
  await page
    .getByRole("link", { name: "Masters", exact: true, includeHidden: true })
    .evaluate((element) => (element as HTMLAnchorElement).click());
  await expect(page).toHaveURL(/\/raw-material\?task=receipt.new/);
  await expect(form.getByLabel("Net weight", { exact: false })).toHaveValue(
    "42",
  );
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page
    .getByRole("alertdialog", { name: "Discard unsaved changes?" })
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await expect(form).toBeHidden();
  await strip.getByRole("tab", { name: "Masters", exact: true }).click();
  await expect(page).toHaveURL(/\/masters$/);
});

test("closing the last default tab replaces its page DOM", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.goto("/");
  const panel = page.getByRole("tabpanel", { name: "Home" });
  await expect(panel).toBeVisible();
  await panel.evaluate((element) => {
    element.dataset.closedTabMarker = "old";
  });
  await page.getByRole("button", { name: "Close Home tab" }).click();
  await expect(page.getByRole("tabpanel", { name: "Home" })).toBeVisible();
  await expect(
    page.getByRole("tabpanel", { name: "Home" }),
  ).not.toHaveAttribute("data-closed-tab-marker", "old");
});

test("tab keyboard shortcuts close and reorder without using browser shortcuts", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.goto("/raw-material");
  await openTab(page, "Masters");
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const masters = strip.getByRole("tab", { name: "Masters", exact: true });
  await masters.focus();
  await page.keyboard.press("Alt+Shift+ArrowLeft");
  await expect(strip.getByRole("tab").first()).toHaveText("Masters");
  await expect(masters).toBeFocused();
  await page.keyboard.press("Delete");
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await expect(page).toHaveURL(/\/raw-material$/);
});

test("the + button stops new tabs once the strip is full for the window width", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.setViewportSize({ width: 768, height: 700 });
  await page.goto("/raw-material");
  const add = page.getByRole("button", { name: /^New work tab/ });
  const names = [
    "Home",
    "Masters",
    "Job work",
    "Packing",
    "Orders",
    "Color recipes",
  ];
  let opened = 0;
  for (const name of names) {
    if (await add.isDisabled()) break;
    await openTab(page, name);
    opened += 1;
  }
  expect(opened).toBeGreaterThan(0);
  await expect(add).toBeDisabled();
  await expect(add).toHaveAccessibleName(
    "New work tab unavailable. Close a tab to open another.",
  );
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const dimensions = await strip.evaluate((element) => ({
    width: element.clientWidth,
    scrollWidth: element.scrollWidth,
    height: element.clientHeight,
    scrollHeight: element.scrollHeight,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.width);
  const bar = await page.locator(".shell-topbar").boundingBox();
  expect(bar?.height).toBe(52);
  expect(dimensions.height).toBeLessThanOrEqual(bar?.height ?? 0);
  expect(dimensions.scrollHeight).toBeLessThanOrEqual(dimensions.height);
  await page
    .getByRole("button", { name: "Close Home tab", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "New work tab", exact: true }),
  ).toBeEnabled();
});

test("coarse wide tabs fit the 56px title bar", async ({ page, isMobile }) => {
  test.skip(isMobile, "Wide work tabs only");
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await page.goto("/raw-material");
  await expect(
    page.getByRole("tab", { name: "Raw material", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => matchMedia("(pointer: coarse)").matches),
  ).toBe(true);
  const header = await page.locator(".shell-topbar").boundingBox();
  const tab = await page.locator(".work-tab").first().boundingBox();
  const add = await page
    .getByRole("button", { name: "New work tab" })
    .boundingBox();
  const company = await page.locator(".shell-brand-row").boundingBox();
  if (!header || !tab || !add || !company)
    throw new Error("Missing coarse geometry");
  expect(header.height).toBe(56);
  expect(tab.y).toBeGreaterThan(header.y);
  expect(tab.height).toBe(44);
  expect(Math.abs(company.height - header.height)).toBeLessThanOrEqual(1);
  expect(add.height).toBeGreaterThanOrEqual(44);
  for (const control of [
    page.getByRole("tab", { name: "Raw material", exact: true }),
    page.getByRole("button", { name: "Close Raw material tab" }),
  ]) {
    const box = await control.boundingBox();
    if (!box) throw new Error("Missing coarse control geometry");
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.y).toBeGreaterThanOrEqual(tab.y);
    expect(box.y + box.height).toBeLessThanOrEqual(tab.y + tab.height);
  }
  await session.detach();
});

test("wide shell insets tabs and keeps one page within the viewport", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto("/raw-material");
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const company = page.locator(
    ".shell-sidebar .shell-company-control:not([inert]) .company-switcher, .shell-sidebar .company-switcher-rail",
  );
  await expect(company).toBeVisible();
  await company.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("heading", { name: "Raw material", exact: true }),
  ).toBeVisible();
  await openTab(page, "Masters");
  await expect(
    page.getByRole("heading", { name: "Masters", exact: true }),
  ).toBeVisible();
  for (const width of [1440, 1024, 768]) {
    await page.setViewportSize({ width, height: 700 });
    // Without a saved choice the sidebar is open from 1024px and collapsed to
    // the 60px icon rail below it.
    const sidebarOpen = width >= 1024;
    await expect(page.locator(".app-shell-root")).toHaveAttribute(
      "data-sidebar",
      sidebarOpen ? "open" : "closed",
    );
    const sidebar = page.locator(".shell-sidebar");
    await expect(sidebar).toBeVisible();
    await expect
      .poll(() =>
        sidebar.evaluate((element) => element.getBoundingClientRect().width),
      )
      .toBe(sidebarOpen ? 252 : 60);
    if (!sidebarOpen) {
      const open = sidebar.getByRole("button", {
        name: "Open sidebar",
        exact: true,
      });
      await expect(open).toBeVisible();
      const brandBox = await page.locator(".shell-brand-row").boundingBox();
      const openBox = await open.boundingBox();
      if (!brandBox || !openBox) throw new Error("Missing rail geometry");
      expect(openBox.x).toBeLessThan(40);
      expect(openBox.y).toBeGreaterThanOrEqual(brandBox.y);
      expect(openBox.y + openBox.height).toBeLessThanOrEqual(
        brandBox.y + brandBox.height,
      );
    }
    const tabBox = await strip.boundingBox();
    const brandBox = await page.locator(".shell-brand-row").boundingBox();
    const sidebarBox = await sidebar.boundingBox();
    const topbarBox = await page.locator(".shell-topbar").boundingBox();
    const firstTabBox = await strip.locator(".work-tab").first().boundingBox();
    const activeTabBox = await page
      .locator('.work-tab[data-active="true"]')
      .boundingBox();
    const addBox = await page
      .getByRole("button", { name: "New work tab" })
      .boundingBox();
    const lastTabBox = await strip.locator(".work-tab").last().boundingBox();
    const panes = await page.locator(".shell-tab-pane:visible").count();
    expect(
      tabBox &&
        brandBox &&
        sidebarBox &&
        topbarBox &&
        firstTabBox &&
        activeTabBox &&
        addBox &&
        lastTabBox,
    ).toBeTruthy();
    if (
      !tabBox ||
      !brandBox ||
      !sidebarBox ||
      !topbarBox ||
      !firstTabBox ||
      !activeTabBox ||
      !addBox ||
      !lastTabBox
    )
      throw new Error("Missing shell geometry");
    expect(firstTabBox.x).toBeGreaterThan(sidebarBox.x + sidebarBox.width);
    // The active company control follows the sidebar state: the full switcher
    // in the open panel and the compact mark in the closed rail footer.
    await expect(company).toBeVisible();
    await expect(company).toHaveClass(
      sidebarOpen ? /company-switcher-sidebar/ : /company-switcher-rail/,
    );
    await expect(company.locator(".company-switcher-label")).toHaveCount(
      sidebarOpen ? 1 : 0,
    );
    if (sidebarOpen) {
      expect(tabBox.y).toBeGreaterThanOrEqual(sidebarBox.y);
      expect(
        await company.evaluate((element) =>
          Boolean(element.closest(".shell-sidebar")),
        ),
      ).toBe(true);
    }
    expect(
      Math.abs(
        tabBox.y + tabBox.height / 2 - (brandBox.y + brandBox.height / 2),
      ),
    ).toBeLessThanOrEqual(10);
    expect(addBox.x - (lastTabBox.x + lastTabBox.width)).toBeGreaterThanOrEqual(
      0,
    );
    expect(addBox.x - (lastTabBox.x + lastTabBox.width)).toBeGreaterThan(0);
    expect(topbarBox.height).toBe(52);
    expect(firstTabBox.y).toBeGreaterThan(topbarBox.y);
    expect(firstTabBox.height).toBe(36);
    expect(addBox.height).toBe(36);
    expect(Math.abs(brandBox.height - topbarBox.height)).toBeLessThanOrEqual(1);
    expect(panes).toBe(1);
    const active = await page
      .locator('.work-tab[data-active="true"]')
      .evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          topRadius: parseFloat(style.borderTopLeftRadius),
          bottomRadius: parseFloat(style.borderBottomLeftRadius),
          bottom: element.getBoundingClientRect().bottom,
        };
      });
    expect(active.topRadius).toBeGreaterThan(0);
    expect(active.bottomRadius).toBeGreaterThan(0);
    expect(active.bottom).toBeLessThan(topbarBox.y + topbarBox.height);
    await strip.getByRole("tab", { name: "Raw material", exact: true }).click();
    await expect(page.locator(".shell-tab-pane:visible")).toHaveCount(1);
    const raw = page.locator(".shell-tab-pane:visible");
    const metric = raw.locator(".metric").filter({ hasText: "Total received" });
    const value = metric.locator(".metric-value span").first();
    await expect(value).toHaveText("9,549.025");
    const metricBox = await metric.boundingBox();
    const valueBox = await value.boundingBox();
    if (!metricBox || !valueBox) throw new Error("Missing metric geometry");
    expect(valueBox.x).toBeGreaterThanOrEqual(metricBox.x);
    expect(valueBox.x + valueBox.width).toBeLessThanOrEqual(
      metricBox.x + metricBox.width,
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await expect(page.locator('.work-tab[data-active="true"]')).toBeVisible();
    }
  }
  await page.setViewportSize({ width: 1440, height: 700 });
  await expect(company).toHaveAccessibleName(/^Company: /);
  await expect(company).toHaveClass(/company-switcher-sidebar/);
  await expect(company.locator(".company-switcher-label")).toBeVisible();
  await page.getByRole("button", { name: "Close sidebar" }).click();
  await expect(company).toBeVisible();
  await expect(company).toHaveClass(/company-switcher-rail/);
  await expect(company.locator(".company-switcher-label")).toHaveCount(0);
  await expect(page.locator(".shell-company-control").first()).toHaveAttribute(
    "inert",
    "",
  );
  await page.getByRole("button", { name: "Open sidebar" }).click();
  await expect(company).toHaveAccessibleName(/^Company: /);
  await expect(company).toHaveClass(/company-switcher-sidebar/);
  await expect(company.locator(".company-switcher-label")).toBeVisible();
  await company.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
});

test("the active tab and + rest on the control shadow", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await startWork(page);
  await openTab(page, "Masters");
  const shadows = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.boxShadow = "var(--shadow-control)";
    document.body.append(probe);
    const expected = getComputedStyle(probe).boxShadow;
    probe.remove();
    const read = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`Missing ${selector}`);
      return getComputedStyle(element).boxShadow;
    };
    return {
      expected,
      active: read('.work-tab[data-active="true"]'),
      add: read(".work-tab-add"),
    };
  });
  expect(shadows.expected).not.toBe("none");
  expect(shadows.active).toBe(shadows.expected);
  expect(shadows.add).toBe(shadows.expected);
});

test("a lone tab never lifts or jumps when dragged", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await startWork(page);
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const raw = strip.getByRole("tab", { name: "Raw material", exact: true });
  const tab = strip.locator(".work-tab");
  await expect(tab).toHaveCount(1);
  const initial = await tab.boundingBox();
  if (!initial) throw new Error("The work tab is outside the viewport.");
  const start = await beginPointerDrag(page, raw);
  for (const dx of [60, -60, 200]) {
    await page.mouse.move(start.x + dx, start.y, { steps: 6 });
    await expect(strip.locator('[data-dragging="true"]')).toHaveCount(0);
    expect((await tab.boundingBox())?.x).toBe(initial.x);
  }
  await page.mouse.up();
  await expect(strip.getByRole("tab")).toHaveText(["Raw material"]);
  await expect(strip.locator("[data-drag-origin]")).toHaveCount(0);
});

test("dragging from a tab's close button never starts a drag", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await startWork(page);
  await openTab(page, "Masters");
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const close = strip.getByRole("button", {
    name: "Close Masters tab",
    exact: true,
  });
  const bounds = await close.boundingBox();
  if (!bounds) throw new Error("The close button is outside the viewport.");
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 80, y, { steps: 8 });
  await expect(strip.locator('[data-dragging="true"]')).toHaveCount(0);
  await expect(strip.locator("[data-shift]")).toHaveCount(0);
  await page.mouse.up();
  await expect(strip.getByRole("tab")).toHaveText(["Raw material", "Masters"]);
});

test("a neighbour sliding back out of the lifted tab's slot paints above its fill", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await startWork(page);
  await openTab(page, "Masters");
  await openTab(page, "Home");
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const home = strip.getByRole("tab", { name: "Home", exact: true });
  await expect(home).toHaveAttribute("aria-selected", "true");
  const mastersTab = strip.locator(".work-tab").filter({
    has: page.getByRole("tab", { name: "Masters", exact: true }),
  });
  const rest = await mastersTab.boundingBox();
  if (!rest) throw new Error("The work tabs are outside the viewport.");
  const start = await beginPointerDrag(page, home);
  await page.mouse.move(start.x - rest.width, start.y, { steps: 8 });
  await expect(mastersTab).toHaveAttribute("data-shift", "right");
  await expect
    .poll(async () => (await mastersTab.boundingBox())?.x ?? 0)
    .toBeGreaterThan(rest.x + rest.width);
  // Slow the neighbour's return so it is caught over the origin slot.
  await mastersTab.evaluate((element) =>
    element.style.setProperty("--tab-slide-duration", "30s"),
  );
  // Home stays a quarter tab left, so the right edge of its slot shows only
  // the returning neighbour or the slot's soft fill.
  await page.mouse.move(start.x - rest.width / 4, start.y, { steps: 4 });
  await expect(mastersTab).not.toHaveAttribute("data-shift", /.*/);
  const paint = await mastersTab.evaluate((element) => {
    const origin = document.querySelector('[data-drag-origin="true"]');
    if (!origin) throw new Error("Missing drag origin");
    const lifted = document.querySelector('[data-dragging="true"]');
    if (!lifted) throw new Error("Missing lifted tab");
    const box = element.getBoundingClientRect();
    const slot = origin.getBoundingClientRect();
    // Just inside the returning tab, clear of the lifted tab.
    const x = box.right - 4;
    const probe = document.elementFromPoint(x, box.top + box.height / 2);
    return {
      overlapsOrigin:
        x > lifted.getBoundingClientRect().right && x < slot.right,
      topmost: element.contains(probe),
    };
  });
  expect(paint).toEqual({ overlapsOrigin: true, topmost: true });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(strip.getByRole("tab")).toHaveText([
    "Raw material",
    "Masters",
    "Home",
  ]);
});

test("a tab dragged again while it settles measures its resting slot", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await startWork(page);
  await openTab(page, "Masters");
  await openTab(page, "Home");
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const tabs = strip.getByRole("tab");
  const masters = page.getByRole("tab", { name: "Masters", exact: true });
  const mastersTab = strip.locator(".work-tab").filter({ has: masters });
  const homeTab = strip.locator(".work-tab").filter({
    has: page.getByRole("tab", { name: "Home", exact: true }),
  });
  const initial = await mastersTab.boundingBox();
  const home = await homeTab.boundingBox();
  if (!initial || !home)
    throw new Error("The work tabs are outside the viewport.");
  // Hold the drop glide long enough to grab the tab again mid-way.
  await strip.evaluate((element) =>
    element.style.setProperty("--duration-tab-reorder", "4s"),
  );
  const first = await beginPointerDrag(page, masters);
  await page.mouse.move(first.x + home.x - initial.x - 60, first.y, {
    steps: 8,
  });
  await page.mouse.up();
  await expect(tabs).toHaveText(["Raw material", "Home", "Masters"]);
  await expect(strip.locator("[data-tab-settling]")).toHaveCount(1);

  const again = await beginPointerDrag(page, masters);
  await page.mouse.move(again.x - 40, again.y, { steps: 6 });
  const lifted = strip.locator('.work-tab[data-dragging="true"]');
  await expect(lifted.getByRole("tab")).toHaveText("Masters");
  await expect(strip.locator("[data-tab-settling]")).toHaveCount(0);
  // The lift follows the pointer from the resting slot, not the glide.
  const restingCenter = home.x + home.width / 2;
  await expect
    .poll(async () => {
      const bounds = await lifted.boundingBox();
      return bounds && Math.round(bounds.x + bounds.width / 2 - restingCenter);
    })
    .toBe(-40);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(tabs).toHaveText(["Raw material", "Home", "Masters"]);
});

test.describe("work tab strip motion", () => {
  test.use({ reducedMotion: "no-preference" });

  test("opening a second tab grows it from zero without jumping the + button", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Wide work tabs only");
    await startWork(page);
    const strip = page.getByRole("tablist", { name: "Open work pages" });
    const add = page.getByRole("button", { name: "New work tab", exact: true });
    const resting = await strip
      .locator(".work-tab-slot")
      .first()
      .evaluate((element) => element.getBoundingClientRect().width);
    const firstBefore = await strip
      .locator(".work-tab")
      .first()
      .evaluate((element) => element.getBoundingClientRect().x);
    const addBefore = await add.boundingBox();
    if (!addBefore) throw new Error("The + button is outside the viewport.");
    // Hold the opening motion open so its first frames can be sampled.
    await strip.evaluate((element) => {
      element.style.setProperty("--duration-morph-open", "8s");
      element.style.setProperty("--ease-morph", "linear");
    });
    await openTab(page, "Masters");
    const entering = strip.locator('.work-tab-slot[data-entering="true"]');
    await expect(entering).toHaveCount(1);
    const opening = await entering.evaluate((element) => {
      const pill = element.firstElementChild;
      const add = document.querySelector<HTMLButtonElement>(".work-tab-add");
      if (!pill || !add) throw new Error("Missing opening geometry.");
      const style = getComputedStyle(element);
      return {
        width: element.getBoundingClientRect().width,
        clipPath: style.clipPath,
        overflow: style.overflow,
        pillOpacity: Number(getComputedStyle(pill).opacity),
        addX: add.getBoundingClientRect().x,
      };
    });
    // The slot grows out of zero without clipping or scaling itself.
    expect(opening.width).toBeGreaterThan(0);
    expect(opening.width).toBeLessThan(resting);
    expect(opening.clipPath).toBe("none");
    expect(opening.overflow).toBe("visible");
    // The pill fades in above the growing slot.
    expect(opening.pillOpacity).toBeGreaterThan(0);
    expect(opening.pillOpacity).toBeLessThan(1);
    // The + follows the slot's own growth: no gap pops in ahead of it.
    const growth = opening.addX - addBefore.x;
    expect(growth).toBeGreaterThan(0);
    expect(growth).toBeLessThanOrEqual(opening.width + 4);
    // The tab before it never moves.
    const firstDuring = await strip
      .locator(".work-tab")
      .first()
      .evaluate((element) => element.getBoundingClientRect().x);
    expect(Math.abs(firstDuring - firstBefore)).toBeLessThanOrEqual(1);
    // The opening completes cleanly: the attribute clears and the slot
    // settles back on the resting width.
    await finishAnimations(entering);
    const opened = strip.locator(".work-tab-slot").nth(1);
    await expect(opened).not.toHaveAttribute("data-entering");
    await expect
      .poll(async () =>
        opened.evaluate((element) =>
          Math.round(element.getBoundingClientRect().width),
        ),
      )
      .toBe(Math.round(resting));
    const addAfter = await add.boundingBox();
    const last = await strip.locator(".work-tab").last().boundingBox();
    if (!addAfter || !last) throw new Error("Missing strip geometry.");
    expect(addAfter.x - (last.x + last.width)).toBeCloseTo(8, 0);
  });

  test("closing the lone tab swaps its page in place without flicker", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Wide work tabs only");
    await startWork(page);
    // A lone tab whose page is not the fallback, so the swap is visible.
    await page.getByRole("link", { name: "Masters", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Masters", exact: true }),
    ).toBeVisible();
    const strip = page.getByRole("tablist", { name: "Open work pages" });
    const closedId = await strip.getByRole("tab").getAttribute("id");
    await expectLoneCloseWithoutFlicker(page, "Close Masters tab", closedId);
  });

  test("closing a lone Home tab reopens Home in place without flicker", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Wide work tabs only");
    await page.goto("/");
    const strip = page.getByRole("tablist", { name: "Open work pages" });
    const home = strip.getByRole("tab", { name: "Home", exact: true });
    await expect(home).toHaveAttribute("aria-selected", "true");
    const closedId = await home.getAttribute("id");
    await expectLoneCloseWithoutFlicker(page, "Close Home tab", closedId);
  });

  test("a tab and its close carry the shell's one styled label", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Wide work tabs only");
    await page.goto("/");
    const strip = page.getByRole("tablist", { name: "Open work pages" });
    const tab = strip.getByRole("tab", { name: "Home", exact: true });
    // The label a tab states on hover is the styled chip, and the tab keeps no
    // native `title` beside it.
    await expect(tab).not.toHaveAttribute("title");
    await tab.hover();
    await expect(page.locator(".ui-tooltip")).toHaveText("Home");
    await page.mouse.move(0, 0);
    await expect(page.locator(".ui-tooltip")).toHaveCount(0);

    const close = strip.getByRole("button", {
      name: "Close Home tab",
      exact: true,
    });
    await expect(close).not.toHaveAttribute("title");
    await close.hover();
    await expect(page.locator(".ui-tooltip")).toHaveText("Close Home tab");
    await page.mouse.move(0, 0);
    await expect(page.locator(".ui-tooltip")).toHaveCount(0);
  });

  test("closing one of several tabs fades its ghost out and leaves no gap", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Wide work tabs only");
    await startWork(page);
    await openTab(page, "Masters");
    const strip = page.getByRole("tablist", { name: "Open work pages" });
    // Wait for the opening motion to end so the measured widths are the
    // resting ones.
    await expect(strip.locator("[data-entering]")).toHaveCount(0);
    const add = page.getByRole("button", { name: "New work tab", exact: true });
    // Hold the closing motion open so its middle can be sampled.
    await strip.evaluate((element) => {
      element.style.setProperty("--duration-tab-reorder", "2s");
      element.style.setProperty("--ease-out", "linear");
    });
    const live = await strip
      .locator(".work-tab")
      .nth(1)
      .evaluate((element) => {
        const select = element.querySelector(".work-tab-select");
        if (!select) throw new Error("Missing live tab structure.");
        const pill = element.getBoundingClientRect();
        return {
          pillWidth: pill.width,
          chrome: pill.width - select.getBoundingClientRect().width,
        };
      });
    const addBefore = await add.boundingBox();
    const rawBefore = await strip
      .locator(".work-tab")
      .first()
      .evaluate((element) => {
        const box = element.getBoundingClientRect();
        return { x: box.x, width: box.width };
      });
    if (!addBefore) throw new Error("The + button is outside the viewport.");
    await strip
      .getByRole("button", { name: "Close Masters tab", exact: true })
      .click();
    const ghost = strip.locator(".work-tab-slot-closing");
    await expect(ghost).toHaveCount(1);
    // The last tab's ghost folds the gap on its left, never a missing right
    // one.
    await expect(ghost).toHaveAttribute("data-closing-edge", "end");
    const measureGhost = () =>
      ghost.evaluate((element) => {
        const pill = element.firstElementChild;
        const select = element.querySelector(".work-tab-select");
        const close = element.querySelector(".work-tab-close");
        const add = document.querySelector<HTMLButtonElement>(".work-tab-add");
        if (!pill || !select || !close || !add)
          throw new Error("Missing ghost structure.");
        const pillBox = pill.getBoundingClientRect();
        const style = getComputedStyle(element);
        const pillStyle = getComputedStyle(pill);
        return {
          slotWidth: element.getBoundingClientRect().width,
          slotOverflow: style.overflow,
          slotClip: style.clipPath,
          pillOverflow: pillStyle.overflow,
          pillRadius: pillStyle.borderTopLeftRadius,
          pillOpacity: Number(pillStyle.opacity),
          chrome: pillBox.width - select.getBoundingClientRect().width,
          closeWidth: close.getBoundingClientRect().width,
          addX: add.getBoundingClientRect().x,
        };
      });
    // A loaded machine can still paint the full-width start frame when the
    // sample is taken, so wait for the collapse to be under way before
    // measuring its middle. The run is held open for two seconds and linear,
    // so this lands well before the slot retires.
    await expect
      .poll(async () => (await measureGhost()).slotWidth, { timeout: 4000 })
      .toBeLessThan(live.pillWidth);
    const closing = await measureGhost();
    // The slot never takes a square clip; the pill keeps its capsule.
    expect(closing.slotOverflow).toBe("visible");
    expect(closing.slotClip).toBe("none");
    expect(closing.pillOverflow).toBe("hidden");
    expect(Number.parseFloat(closing.pillRadius)).toBeGreaterThan(0);
    // The ghost keeps the close button, so its label never shifts wider.
    expect(closing.closeWidth).toBeGreaterThan(0);
    expect(closing.chrome).toBeGreaterThanOrEqual(live.chrome * 0.9);
    expect(closing.chrome).toBeLessThanOrEqual(live.chrome * 1.05);
    // Mid-collapse: the slot shrinks while the pill fades out ahead of it.
    expect(closing.slotWidth).toBeGreaterThan(1);
    expect(closing.slotWidth).toBeLessThan(live.pillWidth);
    expect(closing.pillOpacity).toBeLessThan(1);
    expect(closing.pillOpacity).toBeGreaterThanOrEqual(0);
    // The + glides left with the collapse, part-way and without a jump.
    expect(closing.addX).toBeLessThan(addBefore.x);
    expect(closing.addX).toBeGreaterThan(rawBefore.x + rawBefore.width + 8);
    // The ghost retires through its own animation end, not a later timer.
    await finishAnimations(ghost);
    await expect(ghost).toHaveCount(0, { timeout: 1000 });
    await expect(strip.locator(".work-tab-slot-closing")).toHaveCount(0);
    await expect(strip.getByRole("tab")).toHaveCount(1);
    const addAfter = await add.boundingBox();
    const rawAfter = await strip
      .locator(".work-tab")
      .first()
      .evaluate((element) => {
        const box = element.getBoundingClientRect();
        return { x: box.x, width: box.width };
      });
    if (!addAfter) throw new Error("Missing strip geometry.");
    // The strip rests exactly where the collapse ended: no snap at removal,
    // and the tab before the ghost never moved.
    expect(
      Math.abs(addAfter.x - (rawAfter.x + rawAfter.width + 8)),
    ).toBeLessThanOrEqual(1);
    expect(Math.abs(rawAfter.x - rawBefore.x)).toBeLessThanOrEqual(1);
  });
});

// ── Desktop WhatsApp tab (spec.md "Desktop: WhatsApp sharing") ───────────────

type WhatsAppTabBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type WhatsAppPaneState = "loading" | "signed-out" | "ready" | "failed";

type WhatsAppFocusTarget = "toolbar" | "tab" | "notifications";

type WhatsAppState = {
  accounts: { id: string; label: string }[];
  activeAccountId: string;
  maxAccounts: number;
  paneState: WhatsAppPaneState | null;
  load: WhatsAppPaneState | null;
  busy: "attaching" | "clearing" | null;
  waiting: { accountId: string; count: number } | null;
  attachCard: boolean;
};

/** Null bounds keep the tab and its waiting files; null closes the tab. */
type WhatsAppPresentation = {
  id: string;
  revision: number;
  bounds: WhatsAppTabBounds | null;
  radius: number;
} | null;

type WhatsAppCall =
  | { method: "shareOnWhatsApp"; titles: string[] }
  | { method: "setWhatsAppTab"; presentation: WhatsAppPresentation }
  | { method: "focusWhatsAppTab"; id: string; target: "whatsapp" | "card" }
  | { method: "resetWhatsAppWorkspace" }
  | { method: "reloadWhatsApp"; tabId: string }
  | { method: "selectWhatsAppAccount"; tabId: string; accountId: string }
  | { method: "addWhatsAppAccount"; tabId: string }
  | {
      method: "renameWhatsAppAccount";
      tabId: string;
      accountId: string;
      label: string;
    }
  | { method: "removeWhatsAppAccount"; tabId: string; accountId: string }
  | { method: "forgetWhatsAppAccount"; tabId: string; accountId: string };

/**
 * Stands in for electron/preload.ts. `window.desktop` alone is what
 * platform.ts reads for host detection, so the shell behaves as Desktop while
 * every WhatsApp bridge call is recorded for the test to inspect.
 *
 * `queued` is what the host reports for a share: one waiting document, or zero
 * when a newer request or a workspace reset cancelled it.
 */
async function useDesktopBridge(
  page: Page,
  options: {
    queued?: number;
    initialState?: Partial<WhatsAppState>;
    focusEntered?: boolean;
  } = {},
) {
  await page.addInitScript(
    ({
      queued,
      initialState,
      focusEntered,
    }: {
      queued: number;
      initialState?: Partial<WhatsAppState>;
      focusEntered: boolean;
    }) => {
      const calls: unknown[] = [];
      const focusReturns: ((target: WhatsAppFocusTarget) => void)[] = [];
      const stateListeners: ((state: WhatsAppState) => void)[] = [];
      const commandListeners: ((
        command: "search" | "settings" | "sidebar",
      ) => void)[] = [];
      const initialPane =
        initialState?.paneState !== undefined
          ? initialState.paneState
          : initialState?.load !== undefined
            ? initialState.load
            : "ready";
      let currentState: WhatsAppState = {
        accounts: [{ id: "default", label: "Account 1" }],
        activeAccountId: "default",
        maxAccounts: 4,
        paneState: initialPane,
        load: initialPane,
        busy: null,
        waiting: null,
        attachCard: false,
        ...initialState,
      };
      let nextFocusEntered = focusEntered;
      const emitState = (next: WhatsAppState) => {
        currentState = next;
        for (const listener of [...stateListeners]) listener(next);
      };
      Object.defineProperty(window, "__kcWhatsAppCalls", {
        value: calls,
        configurable: true,
      });
      Object.defineProperty(window, "__kcWhatsAppFocusReturns", {
        value: focusReturns,
        configurable: true,
      });
      Object.defineProperty(window, "__kcWhatsAppSetState", {
        value: emitState,
        configurable: true,
      });
      Object.defineProperty(window, "__kcWhatsAppSetFocusEntered", {
        value: (entered: boolean) => {
          nextFocusEntered = entered;
        },
        configurable: true,
      });
      window.desktop = {
        // The desktop shell routes API calls through IPC; shim it onto the demo
        // server so the sample data matches every other UI test.
        api: async (
          path: string,
          init: {
            method?: string;
            headers?: Record<string, string>;
            body?: string;
          },
        ) => {
          const response = await fetch(`/api${path}`, {
            method: init.method ?? "GET",
            headers: init.headers,
            body: init.body,
            credentials: "include",
          });
          const text = await response.text();
          let body: unknown = null;
          try {
            body = JSON.parse(text);
          } catch {
            body = null;
          }
          return { status: response.status, body, headers: {} };
        },
        setToken: async () => undefined,
        setThemeBackground: async () => undefined,
        checkForUpdate: async () => ({ kind: "not-available" }),
        onUpdateStatus: () => () => undefined,
        shareOnWhatsApp: async (request: {
          documents: { title: string }[];
        }) => {
          calls.push({
            method: "shareOnWhatsApp",
            titles: request.documents.map((document) => document.title),
          });
          return { queued };
        },
        setWhatsAppTab: async (presentation: unknown) => {
          calls.push({ method: "setWhatsAppTab", presentation });
        },
        focusWhatsAppTab: async (
          id: string,
          target: "whatsapp" | "card" = "whatsapp",
        ) => {
          calls.push({ method: "focusWhatsAppTab", id, target });
          return nextFocusEntered;
        },
        resetWhatsAppWorkspace: async () => {
          calls.push({ method: "resetWhatsAppWorkspace" });
        },
        // The host fires this when focus leaves the embedded WhatsApp views.
        onWhatsAppFocusReturn: (
          callback: (target: WhatsAppFocusTarget) => void,
        ) => {
          focusReturns.push(callback);
          return () => {
            const index = focusReturns.indexOf(callback);
            if (index >= 0) focusReturns.splice(index, 1);
          };
        },
        getWhatsAppState: async () => currentState,
        onWhatsAppState: (callback: (state: WhatsAppState) => void) => {
          stateListeners.push(callback);
          return () => {
            const index = stateListeners.indexOf(callback);
            if (index >= 0) stateListeners.splice(index, 1);
          };
        },
        onWhatsAppCommand: (
          callback: (command: "search" | "settings" | "sidebar") => void,
        ) => {
          commandListeners.push(callback);
          return () => {
            const index = commandListeners.indexOf(callback);
            if (index >= 0) commandListeners.splice(index, 1);
          };
        },
        reloadWhatsApp: async (tabId: string) => {
          calls.push({ method: "reloadWhatsApp", tabId });
          return { ok: true };
        },
        selectWhatsAppAccount: async (tabId: string, accountId: string) => {
          calls.push({ method: "selectWhatsAppAccount", tabId, accountId });
          emitState({
            ...currentState,
            activeAccountId: accountId,
          });
          return { ok: true };
        },
        addWhatsAppAccount: async (tabId: string) => {
          calls.push({ method: "addWhatsAppAccount", tabId });
          return { ok: true };
        },
        renameWhatsAppAccount: async (
          tabId: string,
          accountId: string,
          label: string,
        ) => {
          calls.push({
            method: "renameWhatsAppAccount",
            tabId,
            accountId,
            label,
          });
          emitState({
            ...currentState,
            accounts: currentState.accounts.map((account) =>
              account.id === accountId ? { ...account, label } : account,
            ),
          });
          return { ok: true };
        },
        removeWhatsAppAccount: async (tabId: string, accountId: string) => {
          calls.push({ method: "removeWhatsAppAccount", tabId, accountId });
          return { ok: true };
        },
        forgetWhatsAppAccount: async (tabId: string, accountId: string) => {
          calls.push({ method: "forgetWhatsAppAccount", tabId, accountId });
          return { ok: true };
        },
      } as unknown as typeof window.desktop;
    },
    {
      queued: options.queued ?? 1,
      initialState: options.initialState,
      focusEntered: options.focusEntered ?? true,
    },
  );
}

async function whatsAppCalls(page: Page): Promise<WhatsAppCall[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __kcWhatsAppCalls: WhatsAppCall[] })
        .__kcWhatsAppCalls,
  );
}

/** The presentations the renderer sent, oldest first. */
async function presented(page: Page) {
  const calls = await whatsAppCalls(page);
  return calls.flatMap((call) =>
    call.method === "setWhatsAppTab" ? [call.presentation] : [],
  );
}

async function lastPresentation(page: Page) {
  const sent = await presented(page);
  return sent[sent.length - 1];
}

async function focusRequests(page: Page) {
  const calls = await whatsAppCalls(page);
  return calls.flatMap((call) =>
    call.method === "focusWhatsAppTab"
      ? [{ id: call.id, target: call.target }]
      : [],
  );
}

async function shareCalls(page: Page) {
  const calls = await whatsAppCalls(page);
  return calls.flatMap((call) =>
    call.method === "shareOnWhatsApp" ? [call.titles] : [],
  );
}

/** How often the shell discarded the WhatsApp workspace it was leaving. */
async function resetCalls(page: Page) {
  const calls = await whatsAppCalls(page);
  return calls.filter((call) => call.method === "resetWhatsAppWorkspace")
    .length;
}

/** Fires the host's focus hand-back and reports how many listeners answered. */
async function triggerFocusReturn(
  page: Page,
  target: WhatsAppFocusTarget = "tab",
): Promise<number> {
  return page.evaluate((nextTarget) => {
    const listeners = (
      window as unknown as {
        __kcWhatsAppFocusReturns: ((target: WhatsAppFocusTarget) => void)[];
      }
    ).__kcWhatsAppFocusReturns;
    for (const listener of listeners) listener(nextTarget);
    return listeners.length;
  }, target);
}

async function pushWhatsAppState(page: Page, state: WhatsAppState) {
  await page.evaluate((next) => {
    (
      window as unknown as {
        __kcWhatsAppSetState: (state: WhatsAppState) => void;
      }
    ).__kcWhatsAppSetState(next);
  }, state);
}

/** The store id behind a tab element's DOM id. */
function stripTabId(id: string | null) {
  if (!id) throw new Error("The work tab has no id.");
  return decodeURIComponent(id.replace(/^work-tab-/, ""));
}

/**
 * Client-side navigation, the way an in-app link lands on a route. The desktop
 * shell serves index.html for every address, so a direct load would test the
 * host's file lookup instead of the app's router.
 */
async function navigateInApp(page: Page, path: string) {
  await page.evaluate((target) => {
    window.history.pushState(null, "", target);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
}

/** Issues a real job-work send from the send register and shows its details. */
async function issueSend(page: Page) {
  await page.getByRole("button", { name: "Send yarn", exact: true }).click();
  const form = page.locator('[data-work-page="job-send"]');
  await expect(form).toBeVisible();
  await choose(page, "Worker", "Surat Dye Works");
  await choose(page, "Yarn source", /KS-1048/);
  await form.getByLabel("Gross weight", { exact: true }).fill("100");
  await form.getByRole("button", { name: "Packaging tare and bags" }).click();
  await form.getByLabel("Enter tare manually").check();
  await form.getByLabel("Tare weight", { exact: true }).fill("0");
  await form
    .getByRole("button", { name: "Review send-out", exact: true })
    .click();
  await form.getByRole("button", { name: "Issue challan and send" }).click();
  const details = page.locator('[data-work-page="job-send-details"]');
  await expect(details).toBeVisible();
  return details;
}

async function openSendDetails(page: Page) {
  await page.goto("/send-to-job-worker");
  return issueSend(page);
}

/**
 * Waits for the host to hold this tab either in view with measured bounds or
 * out of view with null bounds. A null presentation is the tab closing.
 */
async function expectPresentation(
  page: Page,
  expected: { id: string; bounds: "visible" | "hidden" },
) {
  await expect
    .poll(async () => {
      const presentation = await lastPresentation(page);
      if (presentation === undefined) return "none";
      if (presentation === null) return "closed";
      if (presentation.id !== expected.id) return `other:${presentation.id}`;
      return presentation.bounds === null ? "hidden" : "visible";
    })
    .toBe(expected.bounds);
}

async function pressShare(page: Page, details: ReturnType<Page["locator"]>) {
  await details
    .getByRole("button", { name: "Share on WhatsApp", exact: true })
    .click();
  await expect(page).toHaveURL(/\/whatsapp-tab$/);
}

test("web: Share on WhatsApp stays hidden and /whatsapp-tab is not a page", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  const details = await openSendDetails(page);
  await expect(
    details.getByRole("button", { name: "Print challan", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Share on WhatsApp" }),
  ).toHaveCount(0);
  await navigateInApp(page, "/whatsapp-tab");
  await expect(
    page.getByRole("heading", { name: "Page not found", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "WhatsApp" })).toHaveCount(0);
  await expect(page.getByRole("tablist")).toHaveCount(0);
});

test("desktop: Share on WhatsApp opens the one WhatsApp tab beside the challan tab", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await useDesktopBridge(page);
  await page.goto("/send-to-job-worker");
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  // The picker never offers WhatsApp, before or after a share.
  const add = page.getByRole("button", { name: "New work tab", exact: true });
  const menu = page.getByRole("menu", { name: "New work tab pages" });
  await add.click();
  await expect(menu).toBeVisible();
  await expect(
    menu.getByRole("menuitem", { name: "WhatsApp", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  const details = await issueSend(page);
  const challanTab = strip.getByRole("tab", {
    name: "Job work",
    exact: true,
  });
  const challanTabId = await challanTab.getAttribute("id");

  await pressShare(page, details);

  await expect(strip.getByRole("tab")).toHaveCount(2);
  const whatsAppTab = strip.getByRole("tab", {
    name: "WhatsApp",
    exact: true,
  });
  await expect(whatsAppTab).toHaveAttribute("aria-selected", "true");
  const whatsAppId = stripTabId(await whatsAppTab.getAttribute("id"));
  // The originating tab is untouched and keeps its own page.
  await expect(challanTab).toHaveAttribute("id", challanTabId ?? "");
  await expect(page.getByRole("tabpanel", { name: "Job work" })).toBeHidden();
  expect(await shareCalls(page)).toHaveLength(1);
  expect((await shareCalls(page))[0]?.[0]).toMatch(/^Challan JW/);

  // The React toolbar renders the Account pill and Reload button.
  const pane = page.getByRole("tabpanel", { name: "WhatsApp", exact: true });
  const toolbar = pane.getByRole("toolbar", { name: "WhatsApp", exact: true });
  await expect(toolbar).toBeVisible();
  await expect(
    toolbar.getByRole("button", {
      name: "WhatsApp account: Account 1, Signed in. Change account",
      exact: true,
    }),
  ).toBeEnabled();
  await expect(
    toolbar.getByRole("button", { name: "Reload WhatsApp", exact: true }),
  ).toBeEnabled();

  // The host received measured canvas bounds and inner corner radius.
  await expectPresentation(page, { id: whatsAppId, bounds: "visible" });
  const presentation = await lastPresentation(page);
  const bounds = presentation?.bounds ?? null;
  const canvasBox = await pane.locator(".whatsapp-canvas").boundingBox();
  const expectedRadius = await pane
    .locator(".whatsapp-canvas-frame")
    .evaluate((element) => {
      const style = getComputedStyle(element);
      return Math.max(
        0,
        (Number.parseFloat(style.borderTopLeftRadius) || 0) -
          (Number.parseFloat(style.borderTopWidth) || 0),
      );
    });
  if (!presentation || !bounds || !canvasBox)
    throw new Error("The WhatsApp canvas was not measured.");
  expect(presentation.revision).toBeGreaterThan(0);
  expect(expectedRadius).toBeGreaterThan(0);
  expect(presentation.radius).toBeCloseTo(expectedRadius, 2);
  expect(bounds.width).toBeGreaterThan(0);
  expect(bounds.height).toBeGreaterThan(0);
  expect(Math.abs(bounds.x - canvasBox.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(bounds.y - canvasBox.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(bounds.width - canvasBox.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(bounds.height - canvasBox.height)).toBeLessThanOrEqual(1);

  // The open tab still never joins the picker.
  await add.click();
  await expect(menu).toBeVisible();
  await expect(
    menu.getByRole("menuitem", { name: "WhatsApp", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
});

test("desktop: Share on WhatsApp bypasses the + width limit and reuses one tab", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await useDesktopBridge(page);
  await page.setViewportSize({ width: 768, height: 700 });
  await page.goto("/send-to-job-worker");
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const add = page.getByRole("button", { name: /^New work tab/ });
  // Fill the strip until the picker reports the window-width limit.
  for (const name of [
    "Home",
    "Masters",
    "Orders",
    "Color recipes",
    "Packing",
  ]) {
    if (await add.isDisabled()) break;
    await openTab(page, name);
  }
  await expect(add).toBeDisabled();
  const before = await strip.getByRole("tab").count();

  const challanTab = strip.getByRole("tab", {
    name: "Job work",
    exact: true,
  });
  await challanTab.click();
  const details = await issueSend(page);
  await pressShare(page, details);

  // One extra tab, past the limit, and the page itself never widens.
  await expect(strip.getByRole("tab")).toHaveCount(before + 1);
  const whatsAppTab = strip.getByRole("tab", {
    name: "WhatsApp",
    exact: true,
  });
  await expect(whatsAppTab).toHaveAttribute("aria-selected", "true");
  const whatsAppId = stripTabId(await whatsAppTab.getAttribute("id"));
  const widened = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(widened).toBeLessThanOrEqual(0);
  await expectPresentation(page, { id: whatsAppId, bounds: "visible" });

  // A second share selects the same tab instead of adding another.
  await challanTab.click();
  await expect(details).toBeVisible();
  await pressShare(page, details);
  await expect(strip.getByRole("tab")).toHaveCount(before + 1);
  const reused = strip.getByRole("tab", { name: "WhatsApp", exact: true });
  await expect(reused).toHaveAttribute(
    "id",
    (await whatsAppTab.getAttribute("id")) ?? "",
  );
  await expect(reused).toHaveAttribute("aria-selected", "true");
  await expectPresentation(page, { id: whatsAppId, bounds: "visible" });
  expect(await shareCalls(page)).toHaveLength(2);
});

test("desktop: switching, toolbar, overlays, F6 and closing drive the WhatsApp host", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await useDesktopBridge(page);
  const details = await openSendDetails(page);
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  await pressShare(page, details);
  const whatsAppTab = strip.getByRole("tab", {
    name: "WhatsApp",
    exact: true,
  });
  await expect(whatsAppTab).toHaveAttribute("aria-selected", "true");
  const whatsAppId = stripTabId(await whatsAppTab.getAttribute("id"));
  await expectPresentation(page, { id: whatsAppId, bounds: "visible" });

  const pane = page.getByRole("tabpanel", { name: "WhatsApp", exact: true });
  const toolbar = pane.getByRole("toolbar", { name: "WhatsApp", exact: true });
  const accountPill = toolbar.getByRole("button", {
    name: /^WhatsApp account: Account 1, Signed in/,
  });
  const reloadBtn = toolbar.getByRole("button", {
    name: "Reload WhatsApp",
    exact: true,
  });
  await expect(accountPill).toBeVisible();
  await expect(reloadBtn).toBeVisible();

  // Leaving the tab hides the native views but never closes them.
  const challanTab = strip.getByRole("tab", {
    name: "Job work",
    exact: true,
  });
  await challanTab.click();
  await expect(details).toBeVisible();
  await expectPresentation(page, { id: whatsAppId, bounds: "hidden" });
  expect((await presented(page)).includes(null)).toBe(false);

  // A read-only details page does not gate tab work, so the strip returns to
  // the open WhatsApp tab without another share.
  await whatsAppTab.click();
  await expect(whatsAppTab).toHaveAttribute("aria-selected", "true");
  await expectPresentation(page, { id: whatsAppId, bounds: "visible" });
  expect((await presented(page)).includes(null)).toBe(false);

  // Reload and multi-account state drive the toolbar and hide WhatsApp while
  // the account menu is open.
  await reloadBtn.click();
  await expect
    .poll(
      async () =>
        (await whatsAppCalls(page)).filter(
          (call) =>
            call.method === "reloadWhatsApp" && call.tabId === whatsAppId,
        ).length,
    )
    .toBe(1);

  await pushWhatsAppState(page, {
    accounts: [
      { id: "default", label: "Office Phone" },
      { id: "dispatch", label: "Dispatch Phone" },
    ],
    activeAccountId: "default",
    maxAccounts: 4,
    paneState: "ready",
    load: "ready",
    busy: null,
    waiting: { accountId: "dispatch", count: 2 },
    attachCard: false,
  });
  await expect(
    toolbar.getByRole("button", {
      name: "WhatsApp account: Office Phone, Signed in. Change account",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    toolbar.getByText("2 challans waiting on Dispatch Phone"),
  ).toBeVisible();

  await toolbar
    .getByRole("button", {
      name: "WhatsApp account: Office Phone, Signed in. Change account",
      exact: true,
    })
    .click();
  const accountMenu = page.getByRole("menu", {
    name: "WhatsApp accounts",
    exact: true,
  });
  await expect(accountMenu).toBeVisible();
  await expectPresentation(page, { id: whatsAppId, bounds: "hidden" });
  await expect(pane.locator(".whatsapp-canvas-frame")).toHaveAttribute(
    "data-covered",
    "true",
  );
  await accountMenu
    .getByRole("menuitemradio", { name: /Dispatch Phone/ })
    .click();
  await expect(accountMenu).toBeHidden();
  await expectPresentation(page, { id: whatsAppId, bounds: "visible" });
  await expect(
    toolbar.getByRole("button", {
      name: "WhatsApp account: Dispatch Phone, Signed in. Change account",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    toolbar.getByText("2 challans waiting on Dispatch Phone"),
  ).toHaveCount(0);

  // Host paneState changes reflect on the canvas (loading / failed + Try again).
  await pushWhatsAppState(page, {
    accounts: [
      { id: "default", label: "Office Phone" },
      { id: "dispatch", label: "Dispatch Phone" },
    ],
    activeAccountId: "dispatch",
    maxAccounts: 4,
    paneState: "failed",
    load: "failed",
    busy: null,
    waiting: null,
    attachCard: false,
  });
  await expect(
    pane.getByText("WhatsApp did not load", { exact: true }),
  ).toBeVisible();
  await pane.getByRole("button", { name: "Try again", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await whatsAppCalls(page)).filter(
          (call) =>
            call.method === "reloadWhatsApp" && call.tabId === whatsAppId,
        ).length,
    )
    .toBe(2);
  await pushWhatsAppState(page, {
    accounts: [
      { id: "default", label: "Office Phone" },
      { id: "dispatch", label: "Dispatch Phone" },
    ],
    activeAccountId: "dispatch",
    maxAccounts: 4,
    paneState: "ready",
    load: "ready",
    busy: null,
    waiting: null,
    attachCard: false,
  });

  // Menus, search and settings draw above the native views, so they hide them.
  const add = page.getByRole("button", { name: "New work tab", exact: true });
  const menu = page.getByRole("menu", { name: "New work tab pages" });
  await add.click();
  await expect(menu).toBeVisible();
  await expectPresentation(page, { id: whatsAppId, bounds: "hidden" });
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expectPresentation(page, { id: whatsAppId, bounds: "visible" });

  const launcher = page.getByRole("dialog", { name: "Search", exact: true });
  await page.keyboard.press("Control+k");
  await expect(launcher).toBeVisible();
  await expectPresentation(page, { id: whatsAppId, bounds: "hidden" });
  await page.keyboard.press("Escape");
  await expect(launcher).toBeHidden();
  await expectPresentation(page, { id: whatsAppId, bounds: "visible" });

  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await page.keyboard.press("Control+,");
  await expect(settings).toBeVisible();
  await expectPresentation(page, { id: whatsAppId, bounds: "hidden" });
  await settings.getByRole("button", { name: "Close settings" }).click();
  await expect(settings).toBeHidden();
  await expectPresentation(page, { id: whatsAppId, bounds: "visible" });
  expect((await presented(page)).includes(null)).toBe(false);

  // Unified F6 loop: selected tab -> React toolbar -> WhatsApp -> attach card
  // -> notifications -> selected tab, and Shift+F6 in reverse.
  const activePill = toolbar.getByRole("button", {
    name: /^WhatsApp account: Dispatch Phone, Signed in/,
  });
  const frontToastDismiss = page
    .getByRole("region", { name: "Notifications" })
    .getByRole("button", { name: "Dismiss notification" })
    .first();
  await whatsAppTab.focus();
  await page.keyboard.press("F6");
  await expect(activePill).toBeFocused();
  await page.keyboard.press("F6");
  await expect
    .poll(async () => (await focusRequests(page)).at(-1))
    .toEqual({ id: whatsAppId, target: "whatsapp" });

  // Host focus return routes to notifications, toolbar, or the selected tab.
  await add.focus();
  await expect(add).toBeFocused();
  expect(await triggerFocusReturn(page, "notifications")).toBeGreaterThan(0);
  await expect(frontToastDismiss).toBeFocused();
  await page.keyboard.press("F6");
  await expect(whatsAppTab).toBeFocused();

  await page.keyboard.press("Shift+F6");
  await expect(frontToastDismiss).toBeFocused();
  await page.keyboard.press("Shift+F6");
  await expect
    .poll(async () => (await focusRequests(page)).at(-1))
    .toEqual({ id: whatsAppId, target: "card" });

  await add.focus();
  expect(await triggerFocusReturn(page, "toolbar")).toBeGreaterThan(0);
  await expect(activePill).toBeFocused();
  await page.keyboard.press("Shift+F6");
  await expect(whatsAppTab).toBeFocused();

  await add.focus();
  expect(await triggerFocusReturn(page, "tab")).toBeGreaterThan(0);
  await expect(whatsAppTab).toBeFocused();

  // Presentations sent while active carry strictly increasing revisions.
  const nonNull = (await presented(page)).filter(
    (entry): entry is Exclude<WhatsAppPresentation, null> => entry !== null,
  );
  for (let i = 1; i < nonNull.length; i += 1) {
    expect(nonNull[i].revision).toBeGreaterThan(nonNull[i - 1].revision);
  }

  // Closing closes the host views and activates the neighbour.
  await page.getByRole("button", { name: "Close WhatsApp tab" }).click();
  await expect(whatsAppTab).toHaveCount(0);
  await expect(challanTab).toHaveAttribute("aria-selected", "true");
  await expect(details).toBeVisible();
  await expect
    .poll(async () => {
      const sent = await presented(page);
      return sent.length === 0 ? "none" : sent[sent.length - 1];
    })
    .toBeNull();
  // Switching tabs never sends null, so closing is the only one.
  expect(
    (await presented(page)).filter((entry) => entry === null),
  ).toHaveLength(1);
  // Nothing ended the workspace, so the host kept its waiting files.
  expect(await resetCalls(page)).toBe(0);
});

test("desktop: notifications dock in the WhatsApp toolbar and never move WhatsApp", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await useDesktopBridge(page);
  const details = await openSendDetails(page);
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  await pressShare(page, details);
  const whatsAppTab = strip.getByRole("tab", {
    name: "WhatsApp",
    exact: true,
  });
  const whatsAppId = stripTabId(await whatsAppTab.getAttribute("id"));
  await expectPresentation(page, { id: whatsAppId, bounds: "visible" });

  const pane = page.getByRole("tabpanel", { name: "WhatsApp", exact: true });
  const toolbar = pane.getByRole("toolbar", { name: "WhatsApp", exact: true });
  const reloadBtn = toolbar.getByRole("button", {
    name: "Reload WhatsApp",
    exact: true,
  });
  const region = page.locator(".toast-region");
  // Any notice already on screen is docked; clear it for a clean start.
  await page.evaluate(async () => {
    const url = "/src/main/ui/components/toast-store.ts";
    const module = (await import(url)) as {
      toast: { dismiss: () => void };
    };
    (window as unknown as { __toast: unknown }).__toast = module.toast;
    module.toast.dismiss();
  });
  await expect(region).toHaveCount(0);
  // The toolbar loads lazily; wait until the canvas sits below it so a late
  // layout change is not counted as a notice reaching the host.
  await expect(reloadBtn).toBeVisible();
  await expect
    .poll(async () => {
      const bar = await toolbar.boundingBox();
      const last = await lastPresentation(page);
      return Boolean(
        bar && last?.bounds && last.bounds.y >= bar.y + bar.height - 1,
      );
    })
    .toBe(true);
  const before = await lastPresentation(page);
  const sentBefore = (await presented(page)).length;
  const toolbarBefore = await toolbar.boundingBox();
  if (!before?.bounds || !toolbarBefore)
    throw new Error("The WhatsApp canvas was not measured.");

  // Several notices, long words and an action: one docked card in the row.
  await page.evaluate(() => {
    const toast = (
      window as unknown as {
        __toast: {
          info: (title: string, options: object) => void;
          success: (title: string, options: object) => void;
        };
      }
    ).__toast;
    const win = window as unknown as { __clicks: number };
    win.__clicks = 0;
    for (let index = 1; index <= 3; index += 1)
      toast.info(`Older notice ${index}`, { duration: 0 });
    toast.success("Challan ready in WhatsApp", {
      duration: 0,
      description:
        "Open a chat, then press Attach PDF. This description is long enough that it would wrap onto several lines in the usual stack.",
      action: {
        label: "Open",
        keepOpen: true,
        onClick: () => {
          win.__clicks += 1;
        },
      },
    });
  });
  await expect(region).toHaveAttribute("data-docked", "true");
  const front = page.locator(
    '.toast-slot[data-tier="front"]:not([data-closing="true"])',
  );
  await expect(front).toHaveCount(1);
  await expect(front).toContainText("Challan ready in WhatsApp");
  await expect(
    page.getByRole("button", { name: /^Show 3 more notifications/ }),
  ).toBeVisible();

  const card = await front.locator(".toast-card").boundingBox();
  const bar = await toolbar.boundingBox();
  const reloadBox = await reloadBtn.boundingBox();
  if (!card || !bar || !reloadBox) throw new Error("Nothing was measured.");
  // Inside the toolbar row, left of Reload, above the canvas.
  expect(card.y).toBeGreaterThanOrEqual(bar.y - 1);
  expect(card.y + card.height).toBeLessThanOrEqual(bar.y + bar.height + 1);
  expect(card.y + card.height).toBeLessThanOrEqual(before.bounds.y);
  expect(card.x + card.width).toBeLessThanOrEqual(reloadBox.x);
  expect(bar.height).toBeCloseTo(toolbarBefore.height, 0);

  // The action stays usable.
  await front.getByRole("button", { name: "Open", exact: true }).click();
  expect(
    await page.evaluate(
      () => (window as unknown as { __clicks: number }).__clicks,
    ),
  ).toBe(1);

  // Nothing about the notices reached the host.
  expect((await presented(page)).length).toBe(sentBefore);
  expect((await lastPresentation(page))?.bounds).toEqual(before.bounds);

  // Opening the folded notices reaches over the canvas, so WhatsApp hides
  // like it does for a menu, then returns at the same size.
  await page
    .getByRole("button", { name: /^Show 3 more notifications/ })
    .click();
  await expect(front).toHaveCount(4);
  await expectPresentation(page, { id: whatsAppId, bounds: "hidden" });
  await page.getByRole("button", { name: "Show less", exact: true }).click();
  await expect(front).toHaveCount(1);
  await expectPresentation(page, { id: whatsAppId, bounds: "visible" });
  expect((await lastPresentation(page))?.bounds).toEqual(before.bounds);

  // Clearing them changes nothing either.
  await page.evaluate(() =>
    (
      window as unknown as { __toast: { dismiss: () => void } }
    ).__toast.dismiss(),
  );
  await expect(region).toHaveCount(0);
  expect((await lastPresentation(page))?.bounds).toEqual(before.bounds);
  expect((await toolbar.boundingBox())?.height).toBeCloseTo(
    toolbarBefore.height,
    0,
  );

  // Other tabs keep the usual stack.
  await strip.getByRole("tab", { name: "Job work", exact: true }).click();
  await page.evaluate(() =>
    (
      window as unknown as { __toast: { info: (title: string) => void } }
    ).__toast.info("Back to normal"),
  );
  await expect(region).toBeVisible();
  await expect(region).not.toHaveAttribute("data-docked", /.*/);
});

/**
 * Only a visible confirmation, an unresolved save or an open entry form gates
 * tab work, so a read-only send details page lets staff swap between it and
 * the WhatsApp tab by pointer and by keyboard.
 */
test("desktop: a read-only send details page switches freely to the WhatsApp tab", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await useDesktopBridge(page);
  const details = await openSendDetails(page);
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  await pressShare(page, details);
  const whatsAppTab = strip.getByRole("tab", {
    name: "WhatsApp",
    exact: true,
  });
  const whatsAppId = stripTabId(await whatsAppTab.getAttribute("id"));
  await expectPresentation(page, { id: whatsAppId, bounds: "visible" });

  const challanTab = strip.getByRole("tab", {
    name: "Job work",
    exact: true,
  });

  // Pointer: the open tab is selectable while the read-only page is visible.
  await challanTab.click();
  await expect(details).toBeVisible();
  await expectPresentation(page, { id: whatsAppId, bounds: "hidden" });
  await whatsAppTab.click();
  await expect(whatsAppTab).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/\/whatsapp-tab$/);
  await expectPresentation(page, { id: whatsAppId, bounds: "visible" });

  // Keyboard: the same round trip from the strip's own arrow keys.
  await challanTab.click();
  await expect(details).toBeVisible();
  await challanTab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(whatsAppTab).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(whatsAppTab).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/\/whatsapp-tab$/);
  await expectPresentation(page, { id: whatsAppId, bounds: "visible" });
  // Selecting tabs never closes the host views.
  expect((await presented(page)).includes(null)).toBe(false);
});

test("desktop: a cancelled share leaves the page and adds no WhatsApp tab", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  // The host reports zero queued files when a newer share or a workspace reset
  // won, so the share has nothing to show.
  await useDesktopBridge(page, { queued: 0 });
  const details = await openSendDetails(page);
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const before = await strip.getByRole("tab").count();
  await details
    .getByRole("button", { name: "Share on WhatsApp", exact: true })
    .click();
  await expect.poll(async () => (await shareCalls(page)).length).toBe(1);
  // The page stays put: no tab, no navigation, no presentation to the host.
  await expect(page).toHaveURL(/\/job-work(\?|$)/);
  await expect(details).toBeVisible();
  await expect(strip.getByRole("tab")).toHaveCount(before);
  await expect(
    strip.getByRole("tab", { name: "WhatsApp", exact: true }),
  ).toHaveCount(0);
  expect(await presented(page)).toHaveLength(0);
  expect(await resetCalls(page)).toBe(0);
});

test("a narrowed strip still brings the selected tab into view", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto("/raw-material");
  for (const name of ["Masters", "Job work", "Packing", "Orders", "Challans"])
    await openTab(page, name);
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  await expect(strip.getByRole("tab")).toHaveCount(6);
  const tabs = strip.getByRole("tab");
  // The first tab is selected while every tab still fits, so the switch after
  // the narrow resize is the one that has to move the strip.
  await tabs.first().evaluate((element) => (element as HTMLElement).click());
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");

  // A narrow window keeps the tabs opened at 1440 px, and they no longer fit.
  await page.setViewportSize({ width: 800, height: 700 });
  // Both the check and the switch run in one evaluation, so the switch lands
  // before the strip's observer has had a frame to catch up with the resize,
  // which is the case that used to skip the correction. A pointer move or a
  // focus would scroll the tab into view itself and hide it just the same.
  const before = await strip.evaluate((element) => {
    const last = Array.from(
      element.querySelectorAll<HTMLElement>('[role="tab"]'),
    ).at(-1);
    const dimensions = {
      width: element.clientWidth,
      content: element.scrollWidth,
      scrollLeft: element.scrollLeft,
    };
    last?.click();
    return dimensions;
  });
  expect(before.content).toBeGreaterThan(before.width);
  expect(before.scrollLeft).toBe(0);
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  await expect
    .poll(() =>
      strip.evaluate((element) => {
        const tab = element.querySelector('[aria-selected="true"]');
        if (!tab) return false;
        const stripBox = element.getBoundingClientRect();
        const tabBox = tab.getBoundingClientRect();
        return (
          element.scrollLeft > 0 &&
          tabBox.left >= stripBox.left - 1 &&
          tabBox.right <= stripBox.right + 1
        );
      }),
    )
    .toBe(true);
});
