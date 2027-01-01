import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures/app";

/** What a person would notice on a wide entry table: width, headings, hints. */
async function entryTableFit(table: Locator) {
  return table.evaluate((element) => {
    const wrap = element.parentElement;
    const wrappedHeadings = [...element.querySelectorAll("thead th")].flatMap(
      (th) => {
        if (th.querySelector(".sr-only") || !th.getClientRects().length)
          return [];
        const range = document.createRange();
        range.selectNodeContents(th);
        const lines = new Set(
          [...range.getClientRects()]
            .filter((rect) => rect.width > 0)
            .map((rect) => Math.round(rect.top)),
        );
        return lines.size > 1 ? [th.textContent?.trim()] : [];
      },
    );
    const clippedHints = [
      ...element.querySelectorAll<HTMLInputElement>("tbody input"),
    ].flatMap((input) => {
      if (!input.placeholder || !input.getClientRects().length) return [];
      const style = getComputedStyle(input);
      const context = document.createElement("canvas").getContext("2d");
      if (!context) return [];
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const room =
        input.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight);
      return context.measureText(input.placeholder).width > room + 0.5
        ? [input.placeholder]
        : [];
    });
    return {
      sidewaysScroll: (wrap?.scrollWidth ?? 0) - (wrap?.clientWidth ?? 0),
      wrappedHeadings,
      clippedHints,
    };
  });
}

test("wide Challan and Job Work tables keep units in headings and fit their frame", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide entry tables only");
  const challan = page.locator('[data-work-page="challan-form"]');
  const forms = [
    {
      name: "Delivery challan",
      open: () => page.goto("/challans?task=new"),
      table: page
        .getByRole("group", { name: "Yarn and boxes" })
        .getByRole("table"),
      headings: ["Gross kg", "Packing tare", "Net kg"],
    },
    {
      name: "Custom challan",
      open: async () => {
        await page.goto("/challans?task=new");
        await challan.getByRole("combobox", { name: "Challan type" }).click();
        await page.getByRole("option", { name: "Custom challan" }).click();
      },
      table: page.locator(".challan-entry-table"),
      headings: ["Gross kg", "Packing tare", "Net kg"],
    },
    {
      name: "Job Work Delivery Challan",
      open: () => page.goto("/challans?task=new&type=job_work"),
      table: page
        .getByRole("group", { name: "Lots and boxes" })
        .getByRole("table"),
      headings: ["Gross kg", "Packing tare", "Net kg"],
    },
  ];
  for (const { name, open, table, headings } of forms) {
    await open();
    await expect(table, `${name} table is visible`).toBeVisible();
    for (const heading of headings) {
      await expect(
        table.getByRole("columnheader", { name: heading, exact: true }),
      ).toBeVisible();
    }
    const unitSuffixes = await table
      .locator("tbody [data-slot='input-group-addon']")
      .evaluateAll((addons) =>
        addons.map((addon) => (addon.textContent ?? "").trim()).filter(Boolean),
      );
    expect(unitSuffixes, `${name} cells carry no unit suffix`).toEqual([]);
    expect.soft(await entryTableFit(table), `${name} table fits`).toEqual({
      sidewaysScroll: 0,
      wrappedHeadings: [],
      clippedHints: [],
    });
  }
});

test("a custom row shows a whole lot number and the serial it prints with", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide entry tables only");
  await page.goto("/challans?task=new");
  await page.getByRole("combobox", { name: "Challan type" }).click();
  await page.getByRole("option", { name: "Custom challan" }).click();
  const table = page.locator(".challan-entry-table");
  const add = page.getByRole("button", { name: "Add row", exact: true });
  await add.click();
  await add.click();
  const lots = table.getByRole("textbox", { name: /^Lot number, / });
  await lots.nth(0).fill("KS-JW-300");
  await lots.nth(1).fill("B");
  await lots.nth(2).fill("ks-jw-300");
  // Paper and the saved challan put the rows of a lot together.
  await expect(table.locator(".entry-row-index")).toHaveText(["1", "3", "2"]);
  await lots.nth(2).fill("");
  await expect(table.locator(".entry-row-index")).toHaveText(["1", "2", "3"]);

  await page.getByRole("button", { name: "Add tare", exact: true }).click();
  await page.getByRole("textbox", { name: "One-time weight" }).fill("0.5");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(
    table.getByRole("columnheader", { name: "Total tare" }),
  ).toBeVisible();
  expect(
    await lots
      .nth(0)
      .evaluate((input) => input.scrollWidth - input.clientWidth),
  ).toBeLessThanOrEqual(0);
  // A weight above a ton is readable too, and Add row stands under Sr.
  const gross = table.getByRole("textbox", { name: /^Gross weight, / }).first();
  await gross.fill("1204.55");
  expect(
    await gross.evaluate((input) => input.scrollWidth - input.clientWidth),
  ).toBeLessThanOrEqual(0);
  const serial = await table.locator(".entry-row-index").first().boundingBox();
  const plus = await add.locator("svg").boundingBox();
  expect(Math.abs((serial?.x ?? 0) - (plus?.x ?? 99))).toBeLessThanOrEqual(1);
  expect(await entryTableFit(table)).toEqual({
    sidewaysScroll: 0,
    wrappedHeadings: [],
    clippedHints: [],
  });
});

test("typed cones end under the right edge of their heading", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide entry tables only");
  await page.goto("/challans?task=new&type=job_work");
  const cones = page.getByLabel("Cones, lot 1, box 1", { exact: true });
  await expect(cones).toBeVisible();
  // Past counts are offered by an arrow, which may not push the figure aside.
  await expect(cones).toHaveAttribute("list", /./);
  const gross = page.getByLabel("Gross weight, lot 1, box 1", { exact: true });
  await cones.fill("50");
  await gross.fill("50");
  await page.getByLabel("Remarks", { exact: true }).focus();
  /** Room between the last figure's ink and the field's right edge. */
  const roomAfter = async (field: typeof cones) => {
    const image = (await field.screenshot()).toString("base64");
    return page.evaluate(async (data) => {
      const picture = new Image();
      picture.src = `data:image/png;base64,${data}`;
      await picture.decode();
      const canvas = document.createElement("canvas");
      canvas.width = picture.width;
      canvas.height = picture.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("No canvas");
      context.drawImage(picture, 0, 0);
      const middle = Math.round(picture.height / 2);
      // Past the field's own edge line, back to the first dark column.
      for (let x = picture.width - 4; x > 0; x -= 1) {
        const column = context.getImageData(x, middle - 6, 1, 12).data;
        for (let at = 0; at < column.length; at += 4)
          if ((column[at] ?? 255) < 120) return picture.width - x;
      }
      return -1;
    }, image);
  };
  const [after, beside] = [await roomAfter(cones), await roomAfter(gross)];
  expect(after).toBeGreaterThan(0);
  expect(Math.abs(after - beside)).toBeLessThanOrEqual(1);
});
