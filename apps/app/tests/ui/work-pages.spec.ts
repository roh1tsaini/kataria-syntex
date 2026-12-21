import {
  test,
  expect,
  registerRows,
  newOrder,
  orderFormPage,
} from "./fixtures/app";
import { signInAsStaff } from "./fixtures/staff-route";

const SCROLL_CONTAINER =
  ".shell-tab-pane.shell-scroll:visible, .shell-scroll:visible";

/** The read-first order page a register row opens. */
function orderDetail(page: import("@playwright/test").Page) {
  return page.locator('[data-work-page="order-details"]');
}

/**
 * Opens one register row's change history from its actions. Every row action
 * lives inside the row's three-dot menu now: open the menu first, then choose
 * the action from it (a menuitem on wide, a sheet button on phone).
 */
async function openOrderHistory(
  page: import("@playwright/test").Page,
  row: ReturnType<typeof registerRows>,
) {
  const history = { name: /^Change history for / };
  await row.getByRole("button", { name: /^More actions for / }).click();
  await page
    .getByRole("menuitem", history)
    .or(page.getByRole("button", history))
    .first()
    .click();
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
    await expect(back).toHaveCSS("backdrop-filter", "none");
    await expect(
      form.getByRole("button", { name: "Back", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Open navigation" }),
    ).toHaveCount(0);
    // The form's own save bar owns the bottom edge, so the search circle steps
    // out instead of painting over Cancel and Save. The register behind the
    // form gives up its Filter / Sort circle entirely.
    await expect(page.locator(".mobile-search-circle")).toBeHidden();
    await expect(page.locator(".mobile-filter-circle")).toHaveCount(0);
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
    // form's save bar leaves the screen, and the register's Filter / Sort
    // circle returns beside it.
    await expect(page.locator(".mobile-search-circle")).toBeVisible();
    await expect(page.locator(".mobile-search-circle")).toHaveAttribute(
      "aria-label",
      "Search",
    );
    await expect(
      page.locator(".mobile-filter-action-host .mobile-filter-circle"),
    ).toBeVisible();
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
  await expect(
    registerRows(page)
      .first()
      .getByRole("button", { name: /^Details for / }),
  ).toBeVisible();
  // Wait for a real record, not an equally sized register-loading row.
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
    // Six section links: Appearance, Contrast, Controls, Updates, Connected
    // devices, Security.
    await expect(
      dialog
        .getByRole("navigation", { name: "Settings sections" })
        .getByRole("link"),
    ).toHaveCount(6);
    // The wide rail now carries its own search field above the section links.
    await expect(
      dialog.getByRole("searchbox", { name: "Search settings" }),
    ).toBeVisible();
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

  // The phone index groups its links under three category headings, each in
  // its own card: General, App & Device, Access & Safety.
  const nav = page.locator(".settings-page-navigation");
  await expect(nav).toBeVisible();
  await expect(nav.locator(".settings-nav-category")).toHaveText([
    "General",
    "App & Device",
    "Access & Safety",
  ]);
  await expect(nav.locator(".settings-nav-group")).toHaveCount(3);
  await expect(nav.locator(".settings-nav-list")).toHaveCount(3);

  // General files Appearance and Contrast, App & Device files Controls and
  // Updates, and Access & Safety files Connected devices and Security.
  // Phone rows are single-line: icon, heading and chevron only, so each
  // link's accessible name is exactly its heading.
  const groups = nav.locator(".settings-nav-group");
  await expect(
    groups.nth(0).getByRole("link", { name: "Appearance", exact: true }),
  ).toBeVisible();
  await expect(
    groups.nth(0).getByRole("link", { name: "Contrast", exact: true }),
  ).toBeVisible();
  await expect(
    groups.nth(1).getByRole("link", { name: "Controls", exact: true }),
  ).toBeVisible();
  await expect(
    groups.nth(1).getByRole("link", { name: "Updates", exact: true }),
  ).toBeVisible();
  await expect(
    groups.nth(2).getByRole("link", { name: "Connected devices", exact: true }),
  ).toBeVisible();
  await expect(
    groups.nth(2).getByRole("link", { name: "Security", exact: true }),
  ).toBeVisible();

  // No description line renders under any row heading.
  await expect(nav.locator("[data-setting-description]")).toHaveCount(0);

  // No sectionValue summaries (such as the current skin, contrast, haptics
  // or version) render on the phone index: each row carries only its heading.
  await expect(nav.getByText(/Solar Blue/)).toHaveCount(0);
  await expect(nav.getByText(/Haptics on/)).toHaveCount(0);
  await expect(nav.getByText(/\bHigh\b/)).toHaveCount(0);
  await expect(nav.getByText(/v0\.\d+/)).toHaveCount(0);

  await expect(
    page.getByRole("searchbox", { name: "Search settings" }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  // A link opens its section with a real navigation.
  await page.getByRole("link", { name: "Appearance", exact: true }).click();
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

test("wide Settings groups the rail into categories under a Settings / Section header", async ({
  page,
  isMobile,
}) => {
  test.skip(
    isMobile,
    "The categorized rail and breadcrumb header are wide only",
  );
  await page.goto("/settings?section=appearance");
  const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(dialog).toBeVisible();

  // The header bar reads Settings / <Section>: the muted dialog title, the
  // separator, the single section heading and the close circle.
  const header = dialog.locator(".settings-dialog-header");
  await expect(header.locator('[data-slot="dialog-title"]')).toHaveText(
    "Settings",
  );
  await expect(header.locator(".settings-dialog-separator")).toHaveText("/");
  await expect(header.locator("h1")).toHaveText("Appearance");
  await expect(
    header.getByRole("button", { name: "Close settings" }),
  ).toBeVisible();
  await expect(dialog.locator("h1")).toHaveCount(1);

  // The rail groups its section links under three quiet category labels.
  const rail = dialog.getByRole("navigation", { name: "Settings sections" });
  const groups = rail.locator(".settings-nav-group");
  await expect(groups).toHaveCount(3);
  await expect(rail.locator(".settings-nav-category")).toHaveText([
    "General",
    "App & Device",
    "Access & Safety",
  ]);
  // General files Appearance and Contrast, App & Device files Controls and
  // Updates, and Access & Safety files Connected devices and Security.
  await expect(groups.nth(0).getByRole("link")).toHaveText([
    "Appearance",
    "Contrast",
  ]);
  await expect(groups.nth(1).getByRole("link")).toHaveText([
    "Controls",
    "Updates",
  ]);
  await expect(groups.nth(2).getByRole("link")).toHaveText([
    "Connected devices",
    "Security",
  ]);

  // Following a rail link moves the breadcrumb section with the pane.
  await groups
    .nth(2)
    .getByRole("link", { name: "Security", exact: true })
    .click();
  await expect(page).toHaveURL(/section=security/);
  await expect(header.locator("h1")).toHaveText("Security");
  await expect(dialog.locator("h1")).toHaveCount(1);
  await expect(
    rail.getByRole("link", { name: "Security", exact: true }),
  ).toHaveAttribute("aria-current", "page");
});

test("wide Settings search filters parts with their section and jumps to the match", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Settings search is wide only");
  // Start on Updates so the jump has to switch sections.
  await page.goto("/settings?section=updates");
  const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(dialog).toBeVisible();
  const search = dialog.getByRole("searchbox", { name: "Search settings" });
  await expect(search).toBeVisible();

  // The / shortcut focuses the rail search from the section heading.
  await dialog.locator(".settings-dialog-header h1").click();
  await page.keyboard.press("/");
  await expect(search).toBeFocused();

  // Typing swaps the categorized links for matching parts, each carrying its
  // section as a subtitle.
  await search.fill("text size");
  const hits = dialog.locator(".settings-search-hit");
  await expect(hits).toHaveCount(1);
  await expect(hits.locator(".settings-search-hit-title")).toHaveText(
    "Text size",
  );
  await expect(hits.locator(".settings-search-hit-category")).toHaveText(
    "Appearance",
  );
  await expect(dialog.locator(".settings-nav-group")).toHaveCount(0);

  // Choosing the result switches to its section and scrolls the part into
  // view, flashing the anchor so the eye finds it.
  const pane = dialog.locator(".settings-dialog-pane");
  await hits.first().click();
  const anchor = page.locator("#setting-text-size");
  await expect(anchor).toHaveClass(/settings-anchor-flash/);
  await expect(page).toHaveURL(/section=appearance/);
  await expect(dialog.locator(".settings-dialog-header h1")).toHaveText(
    "Appearance",
  );
  await expect
    .poll(() => pane.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  await expect
    .poll(async () => {
      const part = await anchor.boundingBox();
      const paneBox = await pane.boundingBox();
      return (
        part !== null &&
        paneBox !== null &&
        part.y >= paneBox.y - 1 &&
        part.y + part.height <= paneBox.y + paneBox.height + 1
      );
    })
    .toBe(true);

  // Escape clears a live search first; a second press closes the dialog.
  await search.focus();
  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("");
  await expect(hits).toHaveCount(0);
  await expect(dialog.locator(".settings-nav-group")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("wide Settings search jumps cleanly to the Contrast and Controls parts", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Settings search is wide only");
  await page.goto("/settings?section=appearance");
  const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(dialog).toBeVisible();
  const search = dialog.getByRole("searchbox", { name: "Search settings" });
  const hits = dialog.locator(".settings-search-hit");

  // "contrast" finds the Contrast part, now in its own section.
  await search.fill("contrast");
  await expect(hits).toHaveCount(1);
  await expect(hits.locator(".settings-search-hit-title")).toHaveText(
    "Contrast",
  );
  await expect(hits.locator(".settings-search-hit-category")).toHaveText(
    "Contrast",
  );
  await hits.first().click();
  await expect(page).toHaveURL(/section=contrast/);
  await expect(dialog.locator(".settings-dialog-header h1")).toHaveText(
    "Contrast",
  );
  await expect(
    dialog.getByRole("group", { name: "App contrast", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#setting-contrast")).toHaveClass(
    /settings-anchor-flash/,
  );

  // "haptic" finds the Haptic feedback part under Controls.
  await search.fill("haptic");
  await expect(hits).toHaveCount(1);
  await expect(hits.locator(".settings-search-hit-title")).toHaveText(
    "Haptic feedback",
  );
  await expect(hits.locator(".settings-search-hit-category")).toHaveText(
    "Controls",
  );
  await hits.first().click();
  await expect(page).toHaveURL(/section=controls/);
  await expect(dialog.locator(".settings-dialog-header h1")).toHaveText(
    "Controls",
  );
  await expect(
    page.getByRole("switch", { name: "Haptic feedback" }),
  ).toBeVisible();
  await expect(page.locator("#setting-haptics")).toHaveClass(
    /settings-anchor-flash/,
  );
});

test("wide Settings search finds the Connected devices parts", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Settings search is wide only");
  await page.goto("/settings?section=appearance");
  const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(dialog).toBeVisible();
  const search = dialog.getByRole("searchbox", { name: "Search settings" });
  const hits = dialog.locator(".settings-search-hit");

  // "signed-in" finds the Signed-in devices part under Connected devices.
  await search.fill("signed-in");
  await expect(hits).toHaveCount(1);
  await expect(hits.locator(".settings-search-hit-title")).toHaveText(
    "Signed-in devices",
  );
  await expect(hits.locator(".settings-search-hit-category")).toHaveText(
    "Connected devices",
  );
  await hits.first().click();
  await expect(page).toHaveURL(/section=devices/);
  await expect(dialog.locator(".settings-dialog-header h1")).toHaveText(
    "Connected devices",
  );
  await expect(
    page.getByRole("heading", { name: "Signed-in devices", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#setting-devices")).toHaveClass(
    /settings-anchor-flash/,
  );

  // "sign in device" finds the owner-only Sign in device action.
  await search.fill("sign in device");
  await expect(hits).toHaveCount(1);
  await expect(hits.locator(".settings-search-hit-title")).toHaveText(
    "Sign in device",
  );
  await expect(hits.locator(".settings-search-hit-category")).toHaveText(
    "Connected devices",
  );
});

test("wide Settings search hides owner-only Security parts from staff", async ({
  page,
  isMobile,
  demoApi,
}) => {
  test.skip(isMobile, "Settings search is wide only");
  await page.goto("/settings?section=appearance");
  const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(dialog).toBeVisible();
  const search = dialog.getByRole("searchbox", { name: "Search settings" });
  const hits = dialog.locator(".settings-search-hit");

  // The owner's search lists the owner-only Security parts.
  await search.fill("staff");
  await expect(hits).toHaveCount(2);
  await expect(hits.locator(".settings-search-hit-title")).toHaveText([
    "Staff sign-in codes",
    "Staff",
  ]);
  await expect(hits.locator(".settings-search-hit-category")).toHaveText([
    "Security",
    "Security",
  ]);

  // A staff signer never sees them: the same query matches nothing.
  const { user } = (await (await demoApi.request("/api/auth/me")).json()) as {
    user: Record<string, unknown>;
  };
  await signInAsStaff(page, user, {
    id: "33333333-3333-4333-8333-333333333333",
    name: "Stock viewer",
    permissions: ["stock.view"],
  });
  await page.reload();
  await expect(dialog).toBeVisible();
  await search.fill("staff");
  await expect(hits).toHaveCount(0);
  await expect(dialog.locator(".settings-search-empty")).toHaveText(
    "No settings match your search.",
  );

  // The Security parts a staff signer may reach still match under their section.
  await search.fill("security");
  await expect(hits).toHaveCount(2);
  await expect(hits.locator(".settings-search-hit-title")).toHaveText([
    "Account",
    "Sign out",
  ]);
});

test("Settings management opens a work page and returns to Security", async ({
  page,
  isMobile,
}) => {
  await page.goto("/settings?section=security");
  // Staff registration left the app (it happens in the owner's channel), so
  // the management work page this opens is the work-role form.
  const addRole = page.getByRole("button", {
    name: "Add work role",
    exact: true,
  });
  await addRole.scrollIntoViewIfNeeded();
  const pane = page.locator(".settings-dialog-pane");
  const before = isMobile
    ? 0
    : await pane.evaluate((element) => element.scrollTop);
  await addRole.click();
  const form = page.locator('[data-work-page="work-role"]');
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
  // walk starts there so the three floating controls that follow are read as
  // the next stops instead of being assumed.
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

  // Section 2.0: the three hosts are siblings that follow the page column, so
  // Tab reaches the bottom Search circle, then the register's Filter / Sort
  // circle, then the floating action at the corner, matching the top-to-bottom
  // layout of the screen.
  await page.keyboard.press("Tab");
  await expect(
    page.locator(".mobile-search-host .mobile-search-circle"),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.locator(".mobile-filter-action-host .mobile-filter-circle"),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.locator(".mobile-primary-action-host .page-primary-action"),
  ).toBeFocused();
});

test("wide work pages keep Back, title and actions on the sticky top row", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The top-parallel action row is the wide presentation");
  await page.setViewportSize({ width: 1440, height: 480 });
  expect(
    await page.evaluate(
      () => matchMedia("(hover: hover) and (pointer: fine)").matches,
    ),
    "the wide project has a desktop hover and pointer profile",
  ).toBe(true);
  expect(isMobile, "the wide project fixture stays desktop").toBe(false);

  await page.goto("/orders?task=new");
  const form = orderFormPage(page);
  await expect(form).toBeVisible();
  const heading = form.locator(
    '.work-page-heading[data-work-page-actions="true"]',
  );
  const actions = heading.locator(
    '.work-page-actions[data-placement="header"]',
  );
  const back = heading.getByRole("button", { name: "Back", exact: true });
  const title = heading.getByRole("heading", {
    name: "New order",
    exact: true,
  });
  const save = actions.getByRole("button", { name: "Save order", exact: true });
  const scroller = page.locator(SCROLL_CONTAINER).first();
  await expect(heading).toBeVisible();
  await expect(back).toHaveAttribute("data-shape", "circle");
  await expect(save).toHaveAttribute("form", "order-form-fields");
  await expect(
    form.locator('.work-page-actions[data-placement="footer"]'),
  ).toHaveCount(0);

  const [backBox, titleBox, actionsBox] = await Promise.all([
    back.boundingBox(),
    title.boundingBox(),
    actions.boundingBox(),
  ]);
  expect(backBox).not.toBeNull();
  expect(titleBox).not.toBeNull();
  expect(actionsBox).not.toBeNull();
  if (backBox && titleBox && actionsBox) {
    const backCenter = backBox.y + backBox.height / 2;
    const titleCenter = titleBox.y + titleBox.height / 2;
    const actionsCenter = actionsBox.y + actionsBox.height / 2;
    expect(Math.abs(backCenter - titleCenter)).toBeLessThanOrEqual(1);
    expect(Math.abs(actionsCenter - titleCenter)).toBeLessThanOrEqual(1);
    expect(backBox.x + backBox.width).toBeLessThanOrEqual(titleBox.x);
    expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(actionsBox.x);
  }

  await expect
    .poll(async () => {
      const metrics = await heading.evaluate((element) => {
        const root = document.querySelector<HTMLElement>(".app-shell-root");
        return Number.parseFloat(
          root
            ? getComputedStyle(root).getPropertyValue("--work-heading-h")
            : "0",
        );
      });
      return metrics;
    })
    .toBeGreaterThan(0);
  const surface = await heading.evaluate((element) => {
    const style = getComputedStyle(element);
    const scroller = element.closest<HTMLElement>(".shell-scroll");
    return {
      position: style.position,
      top: style.top,
      background: style.backgroundColor,
      pageBackground: getComputedStyle(document.body).backgroundColor,
      borderWidth: style.borderBottomWidth,
      backdrop: style.backdropFilter,
      headingHeight: element.getBoundingClientRect().height,
      scrollPaddingTop: scroller
        ? Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop)
        : 0,
    };
  });
  expect(surface.position).toBe("sticky");
  expect(surface.top).toBe("0px");
  expect(surface.background).toBe(surface.pageBackground);
  expect(surface.borderWidth).toBe("1px");
  expect(surface.backdrop).toBe("none");
  expect(surface.scrollPaddingTop).toBeCloseTo(surface.headingHeight + 12, 0);

  await scroller.evaluate((element) => {
    element.scrollTop = 600;
  });
  await expect
    .poll(async () => {
      const headingBox = await heading.boundingBox();
      const scrollerBox = await scroller.boundingBox();
      if (!headingBox || !scrollerBox) return null;
      return Math.abs(headingBox.y - scrollerBox.y);
    })
    .toBeLessThanOrEqual(1);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("narrow wide action groups keep full labels on one line", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The scrollable wide action group needs a PC viewport");
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto("/packing");
  await expect(page.locator(".record-link").first()).toBeVisible();
  await page.locator(".record-link").first().click();
  const detail = page.locator('[data-work-page="packing-detail"]');
  await expect(detail).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.dataset.textSize = "150";
    document.documentElement.setAttribute("data-text-large", "");
    document.documentElement.style.setProperty("--text-scale", "1.5");
  });
  const openSidebar = page.getByRole("button", {
    name: "Open sidebar",
    exact: true,
  });
  if (await openSidebar.count()) await openSidebar.click();

  const heading = detail.locator(
    '.work-page-heading[data-work-page-actions="true"]',
  );
  const group = heading.locator('.work-page-actions[data-placement="header"]');
  await expect(group).toBeVisible();
  await expect(group).toHaveCSS("overflow-x", "auto");
  const metrics = await group.evaluate((element) => {
    const scroller = element.closest(".shell-scroll");
    return {
      needsInnerScroll: element.scrollWidth > element.clientWidth,
      outerOverflow: scroller ? scroller.scrollWidth - scroller.clientWidth : 0,
      firstActionStart: element
        .querySelector('[data-slot="button"]')
        ?.getBoundingClientRect().left,
      groupStart: element.getBoundingClientRect().left,
      labels: Array.from(element.querySelectorAll('[data-slot="button"]'))
        .filter((button) => (button.textContent ?? "").trim().length > 0)
        .map((button) => {
          const buttonStyle = getComputedStyle(button);
          const buttonBox = button.getBoundingClientRect();
          const lines = new Set<number>();
          const walker = document.createTreeWalker(
            button,
            NodeFilter.SHOW_TEXT,
          );
          let text = walker.nextNode();
          while (text) {
            if (text.nodeValue?.trim()) {
              const range = document.createRange();
              range.selectNodeContents(text);
              for (const rect of range.getClientRects()) {
                if (rect.width > 0 && rect.height > 0) {
                  lines.add(Math.round(rect.y));
                }
              }
              range.detach();
            }
            text = walker.nextNode();
          }
          return {
            text: button.textContent?.trim(),
            whiteSpace: buttonStyle.whiteSpace,
            lines: lines.size,
            width: buttonBox.width,
          };
        }),
    };
  });
  // This seeded three-action detail really needs the inner action scroller.
  expect(metrics.needsInnerScroll).toBe(true);
  expect(metrics.outerOverflow).toBeLessThanOrEqual(1);
  expect(metrics.firstActionStart).not.toBeUndefined();
  expect(metrics.firstActionStart).toBeGreaterThanOrEqual(
    metrics.groupStart - 0.5,
  );
  expect(metrics.labels.length).toBeGreaterThanOrEqual(3);
  for (const label of metrics.labels) {
    expect(
      label.text?.length,
      "every action retains its full label",
    ).toBeGreaterThan(3);
    expect(
      label.whiteSpace,
      `${label.text}: text never breaks into letters`,
    ).toBe("nowrap");
    expect(label.lines, `${label.text}: all words stay on one line`).toBe(1);
    expect(
      label.width,
      `${label.text}: keeps its full pill width`,
    ).toBeGreaterThan(70);
  }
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
  await expect(
    page.locator('.work-page-actions[data-placement="footer"]'),
  ).toBeVisible();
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
