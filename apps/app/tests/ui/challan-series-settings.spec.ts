import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

const THEMES = ["light", "dark"] as const;
const SERIES_PAGE = '[data-work-page="challan-series"]';
const DESCRIPTION =
  "Choose a series to edit its numbering, prefix, suffix, terms and reset rule.";

async function choosePhoneSeries(
  page: Page,
  scope: Locator,
  option: RegExp,
): Promise<void> {
  const picker = scope.getByRole("combobox", {
    name: "Challan series",
    exact: true,
  });
  await picker.click();
  await page.getByRole("option", { name: option }).click();
  await expect(picker).toBeFocused();
}

async function openSeriesPage(page: Page): Promise<Locator> {
  await page.goto("/challans");
  await page
    .getByRole("button", { name: "More challan actions", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Challan series", exact: true })
    .or(
      page
        .getByRole("dialog", { name: "More challan actions", exact: true })
        .getByRole("button", { name: "Challan series", exact: true }),
    )
    .click();
  const seriesPage = page.locator(SERIES_PAGE);
  await expect(seriesPage).toBeVisible();
  await expect(page).toHaveURL(/task=series/);
  await expect(
    seriesPage.getByLabel("Prefix for DC1", { exact: true }),
  ).toHaveValue("DC1");
  return seriesPage;
}

function actionBar(scope: Locator): Locator {
  return scope.locator(".challan-series-footer, .work-page-actions");
}

for (const theme of THEMES) {
  test(`${theme}: wide challan series opens a Settings-style window with the rail, pane and pinned actions`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "The window is the wide presentation.");
    await page.emulateMedia({ colorScheme: theme });
    const seriesPage = await openSeriesPage(page);
    const dialog = page.getByRole("dialog", {
      name: "Challan series",
      exact: true,
    });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveCount(1);

    // The register stays painted behind the dialog, like Settings, and only
    // stops answering pointers and keys.
    const register = page.locator(".work-page-host").first();
    await expect(register).not.toHaveAttribute("hidden");
    await expect(register).toHaveAttribute("inert", "");
    await expect(register.locator(".page-title")).toHaveText("Challans");
    await expect(register.locator(".page-title")).toBeVisible();

    const heading = seriesPage.getByRole("heading", {
      level: 1,
      name: "Delivery challan",
      exact: true,
    });
    const description = seriesPage.getByText(DESCRIPTION, { exact: true });
    await expect(heading).toBeVisible();
    await expect(description).toBeVisible();
    await expect(heading).toHaveCSS("text-align", "start");
    await expect(description).toHaveCSS("text-align", "start");

    const actions = actionBar(seriesPage);
    await expect(actions).toHaveClass(/challan-series-footer/);
    const cancel = actions.getByRole("button", {
      name: "Cancel",
      exact: true,
    });
    const save = actions.getByRole("button", {
      name: "Save changes",
      exact: true,
    });
    await expect(cancel).toBeVisible();
    await expect(save).toBeVisible();
    await expect(save).toBeDisabled();

    const geometry = await seriesPage.evaluate((root) => {
      const required = (selector: string): HTMLElement => {
        const element = root.querySelector<HTMLElement>(selector);
        if (!element) throw new Error(`Missing ${selector}`);
        return element;
      };
      const measure = (element: HTMLElement) => ({
        left: element.getBoundingClientRect().left,
        right: element.getBoundingClientRect().right,
        top: element.getBoundingClientRect().top,
        bottom: element.getBoundingClientRect().bottom,
        width: element.getBoundingClientRect().width,
        height: element.getBoundingClientRect().height,
      });
      const navigation = required(".settings-dialog-navigation");
      const navStyle = getComputedStyle(navigation);
      const add = required(".challan-series-add");
      return {
        root: measure(root as HTMLElement),
        navigation: measure(navigation),
        pane: measure(required(".challan-series-pane")),
        footer: measure(required(".challan-series-footer")),
        add: measure(add),
        navigationInner:
          navigation.clientWidth -
          Number.parseFloat(navStyle.paddingLeft) -
          Number.parseFloat(navStyle.paddingRight) -
          Number.parseFloat(navStyle.borderInlineEndWidth),
        horizontalOverflow:
          document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    expect(geometry.root.width).toBeLessThanOrEqual(960);
    expect(geometry.root.height).toBeLessThanOrEqual(720);
    expect(geometry.navigation.left).toBeLessThan(geometry.pane.left);
    expect(geometry.navigation.right).toBeLessThanOrEqual(
      geometry.pane.left + 1,
    );
    expect(geometry.pane.right).toBeLessThanOrEqual(geometry.root.right + 1);
    expect(geometry.footer.bottom).toBeLessThanOrEqual(
      geometry.root.bottom + 1,
    );
    expect(
      Math.abs(geometry.add.width - geometry.navigationInner),
    ).toBeLessThan(2);
    expect(geometry.horizontalOverflow).toBe(false);

    await seriesPage
      .getByRole("button", { name: /^JW1 Job Work Challan/ })
      .click();
    await expect(
      seriesPage.getByRole("heading", {
        level: 1,
        name: "Job Work Challan",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      seriesPage.getByLabel("Prefix for JW1", { exact: true }),
    ).toHaveValue("JW1");
    await seriesPage
      .getByRole("button", { name: /^DC1 Delivery challan/ })
      .click();
    const prefix = seriesPage.getByLabel("Prefix for DC1", { exact: true });
    await prefix.fill("KS/");
    await expect(
      seriesPage.locator(".challan-series-preview-value"),
    ).toHaveText("KS/3");
    await expect(save).toBeEnabled();
    await save.focus();
    await expect(save).toBeFocused();

    // Leaving with an unsaved edit asks before throwing it away.
    await cancel.click();
    const discardDialog = page.getByRole("alertdialog", {
      name: "Discard unsaved changes?",
    });
    await expect(discardDialog).toBeVisible();
    await discardDialog
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
    await expect(discardDialog).toHaveCount(0);
    await expect(seriesPage).toBeVisible();
    await expect(prefix).toHaveValue("KS/");
    await cancel.click();
    await expect(discardDialog).toBeVisible();
    await discardDialog
      .getByRole("button", { name: "Discard", exact: true })
      .click();
    await expect(seriesPage).toBeHidden();
    await expect(page).not.toHaveURL(/task=series/);
  });

  test(`${theme}: wide challan series keeps its custom-series actions reachable and saves a long name`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "The window is the wide presentation.");
    await page.emulateMedia({ colorScheme: theme });
    const seriesPage = await openSeriesPage(page);
    const actions = actionBar(seriesPage);
    const cancel = actions.getByRole("button", {
      name: "Cancel",
      exact: true,
    });
    const save = actions.getByRole("button", {
      name: "Save changes",
      exact: true,
    });
    const add = seriesPage.getByRole("button", {
      name: "Add custom series",
      exact: true,
    });
    await add.click();
    await expect(add).toBeDisabled();
    await expect(
      seriesPage.getByRole("heading", {
        level: 1,
        name: "Add custom series",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      seriesPage.getByLabel("Series code", { exact: true }),
    ).toBeVisible();
    await expect(seriesPage.locator(".challan-series-pane")).toContainText(
      "Series details",
    );

    await seriesPage.getByLabel("Series code", { exact: true }).fill("DC1");
    await seriesPage
      .getByLabel("Name / heading", { exact: true })
      .fill("Duplicate");
    await seriesPage
      .getByRole("button", { name: "Add series", exact: true })
      .click();
    await expect(
      page.locator(".toast-slot", {
        hasText: "This series code is reserved. Choose a custom code.",
      }),
    ).toBeVisible();
    await expect(
      seriesPage.getByLabel("Series code", { exact: true }),
    ).toHaveAttribute("aria-invalid", "true");

    await seriesPage
      .getByLabel("Series code", { exact: true })
      .fill("LONG-CODE-123456");
    const longName = "Unbroken".repeat(10);
    await seriesPage
      .getByLabel("Name / heading", { exact: true })
      .fill(longName);
    await seriesPage.getByLabel("Prefix", { exact: true }).last().fill("EXP/");
    await seriesPage.getByLabel("Suffix", { exact: true }).last().fill("/26");
    await seriesPage
      .getByLabel("Terms", { exact: true })
      .last()
      .fill("Export terms line.");
    await expect(
      seriesPage.locator(".challan-series-preview-value").last(),
    ).toHaveText("EXP/1/26");
    await seriesPage
      .getByRole("button", { name: "Add series", exact: true })
      .click();

    await expect(
      seriesPage.getByRole("button", {
        name: /^LONG-CODE-123456 /,
        exact: false,
      }),
    ).toBeVisible();
    const heading = seriesPage.getByRole("heading", {
      level: 1,
      name: longName,
      exact: true,
    });
    await expect(heading).toBeVisible();
    expect(
      await heading.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    await expect(
      seriesPage.locator(".challan-series-preview-value").first(),
    ).toHaveText("EXP/1/26");

    const terms = seriesPage.getByLabel("Terms for LONG-CODE-123456", {
      exact: true,
    });
    await terms.scrollIntoViewIfNeeded();
    await expect(terms).toBeInViewport();
    await expect(save).toBeInViewport();
    await expect(cancel).toBeInViewport();
    await expect(save).toBeEnabled();
    await save.click();
    await expect(seriesPage).toBeHidden();
    await expect(page).not.toHaveURL(/task=series/);

    const reopened = await openSeriesPage(page);
    await reopened.getByRole("button", { name: /^LONG-CODE-123456 / }).click();
    await expect(
      reopened.getByLabel("Prefix for LONG-CODE-123456", { exact: true }),
    ).toHaveValue("EXP/");
    await expect(
      reopened.getByLabel("Suffix for LONG-CODE-123456", { exact: true }),
    ).toHaveValue("/26");
    await expect(
      reopened.locator(".challan-series-preview-value").first(),
    ).toHaveText("EXP/1/26");
    await actionBar(reopened)
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
    await expect(reopened).toBeHidden();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  });

  test(`${theme}: phone keeps the series picker and fields usable through selection, scrolling and saving`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "The one-column picker is a phone presentation.");
    await page.emulateMedia({ colorScheme: theme });
    const seriesPage = await openSeriesPage(page);
    const picker = seriesPage.getByRole("combobox", {
      name: "Challan series",
      exact: true,
    });
    await expect(picker).toContainText("DC1 Delivery challan");
    await expect(seriesPage.locator(".challan-series-layout")).toHaveCount(0);
    const phone = seriesPage.locator(".challan-series-phone");
    await expect(phone).toBeVisible();

    const actions = actionBar(seriesPage);
    await expect(actions).toHaveAttribute("data-placement", "footer");
    const cancel = actions.getByRole("button", {
      name: "Cancel",
      exact: true,
    });
    const save = actions.getByRole("button", {
      name: "Save changes",
      exact: true,
    });
    await expect(cancel).toBeVisible();
    await expect(save).toBeVisible();
    await expect(save).toBeDisabled();

    const layout = await seriesPage.evaluate((root) => {
      const required = (selector: string): HTMLElement => {
        const element = root.querySelector<HTMLElement>(selector);
        if (!element) throw new Error(`Missing ${selector}`);
        return element;
      };
      const pickerBox = required(
        ".challan-series-picker",
      ).getBoundingClientRect();
      const editorBox = required(
        ".challan-series-selected",
      ).getBoundingClientRect();
      const grid = required(".draft-pair-grid");
      const fields = required(".challan-series-fields");
      const prefix = required('[aria-label="Prefix for DC1"]');
      const suffix = required('[aria-label="Suffix for DC1"]');
      const preview = required(".challan-series-preview");
      const previewStyle = getComputedStyle(preview);
      const addStyle = getComputedStyle(
        required(".challan-series-picker .challan-series-add"),
      );
      return {
        pickerTop: pickerBox.top,
        pickerWidth: pickerBox.width,
        editorTop: editorBox.top,
        editorWidth: editorBox.width,
        columns: getComputedStyle(grid).gridTemplateColumns,
        available: fields.getBoundingClientRect().width,
        prefix: prefix.getBoundingClientRect().width,
        suffix: suffix.getBoundingClientRect().width,
        previewDisplay: previewStyle.display,
        previewBackground: previewStyle.backgroundColor,
        addHeight: required(
          ".challan-series-picker .challan-series-add",
        ).getBoundingClientRect().height,
        addMinHeight: addStyle.minHeight,
        horizontalOverflow:
          document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    expect(layout.pickerTop).toBeLessThan(layout.editorTop);
    expect(layout.pickerWidth).toBeCloseTo(layout.editorWidth, 0);
    expect(layout.columns.match(/minmax\([^)]*\)|\S+/g) ?? []).toHaveLength(1);
    expect(layout.prefix).toBeCloseTo(layout.available, 0);
    expect(layout.suffix).toBeCloseTo(layout.available, 0);
    expect(layout.previewDisplay).toBe("flex");
    expect(layout.previewBackground).not.toBe("rgba(0, 0, 0, 0)");
    expect(layout.horizontalOverflow).toBe(false);
    const resetHeight = await seriesPage
      .locator(".challan-series-reset")
      .evaluate((element) => element.getBoundingClientRect().height);
    expect(resetHeight).toBeGreaterThanOrEqual(44);

    await choosePhoneSeries(page, seriesPage, /JW1 Job Work Challan/);
    await expect(
      seriesPage.getByLabel("Prefix for JW1", { exact: true }),
    ).toHaveValue("JW1");
    await seriesPage.getByLabel("Prefix for JW1", { exact: true }).fill("KS/");
    await seriesPage.getByLabel("Suffix for JW1", { exact: true }).fill("/26");
    await expect(
      seriesPage.locator(".challan-series-preview-value"),
    ).toHaveText("KS/4/26");
    await expect(save).toBeEnabled();

    // Back and Cancel ask before an unsaved edit is discarded.
    const discardDialog = page.getByRole("alertdialog", {
      name: "Discard unsaved changes?",
    });
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(discardDialog).toBeVisible();
    await discardDialog
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
    await expect(discardDialog).toHaveCount(0);
    await expect(
      seriesPage.getByLabel("Prefix for JW1", { exact: true }),
    ).toHaveValue("KS/");
    await cancel.click();
    await expect(discardDialog).toBeVisible();
    await discardDialog
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
    await expect(discardDialog).toHaveCount(0);

    // The page stays mounted across 768px: it swaps to the wide window and
    // keeps every edit, then returns to the phone column.
    await page.setViewportSize({ width: 768, height: 800 });
    await expect(seriesPage).toBeVisible();
    await expect(
      page.getByRole("dialog", { name: "Challan series", exact: true }),
    ).toBeVisible();
    await expect(seriesPage.locator(".challan-series-phone")).toHaveCount(0);
    await expect(
      seriesPage.getByLabel("Prefix for JW1", { exact: true }),
    ).toHaveValue("KS/");
    await expect(
      seriesPage.getByLabel("Suffix for JW1", { exact: true }),
    ).toHaveValue("/26");
    await expect(
      actionBar(seriesPage).getByRole("button", {
        name: "Save changes",
        exact: true,
      }),
    ).toBeInViewport();
    await page.setViewportSize({ width: 390, height: 560 });
    await expect(seriesPage.locator(".challan-series-phone")).toBeVisible();
    const terms = seriesPage.getByLabel("Terms for JW1", { exact: true });
    await terms.scrollIntoViewIfNeeded();
    await expect(terms).toBeInViewport();
    await expect(save).toBeInViewport();
    await expect(cancel).toBeInViewport();
    await terms.fill("Phone layout check.");
    await save.click();
    await expect(seriesPage).toBeHidden();
    await expect(page).not.toHaveURL(/task=series/);

    const reopened = await openSeriesPage(page);
    await choosePhoneSeries(page, reopened, /JW1 Job Work Challan/);
    await expect(
      reopened.getByLabel("Prefix for JW1", { exact: true }),
    ).toHaveValue("KS/");
    await expect(
      reopened.getByLabel("Suffix for JW1", { exact: true }),
    ).toHaveValue("/26");

    // Discard throws the unsaved edit away and returns to the register.
    await reopened.getByLabel("Suffix for JW1", { exact: true }).fill("/27");
    await actionBar(reopened)
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
    await expect(discardDialog).toBeVisible();
    await discardDialog
      .getByRole("button", { name: "Discard", exact: true })
      .click();
    await expect(reopened).toBeHidden();
    await expect(page).not.toHaveURL(/task=series/);

    const kept = await openSeriesPage(page);
    await choosePhoneSeries(page, kept, /JW1 Job Work Challan/);
    await expect(
      kept.getByLabel("Suffix for JW1", { exact: true }),
    ).toHaveValue("/26");
    // With no changes, Cancel leaves at once.
    await actionBar(kept)
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
    await expect(kept).toBeHidden();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  });

  test(`${theme}: phone custom series replaces the picker, validates and wraps long names`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "The one-column picker is a phone presentation.");
    await page.emulateMedia({ colorScheme: theme });
    const seriesPage = await openSeriesPage(page);
    const add = seriesPage.getByRole("button", {
      name: "Add custom series",
      exact: true,
    });
    await add.click();
    // The add form replaces the picker and the editor, so the add trigger
    // leaves with the picker and a second add cannot start while it is open.
    await expect(add).toHaveCount(0);
    await expect(
      seriesPage.getByRole("combobox", { name: "Challan series", exact: true }),
    ).toHaveCount(0);
    await expect(
      seriesPage.getByLabel("Prefix for DC1", { exact: true }),
    ).toHaveCount(0);
    await seriesPage.getByLabel("Series code", { exact: true }).fill("DC1");
    await seriesPage
      .getByLabel("Name / heading", { exact: true })
      .fill("Duplicate");
    await seriesPage
      .getByRole("button", { name: "Add series", exact: true })
      .click();
    await expect(
      page.locator(".toast-slot", {
        hasText: "This series code is reserved. Choose a custom code.",
      }),
    ).toBeVisible();
    await expect(
      seriesPage.getByLabel("Series code", { exact: true }),
    ).toHaveAttribute("aria-invalid", "true");
    await seriesPage
      .getByLabel("Series code", { exact: true })
      .fill("LONG-CODE-123456");
    const longName = "Unbroken".repeat(10);
    await seriesPage
      .getByLabel("Name / heading", { exact: true })
      .fill(longName);
    await seriesPage
      .getByRole("button", { name: "Add series", exact: true })
      .click();

    await expect(
      seriesPage.getByLabel("Prefix for LONG-CODE-123456", { exact: true }),
    ).toBeVisible();
    await expect(
      seriesPage.getByRole("combobox", { name: "Challan series", exact: true }),
    ).toContainText(`LONG-CODE-123456 ${longName}`);
    const heading = seriesPage.getByRole("heading", {
      name: longName,
      exact: true,
    });
    await expect(heading).toBeVisible();
    expect(
      await heading.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    const save = actionBar(seriesPage).getByRole("button", {
      name: "Save changes",
      exact: true,
    });
    await expect(save).toBeEnabled();
    await save.click();
    await expect(seriesPage).toBeHidden();
    await expect(page).not.toHaveURL(/task=series/);

    const reopened = await openSeriesPage(page);
    await choosePhoneSeries(page, reopened, /^LONG-CODE-123456 /);
    await expect(
      reopened.getByLabel("Prefix for LONG-CODE-123456", { exact: true }),
    ).toHaveValue("");
    // With no changes, Cancel leaves at once.
    await actionBar(reopened)
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
    await expect(reopened).toBeHidden();
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
    await page.getByRole("link", { name: "Orders", exact: true }).click();
    await expect(page).toHaveURL(/\/orders(?:$|[?#])/);
  });
}
