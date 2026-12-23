import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

const THEMES = ["light", "dark"] as const;

async function choosePhoneSeries(
  page: Page,
  dialog: Locator,
  option: RegExp,
): Promise<void> {
  const picker = dialog.getByRole("combobox", {
    name: "Challan series",
    exact: true,
  });
  await picker.click();
  await page.getByRole("option", { name: option }).click();
  await expect(picker).toBeFocused();
}

async function openSeriesSettings(page: Page): Promise<Locator> {
  await page.goto("/challans");
  await page
    .getByRole("button", { name: "More challan actions", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Series settings", exact: true })
    .or(
      page
        .getByRole("dialog", { name: "More challan actions", exact: true })
        .getByRole("button", { name: "Series settings", exact: true }),
    )
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByLabel("Prefix for DC1", { exact: true }),
  ).toHaveValue("DC1");
  return dialog;
}

for (const theme of THEMES) {
  test(`${theme}: wide series settings keeps the heading left and the actions inside a separate bar`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "The separate action bar is a wide presentation.");
    await page.emulateMedia({ colorScheme: theme });
    const dialog = await openSeriesSettings(page);
    const header = dialog.locator(".settings-dialog-header");
    const heading = dialog.locator('[data-slot="dialog-title"]');
    const description = dialog.locator('[data-slot="dialog-description"]');
    await expect(header).toHaveCSS("align-items", "flex-start");
    await expect(heading).toHaveCSS("align-self", "flex-start");
    await expect(description).toHaveCSS("align-self", "flex-start");
    await expect(description).toHaveCSS("text-align", "start");

    const geometry = await dialog.evaluate((root) => {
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
        paddingLeft: Number.parseFloat(getComputedStyle(element).paddingLeft),
      });
      return {
        root: measure(root as HTMLElement),
        header: measure(required(".settings-dialog-header")),
        heading: measure(required('[data-slot="dialog-title"]')),
        navigation: measure(required(".settings-dialog-navigation")),
        add: measure(required(".challan-series-add")),
        pane: measure(required(".settings-dialog-pane")),
        footer: measure(required('[data-slot="dialog-footer"]')),
        footerButtons: Array.from(
          required('[data-slot="dialog-footer"]').querySelectorAll("button"),
          measure,
        ),
        footerPadding: getComputedStyle(required('[data-slot="dialog-footer"]'))
          .padding,
        footerBorder: getComputedStyle(required('[data-slot="dialog-footer"]'))
          .borderTopWidth,
      };
    });
    expect(geometry.heading.left).toBeCloseTo(
      geometry.header.left + geometry.header.paddingLeft,
      0,
    );
    expect(geometry.add.width).toBeCloseTo(
      geometry.navigation.width -
        geometry.navigation.paddingLeft * 2 -
        parseFloat(
          await dialog
            .locator(".settings-dialog-navigation")
            .evaluate((element) => getComputedStyle(element).borderRightWidth),
        ),
      0,
    );
    expect(geometry.footer.top).toBeGreaterThanOrEqual(geometry.pane.bottom);
    expect(geometry.footer.right).toBeLessThanOrEqual(geometry.root.right);
    expect(geometry.footerButtons).toHaveLength(2);
    expect(
      Math.min(
        ...geometry.footerButtons.map(
          (button) => geometry.root.bottom - button.bottom,
        ),
      ),
    ).toBeGreaterThan(8);
    expect(
      Math.min(
        ...geometry.footerButtons.map(
          (button) => geometry.root.right - button.right,
        ),
      ),
    ).toBeGreaterThan(8);
    expect(geometry.footerBorder).not.toBe("0px");
    expect(geometry.footerPadding.split(" ")).toHaveLength(2);

    await dialog.getByRole("button", { name: /^JW1 Job Work Challan/ }).click();
    await expect(
      dialog.getByLabel("Prefix for JW1", { exact: true }),
    ).toHaveValue("JW1");
    await dialog.getByRole("button", { name: /DC1 Delivery challan/ }).click();
    const prefix = dialog.getByLabel("Prefix for DC1", { exact: true });
    await prefix.fill("KS/");
    await expect(
      dialog.getByText("Preview: KS/3", { exact: true }),
    ).toBeVisible();
    const save = dialog.getByRole("button", {
      name: "Save settings",
      exact: true,
    });
    await expect(save).toBeEnabled();
    await save.focus();
    await expect(save).toBeFocused();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toBeHidden();
  });

  test(`${theme}: wide custom-series scrolling keeps the bottom actions usable`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "The separate action bar is a wide presentation.");
    await page.emulateMedia({ colorScheme: theme });
    const dialog = await openSeriesSettings(page);
    await dialog
      .getByRole("button", { name: "Add custom series", exact: true })
      .click();
    await expect(
      dialog.getByLabel("Series code", { exact: true }),
    ).toBeVisible();
    const pane = dialog.locator(".settings-dialog-pane");
    await expect
      .poll(() =>
        pane.evaluate((element) => element.scrollHeight > element.clientHeight),
      )
      .toBe(true);
    const footer = dialog.locator('[data-slot="dialog-footer"]');
    await expect(footer).toBeVisible();
    await expect(
      footer.getByRole("button", { name: "Cancel", exact: true }),
    ).toBeVisible();
    await expect(
      footer.getByRole("button", { name: "Save settings", exact: true }),
    ).toBeVisible();

    await dialog.getByLabel("Series code", { exact: true }).fill("EXP");
    await dialog
      .getByLabel("Name / heading", { exact: true })
      .fill("Export challan");
    await dialog.getByLabel("Terms", { exact: true }).fill("Export terms.");
    await dialog
      .getByRole("button", { name: "Add series", exact: true })
      .click();
    await expect(
      dialog.getByLabel("Prefix for EXP", { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Save settings", exact: true }),
    ).toBeEnabled();
    await footer.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toBeHidden();
  });

  test(`${theme}: phone keeps the series picker and fields usable through selection, scrolling and saving`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "The one-column picker is a phone presentation.");
    await page.emulateMedia({ colorScheme: theme });
    const dialog = await openSeriesSettings(page);
    const picker = dialog.getByRole("combobox", {
      name: "Challan series",
      exact: true,
    });
    await expect(picker).toContainText("DC1 Delivery challan");
    await expect(dialog.locator(".settings-dialog-navigation")).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: "Save settings", exact: true }),
    ).toBeDisabled();

    const fieldWidths = await dialog.evaluate((root) => {
      const grid = root.querySelector<HTMLElement>(".draft-pair-grid");
      const fields = root.querySelector<HTMLElement>(".challan-series-fields");
      const prefix = root.querySelector<HTMLElement>(
        '[aria-label="Prefix for DC1"]',
      );
      const suffix = root.querySelector<HTMLElement>(
        '[aria-label="Suffix for DC1"]',
      );
      if (!grid || !fields || !prefix || !suffix) {
        throw new Error("Phone prefix and suffix fields are missing.");
      }
      return {
        columns: getComputedStyle(grid).gridTemplateColumns,
        available: fields.getBoundingClientRect().width,
        prefix: prefix.getBoundingClientRect().width,
        suffix: suffix.getBoundingClientRect().width,
        horizontalOverflow:
          document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    expect(fieldWidths.columns.trim().split(/\s+/)).toHaveLength(1);
    expect(fieldWidths.prefix).toBeCloseTo(fieldWidths.available, 0);
    expect(fieldWidths.suffix).toBeCloseTo(fieldWidths.available, 0);
    expect(fieldWidths.horizontalOverflow).toBe(false);
    const resetHeight = await dialog
      .locator(".challan-series-reset")
      .evaluate((element) => element.getBoundingClientRect().height);
    expect(resetHeight).toBeGreaterThanOrEqual(44);

    await choosePhoneSeries(page, dialog, /JW1 Job Work Challan/);
    await expect(
      dialog.getByLabel("Prefix for JW1", { exact: true }),
    ).toHaveValue("JW1");
    await dialog.getByLabel("Prefix for JW1", { exact: true }).fill("KS/");
    await dialog.getByLabel("Suffix for JW1", { exact: true }).fill("/26");
    await expect(
      dialog.getByText("Preview: KS/4/26", { exact: true }),
    ).toBeVisible();
    const save = dialog.getByRole("button", {
      name: "Save settings",
      exact: true,
    });
    await expect(save).toBeEnabled();

    // Keep the active controller and edited values through width and history
    // changes. The presentation can finish settling after the draft closes.
    await page.setViewportSize({ width: 768, height: 800 });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByLabel("Prefix for JW1", { exact: true }),
    ).toHaveValue("KS/");
    await expect(
      dialog.getByLabel("Suffix for JW1", { exact: true }),
    ).toHaveValue("/26");
    await expect(save).toBeInViewport();
    await page.setViewportSize({ width: 390, height: 560 });
    const terms = dialog.getByLabel("Terms for JW1", { exact: true });
    await terms.scrollIntoViewIfNeeded();
    await expect(terms).toBeInViewport();
    await expect(save).toBeInViewport();
    await terms.fill("Phone layout check.");
    await save.click();
    await expect(dialog).toBeHidden();

    const reopened = await openSeriesSettings(page);
    await choosePhoneSeries(page, reopened, /JW1 Job Work Challan/);
    await expect(
      reopened.getByLabel("Prefix for JW1", { exact: true }),
    ).toHaveValue("KS/");
    await expect(
      reopened.getByLabel("Suffix for JW1", { exact: true }),
    ).toHaveValue("/26");
    await reopened.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(reopened).toBeHidden();
  });

  test(`${theme}: phone custom series preserves drafts, handles validation and wraps long names`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "The one-column picker is a phone presentation.");
    await page.emulateMedia({ colorScheme: theme });
    const dialog = await openSeriesSettings(page);
    const add = dialog.getByRole("button", {
      name: "Add custom series",
      exact: true,
    });
    await add.click();
    await expect(add).toBeDisabled();
    await dialog.getByLabel("Series code", { exact: true }).fill("DC1");
    await dialog
      .getByLabel("Name / heading", { exact: true })
      .fill("Duplicate");
    await dialog
      .getByRole("button", { name: "Add series", exact: true })
      .click();
    await expect(
      dialog.getByText("This series code is reserved. Choose a custom code.", {
        exact: true,
      }),
    ).toBeVisible();
    await dialog
      .getByLabel("Series code", { exact: true })
      .fill("LONG-CODE-123456");
    const longName = "Unbroken".repeat(10);
    await dialog.getByLabel("Name / heading", { exact: true }).fill(longName);
    await dialog
      .getByRole("button", { name: "Add series", exact: true })
      .click();

    await expect(
      dialog.getByLabel("Prefix for LONG-CODE-123456", { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("combobox", { name: "Challan series", exact: true }),
    ).toContainText(`LONG-CODE-123456 ${longName}`);
    const heading = dialog.getByRole("heading", {
      name: longName,
      exact: true,
    });
    await expect(heading).toBeVisible();
    expect(
      await heading.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    await dialog
      .getByRole("button", { name: "Save settings", exact: true })
      .click();
    await expect(dialog).toBeHidden();

    const reopened = await openSeriesSettings(page);
    await choosePhoneSeries(page, reopened, /^LONG-CODE-123456 /);
    await expect(
      reopened.getByLabel("Prefix for LONG-CODE-123456", { exact: true }),
    ).toHaveValue("");
    await reopened.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(reopened).toBeHidden();
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
    await page.getByRole("link", { name: "Orders", exact: true }).click();
    await expect(page).toHaveURL(/\/orders(?:$|[?#])/);
  });
}
