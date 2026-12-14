import { expect, test } from "./fixtures/app";
import type { Page } from "@playwright/test";

async function fits(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
}

async function pickOption(page: Page, comboboxLabel: string, pattern: RegExp) {
  await page
    .getByRole("combobox", { name: comboboxLabel, exact: true })
    .click();
  await page.getByRole("option", { name: pattern }).first().click();
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: Reconciliation records gain yarn on arrival, compares worker figures, settles and reverses shortage, and prints A4 report`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const captured: string[] = [];
      (window as unknown as { __capturedPrints?: string[] }).__capturedPrints =
        captured;
      const descriptor = Object.getOwnPropertyDescriptor(
        HTMLIFrameElement.prototype,
        "srcdoc",
      );
      if (descriptor?.set) {
        Object.defineProperty(HTMLIFrameElement.prototype, "srcdoc", {
          configurable: true,
          get() {
            return descriptor.get?.call(this) ?? "";
          },
          set(value: string) {
            captured.push(value);
            descriptor.set?.call(this, value);
          },
        });
      }
      window.print = () => undefined;
    });

    const isPhone = (page.viewportSize()?.width ?? 1440) < 768;
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto("/job-work");
    await expect(
      page.getByRole("link", { name: "Reconciliation", exact: true }),
    ).toBeVisible();

    // 1. Record a worker arrival with explicit Gain yarn kg
    await page.getByRole("link", { name: "Received", exact: true }).click();
    await expect(page).toHaveURL(/\/job-work\/received/);
    await page
      .getByRole("button", { name: "Receive yarn", exact: true })
      .click();

    await pickOption(page, "Worker", /Surat Dye Works/i);
    await page.getByLabel("Portion 1 net kg", { exact: true }).fill("105");
    await pickOption(page, "Original send", /KS-|JW-|·/);

    await page
      .getByRole("button", { name: "Challan and notes", exact: true })
      .click();
    await page.getByLabel("Worker challan no", { exact: true }).fill("AM01307");
    await page
      .getByLabel("Worker invoice no", { exact: true })
      .fill("25020722");

    const moreSends = page.getByRole("button", {
      name: "More sends and recovery",
      exact: true,
    });
    if ((await moreSends.getAttribute("aria-expanded")) !== "true")
      await moreSends.click();
    await page.getByLabel("Portion 1 gain yarn kg", { exact: true }).fill("5");
    const yarnDetails = page.getByRole("button", {
      name: "Yarn details",
      exact: true,
    });
    if ((await yarnDetails.getAttribute("aria-expanded")) !== "true")
      await yarnDetails.click();
    await pickOption(page, "Portion 1 denier", /^150\/48$/);

    await fits(page);
    await page
      .getByRole("button", { name: "Save arrival", exact: true })
      .click();
    await expect(
      page.locator('[data-work-page="worker-arrival"]'),
    ).toBeHidden();
    await page.getByRole("button", { name: "View", exact: true }).click();

    await expect(
      page.getByText("Gain yarn: 5 kg (quantity only)").first(),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(
      page.locator('[data-work-page="worker-arrival-details"]'),
    ).toBeHidden();

    // 2. Navigate to Reconciliation and verify opening/out/returned/gain/closing
    await page
      .getByRole("link", { name: "Reconciliation", exact: true })
      .click();
    await expect(page).toHaveURL(/\/job-work\/reconciliation/);
    await expect(
      page.getByRole("heading", { name: "Quality balance", exact: true }),
    ).toBeVisible();
    const summary = page.getByLabel(/Monthly summary for Surat Dye Works/);
    await expect(summary).toBeVisible();
    await expect(summary).toContainText(/Gain yarn\s*5\s*kg/);
    await expect(
      page.getByText("Gain yarn 5 kg", { exact: true }).first(),
    ).toBeVisible();
    await expect(page.getByText(/AM01307/).first()).toBeVisible();
    await expect(page.getByText("Invoice 25020722").first()).toBeVisible();
    // A worker closing figure nobody entered yet stays a muted dash, so it
    // never reads as a recorded zero.
    await expect(
      page
        .locator("td .text-muted-foreground, dd .text-muted-foreground")
        .filter({ hasText: "-" })
        .first(),
    ).toBeVisible();
    await fits(page);

    // 3. Fill worker invoice and weight figures & verify difference + save
    await page
      .getByRole("button", { name: "Enter worker figures", exact: true })
      .click();
    const figuresPage = page.locator(
      '[data-work-page="job-reconciliation-dyer-figures"]',
    );
    await expect(figuresPage).toBeVisible();
    await expect(
      figuresPage.getByRole("heading", { name: "Worker figures", exact: true }),
    ).toBeVisible();

    await figuresPage
      .getByRole("button", { name: /Fill from arrivals/i })
      .click();
    await expect(
      figuresPage.getByLabel("Worker invoice numbers", { exact: true }),
    ).toHaveValue("25020722");
    await figuresPage
      .getByLabel("Worker report or bill", { exact: true })
      .fill("RPT-WP4");
    await figuresPage
      .getByLabel("Oil and chemical", { exact: true })
      .fill("3.5");
    await figuresPage.getByLabel("Returned to us", { exact: true }).fill("0");
    await expect(
      figuresPage.getByText(/Ours 105 kg · Difference -105 kg/).first(),
    ).toBeVisible();
    await fits(page);
    await figuresPage
      .getByRole("button", { name: "Save worker figures", exact: true })
      .click();
    await expect(page.getByText("Worker figures saved").first()).toBeVisible();
    await expect(figuresPage).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Edit worker figures", exact: true }),
    ).toBeVisible();

    // 4. Monthly shortage settlement & reversal with audit history
    await page
      .getByRole("button", { name: "Record settlement", exact: true })
      .click();
    await pickOption(page, "Quality", /150\/48/);
    await expect(
      page.getByRole("heading", {
        name: "Monthly surplus settlement",
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Goods shortage", exact: true })
      .click();
    const settlementPage = page.locator(
      '[data-work-page="job-reconciliation-settle-shortage"]',
    );
    await expect(
      settlementPage.getByRole("heading", {
        name: "Monthly shortage settlement",
        exact: true,
      }),
    ).toBeVisible();
    await settlementPage.getByLabel("Weight", { exact: true }).fill("4");
    await settlementPage
      .getByLabel("Notes", { exact: true })
      .fill("Monthly dyeing shrinkage");
    await fits(page);
    await settlementPage
      .getByRole("button", { name: "Save settlement", exact: true })
      .click();
    await expect(
      page.getByText("Monthly shortage settlement saved.").first(),
    ).toBeVisible();
    await expect(settlementPage).toBeHidden();
    await expect(
      page
        .locator("tr, li.receipt-card")
        .filter({ hasText: "150/48" })
        .filter({ hasText: "Goods shortage" })
        .first(),
    ).toBeVisible();

    await page
      .getByRole("button", { name: "Reverse 150/48 settlement", exact: true })
      .first()
      .click();
    const reversePage = page.locator(
      '[data-work-page="job-reconciliation-reverse-settlement"]',
    );
    await expect(reversePage).toBeVisible();
    await expect(
      reversePage.getByRole("heading", {
        name: "Reverse monthly settlement",
        exact: true,
      }),
    ).toBeVisible();
    await reversePage
      .getByLabel("Reason for reversal", { exact: true })
      .fill("Late bale accounted for weight");
    await fits(page);
    await reversePage
      .getByRole("button", { name: "Confirm reversal", exact: true })
      .click();
    await expect(page.getByText("Settlement reversed.").first()).toBeVisible();
    await expect(reversePage).toBeHidden();
    await page.getByRole("button", { name: /Settlement history/i }).click();
    await expect(
      page.getByText(/Reversed goods shortage/).first(),
    ).toBeVisible();

    // 5. Print A4 HTML verification & CSV download check
    if (isPhone) {
      await page
        .getByRole("button", { name: "Report actions", exact: true })
        .click();
      await page
        .getByRole("dialog", { name: "Report actions", exact: true })
        .getByRole("button", { name: "Print A4", exact: true })
        .click();
    } else {
      await page.getByRole("button", { name: "Print A4", exact: true }).click();
    }
    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            (window as unknown as { __capturedPrints?: string[] })
              .__capturedPrints?.length ?? 0,
        ),
      )
      .toBeGreaterThan(0);

    const printedHtml = await page.evaluate(
      () =>
        (
          window as unknown as { __capturedPrints?: string[] }
        ).__capturedPrints?.at(-1) ?? "",
    );
    expect(printedHtml).toContain("@page { size: A4 portrait");
    expect(printedHtml).toContain("JOB WORK RECONCILIATION");
    expect(printedHtml).toContain("AM01307");
    expect(printedHtml).toContain("25020722");
    expect(printedHtml).toContain("Oil / chemical (kg): 3.500");
    expect(printedHtml).not.toMatch(/₹/);

    const downloadPromise = page.waitForEvent("download");
    if (isPhone) {
      await page
        .getByRole("button", { name: "Report actions", exact: true })
        .click();
      await page
        .getByRole("dialog", { name: "Report actions", exact: true })
        .getByRole("button", { name: "Export CSV", exact: true })
        .click();
    } else {
      await page
        .getByRole("button", { name: "Export CSV", exact: true })
        .click();
    }
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(
      /^job-work-reconciliation-.*\.csv$/,
    );
  });
}

test("month field reads the chosen month and picks another from its grid", async ({
  page,
}) => {
  await page.goto("/job-work");
  await page.getByRole("link", { name: "Reconciliation", exact: true }).click();
  await expect(page).toHaveURL(/\/job-work\/reconciliation/);

  const field = page.getByLabel("Month", { exact: true });
  await expect(field).toBeVisible();
  // Read the clock after the page picks its month, so a month boundary cannot
  // leave the expectation one month behind.
  const base = new Date();
  const monthLabel = (offset: number) =>
    new Date(
      Date.UTC(base.getFullYear(), base.getMonth() + offset, 1),
    ).toLocaleDateString("en-IN", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
  await expect(field).toHaveValue(monthLabel(0));

  await page.getByRole("button", { name: /^Choose month,/ }).click();
  const grid = page.getByRole("grid");
  await expect(grid.getByRole("button")).toHaveCount(12);

  // Arrow keys move between months and Enter picks the focused one.
  await grid.getByRole("button", { name: monthLabel(0), exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  const next = grid.getByRole("button", { name: monthLabel(1), exact: true });
  await expect(next).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(grid).toHaveCount(0);
  await expect(field).toHaveValue(monthLabel(1));

  // The year stepper browses ahead; Escape leaves the month unchanged.
  await page.getByRole("button", { name: /^Choose month,/ }).click();
  await page.getByRole("button", { name: "Next year", exact: true }).click();
  await expect(
    grid.getByRole("button", { name: monthLabel(13), exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(grid).toHaveCount(0);
  await expect(field).toHaveValue(monthLabel(1));
});

test("the reconciliation statement keeps its settlement action inside the scroller", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/job-work/reconciliation");
  const scroller = page.locator(".register-table-scroll").first();
  await expect(scroller).toHaveAttribute("data-overflow", "scroll");
  // The settlement action for the quality row sits in the pinned column, so it
  // is on screen without scrolling the table sideways. Under the content
  // column's 70rem cap the row paints the compact group, so the painted button
  // is the one to look for.
  const action = scroller
    .locator("tbody td[data-actions] .ui-button:visible")
    .first();
  await expect(action).toBeVisible();
  const measured = await scroller.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const cells = [...element.querySelectorAll("tbody td[data-actions]")];
    return {
      scrollLeft: element.scrollLeft,
      gaps: cells.map((cell) => box.right - cell.getBoundingClientRect().right),
      widths: cells.map((cell) => cell.getBoundingClientRect().width),
    };
  });
  expect(measured.scrollLeft, "the table starts unscrolled").toBe(0);
  expect(
    measured.gaps.length,
    "the table shows a settlement row",
  ).toBeGreaterThan(0);
  for (const gap of measured.gaps) {
    expect(
      gap,
      "the action column sits at the trailing edge",
    ).toBeLessThanOrEqual(1);
  }
  for (const width of measured.widths) {
    expect(
      width,
      "the painted group alone sets the action column's width",
    ).toBeLessThan(240);
  }
});
