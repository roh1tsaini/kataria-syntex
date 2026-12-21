import { expect, registerRows, test } from "./fixtures/app";
import { choose } from "./fixtures/choose";
import { closeFilterSheet } from "./fixtures/filter-sheet";
import { openRowSheet, saveRowSheet } from "./fixtures/row-sheet";

const THEMES = ["light", "dark"] as const;

for (const theme of THEMES) {
  test(`${theme}: analysis switches its three tabs, keeps the summary strip and shows quantities only`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/analysis");
    await expect(
      page.getByRole("heading", { name: "Match & Analysis", level: 1 }),
    ).toBeVisible();
    const summary = page.getByLabel("Analysis summary", { exact: true });
    await expect(summary).toContainText("Pending at job workers");
    await expect(summary).toContainText("Overdue sends");
    await expect(summary).toContainText("Packed stock");
    await expect(summary).toContainText("Unmatched alerts");
    const alerts = page.locator("a.analysis-alert");
    await expect(alerts.first()).toBeVisible();
    await expect(
      summary
        .locator(".metric")
        .filter({ hasText: "Unmatched alerts" })
        .locator(".metric-value"),
    ).toHaveText(String(await alerts.count()));

    const views = page.getByRole("group", { name: "Analysis views" });
    const balance = views.getByRole("button", {
      name: "Job Worker Balance",
      exact: true,
    });
    const flow = views.getByRole("button", {
      name: "Order Flow Trace",
      exact: true,
    });
    const packing = views.getByRole("button", {
      name: "Packing & Godown Match",
      exact: true,
    });
    await expect(balance).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("heading", {
        name: "Job worker balances",
        exact: true,
      }),
    ).toBeVisible();
    const rows = registerRows(page);
    await expect(
      rows.filter({ hasText: "Surat Dye Works" }).first(),
    ).toBeVisible();
    await expect(rows.filter({ hasText: "KS-JW-150" }).first()).toBeVisible();

    // Quantities only: the screen never prints money or rates.
    await expect(page.getByText("₹", { exact: false })).toHaveCount(0);
    await expect(page.getByText("Amount", { exact: true })).toHaveCount(0);

    await flow.click();
    await expect(page).toHaveURL(/tab=order_flow/);
    await expect(flow).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("heading", { name: "Order flow", exact: true }),
    ).toBeVisible();
    const firstFlow = page
      .getByRole("list", { name: /Quantity flow for ORD-/ })
      .first();
    await expect(firstFlow).toBeVisible();
    for (const stage of [
      "Ordered",
      "Sent",
      "Received",
      "Packed",
      "Dispatched",
      "Pending",
    ]) {
      await expect(firstFlow.getByText(stage, { exact: true })).toBeVisible();
    }

    await packing.click();
    await expect(page).toHaveURL(/tab=packing_godown/);
    await expect(packing).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("heading", {
        name: "Packing and godown",
        exact: true,
      }),
    ).toBeVisible();
    const ledger = page.locator(".analysis-ledger");
    await expect(ledger).toContainText("Sent to job work");
    await expect(ledger).toContainText("Received");
    await expect(ledger).toContainText("Packed");
    await expect(ledger).toContainText("On challan");
    await expect(rows.first()).toContainText(/Lot /);
  });

  test(`${theme}: each analysis alert opens the record it names`, async ({
    page,
    isMobile,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/analysis");
    const alerts = page.locator("a.analysis-alert");

    const overdue = alerts
      .filter({ hasText: "Overdue send" })
      .filter({ hasText: "JW1-1" });
    await expect(overdue).toBeVisible();
    await overdue.click();
    await expect(
      page.locator('[data-work-page="job-work-send-detail"]'),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: "JW1-1 · Surat Dye Works",
        exact: true,
      }),
    ).toBeVisible();
    await page.goBack();
    await expect(
      page.getByRole("heading", { name: "Match & Analysis", level: 1 }),
    ).toBeVisible();

    const reject = alerts
      .filter({ hasText: "Reject" })
      .filter({ hasText: "JWR-1" });
    await expect(reject).toBeVisible();
    await reject.click();
    await expect(
      page.locator('[data-work-page="job-work-receive-detail"]'),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: "JWR-1 · Surat Dye Works",
        exact: true,
      }),
    ).toBeVisible();
    await page.goBack();
    await expect(
      page.getByRole("heading", { name: "Match & Analysis", level: 1 }),
    ).toBeVisible();

    // A standalone packing entry has no order or receive link, so it raises
    // the unmatched packing alert this step follows.
    await page.goto("/packing?task=new");
    const packingForm = page.locator('[data-work-page="packing-form"]');
    await expect(packingForm).toBeVisible();
    const lotSummary = packingForm.getByRole("button", {
      name: "Lot, shade and denier",
      exact: true,
    });
    if ((await lotSummary.getAttribute("aria-expanded")) !== "true")
      await lotSummary.click();
    await packingForm
      .getByLabel("Lot number", { exact: true })
      .fill("KS-UNMATCHED-1");
    if (isMobile) {
      // A new packing on phone starts empty: the first box comes from Add box.
      const box = await openRowSheet(
        page,
        packingForm.getByRole("button", { name: "Add box", exact: true }),
        "Add box",
      );
      await box.getByLabel("Gross weight", { exact: true }).fill("5");
      await box.getByLabel("Cones", { exact: true }).fill("5");
      await saveRowSheet(box, "Add box");
    } else {
      const card = packingForm.locator("tr.entry-row").first();
      await card.getByLabel("Gross weight", { exact: true }).fill("5");
      await card.getByLabel("Cones", { exact: true }).fill("5");
    }
    await page
      .getByRole("button", { name: "Save packing", exact: true })
      .click();
    await expect(packingForm).toBeHidden();

    await page.goto("/analysis");
    const unmatched = page
      .locator("a.analysis-alert")
      .filter({ hasText: "Unmatched packing" });
    await expect(unmatched).toHaveCount(1);
    await unmatched.click();
    await expect(
      page.locator('[data-work-page="packing-detail"]'),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "KS-UNMATCHED-1", exact: true }),
    ).toBeVisible();
  });
}

test("a masters.manage-only user can open Match & Analysis", async ({
  page,
  demoApi,
}) => {
  const { user } = (await (await demoApi.request("/api/auth/me")).json()) as {
    user: Record<string, unknown>;
  };
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        user: {
          ...user,
          role: "staff",
          workRole: {
            id: "55555555-5555-4555-8555-555555555555",
            name: "Masters only",
            permissions: ["masters.manage"],
            allWorkPermissions: false,
            version: 1,
          },
        },
      },
    }),
  );
  await page.goto("/analysis");
  await expect(
    page.getByRole("heading", { name: "Match & Analysis", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByLabel("Analysis summary", { exact: true }),
  ).toBeVisible();
});

test("a stock.view-only user can open Match & Analysis", async ({
  page,
  demoApi,
}) => {
  const { user } = (await (await demoApi.request("/api/auth/me")).json()) as {
    user: Record<string, unknown>;
  };
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        user: {
          ...user,
          role: "staff",
          workRole: {
            id: "55555555-5555-4555-8555-555555555555",
            name: "Stock viewer",
            permissions: ["stock.view"],
            allWorkPermissions: false,
            version: 1,
          },
        },
      },
    }),
  );
  await page.goto("/analysis");
  await expect(
    page.getByRole("heading", { name: "Match & Analysis", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByLabel("Analysis summary", { exact: true }),
  ).toBeVisible();
});

test("a user with no work permissions sees the account access screen", async ({
  page,
  demoApi,
}) => {
  const { user } = (await (await demoApi.request("/api/auth/me")).json()) as {
    user: Record<string, unknown>;
  };
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        user: {
          ...user,
          role: "staff",
          workRole: null,
        },
      },
    }),
  );
  await page.goto("/analysis");
  // No work permission at all: the shell gates every work page behind the
  // Account access screen, so the analysis page never mounts.
  await expect(
    page.getByRole("heading", { name: "Account access", level: 1 }),
  ).toBeVisible();
  await expect(page.getByText(/No work access is assigned/)).toBeVisible();
  await expect(
    page.getByLabel("Analysis summary", { exact: true }),
  ).toHaveCount(0);
});

test("search narrows the Order Flow Trace tab to the matching order", async ({
  page,
  isMobile,
}) => {
  await page.goto("/analysis?tab=order_flow");
  await expect(
    page.getByRole("heading", { name: "Order flow", exact: true }),
  ).toBeVisible();
  const rows = registerRows(page);
  await expect(rows.filter({ hasText: "ORD-1" }).first()).toBeVisible();
  await expect(rows.filter({ hasText: "ORD-2" }).first()).toBeVisible();

  // Phone keeps search in the shell's Search page, so only wide narrows in place.
  if (!isMobile) {
    const search = page.getByRole("searchbox", {
      name: "Search match and analysis",
    });
    await search.fill("ORD-1");
    await expect(rows.filter({ hasText: "ORD-2" })).toHaveCount(0);
    await expect(rows.filter({ hasText: "ORD-1" }).first()).toBeVisible();
    await search.fill("");
    await expect(rows.filter({ hasText: "ORD-2" }).first()).toBeVisible();
  }
});

test("date filters narrow the Job Worker Balance tab", async ({
  page,
  isMobile,
}) => {
  await page.goto("/analysis");
  await expect(
    page.getByRole("heading", { name: "Job worker balances", exact: true }),
  ).toBeVisible();
  const rows = registerRows(page);
  await expect(rows.first()).toBeVisible();
  const beforeCount = await rows.count();

  // Open the filter surface: the wide Filters popover, or the phone sheet
  // from the floating Filter / Sort circle beside the bottom-left Search
  // circle.
  const filterButton = isMobile
    ? page.getByRole("button", { name: /^Filter/ })
    : page.getByRole("button", { name: "Filters", exact: true });
  await filterButton.click();
  const surface = isMobile
    ? page.getByRole("dialog", { name: "Filter and sort", exact: true })
    : page.locator('[data-slot="menu-content"][aria-label="Filters"]');
  await expect(surface).toBeVisible();

  // A From date of today excludes every seeded send and receive.
  const fromDate = surface.getByLabel("From date", { exact: true });
  if (isMobile) {
    // The phone date field is readonly: it opens the calendar dialog, where
    // the Today shortcut picks the date.
    await fromDate.click();
    await page
      .getByRole("dialog", { name: "Choose from date" })
      .getByRole("button", { name: "Today", exact: true })
      .click();
  } else {
    await surface
      .getByRole("menuitem", { name: "Period: Any date", exact: true })
      .click();
    const period = page.locator(
      '[data-slot="menu-content"][aria-label="Period"]',
    );
    await expect(period).toBeVisible();
    await period
      .getByRole("menuitemradio", { name: "Custom range…", exact: true })
      .click();
    const customDates = period.locator(".register-filter-custom-dates");
    const today = new Date().toISOString().slice(0, 10);
    await customDates.getByLabel("From date", { exact: true }).fill(today);
    await customDates.getByLabel("To date", { exact: true }).fill(today);
  }
  if (isMobile) await closeFilterSheet(page);
  else {
    // Base UI nested menus close one layer per Escape: Period first, Filters next.
    await page.keyboard.press("Escape");
    await expect(
      page.locator('[data-slot="menu-content"][aria-label="Period"]'),
    ).toHaveCount(0);
    await expect(surface).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await expect(surface).toHaveCount(0);

  if (isMobile) {
    // The floating circle states the active set as a figure, never by colour
    // alone: a count badge on the circle, a pressed edge and an accessible
    // name that carries the count.
    const circle = page.locator(
      ".mobile-filter-action-host .mobile-filter-circle",
    );
    await expect(circle).toHaveAttribute("data-active", "true");
    await expect(circle).toHaveAttribute(
      "aria-label",
      "Filter and sort, 1 active",
    );
    await expect(circle.locator(".mobile-filter-badge")).toHaveText("1");
    // The active filter also rides its chip row above the card.
    await expect(page.locator(".register-filter-chips")).toBeVisible();
  }

  // Every seeded record predates today, so the tab now shows the no-match state.
  await expect(
    page.getByText("No matching records", { exact: false }),
  ).toBeVisible();
  expect(await rows.count()).toBeLessThan(beforeCount);
});

test("each analysis tab sorts its rows by the chosen field", async ({
  page,
  isMobile,
}) => {
  await page.goto("/analysis");

  // Job Worker Balance: default is Pending high to low; switch to worker A to Z.
  await expect(
    page.getByRole("heading", { name: "Job worker balances", exact: true }),
  ).toBeVisible();
  const balanceRows = registerRows(page);
  await expect(balanceRows.first()).toBeVisible();

  if (isMobile) {
    await page.getByRole("button", { name: /^Filter/ }).click();
    await choose(page, "Sort by", "Job worker: A to Z");
    await closeFilterSheet(page);
  } else {
    await choose(page, "Sort records", "Job worker: A to Z");
  }
  // "In-house" sorts before "Surat Dye Works" alphabetically.
  await expect(balanceRows.first()).toContainText("In-house");

  // Order Flow Trace: switch to Order oldest first.
  await page
    .getByRole("group", { name: "Analysis views" })
    .getByRole("button", { name: "Order Flow Trace", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Order flow", exact: true }),
  ).toBeVisible();
  const flowRows = registerRows(page);
  await expect(flowRows.first()).toBeVisible();

  if (isMobile) {
    await page.getByRole("button", { name: /^Filter/ }).click();
    await choose(page, "Sort by", "Order: oldest first");
    await closeFilterSheet(page);
  } else {
    await choose(page, "Sort records", "Order: oldest first");
  }
  // ORD-1 predates ORD-2, so oldest first puts ORD-1 first.
  await expect(flowRows.first()).toContainText("ORD-1");

  // Packing & Godown Match: switch to Ready kg low to high.
  await page
    .getByRole("group", { name: "Analysis views" })
    .getByRole("button", { name: "Packing & Godown Match", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Packing and godown", exact: true }),
  ).toBeVisible();
  const packingRows = registerRows(page);
  await expect(packingRows.first()).toBeVisible();

  if (isMobile) {
    await page.getByRole("button", { name: /^Filter/ }).click();
    await choose(page, "Sort by", "Ready kg: low to high");
    await closeFilterSheet(page);
  } else {
    await choose(page, "Sort records", "Ready kg: low to high");
  }
  await expect(packingRows.first()).toBeVisible();
});
