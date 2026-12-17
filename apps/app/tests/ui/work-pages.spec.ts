import {
  test,
  expect,
  registerRows,
  newOrder,
  orderFormPage,
} from "./fixtures/app";

const SCROLL_CONTAINER =
  ".shell-tab-pane.shell-scroll:visible, .shell-scroll:visible";

/** The read-first order page a register row opens. */
function orderDetail(page: import("@playwright/test").Page) {
  return page.locator('[data-work-page="order-details"]');
}

/** Opens one register row's change history from its actions. */
async function openOrderHistory(
  page: import("@playwright/test").Page,
  row: ReturnType<typeof registerRows>,
) {
  const history = { name: /^Change history for / };
  if ((page.viewportSize()?.width ?? 1440) < 768) {
    await row.getByRole("button", { name: /^More actions for / }).click();
    await page.getByRole("button", history).click();
  } else {
    await row.getByRole("button", history).click();
  }
}

test("empty orders register keeps one create action", async ({ page }) => {
  await page.route(
    (url) => url.pathname === "/api/orders",
    (route) =>
      route.fulfill({
        json: {
          orders: [],
          nextCursor: null,
          summary: {
            totalMatching: 0,
            openCount: 0,
            inProgressCount: 0,
            completedCount: 0,
            cancelledCount: 0,
          },
        },
      }),
  );
  await page.goto("/orders");
  const empty = page.locator('[data-slot="empty"]').filter({ visible: true });
  await expect(empty).toHaveCount(1);
  await expect(empty.getByText("No orders yet", { exact: true })).toBeVisible();
  const create = page.getByRole("button", { name: "New order", exact: true });
  await expect(create).toHaveCount(1);
  await expect(create).toBeEnabled();
  // The header owns the only create action, so the empty state adds none.
  await expect(empty.getByRole("button")).toHaveCount(0);
  await create.click();
  await expect(orderFormPage(page)).toBeVisible();
});

test("work pages are normal pages: heading, Back, no dialog and no scrim", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  await expect(registerRows(page).first()).toBeVisible();
  await expect(
    registerRows(page)
      .first()
      .getByRole("button", { name: /^Details for / }),
  ).toHaveCount(1);
  await page.getByRole("button", { name: "New order", exact: true }).click();

  const form = orderFormPage(page);
  await expect(form).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "New order" })).toBeVisible();
  // Exactly one heading, and it owns focus.
  await expect(form.locator("h1")).toHaveCount(1);
  await expect
    .poll(() =>
      page.evaluate(() =>
        document.activeElement?.classList.contains("page-title"),
      ),
    )
    .toBe(true);
  // The register is replaced visibly, not overlapped.
  await expect(
    page.getByRole("searchbox", { name: "Search orders" }),
  ).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Back", exact: true }),
  ).toBeVisible();
  if (isMobile) {
    const back = page
      .locator(".mobile-shell-header")
      .getByRole("button", { name: "Back", exact: true });
    await expect(back).toBeVisible();
    await expect(back).toHaveText("");
    await expect(back.locator(".lucide-chevron-left")).toHaveCount(1);
    await expect(back).toHaveCSS("backdrop-filter", /^blur\(/);
    await expect(
      form.getByRole("button", { name: "Back", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Open navigation" }),
    ).toHaveCount(0);
    // The form's own save bar owns the bottom edge, so the search circle steps
    // out instead of painting over Cancel and Save.
    await expect(page.locator(".mobile-search-circle")).toBeHidden();
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(form).toBeHidden();
  if (isMobile)
    await expect(
      page.getByRole("button", { name: "Open navigation" }),
    ).toBeVisible();
  await expect(page).toHaveURL(/\/orders$/);
  if (isMobile) {
    // Search comes back as the shell's bottom-left circle; the register's own
    // inline field only exists on wide layouts. It returns as soon as the
    // form's save bar leaves the screen.
    await expect(page.locator(".mobile-search-circle")).toBeVisible();
    await expect(page.locator(".mobile-search-circle")).toHaveAttribute(
      "aria-label",
      "Search",
    );
  } else {
    await expect(
      page.getByRole("searchbox", { name: "Search orders" }),
    ).toBeVisible();
  }
});

test("browser Back returns through the task and Forward reopens it", async ({
  page,
}) => {
  const wide = (page.viewportSize()?.width ?? 0) >= 768;
  // A shorter window lets the compact demo rows scroll the page.
  if (wide) await page.setViewportSize({ width: 1440, height: 480 });
  await page.goto("/orders");
  await expect(registerRows(page).first()).toBeVisible();
  // The page scrolls the register on every layout.
  const scroll = page.locator(SCROLL_CONTAINER).first();
  await scroll.evaluate((element) => {
    element.scrollTop = 180;
  });
  const savedScroll = await scroll.evaluate((element) => element.scrollTop);
  expect(savedScroll).toBeGreaterThan(100);

  // A visible row action keeps the scrolled context. Clicking the offscreen
  // header action would first scroll it into view, legitimately saving zero.
  await registerRows(page)
    .nth(wide ? 3 : 0)
    .getByRole("button", { name: /^Details for / })
    .click();
  const detail = orderDetail(page);
  await expect(detail).toBeVisible();
  const taskHref = page.url();
  await expect(scroll).toHaveJSProperty("scrollTop", 0);

  await page.goBack();
  await expect(detail).toBeHidden();
  await expect(registerRows(page).first()).toBeVisible();
  await expect
    .poll(() => scroll.evaluate((element) => element.scrollTop))
    .toBeGreaterThanOrEqual(100);

  await page.goForward();
  await expect(detail).toBeVisible();
  await expect(page).toHaveURL(taskHref);

  await page.goBack();
  await expect(detail).toBeHidden();
});

test("an uncertain save blocks browser Back, sidebar, tabs, company and settings", async ({
  page,
  isMobile,
}) => {
  const form = await newOrder(page);
  let posts = 0;
  await page.route("**/api/orders", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    posts += 1;
    if (posts === 1) return route.abort("failed");
    return route.fallback();
  });
  await form.getByRole("button", { name: "Save order", exact: true }).click();
  await expect(
    form.getByText(
      "The save could not be confirmed yet. Check again before retrying.",
      { exact: true },
    ),
  ).toBeVisible();

  // Repeated Back must keep the actual mounted controller, rather than
  // briefly discard it and reopen a new form at the same URL.
  await form.evaluate((element) =>
    element.setAttribute("data-save-identity", "original"),
  );
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.goBack();
    await expect(form).toBeVisible();
    await expect(page).toHaveURL(/task=new/);
    await expect(form).toHaveAttribute("data-save-identity", "original");
  }

  // Navigation cannot discard the unresolved save either.
  const originalViewport = page.viewportSize();
  if (!originalViewport) throw new Error("Missing viewport");
  await page.setViewportSize({
    ...originalViewport,
    width: isMobile ? 1024 : 390,
  });
  await expect(form).toBeVisible();
  await expect(form).toHaveAttribute("data-save-identity", "original");
  await page.setViewportSize(originalViewport);
  expect(posts).toBe(1);
  if (isMobile) {
    await expect(
      page.getByRole("button", { name: "Back", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Open navigation", exact: true }),
    ).toHaveCount(0);
  } else {
    await page
      .getByRole("link", { name: "Masters", exact: true })
      .filter({ visible: true })
      .first()
      .click();
  }
  await expect(page).toHaveURL(/\/orders\?task=new/);
  if (!isMobile)
    await expect(
      page
        .getByText("Finish or check the pending save before leaving.")
        .first(),
    ).toBeVisible();

  if (!isMobile) {
    // Company switching cannot either.
    const company = page.getByRole("combobox", { name: /^Company:/ }).first();
    await company.click();
    await page
      .getByRole("option", { name: "Second demo company", exact: true })
      .click();
    await expect(company).toContainText("Kataria Syntex");
    await expect(page).toHaveURL(/\/orders\?task=new/);
  }

  // Settings navigation cannot either.
  await page.keyboard.press("Control+,");
  await expect(page).toHaveURL(/\/orders\?task=new/);

  // The original save can be retried after reconciliation.
  await form
    .getByRole("button", { name: "Retry original save", exact: true })
    .click();
  await expect(form).toBeHidden();
});

test("Settings follows section history and keyboard access at each width", async ({
  page,
  isMobile,
}) => {
  if (!isMobile) {
    await page.goto("/orders");
    const search = page.getByRole("searchbox", { name: "Search orders" });
    await search.fill("SETTINGS-WORKSPACE");
    const opener = page
      .locator(".shell-sidebar-footer")
      .getByRole("link", { name: "Settings", exact: true });
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("heading", {
        name: "Appearance",
        exact: true,
        level: 1,
      }),
    ).toBeFocused();
    const bounds = await dialog.boundingBox();
    const viewport = page.viewportSize();
    expect(bounds).not.toBeNull();
    expect(viewport).not.toBeNull();
    if (bounds && viewport) {
      expect(bounds.width).toBeLessThanOrEqual(960);
      expect(bounds.height).toBeLessThanOrEqual(720);
      expect(bounds.x).toBeGreaterThanOrEqual(24);
      expect(bounds.y).toBeGreaterThanOrEqual(24);
      expect(viewport.width - bounds.x - bounds.width).toBeGreaterThanOrEqual(
        24,
      );
      expect(viewport.height - bounds.y - bounds.height).toBeGreaterThanOrEqual(
        24,
      );
    }
    await expect(
      dialog
        .getByRole("navigation", { name: "Settings sections" })
        .getByRole("link"),
    ).toHaveCount(3);
    await expect(dialog.getByRole("searchbox")).toHaveCount(0);
    await dialog.getByRole("link", { name: "Updates", exact: true }).click();
    await dialog.getByRole("link", { name: "Security", exact: true }).click();
    await page.goBack();
    await expect(
      dialog.getByRole("heading", { name: "Updates", exact: true }),
    ).toBeVisible();
    await page.goForward();
    await expect(
      dialog.getByRole("heading", { name: "Security", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/orders$/);
    await expect(search).toHaveValue("SETTINGS-WORKSPACE");
    await expect(opener).toBeFocused();
    return;
  }

  await page.goto("/settings");
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Three fixed links; no redundant search field.
  await expect(page.getByRole("link", { name: /^Appearance/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Updates/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Security/ })).toBeVisible();
  await expect(
    page.getByRole("searchbox", { name: "Search settings" }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  // A link opens its section with a real navigation.
  await page.getByRole("link", { name: /^Appearance/ }).click();
  await expect(
    page.getByRole("heading", { name: "Appearance", exact: true }),
  ).toBeVisible();

  // Back returns to the index.
  await page.getByRole("button", { name: "Back to Settings" }).click();
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/settings$/);

  // Browser Back follows the section history.
  await page.goto("/settings?section=updates");
  await expect(
    page.getByRole("heading", { name: "Updates", exact: true }),
  ).toBeVisible();
  await page.goBack();
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeVisible();

  // The section title owns focus; on phone Search precedes it in the header.
  await page.goto("/settings?section=security");
  await expect(
    page.getByRole("heading", { name: "Security", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  if (isMobile) {
    // Phone steps back through the header's Calculator circle before its own
    // back circle; bottom Search sits after the page column in visual order.
    await expect(
      page.getByRole("button", { name: "Calculator", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Shift+Tab");
  }
  await expect(
    page.getByRole("button", { name: "Back to Settings" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/settings$/);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("Settings management opens a work page and returns to Security", async ({
  page,
  isMobile,
}) => {
  await page.goto("/settings?section=security");
  const addStaff = page.getByRole("button", { name: "Add staff", exact: true });
  await addStaff.scrollIntoViewIfNeeded();
  const pane = page.locator(".settings-dialog-pane");
  const before = isMobile
    ? 0
    : await pane.evaluate((element) => element.scrollTop);
  await addStaff.click();
  const form = page.locator('[data-work-page="staff-form"]');
  await expect(form).toBeVisible();
  await expect(page.locator("[data-settings-dialog]:visible")).toHaveCount(0);
  await expect(page.locator("h1:visible")).toHaveCount(1);
  expect(
    await form.evaluate((element) =>
      element.closest('[data-slot="dialog-content"]'),
    ),
  ).toBeNull();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page).not.toHaveURL(/task=/);
  await expect(
    page.getByRole("heading", { name: "Staff", exact: true }),
  ).toBeVisible();
  if (!isMobile) {
    await expect(
      page.getByRole("dialog", { name: "Settings", exact: true }),
    ).toBeVisible();
    await expect
      .poll(() => pane.evaluate((element) => element.scrollTop))
      .toBe(before);
  }
});

test("Ctrl or Cmd + comma opens Settings; a pending save blocks it", async ({
  page,
}) => {
  await page.goto("/orders");
  await expect(registerRows(page).first()).toBeVisible();
  await page.keyboard.press("Control+,");
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeVisible();

  const form = await newOrder(page);
  let posts = 0;
  await page.route("**/api/orders", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    posts += 1;
    return route.abort("failed");
  });
  await form.getByRole("button", { name: "Save order", exact: true }).click();
  await expect(
    form.getByText(
      "The save could not be confirmed yet. Check again before retrying.",
      {
        exact: true,
      },
    ),
  ).toBeVisible();
  await page.keyboard.press("Control+,");
  await expect(page).toHaveURL(/\/orders\?task=new/);
  expect(posts).toBe(1);
});

test("history opens as a normal page and Back returns to the register", async ({
  page,
}) => {
  await page.goto("/orders");
  await expect(registerRows(page).first()).toBeVisible();
  await openOrderHistory(page, registerRows(page).first());
  const history = page.locator('[data-work-page="order-history"]');
  await expect(history).toBeVisible();
  await expect(
    history.getByRole("heading", { name: "Change history" }),
  ).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "Change history", exact: true }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(history).toBeHidden();
  await expect(registerRows(page).first()).toBeVisible();
});

test("a stale order link explains the missing order and returns to the register", async ({
  page,
}) => {
  await page.goto("/orders?task=detail:00000000-0000-4000-8000-000000000000");
  const missing = page.locator('[data-work-page="order-not-available"]');
  await expect(
    missing.getByRole("heading", { name: "Order not found" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page).not.toHaveURL(/task=/);
});

test("phone bottom controls follow the page in keyboard order", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone keyboard order");
  await page.goto("/orders");
  await expect(registerRows(page).first()).toBeVisible();

  // The page column's own last stop, wherever the register scrolls to: the
  // walk starts there so the two floating controls that follow are read as the
  // next stops instead of being assumed.
  const lastPageStop = await page.evaluate(() => {
    const focusable = [
      ...document.querySelectorAll<HTMLElement>(
        [
          ".app-shell-col a[href]",
          ".app-shell-col button:not([disabled])",
          ".app-shell-col input:not([disabled])",
          ".app-shell-col select:not([disabled])",
          ".app-shell-col textarea:not([disabled])",
          '.app-shell-col [tabindex]:not([tabindex="-1"])',
        ].join(", "),
      ),
    ].filter(
      (element) =>
        element.getClientRects().length > 0 &&
        element.closest('[inert], [aria-hidden="true"]') === null,
    );
    const last = focusable.at(-1) ?? null;
    last?.focus();
    return last?.outerHTML.slice(0, 40) ?? null;
  });
  expect(lastPageStop, "the page column owns at least one stop").not.toBeNull();
  expect(
    await page.evaluate(() =>
      Boolean(document.activeElement?.closest(".app-shell-col")),
    ),
    "the walk starts inside the page column",
  ).toBe(true);

  // Section 2.0: both hosts are siblings that follow the page column, so Tab
  // reaches the bottom Search circle and then the floating action at the
  // corner, matching the top-to-bottom layout of the screen.
  await page.keyboard.press("Tab");
  await expect(
    page.locator(".mobile-search-host .mobile-search-circle"),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.locator(".mobile-primary-action-host .page-primary-action"),
  ).toBeFocused();
});

/** How far a work page's sticky save bar sits above the bottom of its scroller. */
async function saveBarGap(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>(".shell-scroll");
    const bar = document.querySelector<HTMLElement>(".work-page-actions");
    if (!scroller || !bar) return null;
    return Math.round(
      scroller.getBoundingClientRect().bottom -
        bar.getBoundingClientRect().bottom,
    );
  });
}

test("a phone work page keeps its save bar on the bottom edge", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The pinned bottom bar is the phone presentation");
  // A short detail page and a short form leave the page shorter than the
  // window; the bar still owns the bottom edge instead of floating above it.
  await page.goto("/orders");
  await expect(registerRows(page).first()).toBeVisible();
  await registerRows(page).first().locator(".record-link").click();
  await expect(orderDetail(page)).toBeVisible();
  await expect(page.locator(".work-page-actions")).toBeVisible();
  const detailGap = await saveBarGap(page);
  expect(detailGap, "a short order page docks its bar").not.toBeNull();
  expect(
    Math.abs(detailGap ?? 99),
    "the bar sits on the bottom edge",
  ).toBeLessThanOrEqual(1);

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: "New order", exact: true }).click();
  const form = orderFormPage(page);
  await expect(form).toBeVisible();
  await expect(form.locator(".work-page-actions")).toBeVisible();
  const formGap = await saveBarGap(page);
  expect(formGap, "a short form docks its bar").not.toBeNull();
  expect(
    Math.abs(formGap ?? 99),
    "the form's bar sits on the bottom edge",
  ).toBeLessThanOrEqual(1);
});
