import { test, expect } from "./fixtures/app";
import type { Locator, Page } from "@playwright/test";
import { beginPointerDrag } from "./fixtures/pointer-drag";
import { openTab } from "./fixtures/work-tab";

async function startWork(page: Page) {
  await page.goto("/orders");
  // Capture tab identities only after the orders register is ready for work.
  // This helper only serves the wide tab strip, where the register keeps its
  // own field.
  await expect(
    page.getByRole("searchbox", { name: "Search orders" }),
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
    await page.getByRole("link", { name: "Orders", exact: true }).click();
    const search = page.getByRole("searchbox", {
      name: "Search orders",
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
    await page.getByRole("link", { name: "Orders", exact: true }).click();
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
      .getByRole("button", { name: "Close Orders tab" })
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
  const groups = menu.locator('[role="group"]');
  await expect(groups).toHaveCount(2);
  await expect(groups.nth(0)).toContainText("Workspace");
  await expect(groups.nth(1)).toContainText("Manage");
  await expect(groups.nth(0).getByRole("menuitem")).toHaveText([
    "Home",
    "Orders",
    "Job work",
    "Challans",
    "Match & Analysis",
  ]);
  await expect(groups.nth(1).getByRole("menuitem")).toHaveText([
    "Masters",
    "Color recipes",
    "Recycle bin",
  ]);
  await menu.getByRole("menuitem", { name: "Home", exact: true }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(
    menu.getByRole("menuitem", { name: "Orders", exact: true }),
  ).toBeFocused();
  await expect(
    page.getByRole("searchbox", {
      name: "Search orders",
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
  await page.getByRole("link", { name: "Orders", exact: true }).click();
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await page.keyboard.press("Control+k");
  await expect(launcher).toBeVisible();
  await launcher
    .getByRole("combobox", { name: "Search" })
    .fill("Color recipes");
  await launcher
    .getByRole("option", { name: "Open Color recipes", exact: true })
    .click();
  await expect(launcher).toBeHidden();
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await expect(strip.getByRole("tab")).toHaveText("Color recipes");
  await openTab(page, "Challans");
  await expect(strip.getByRole("tab")).toHaveCount(2);
  await expect(
    strip.getByRole("tab", { name: "Challans", exact: true }),
  ).toHaveCount(1);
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
  await page.getByRole("link", { name: "Challans", exact: true }).click();
  await page.goBack();
  await expect(strip.getByRole("tab")).toHaveText("Masters");
  await page.goBack();
  await expect(strip.getByRole("tab")).toHaveText("Orders");
  await page.goForward();
  await expect(strip.getByRole("tab")).toHaveText("Masters");
  await expect(strip.getByRole("tab")).toHaveAttribute("id", firstId ?? "");
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await openTab(page, "Challans");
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
      height: 420,
    });
    await page.goto("/orders");
    const search = page.getByRole("searchbox", {
      name: "Search orders",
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
      strip.getByRole("tab", { name: "Orders", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await search.fill("NO-MATCH-TAB-SEARCH");
    await openTab(page, "Masters");
    await expect(
      page.getByRole("heading", { name: "Masters", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".shell-tab-pane:visible")).toHaveCount(1);
    await strip.getByRole("tab", { name: "Orders", exact: true }).click();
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
    await strip.getByRole("tab", { name: "Orders", exact: true }).click();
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
    strip.getByRole("tab", { name: "Orders", exact: true }),
  ).toHaveAttribute("aria-selected", "true");

  // The page keeps its one level-one heading for assistive technology and focus
  // return, clipped to a 1px label because the active tab already names it.
  const title = page.getByRole("heading", { level: 1, name: "Orders" });
  const clipped = await title.boundingBox();
  if (!clipped) throw new Error("The tabbed heading is missing.");
  expect(clipped.width).toBeLessThanOrEqual(1);
  expect(clipped.height).toBeLessThanOrEqual(1);

  // A dedicated work page opened in the tab paints its own full heading.
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const heading = page.locator(
    '[data-work-page="order-form"] .work-page-heading .page-title',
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
  await page.goto("/orders");
  await expect(
    page.getByRole("heading", { name: "Orders", exact: true, level: 1 }),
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
  const raw = strip.getByRole("tab", { name: "Orders", exact: true });
  await masters.focus();
  await page.keyboard.press("Home");
  await expect(raw).toBeFocused();
  await raw.press("Enter");
  await expect(page).toHaveURL(/\/orders$/);
  const rawBounds = await raw.boundingBox();
  if (!rawBounds) throw new Error("The Orders tab is outside the viewport.");
  const start = await beginPointerDrag(page, masters);
  await page.mouse.move(rawBounds.x + 12, start.y, { steps: 8 });
  await page.mouse.up();
  await expect(strip.getByRole("tab").first()).toHaveText("Masters");
  await strip
    .getByRole("button", { name: "Close Masters tab", exact: true })
    .click();
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await strip
    .getByRole("button", { name: "Close Orders tab", exact: true })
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
    // A new tab grows into the strip, so its resting place is read afterwards.
    await expect
      .poll(() =>
        strip.evaluate(
          (element) =>
            !element
              .getAnimations({ subtree: true })
              .some((animation) => animation.playState === "running"),
        ),
      )
      .toBe(true);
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
      theme === "light" ? "0.15s, 0.1s, 0.1s, 0.1s, 0.1s" : "0s",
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
    await expect(tabs).toHaveText(["Orders", "Masters", "Home"]);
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
    await expect(tabs).toHaveText(["Orders", "Home", "Masters"]);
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
    "Orders",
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
  await page.goto("/orders");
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

test("open forms allow tab switching and keep each tab's draft", async ({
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
  const ordersTab = strip.getByRole("tab", { name: "Orders", exact: true });
  const mastersTab = strip.getByRole("tab", { name: "Masters", exact: true });
  await ordersTab.click();
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator(`[data-work-page="order-form"]`);
  await form.getByLabel("Target weight", { exact: false }).first().fill("42");
  await mastersTab.click();
  await expect(page).toHaveURL(/\/masters$/);
  await expect(form).toBeHidden();
  await strip.getByRole("tab", { name: "New order", exact: true }).click();
  await expect(page).toHaveURL(/\/orders\?task=new/);
  await expect(
    form.getByLabel("Target weight", { exact: false }).first(),
  ).toHaveValue("42");
  // A sidebar page link still replaces the open task only after closing it.
  await page
    .getByRole("link", { name: "Masters", exact: true, includeHidden: true })
    .evaluate((element) => (element as HTMLAnchorElement).click());
  await expect(page).toHaveURL(/\/orders\?task=new/);
  await expect(form).toBeVisible();
});

test("closing a dirty inactive tab focuses it and warns before discard", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await startWork(page);
  await openTab(page, "Masters");
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  await strip.getByRole("tab", { name: "Orders", exact: true }).click();
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator(`[data-work-page="order-form"]`);
  await form.getByLabel("Target weight", { exact: false }).first().fill("42");
  await strip.getByRole("tab", { name: "Masters", exact: true }).click();
  await expect(page).toHaveURL(/\/masters$/);
  await strip
    .getByRole("button", { name: "Close New order tab", exact: true })
    .click();
  await expect(page).toHaveURL(/\/orders\?task=new/);
  const warning = page.getByRole("alertdialog", {
    name: "Close tab with unsaved changes?",
  });
  await expect(warning).toBeVisible();
  await expect(form).toBeVisible();
  await expect(
    form.getByLabel("Target weight", { exact: false }).first(),
  ).toHaveValue("42");
  await warning.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(warning).toBeHidden();
  await expect(page).toHaveURL(/\/orders\?task=new/);
  await expect(
    form.getByLabel("Target weight", { exact: false }).first(),
  ).toHaveValue("42");
  await strip
    .getByRole("button", { name: "Close New order tab", exact: true })
    .click();
  await page
    .getByRole("alertdialog", { name: "Close tab with unsaved changes?" })
    .getByRole("button", { name: "Close tab", exact: true })
    .click();
  await expect(
    strip.getByRole("tab", { name: "New order", exact: true }),
  ).toHaveCount(0);
  await expect(page).toHaveURL(/\/masters$/);
});

test("Settings opens over a dirty tab and returns to its exact task", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await startWork(page);
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator(`[data-work-page="order-form"]`);
  const target = form.getByLabel("Target weight", { exact: false }).first();
  await target.fill("42");
  await page
    .locator(".shell-sidebar-footer")
    .getByRole("link", { name: "Settings", exact: true })
    .click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(settings).toBeVisible();
  await settings.getByRole("button", { name: "Close settings" }).click();
  await expect(settings).toBeHidden();
  await expect(page).toHaveURL(/\/orders\?task=new/);
  await expect(
    form.getByLabel("Target weight", { exact: false }).first(),
  ).toHaveValue("42");
});

test("another tab cannot open the record already being edited", async ({
  page,
  isMobile,
  demoApi,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  const result = (await (
    await demoApi.request("/api/orders?company=demo-company")
  ).json()) as { orders: { id: string; number: number }[] };
  const order = result.orders.find((item) => item.number === 1);
  expect(order).toBeDefined();
  if (!order) return;
  await page.goto(`/orders?task=detail:${order.id}`);
  const detail = page.locator('[data-work-page="order-details"]');
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "More order actions" }).click();
  await page
    .getByRole("menuitem", { name: "Edit order", exact: true })
    .or(page.getByRole("button", { name: "Edit order", exact: true }))
    .first()
    .click();
  const form = page.locator('[data-work-page="order-form"]');
  await expect(form).toBeVisible();
  await openTab(page, "Orders");
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const tabs = strip.getByRole("tab");
  await expect(tabs).toHaveCount(2);
  const firstTabId = await tabs.first().getAttribute("id");
  const row = page
    .locator(".data-table tbody tr:not(.register-virtual-spacer):visible")
    .filter({ hasText: "ORD-1" })
    .first();
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: /^Details for / }).click();
  const secondDetail = page.locator('[data-work-page="order-details"]:visible');
  await expect(secondDetail).toBeVisible();
  await secondDetail
    .getByRole("button", { name: "More order actions" })
    .click();
  await page
    .getByRole("menuitem", { name: "Edit order", exact: true })
    .or(page.getByRole("button", { name: "Edit order", exact: true }))
    .filter({ visible: true })
    .first()
    .click();
  await expect
    .poll(() => new URL(page.url()).searchParams.get("task"))
    .toBe(`detail:${order.id},edit:${order.id}`);
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  expect(await tabs.first().getAttribute("id")).toBe(firstTabId);
  await expect(
    page.locator(".toast-title").filter({
      hasText: "This record is already open in another tab",
    }),
  ).toBeVisible();
  await expect(
    page.locator('[data-work-page="order-form"]:visible'),
  ).toHaveCount(1);
});

test("hidden dirty tabs block company changes and survive a narrow resize", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await startWork(page);
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = page.locator(`[data-work-page="order-form"]`);
  await form.getByLabel("Target weight", { exact: false }).first().fill("42");
  await openTab(page, "Masters");
  await expect(page).toHaveURL(/\/masters$/);
  const company = page.getByRole("combobox", { name: /^Company:/ }).first();
  await company.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page
    .getByRole("option", { name: "Second demo company", exact: true })
    .click();
  await expect(page).toHaveURL(/\/masters$/);
  await expect(company).toContainText("Kataria Syntex");
  await expect(
    page.locator(".toast-title").filter({
      hasText: "Finish or discard unsaved changes in the other work tab first.",
    }),
  ).toBeVisible();
  const original = page.viewportSize();
  if (!original) throw new Error("Missing viewport");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.locator(".work-tab").filter({ hasText: "New order" }),
  ).toBeHidden();
  await page.setViewportSize(original);
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  await strip.getByRole("tab", { name: "New order", exact: true }).click();
  await expect(page).toHaveURL(/\/orders\?task=new/);
  await expect(
    form.getByLabel("Target weight", { exact: false }).first(),
  ).toHaveValue("42");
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
  await page.goto("/orders");
  await openTab(page, "Masters");
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const masters = strip.getByRole("tab", { name: "Masters", exact: true });
  await masters.focus();
  await page.keyboard.press("Alt+Shift+ArrowLeft");
  await expect(strip.getByRole("tab").first()).toHaveText("Masters");
  await expect(masters).toBeFocused();
  await page.keyboard.press("Delete");
  await expect(strip.getByRole("tab")).toHaveCount(1);
  await expect(page).toHaveURL(/\/orders$/);
});

test("the + button stops new tabs once the strip is full for the window width", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.setViewportSize({ width: 768, height: 700 });
  await page.goto("/orders");
  const add = page.getByRole("button", { name: /^New work tab/ });
  const names = [
    "Home",
    "Masters",
    "Challans",
    "Color recipes",
    "Orders",
    "Recycle bin",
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
  expect(bar?.height).toBe(48);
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
  await page.goto("/orders");
  await expect(
    page.getByRole("tab", { name: "Orders", exact: true }),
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
    page.getByRole("tab", { name: "Orders", exact: true }),
    page.getByRole("button", { name: "Close Orders tab" }),
  ]) {
    const box = await control.boundingBox();
    if (!box) throw new Error("Missing coarse control geometry");
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.y).toBeGreaterThanOrEqual(tab.y);
    expect(box.y + box.height).toBeLessThanOrEqual(tab.y + tab.height);
  }
  await session.detach();
});

test("wide shell keeps tabs flush and one page within the viewport", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto("/orders");
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const company = page.locator(
    ".shell-sidebar .shell-company-row .company-switcher",
  );
  await expect(company).toBeVisible();
  await company.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("h1.page-title").first()).toBeVisible();
  await openTab(page, "Masters");
  await expect(
    page.getByRole("heading", { name: "Masters", exact: true }),
  ).toBeVisible();
  for (const width of [1440, 1024, 768]) {
    await page.setViewportSize({ width, height: 700 });
    // The default is open at every wide width. Close it explicitly at 768px
    // so this geometry pass also covers the closed sidebar.
    const sidebarOpen = width > 768;
    if (!sidebarOpen) {
      await page
        .getByRole("button", { name: "Close sidebar", exact: true })
        .click();
    }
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
      .toBe(252);
    const sidebarContent = sidebar.locator(".shell-sidebar-content");
    await expect(sidebarContent).toBeVisible();
    if (!sidebarOpen) {
      const open = sidebar.getByRole("button", {
        name: "Open sidebar",
        exact: true,
      });
      await expect(open).toBeVisible();
      const brandBox = await page.locator(".shell-brand-row").boundingBox();
      const openBox = await open.boundingBox();
      const sidebarBox = await sidebar.boundingBox();
      if (!brandBox || !openBox || !sidebarBox)
        throw new Error("Missing sidebar geometry");
      // The toggle stays on the top brand row at the same right end, and the
      // wordmark stays visible beside it.
      expect(openBox.y).toBeGreaterThanOrEqual(brandBox.y);
      expect(openBox.y + openBox.height).toBeLessThanOrEqual(
        brandBox.y + brandBox.height,
      );
      expect(
        Math.abs(openBox.x + openBox.width - (sidebarBox.x + 252 - 12)),
      ).toBeLessThanOrEqual(1);
      await expect(sidebar.locator(".shell-brand-wordmark")).toBeVisible();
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
    // The strip starts flush with the work area's left edge, which is the
    // sidebar's right edge.
    expect(
      Math.abs(firstTabBox.x - (sidebarBox.x + sidebarBox.width)),
    ).toBeLessThanOrEqual(1);
    // The company switcher lives in the sidebar panel: the full pill while
    // open, the compact rail mark while closed.
    await expect(company).toBeVisible();
    if (sidebarOpen) {
      await expect(company).toHaveClass(/company-switcher-sidebar/);
      await expect(company.locator(".company-switcher-label")).toHaveCount(1);
      expect(tabBox.y).toBeGreaterThanOrEqual(sidebarBox.y);
    } else {
      await expect(company).toHaveClass(/company-switcher-rail/);
      await expect(company.locator(".company-switcher-label")).toHaveCount(0);
    }
    expect(
      await company.evaluate((element) =>
        Boolean(element.closest(".shell-sidebar")),
      ),
    ).toBe(true);
    expect(
      Math.abs(
        tabBox.y + tabBox.height / 2 - (brandBox.y + brandBox.height / 2),
      ),
    ).toBeLessThanOrEqual(10);
    expect(addBox.x - (lastTabBox.x + lastTabBox.width)).toBeGreaterThanOrEqual(
      0,
    );
    expect(addBox.x - (lastTabBox.x + lastTabBox.width)).toBeGreaterThan(0);
    expect(topbarBox.height).toBe(48);
    expect(firstTabBox.y).toBeGreaterThan(topbarBox.y);
    expect(firstTabBox.height).toBe(36);
    expect(addBox.height).toBe(36);
    // The brand row stays flush with the topbar: same top edge, same height.
    expect(Math.abs(brandBox.y - topbarBox.y)).toBeLessThanOrEqual(1);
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
    await strip.getByRole("tab", { name: "Orders", exact: true }).click();
    await expect(page.locator(".shell-tab-pane:visible")).toHaveCount(1);
    const raw = page.locator(".shell-tab-pane:visible");
    const metric = raw.locator(".metric").filter({ hasText: "Open" }).first();
    const value = metric.locator(".metric-value span").first();
    await expect(value).toHaveText(/[\d,.]+/);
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
  await page.getByRole("button", { name: "Open sidebar", exact: true }).click();
  await expect(company).toHaveAccessibleName(/^Company: /);
  await expect(company).toHaveClass(/company-switcher-sidebar/);
  await expect(company.locator(".company-switcher-label")).toBeVisible();
  await page.getByRole("button", { name: "Close sidebar" }).click();
  await expect(company).toBeVisible();
  await expect(company).toHaveClass(/company-switcher-rail/);
  await expect(company.locator(".company-switcher-label")).toHaveCount(0);
  await expect(page.locator(".shell-sidebar-content")).toBeVisible();
  await expect(
    page.locator(".shell-sidebar .shell-brand-wordmark"),
  ).toBeVisible();
  await expect(
    page.locator(".shell-sidebar .shell-search-trigger"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Open sidebar" }).click();
  await expect(company).toBeVisible();
  await expect(company).toHaveAccessibleName(/^Company: /);
  await expect(company).toHaveClass(/company-switcher-sidebar/);
  await expect(company.locator(".company-switcher-label")).toBeVisible();
  const companyControl = page.locator(".shell-sidebar .shell-company-control");
  await expect(companyControl).not.toHaveAttribute("inert", "");
  await expect(company).toBeEnabled();
  await company.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
});

test("the active tab and + rest flat with no control shadow", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await startWork(page);
  await openTab(page, "Masters");
  const shadows = await page.evaluate(() => {
    const read = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`Missing ${selector}`);
      return getComputedStyle(element).boxShadow;
    };
    return {
      active: read('.work-tab[data-active="true"]'),
      add: read(".work-tab-add"),
    };
  });
  expect(shadows.active, "the active tab casts no shadow").toBe("none");
  expect(shadows.add, "the + control casts no shadow").toBe("none");
});

test("a lone tab never lifts or jumps when dragged", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await startWork(page);
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const raw = strip.getByRole("tab", { name: "Orders", exact: true });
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
  await expect(strip.getByRole("tab")).toHaveText(["Orders"]);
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
  await expect(strip.getByRole("tab")).toHaveText(["Orders", "Masters"]);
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
    "Orders",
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
  await expect(tabs).toHaveText(["Orders", "Home", "Masters"]);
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
  await expect(tabs).toHaveText(["Orders", "Home", "Masters"]);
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

test("a narrowed strip still brings the selected tab into view", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto("/orders");
  for (const name of [
    "Masters",
    "Challans",
    "Color recipes",
    "Home",
    "Recycle bin",
  ])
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
