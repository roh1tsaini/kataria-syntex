import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

const THEMES = ["light", "dark"] as const;

async function openSeriesSettings(page: Page): Promise<Locator> {
  await page.goto("/challans");
  await page
    .getByRole("button", { name: "More challan actions", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Series settings", exact: true })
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
}
