import { addOpenOrders, startChallan, test, expect } from "./fixtures/app";
import type { Page } from "@playwright/test";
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

test("sidebar replaces the current tab and preserves other tabs", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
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
  ]);
  await expect(groups.nth(1).getByRole("menuitem")).toHaveText([
    "Masters",
    "Color recipes",
    "Recycle bin",
    "Logs",
    "Users",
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

test("work tabs retain page searches and scroll on wide layouts only", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  await addOpenOrders(sampleApi, 6);
  await page.setViewportSize({
    width: page.viewportSize()?.width ?? 1440,
    height: 380,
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
  await page.goto("/challans?task=new");
  const heading = page.locator(
    '[data-work-page="challan-form"] .work-page-heading .page-title',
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
    // Read the tab's resting place once nothing in the strip moves.
    // Ignore the permanent scroll-edge fade animations attached to the list.
    await expect
      .poll(() =>
        strip.evaluate(
          (element) =>
            !element
              .getAnimations({ subtree: true })
              .some(
                (animation) =>
                  animation.playState === "running" &&
                  !(
                    animation instanceof CSSAnimation &&
                    animation.animationName.startsWith("scroll-fade-")
                  ),
              ),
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
    expect(
      await lifted.evaluate(
        (element, box) =>
          element.contains(
            document.elementFromPoint(
              box.x + box.width - 40,
              box.y + box.height / 2,
            ),
          ),
        passing,
      ),
      "the lifted tab paints above the neighbour it passes",
    ).toBe(true);

    await page.mouse.move(start.x + home.x - initial.x, start.y, { steps: 8 });
    await expect(homeTab).toHaveAttribute("data-shift", "left");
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
  await page
    .getByRole("link", { name: "Challans", exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "New challan", exact: true }).click();
  const form = page.locator(`[data-work-page="challan-form"]`);
  await form.getByLabel("Remarks", { exact: true }).fill("42");
  await mastersTab.click();
  await expect(page).toHaveURL(/\/masters$/);
  await expect(form).toBeHidden();
  await strip.getByRole("tab", { name: "New challan", exact: true }).click();
  await expect(page).toHaveURL(/\/challans\?task=new/);
  await expect(form.getByLabel("Remarks", { exact: true })).toHaveValue("42");
  // A sidebar page link still replaces the open task only after closing it.
  await page
    .getByRole("link", { name: "Masters", exact: true, includeHidden: true })
    .evaluate((element) => (element as HTMLAnchorElement).click());
  await expect(page).toHaveURL(/\/challans\?task=new/);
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
  await page
    .getByRole("link", { name: "Challans", exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "New challan", exact: true }).click();
  const form = page.locator(`[data-work-page="challan-form"]`);
  await form.getByLabel("Remarks", { exact: true }).fill("42");
  await strip.getByRole("tab", { name: "Masters", exact: true }).click();
  await expect(page).toHaveURL(/\/masters$/);
  await strip
    .getByRole("button", { name: "Close New challan tab", exact: true })
    .click();
  await expect(page).toHaveURL(/\/challans\?task=new/);
  const warning = page.getByRole("alertdialog", {
    name: "Close tab with unsaved changes?",
  });
  await expect(warning).toBeVisible();
  await expect(form).toBeVisible();
  await expect(form.getByLabel("Remarks", { exact: true })).toHaveValue("42");
  await warning.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(warning).toBeHidden();
  await expect(page).toHaveURL(/\/challans\?task=new/);
  await expect(form.getByLabel("Remarks", { exact: true })).toHaveValue("42");
  await strip
    .getByRole("button", { name: "Close New challan tab", exact: true })
    .click();
  await page
    .getByRole("alertdialog", { name: "Close tab with unsaved changes?" })
    .getByRole("button", { name: "Close tab", exact: true })
    .click();
  await expect(
    strip.getByRole("tab", { name: "New challan", exact: true }),
  ).toHaveCount(0);
  await expect(page).toHaveURL(/\/masters$/);
});

test("Settings opens over a dirty tab and returns to its exact task", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await startWork(page);
  await page
    .getByRole("link", { name: "Challans", exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "New challan", exact: true }).click();
  const form = page.locator(`[data-work-page="challan-form"]`);
  const target = form.getByLabel("Remarks", { exact: true });
  await target.fill("42");
  await page
    .locator(".shell-sidebar-footer")
    .getByRole("link", { name: "Settings", exact: true })
    .click();
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(settings).toBeVisible();
  await settings.getByRole("button", { name: "Close settings" }).click();
  await expect(settings).toBeHidden();
  await expect(page).toHaveURL(/\/challans\?task=new/);
  await expect(form.getByLabel("Remarks", { exact: true })).toHaveValue("42");
});

test("Settings opened with its shortcut gives the focus back", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "A phone has no shortcut.");
  await page.goto("/challans?task=new");
  const remarks = page
    .locator('[data-work-page="challan-form"]')
    .getByLabel("Remarks", { exact: true });
  await remarks.fill("Handle dry");
  await page.keyboard.press("Control+,");
  await expect(page.locator("[data-settings-dialog]")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-settings-dialog]")).toHaveCount(0);
  await expect(remarks).toBeFocused();
});

test("Back and Forward over Settings keep an unsaved form and its place", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "A phone leaves the form for Settings.");
  await page.goto("/challans");
  await page.getByRole("button", { name: "New challan", exact: true }).click();
  const remarks = page
    .locator('[data-work-page="challan-form"]')
    .getByLabel("Remarks", { exact: true });
  await remarks.fill("Handle dry");
  const settings = page.locator("[data-settings-dialog]");
  const question = page.getByRole("alertdialog");
  await page.keyboard.press("Control+,");
  await expect(settings).toBeVisible();
  await page.goBack();
  await expect(settings).toHaveCount(0);
  await expect(remarks).toBeFocused();
  await page.goForward();
  await expect(settings).toBeVisible();
  await expect(question).toHaveCount(0);
  await page.goBack();
  await expect(settings).toHaveCount(0);
  await expect(remarks).toHaveValue("Handle dry");
  await page.goBack();
  await expect(question).toBeVisible();
});

test("the firm in use is not deleted while another tab has unsaved work", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "A phone has one page.");
  await startChallan(page, "Handle dry");
  await page.getByRole("button", { name: "New work tab" }).click();
  await page.getByRole("menuitem", { name: "Masters", exact: true }).click();
  await page
    .getByRole("button", { name: "More actions for Kataria Syntex" })
    .click();
  await page.getByRole("menuitem", { name: /^Delete/ }).click();
  await expect(
    page.locator(".toast-slot", { hasText: "Another tab has unsaved changes" }),
  ).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page.getByRole("tab").first().click();
  await expect(
    page
      .locator('[data-work-page="challan-form"]')
      .getByLabel("Remarks", { exact: true }),
  ).toHaveValue("Handle dry");
});

test("another tab cannot open the record already being edited", async ({
  page,
  isMobile,
  sampleApi,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  const result = (await (
    await sampleApi.request("/api/challans?company=test-company&q=DC1-1")
  ).json()) as { records: { id: string; challanNo: string }[] };
  const challan = result.records.find((item) => item.challanNo === "DC1-1");
  if (!challan) throw new Error("Missing DC1-1");
  // A challan is edited on a whole page, so the tab strip stays in reach.
  await page.goto(`/challans?task=view:${challan.id},edit:${challan.id}`);
  const form = page.locator('[data-work-page="challan-form"]:visible');
  await expect(form).toBeVisible();
  await openTab(page, "Challans");
  const tabs = page
    .getByRole("tablist", { name: "Open work pages" })
    .getByRole("tab");
  await expect(tabs).toHaveCount(2);
  const firstTabId = await tabs.first().getAttribute("id");
  await page.getByRole("button", { name: /^Details for DC1-1/ }).click();
  await page
    .locator('[data-work-page="challan-detail"]:visible')
    .getByRole("button", { name: "Edit challan", exact: true })
    .click();
  await expect
    .poll(() => new URL(page.url()).searchParams.get("task"))
    .toBe(`view:${challan.id},edit:${challan.id}`);
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  expect(await tabs.first().getAttribute("id")).toBe(firstTabId);
  await expect(
    page.locator(".toast-title").filter({
      hasText: "Already open in another tab",
    }),
  ).toBeVisible();
  await expect(form).toHaveCount(1);
});

test("hidden dirty tabs block company changes and survive a narrow resize", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await startWork(page);
  await page
    .getByRole("link", { name: "Challans", exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: "New challan", exact: true }).click();
  const form = page.locator(`[data-work-page="challan-form"]`);
  await form.getByLabel("Remarks", { exact: true }).fill("42");
  await openTab(page, "Masters");
  await expect(page).toHaveURL(/\/masters$/);
  const company = page.getByRole("combobox", { name: /^Company:/ }).first();
  await company.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page
    .getByRole("option", { name: "Second test company", exact: true })
    .click();
  await expect(page).toHaveURL(/\/masters$/);
  await expect(company).toContainText("Kataria Syntex");
  await expect(
    page.locator(".toast-title").filter({
      hasText: "Another tab has unsaved changes",
    }),
  ).toBeVisible();
  const original = page.viewportSize();
  if (!original) throw new Error("Missing viewport");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.locator(".work-tab").filter({ hasText: "New challan" }),
  ).toBeHidden();
  await page.setViewportSize(original);
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  await strip.getByRole("tab", { name: "New challan", exact: true }).click();
  await expect(page).toHaveURL(/\/challans\?task=new/);
  await expect(form.getByLabel("Remarks", { exact: true })).toHaveValue("42");
});

test("unsaved work in one tab leaves the sidebar and Search free in another", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await startWork(page);
  const sidebar = page.getByRole("navigation", { name: "Main navigation" });
  const go = (name: string) =>
    sidebar.getByRole("link", { name, exact: true }).click();
  await go("Challans");
  await page.getByRole("button", { name: "New challan", exact: true }).click();
  const form = page.locator(`[data-work-page="challan-form"]`);
  await form.getByLabel("Remarks", { exact: true }).fill("42");
  await openTab(page, "Color recipes");
  await expect(page).toHaveURL(/\/color-recipes$/);
  await go("Orders");
  await expect(page).toHaveURL(/\/orders$/);
  await go("Home");
  await expect(page).toHaveURL(/\/$/);
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "Search" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".toast-slot")).toHaveCount(0);
  await page
    .getByRole("tablist", { name: "Open work pages" })
    .getByRole("tab", { name: "New challan", exact: true })
    .click();
  await expect(form.getByLabel("Remarks", { exact: true })).toHaveValue("42");
});

test("a sidebar link leaves a clean page at once and asks about unsaved work", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.goto("/challans");
  const go = (name: string) =>
    page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name, exact: true })
      .click();
  const create = page.getByRole("button", { name: "New challan", exact: true });
  const form = page.locator(`[data-work-page="challan-form"]`);
  const ask = page.getByRole("alertdialog", {
    name: "Discard unsaved changes?",
  });
  await create.click();
  await expect(form).toBeVisible();
  await go("Orders");
  await expect(page).toHaveURL(/\/orders$/);
  await expect(ask).toHaveCount(0);
  await expect(page.locator(".toast-slot")).toHaveCount(0);

  await go("Challans");
  await create.click();
  const remarks = form.getByLabel("Remarks", { exact: true });
  await remarks.fill("42");
  await go("Orders");
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(page).toHaveURL(/\/challans\?task=new/);
  await expect(remarks).toHaveValue("42");
  await go("Orders");
  await ask.getByRole("button", { name: "Discard" }).click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(form).toHaveCount(0);
  // The discarded form leaves no claim behind.
  await go("Masters");
  await expect(page).toHaveURL(/\/masters$/);
  await expect(ask).toHaveCount(0);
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

test("a new tab, its page and its menu row all arrive in one frame", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await startWork(page);
  // Any motion left would still be running long after the change.
  await page.evaluate(() => {
    const root = document.documentElement.style;
    for (const step of ["fast", "morph-open", "morph-exit", "tab-reorder"])
      root.setProperty(`--duration-${step}`, "8s");
  });
  await page.getByRole("button", { name: "New work tab", exact: true }).click();
  const pages = page.getByRole("menu", { name: "New work tab pages" });
  await pages.getByRole("menuitem", { name: "Masters", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/masters$/);
  const now = await page.evaluate(() => {
    const tint = document.createElement("i");
    tint.style.background = "var(--sidebar-active)";
    document.body.append(tint);
    const active = getComputedStyle(tint).backgroundColor;
    tint.remove();
    const tinted = (selector: string) =>
      [...document.querySelectorAll(selector)]
        .filter((item) => getComputedStyle(item).backgroundColor === active)
        .map((item) => item.textContent?.trim());
    const strip = document.querySelector(".work-tab-list");
    return {
      tabs: tinted(".work-tab"),
      rows: tinted(".shell-sidebar .shell-nav-link"),
      widths: [...document.querySelectorAll(".work-tab-slot")].map((slot) =>
        Math.round(slot.getBoundingClientRect().width),
      ),
      motions: strip
        ?.getAnimations({ subtree: true })
        .filter(
          (motion) =>
            !(
              motion instanceof CSSAnimation &&
              motion.animationName.startsWith("scroll-fade-")
            ),
        ).length,
    };
  });
  expect(now.tabs).toEqual(["Masters"]);
  expect(now.rows).toEqual(["Masters"]);
  expect(now.widths).toEqual([200, 200]);
  expect(now.motions).toBe(0);
  await expect(pages).toBeHidden();
});

test("the + button stops new tabs once the strip is full for the window width", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.setViewportSize({ width: 768, height: 700 });
  await page.goto("/orders");
  // The loading frame's own button is switched off; this is the live one.
  const add = page.locator(".work-tab-add:not(:disabled)");
  await expect(add).toBeVisible();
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
    "No room for more tabs. Close a tab to open another.",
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
  expect(dimensions.height).toBeLessThanOrEqual(bar?.height ?? 0);
  expect(dimensions.scrollHeight).toBeLessThanOrEqual(dimensions.height);
  await page
    .getByRole("button", { name: "Close Home tab", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "New work tab", exact: true }),
  ).toBeEnabled();
});

test("touch wide tabs keep full targets inside the title bar", async ({
  page,
  isMobile,
}) => {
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
  if (!header || !tab || !add) throw new Error("Missing coarse geometry");
  expect(tab.y).toBeGreaterThanOrEqual(header.y);
  expect(tab.y + tab.height).toBeLessThanOrEqual(header.y + header.height);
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

test("the wide shell keeps one page, its tabs and the company at every width", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide work tabs only");
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto("/orders");
  const strip = page.getByRole("tablist", { name: "Open work pages" });
  const company = page
    .locator(".shell-sidebar")
    .getByRole("combobox", { name: /^Company:/ });
  await expect(company).toBeVisible();
  await openTab(page, "Masters");
  await expect(
    page.getByRole("heading", { name: "Masters", exact: true }),
  ).toBeVisible();
  for (const width of [1440, 1024, 768]) {
    await page.setViewportSize({ width, height: 700 });
    // Close the sidebar at the narrowest width, so both states are covered.
    if (width === 768)
      await page
        .getByRole("button", { name: "Close sidebar", exact: true })
        .click();
    await expect(company).toBeVisible();
    await expect(company).toBeEnabled();
    await expect(page.locator(".shell-tab-pane:visible")).toHaveCount(1);
    for (const tab of await strip.getByRole("tab").all())
      await expect(tab).toBeInViewport();
    await expect(
      page.getByRole("button", { name: "New work tab" }),
    ).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.getByRole("button", { name: "Open sidebar", exact: true }).click();
  await company.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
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
  await page.evaluate(() =>
    document.documentElement.style.setProperty("--duration-tab-reorder", "4s"),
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
      // Tab widths are fractional, so the center may land a pixel either side.
      return (
        bounds &&
        Math.abs(bounds.x + bounds.width / 2 - restingCenter + 40) <= 1
      );
    })
    .toBe(true);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(tabs).toHaveText(["Orders", "Home", "Masters"]);
});

test.describe("work tab strip motion", () => {
  test.use({ reducedMotion: "no-preference" });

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
  // before the strip's observer has had a frame to catch up with the resize. A
  // pointer move or a focus would scroll the tab into view itself and hide a
  // missing correction.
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
