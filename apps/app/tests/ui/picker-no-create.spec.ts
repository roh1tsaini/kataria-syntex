import type { Page } from "@playwright/test";
import type { createDemoApi } from "../../scripts/demo/api";
import { expect, test } from "./fixtures/app";
import { openRowSheet } from "./fixtures/row-sheet";

/**
 * Pickers suggest existing records only: typing a name nobody carries shows
 * the empty state and never offers to create a new record, on wide and phone,
 * in light and dark. Existing options still filter and select, and an optional
 * picker keeps its clear row.
 */

type DemoApi = ReturnType<typeof createDemoApi>;

async function seedExtraMasters(demoApi: DemoApi) {
  for (const name of ["Amber", "Bottle Green", "Charcoal", "Denim"]) {
    const response = await demoApi.request(
      "http://demo.test/api/masters/color",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "color", name }),
      },
    );
    expect(response.status).toBe(201);
  }
  for (const name of ["100/48", "120/72", "180/48", "200/72"]) {
    const response = await demoApi.request(
      "http://demo.test/api/masters/quality",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "quality", name }),
      },
    );
    expect(response.status).toBe(201);
  }
}

async function expectNoCreateRow(page: Page) {
  await expect(page.getByRole("option", { name: /^Add / })).toHaveCount(0);
  await expect(page.getByText("No matches.", { exact: true })).toBeVisible();
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });

    test(`typing a name nobody carries offers no create row in the party and job worker pickers (${colorScheme})`, async ({
      page,
    }) => {
      await page.goto("/challans?task=new");
      const challan = page.locator('[data-work-page="challan-form"]');
      await expect(challan).toBeVisible();
      const party = challan.getByRole("combobox", {
        name: "Party",
        exact: true,
      });
      await party.fill("A customer nobody carries");
      await expectNoCreateRow(page);
      await party.fill("Shah");
      await expect(page.getByRole("option", { name: /^Add / })).toHaveCount(0);
      await page
        .getByRole("option", { name: "Shah Textiles", exact: true })
        .click();
      await expect(party).toHaveValue("Shah Textiles");

      await page.goto("/job-work?task=new");
      const send = page.locator('[data-work-page="job-work-send-form"]');
      await expect(send).toBeVisible();
      const sendWorker = send.getByRole("combobox", {
        name: "Job worker",
        exact: true,
      });
      await sendWorker.fill("A worker nobody carries");
      await expectNoCreateRow(page);
      await sendWorker.fill("Surat");
      await expect(page.getByRole("option", { name: /^Add / })).toHaveCount(0);
      await page
        .getByRole("option", { name: "Surat Dye Works", exact: true })
        .click();
      await expect(sendWorker).toHaveValue("Surat Dye Works");

      await page.goto("/job-work?tab=received&task=new");
      const receive = page.locator('[data-work-page="job-work-receive-form"]');
      await expect(receive).toBeVisible();
      const receiveWorker = receive.getByRole("combobox", {
        name: "Job worker",
        exact: true,
      });
      await receiveWorker.fill("A worker nobody carries");
      await expectNoCreateRow(page);
      await receiveWorker.fill("Surat");
      await expect(page.getByRole("option", { name: /^Add / })).toHaveCount(0);
      await page
        .getByRole("option", { name: "Surat Dye Works", exact: true })
        .click();
      await expect(receiveWorker).toHaveValue("Surat Dye Works");
    });

    test(`typing a name nobody carries offers no create row in the denier and color pickers (${colorScheme})`, async ({
      page,
      demoApi,
      isMobile,
    }) => {
      await seedExtraMasters(demoApi);
      await page.goto("/orders");
      await page
        .getByRole("button", { name: "New order", exact: true })
        .click();
      const form = page.locator('[data-work-page="order-form"]');
      await expect(form).toBeVisible();
      const party = form.getByRole("combobox", {
        name: "Party",
        exact: true,
      });
      await party.fill("A customer nobody carries");
      await expectNoCreateRow(page);
      await party.fill("Shah");
      await expect(page.getByRole("option", { name: /^Add / })).toHaveCount(0);
      await page
        .getByRole("option", { name: "Shah Textiles", exact: true })
        .click();
      await expect(party).toHaveValue("Shah Textiles");

      if (isMobile) {
        const sheet = await openRowSheet(
          page,
          form.getByRole("button", { name: "Add item", exact: true }),
          "Add item",
        );
        const denier = sheet.getByRole("combobox", {
          name: "Denier / quality",
          exact: true,
        });
        await denier.click();
        const denierSearch = page.getByRole("combobox", {
          name: "Search denier / quality",
          exact: true,
        });
        await expect(denierSearch).toHaveAttribute("placeholder", "Search");
        await denierSearch.fill("A denier nobody carries");
        await expectNoCreateRow(page);
        await denierSearch.fill("150");
        await expect(page.getByRole("option", { name: /^Add / })).toHaveCount(
          0,
        );
        await page.getByRole("option", { name: "150/48", exact: true }).click();
        await expect(denier).toContainText("150/48");

        const color = sheet.getByRole("combobox", {
          name: "Color",
          exact: true,
        });
        await color.click();
        const colorSearch = page.getByRole("combobox", {
          name: "Search color",
          exact: true,
        });
        await expect(colorSearch).toHaveAttribute("placeholder", "Search");
        await colorSearch.fill("A color nobody carries");
        await expectNoCreateRow(page);
        await colorSearch.fill("Maroon");
        await expect(page.getByRole("option", { name: /^Add / })).toHaveCount(
          0,
        );
        await page.getByRole("option", { name: "Maroon", exact: true }).click();
        await expect(color).toContainText("Maroon");

        await color.click();
        await page
          .getByRole("combobox", { name: "Search color", exact: true })
          .fill("Undyed");
        await page
          .getByRole("option", { name: "Undyed / Raw", exact: true })
          .click();
        await expect(color).toContainText("Undyed / Raw");
        return;
      }

      const denier = form.getByRole("combobox", {
        name: "Denier / quality",
        exact: true,
      });
      await denier.fill("A denier nobody carries");
      await expectNoCreateRow(page);
      await denier.fill("150");
      await expect(page.getByRole("option", { name: /^Add / })).toHaveCount(0);
      await page.getByRole("option", { name: "150/48", exact: true }).click();
      await expect(denier).toHaveValue("150/48");

      const color = form.getByRole("combobox", {
        name: "Color",
        exact: true,
      });
      await color.fill("A color nobody carries");
      await expectNoCreateRow(page);
      await color.fill("Maroon");
      await expect(page.getByRole("option", { name: /^Add / })).toHaveCount(0);
      await page.getByRole("option", { name: "Maroon", exact: true }).click();
      await expect(color).toHaveValue("Maroon");

      await color.fill("Undyed");
      await page
        .getByRole("option", { name: "Undyed / Raw", exact: true })
        .click();
      await expect(color).toHaveValue("Undyed / Raw");
    });
  });
}
