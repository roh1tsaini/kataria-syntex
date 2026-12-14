import {
  test,
  expect,
  newReceipt,
  openReceiptEdit,
  openReceiptHistory,
  receiptDetailPage,
  receiptRows,
  searchAndSettle,
} from "./fixtures/app";
import { openTab } from "./fixtures/work-tab";

const SCROLL_CONTAINER =
  ".shell-tab-pane.shell-scroll:visible, .shell-scroll:visible";

test("empty registers keep one create action", async ({ page }) => {
  await page.route("**/api/overview?*", async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as {
      summary: { raw: Record<string, unknown> | null; [k: string]: unknown };
      raw: {
        entries: unknown[];
        stock: Record<string, unknown>;
        [k: string]: unknown;
      } | null;
      [k: string]: unknown;
    };
    await route.fulfill({
      json: {
        ...body,
        summary: {
          ...body.summary,
          raw: body.summary.raw
            ? {
                total: 0,
                actionable: 0,
                knownKg: 0,
                unweighedCount: 0,
                supplierCount: 0,
              }
            : null,
        },
        raw: body.raw
          ? {
              ...body.raw,
              entries: [],
              stock: {},
              nextCursor: null,
              prevCursor: null,
            }
          : null,
      },
    });
  });
  await page.route("**/api/raw-material/register?**", (route) =>
    route.fulfill({
      json: {
        entries: [],
        stock: {},
        summary: {
          count: 0,
          total: 0,
          knownKg: 0,
          unweighedCount: 0,
          supplierCount: 0,
        },
        facets: { suppliers: [], owners: [], deniers: [] },
        nextCursor: null,
        prevCursor: null,
      },
    }),
  );
  for (const path of ["/", "/raw-material"]) {
    await page.goto(path);
    await expect(
      page.getByText(
        path === "/" ? /No receipts yet/ : "No yarn received yet",
        { exact: true },
      ),
    ).toBeVisible();
    const create = page.getByRole("button", {
      name: "New receipt",
      exact: true,
    });
    await expect(create).toHaveCount(1);
    await expect(create).toBeEnabled();
    await expect(
      page.getByRole("button", { name: "Add first entry", exact: true }),
    ).toHaveCount(0);
    if (path === "/raw-material") {
      // The header owns the only create action, so the empty state adds none.
      const empty = page
        .locator('[data-slot="empty"]')
        .filter({ visible: true });
      await expect(empty).toHaveCount(1);
      await expect(empty.getByRole("button")).toHaveCount(0);
    }
    await create.click();
    await expect(page.locator('[data-work-page="receipt"]')).toBeVisible();
  }
});

test("work pages are normal pages: heading, Back, no dialog and no scrim", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  await expect(receiptRows(page)).toHaveCount(8);
  await expect(
    receiptRows(page)
      .first()
      .getByRole("button", { name: /^Details for / }),
  ).toHaveCount(1);
  await expect(
    receiptRows(page)
      .first()
      .locator(".receipt-footer, td:last-child")
      .getByRole("button", { name: /^Details for / }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "New receipt", exact: true }).click();

  const form = page.locator('[data-work-page="receipt"]');
  await expect(form).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "New receipt" }),
  ).toBeVisible();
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
    page.getByRole("searchbox", { name: "Search raw material entries" }),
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
  await expect(page).toHaveURL(/\/raw-material$/);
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
      page.getByRole("searchbox", { name: "Search raw material entries" }),
    ).toBeVisible();
  }
});

test("nested stock page returns to the receipt draft", async ({ page }) => {
  const form = await newReceipt(page, "NESTED-DRAFT-1");
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  await expect(form).toBeHidden();

  const search = page.getByRole("searchbox", {
    name: "Search raw material entries",
  });
  const rows = await searchAndSettle(
    page,
    search,
    receiptRows(page),
    "NESTED-DRAFT-1",
  );
  await openReceiptEdit(page, rows);
  const edit = page.locator('[data-work-page="receipt"]');
  await expect(edit).toBeVisible();
  await edit.getByLabel("Lot number", { exact: false }).fill("NESTED-DRAFT-99");

  await edit
    .getByRole("button", {
      name: "Stock",
      exact: true,
    })
    .click();
  const stock = page.locator('[data-work-page="receipt-stock"]');
  await expect(stock).toBeVisible();
  await expect(edit).toBeHidden();
  await expect(
    stock.getByRole("heading", { name: "Receipt stock" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  // Back returns to the receipt draft with the typed value intact.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(stock).toBeHidden();
  await expect(edit).toBeVisible();
  await expect(edit.getByLabel("Lot number", { exact: false })).toHaveValue(
    "NESTED-DRAFT-99",
  );
});

test("browser Back returns through the task and Forward reopens it", async ({
  page,
}) => {
  const wide = (page.viewportSize()?.width ?? 0) >= 768;
  // A shorter window lets the eight compact demo rows scroll the page.
  if (wide) await page.setViewportSize({ width: 1440, height: 720 });
  await page.goto("/raw-material");
  await expect(receiptRows(page)).toHaveCount(8);
  // The page scrolls the register on every layout.
  const scroll = page.locator(SCROLL_CONTAINER).first();
  await scroll.evaluate((element) => {
    element.scrollTop = 180;
  });
  const savedScroll = await scroll.evaluate((element) => element.scrollTop);
  expect(savedScroll).toBeGreaterThan(100);

  // A visible row action keeps the scrolled context. Clicking the offscreen
  // header action would first scroll it into view, legitimately saving zero.
  await receiptRows(page)
    .nth(wide ? 3 : 0)
    .getByRole("button", { name: /^Details for / })
    .click();
  const detail = receiptDetailPage(page);
  await expect(detail).toBeVisible();
  const taskHref = page.url();
  await expect(scroll).toHaveJSProperty("scrollTop", 0);

  await page.goBack();
  await expect(detail).toBeHidden();
  await expect(receiptRows(page).first()).toBeVisible();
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
  await page.goto("/raw-material");
  if (!isMobile) {
    await openTab(page, "Masters");
    await page.getByRole("tab", { name: "Raw material", exact: true }).click();
  }
  await expect(receiptRows(page)).toHaveCount(8);

  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const form = page.locator('[data-work-page="receipt"]');
  const net = form.getByLabel("Net weight", { exact: false });
  await net.fill("10");
  await net.blur();
  await form.getByRole("button", { name: "More details", exact: true }).click();
  await form.getByLabel("Lot number", { exact: false }).fill("UNSAFE-BACK-1");

  let posts = 0;
  await page.route("**/api/raw-material", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    posts += 1;
    if (posts === 1) return route.abort("failed");
    return route.fallback();
  });
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  await expect(
    form.getByText(
      "Save not confirmed. Check its status before trying again.",
      {
        exact: true,
      },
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
    await expect(page).toHaveURL(/task=receipt.new/);
    await expect(form).toHaveAttribute("data-save-identity", "original");
    await expect(form.getByLabel("Lot number", { exact: false })).toHaveValue(
      "UNSAFE-BACK-1",
    );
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
  await expect(form.getByLabel("Lot number", { exact: false })).toHaveValue(
    "UNSAFE-BACK-1",
  );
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
  await expect(page).toHaveURL(/\/raw-material\?task=receipt.new/);
  if (!isMobile)
    await expect(
      page
        .getByText("Finish or check the pending save before leaving.")
        .first(),
    ).toBeVisible();

  if (!isMobile) {
    await page
      .getByRole("button", { name: "New work tab" })
      .evaluate((element) => (element as HTMLButtonElement).click());
    await expect(
      page.getByRole("menu", { name: "New work tab pages" }),
    ).toHaveCount(0);
    // Work-tab selection cannot either.
    const strip = page.getByRole("tablist", {
      name: "Open work pages",
      includeHidden: true,
    });
    await strip
      .getByRole("tab", { name: "Masters", exact: true, includeHidden: true })
      .evaluate((element) => (element as HTMLButtonElement).click());
    await expect(page).toHaveURL(/\/raw-material\?task=receipt.new/);

    // Company switching cannot either.
    const company = page.getByRole("combobox", { name: /^Company:/ }).first();
    await company.click();
    await page
      .getByRole("option", { name: "Second demo company", exact: true })
      .click();
    await expect(company).toContainText("Kataria Syntex");
    await expect(page).toHaveURL(/\/raw-material\?task=receipt.new/);
  }

  // Settings navigation cannot either.
  await page.keyboard.press("Control+,");
  await expect(page).toHaveURL(/\/raw-material\?task=receipt.new/);

  // The original save can be retried after reconciliation.
  await form
    .getByRole("button", { name: "Retry original save", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Raw material", exact: true }),
  ).toBeVisible();
  const rows = await searchAndSettle(
    page,
    page.getByRole("searchbox", { name: "Search raw material entries" }),
    receiptRows(page),
    "UNSAFE-BACK-1",
  );
  await expect(rows).toHaveCount(1);
});

test("a long company picker cannot cover or discard an unresolved save", async ({
  page,
  demoApi,
  isMobile,
}) => {
  for (let index = 0; index < 4; index += 1) {
    const response = await demoApi.request("http://demo.test/api/companies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: `ZZ Extra company ${index + 1}` }),
    });
    expect(response.status).toBe(201);
  }
  await page.goto("/raw-material");
  await expect(receiptRows(page)).toHaveCount(8);
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const form = page.locator('[data-work-page="receipt"]');
  const net = form.getByLabel("Net weight", { exact: false });
  await net.fill("10");
  await net.blur();
  await form.getByRole("button", { name: "More details", exact: true }).click();
  await form
    .getByLabel("Lot number", { exact: false })
    .fill("PROTECTED-COMPANY-PICK");
  await page.route("**/api/raw-material", async (route) => {
    if (route.request().method() === "POST") return route.abort("failed");
    return route.fallback();
  });
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  await expect(
    form.getByRole("button", { name: "Retry original save", exact: true }),
  ).toBeVisible();
  await form.evaluate((element) =>
    element.setAttribute("data-save-identity", "original"),
  );
  if (isMobile) {
    await expect(
      page.getByRole("button", { name: "Back", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Open navigation", exact: true }),
    ).toHaveCount(0);
  } else {
    const companyTrigger = page.locator(
      ".shell-sidebar .company-switcher:visible",
    );
    await companyTrigger.click();
    await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
    await page
      .getByRole("option", { name: "Second demo company", exact: true })
      .click();
    await expect(companyTrigger).toContainText("Kataria Syntex");
    await expect(
      page
        .getByText("Finish or check the pending save before leaving.")
        .first(),
    ).toBeVisible();
  }
  await page.goBack();
  await expect(form).toBeVisible();
  await expect(form).toHaveAttribute("data-save-identity", "original");
  await expect(form.getByLabel("Lot number", { exact: false })).toHaveValue(
    "PROTECTED-COMPANY-PICK",
  );
});

test("Settings follows section history and keyboard access at each width", async ({
  page,
  isMobile,
}) => {
  if (!isMobile) {
    await page.goto("/raw-material");
    const search = page.getByRole("searchbox", {
      name: "Search raw material entries",
    });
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
    await expect(page).toHaveURL(/\/raw-material$/);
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
  await page.goto("/raw-material");
  await expect(receiptRows(page)).toHaveCount(8);
  await page.keyboard.press("Control+,");
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true }),
  ).toBeVisible();

  await page.goto("/raw-material");
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const form = page.locator('[data-work-page="receipt"]');
  const net = form.getByLabel("Net weight", { exact: false });
  await net.fill("10");
  await net.blur();
  await form.getByRole("button", { name: "More details", exact: true }).click();
  await form.getByLabel("Lot number", { exact: false }).fill("UNSAFE-COMMA-1");
  let posts = 0;
  await page.route("**/api/raw-material", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    posts += 1;
    return route.abort("failed");
  });
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  await expect(
    form.getByText(
      "Save not confirmed. Check its status before trying again.",
      {
        exact: true,
      },
    ),
  ).toBeVisible();
  await page.keyboard.press("Control+,");
  await expect(page).toHaveURL(/\/raw-material\?task=receipt.new/);
  expect(posts).toBe(1);
});

test("deep-link ?entry=<id> opens the receipt page and consumes the parameter", async ({
  page,
  demoApi,
}) => {
  const response = await demoApi.request(
    "/api/raw-material?company=demo-company",
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    entries: Array<{ id: string; lotNo: string | null }>;
  };
  const entry = body.entries.find((item) => item.lotNo);
  expect(entry).toBeTruthy();

  await page.goto(`/raw-material?entry=${entry?.id}`);
  await expect(page.locator('[data-work-page="receipt-detail"]')).toBeVisible();
  await expect(page).not.toHaveURL(/entry=/);
  await expect(page).toHaveURL(/task=receipt-detail\./);
});

test("history opens as a normal page with restore behind a confirmation", async ({
  page,
}) => {
  await page.goto("/raw-material");
  await expect(receiptRows(page)).toHaveCount(8);
  await openReceiptHistory(page, receiptRows(page).first());
  const history = page.locator('[data-work-page="receipt-history"]');
  await expect(history).toBeVisible();
  await expect(
    history.getByRole("heading", { name: "Change history" }),
  ).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "Change history", exact: true }),
  ).toHaveCount(0);

  const previous = history.getByRole("listitem").filter({
    has: page.getByText("Version 1", { exact: true }),
  });
  await previous.getByRole("button", { name: "Show details" }).click();
  await previous
    .getByRole("button", { name: "Restore version 1" })
    .first()
    .click();
  const confirm = page.getByRole("alertdialog", { name: "Restore version 1?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(history).toBeVisible();

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(history).toBeHidden();
  await expect(receiptRows(page).first()).toBeVisible();
});

test("a stale receipt link explains the missing receipt and returns to the register", async ({
  page,
}) => {
  await page.goto(
    "/raw-material?task=stock.00000000-0000-4000-8000-000000000000",
  );
  const missing = page.locator('[data-work-page="missing-receipt"]');
  await expect(
    missing.getByRole("heading", { name: "Receipt not found" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page).not.toHaveURL(/task=/);
});

test("phone bottom controls follow the page in keyboard order", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone keyboard order");
  await page.goto("/raw-material");
  await expect(receiptRows(page).first()).toBeVisible();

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
  await page.goto("/raw-material");
  await expect(receiptRows(page).first()).toBeVisible();
  await receiptRows(page)
    .first()
    .locator(".record-link, .receipt-title")
    .click();
  await expect(receiptDetailPage(page)).toBeVisible();
  await expect(page.locator(".work-page-actions")).toBeVisible();
  const detailGap = await saveBarGap(page);
  expect(detailGap, "a short receipt page docks its bar").not.toBeNull();
  expect(
    Math.abs(detailGap ?? 99),
    "the bar sits on the bottom edge",
  ).toBeLessThanOrEqual(1);

  await page.goto("/raw-material");
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const form = page.locator('[data-work-page="receipt"]');
  await expect(form).toBeVisible();
  await expect(form.locator(".work-page-actions")).toBeVisible();
  const formGap = await saveBarGap(page);
  expect(formGap, "a short form docks its bar").not.toBeNull();
  expect(
    Math.abs(formGap ?? 99),
    "the form's bar sits on the bottom edge",
  ).toBeLessThanOrEqual(1);
});
