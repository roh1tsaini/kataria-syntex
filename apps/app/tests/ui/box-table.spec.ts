import type { Locator, Page } from "@playwright/test";
import { expect, pickOrderField, showDetails, test } from "./fixtures/app";

const jobWork = (page: Page) =>
  page.locator('[data-work-page="job-work-form"]');
const lotCard = (form: Locator, at = 0) =>
  form.locator(".dc-group-card").nth(at);
const lotLine = (form: Locator, at = 0) =>
  lotCard(form, at).locator(".lot-line");
const lotFields = (form: Locator, at = 0) =>
  lotCard(form, at).locator(".lot-fields");

async function openJobWork(page: Page) {
  await page.goto("/challans?task=new&type=job_work");
  const form = jobWork(page);
  await expect(lotFields(form)).toBeVisible();
  return form;
}

/** Every box stands under its own heading, in one set of columns. */
async function strayEdges(page: Page) {
  return page.evaluate(() => {
    const stray: string[] = [];
    for (const table of document.querySelectorAll(
      ".br-table, .br-saved-table",
    )) {
      if (!table.checkVisibility()) continue;
      const heads = [...table.querySelectorAll("thead th")].map((cell) =>
        cell.getBoundingClientRect(),
      );
      for (const row of table.querySelectorAll("tbody tr"))
        [...row.children].forEach((cell, index) => {
          const { left, right } = cell.getBoundingClientRect();
          const head = heads[index];
          if (
            !head ||
            Math.abs(head.left - left) > 1 ||
            Math.abs(head.right - right) > 1
          )
            stray.push(`cell ${index}: ${left}-${right}`);
        });
    }
    return stray;
  });
}

test("two lots are two cards with clear space between them", async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "Phones use cards.");
  await page.goto("/challans?task=new");
  const cards = page.locator(".br-lots > .br-frame");
  await expect(cards).toHaveCount(1);
  await page.getByRole("button", { name: "Add yarn without an order" }).click();
  await expect(cards).toHaveCount(2);
  const first = await cards.nth(0).boundingBox();
  const second = await cards.nth(1).boundingBox();
  if (!first || !second) throw new Error("Missing lot cards");
  expect(second.y - (first.y + first.height)).toBeGreaterThanOrEqual(16);
  expect(second.x).toBe(first.x);
  expect(second.width).toBe(first.width);
});

test("every box stands under its heading, which has the registers' shade", async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "Phones use cards.");
  const shade = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((cell) => {
        const style = getComputedStyle(cell);
        return [
          style.backgroundColor,
          style.color,
          style.fontSize,
          style.fontWeight,
          style.height,
        ];
      });
  await page.goto("/challans");
  await expect(
    page.locator(".data-table tbody tr[data-index]").first(),
  ).toBeVisible();
  const register = await shade(".data-table th");
  for (const width of [1600, 1024])
    for (const type of ["delivery", "job_work"]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/challans?task=new&type=${type}`);
      const table = page.locator(".br-table");
      await expect(table.locator("input").first()).toBeVisible();
      await page
        .getByRole("button", { name: /^Add row/ })
        .first()
        .click();
      await expect(table.locator("tbody tr")).toHaveCount(2);
      expect(await strayEdges(page), `${type} at ${width}`).toEqual([]);
      expect(await shade(".br-table thead th")).toEqual(register);
    }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/challans");
  await page.getByRole("button", { name: /^Details for DC1-1/ }).click();
  await showDetails(page.locator("[data-work-page]:visible").last());
  await expect(page.locator(".br-frame .lot-line").first()).toBeVisible();
  expect(await strayEdges(page), "a saved challan").toEqual([]);
  expect(await shade(".br-saved-table thead th")).toEqual(register);
});

test("a lot's details become one line once they are chosen", async ({
  page,
}) => {
  const form = await openJobWork(page);
  const row = (field: string, box = 1) =>
    form.getByRole("textbox", { name: `${field}, lot 1, box ${box}` });
  const cones = form.getByLabel("Cones, lot 1, box 1", { exact: true });
  const edit = form.getByRole("button", { name: "Edit lot details, lot 1" });

  // Without a denier the boxes can be typed in and the fields stay.
  await cones.click();
  await expect(cones).toBeFocused();
  await expect(lotFields(form)).toBeVisible();

  // A denier alone waits for the color; the first press still lands in Cones.
  await pickOrderField(page, form, "Denier, lot 1", "150/48");
  await expect(lotFields(form)).toBeVisible();
  await cones.click();
  await expect(cones).toBeFocused();
  await expect(lotFields(form)).toHaveCount(0);
  await expect(lotLine(form)).toHaveText(/^Lot \d+ 150\/48\s*$/);
  await page.keyboard.type("12");
  await expect(cones).toHaveValue("12");

  // Opened again by the line itself, it starts on the first field.
  await lotLine(form).click({ position: { x: 8, y: 8 } });
  await expect(
    form.getByRole("textbox", { name: "Lot number, lot 1" }),
  ).toBeFocused();
  await pickOrderField(page, form, "Color, lot 1", /^Maroon/);
  await expect(lotFields(form)).toHaveCount(0);
  await expect(lotLine(form)).toContainText("Maroon");
  await expect(cones).toBeFocused();

  // The keyboard alone opens it and, past the last field, closes it.
  await edit.focus();
  await page.keyboard.press("Enter");
  await expect(
    form.getByRole("textbox", { name: "Lot number, lot 1" }),
  ).toBeFocused();
  await row("Gross weight").focus();
  await expect(lotFields(form)).toHaveCount(0);
  await expect(row("Gross weight")).toBeFocused();
});

test("a press on a closing lot lands on what it was aimed at", async ({
  page,
  isMobile,
}) => {
  const form = await openJobWork(page);
  await pickOrderField(page, form, "Denier, lot 1", "150/48");
  const bag = form
    .getByRole("group", { name: "Print as, lot 1, box 1" })
    .getByRole("button", { name: "Bag" });
  const box = await bag.boundingBox();
  if (!box) throw new Error("No Bag button");
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  if (isMobile) await page.touchscreen.tap(x, y);
  else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.waitForTimeout(150);
    // Nothing moves from under a held button.
    await expect(lotFields(form)).toBeVisible();
    await page.mouse.up();
  }
  await expect(bag).toHaveAttribute("aria-pressed", "true");
});

test("a save without a denier opens, marks and focuses it", async ({
  page,
}) => {
  const form = await openJobWork(page);
  await pickOrderField(page, form, "Job worker", "Surat Dye Works");
  await form.getByRole("button", { name: "Save challan", exact: true }).click();
  const denier = form.getByRole("combobox", { name: "Denier, lot 1" });
  await expect(denier).toHaveAttribute("aria-invalid", "true");
  await expect(denier).toBeFocused();
  await expect(lotFields(form)).toBeVisible();
});

test("Add row stands on the first column, level in its own line", async ({
  page,
  isMobile,
}) => {
  const form = await openJobWork(page);
  const add = form.getByRole("button", { name: "Add row, lot 1" });
  await add.click();
  const edges = await lotCard(form).evaluate((card) => {
    const text = (node: Element | null) => {
      const range = document.createRange();
      if (node) range.selectNodeContents(node);
      return range.getBoundingClientRect().left;
    };
    const left = (selector: string) =>
      card.querySelector(selector)?.getBoundingClientRect().left ?? -1;
    const foot = card.querySelector(".br-foot")?.getBoundingClientRect();
    const button = card.querySelector(".br-add")?.getBoundingClientRect();
    return {
      plus: left(".br-add svg"),
      line: left(".lot-line, .lot-fields"),
      head: text(card.querySelector("thead th")),
      cardField: left(".br-card .br-card-fields input"),
      above: (button?.top ?? 0) - (foot?.top ?? 0),
      below: (foot?.bottom ?? 0) - (button?.bottom ?? 0),
    };
  });
  const near = (a: number, b: number) =>
    expect(Math.abs(a - b), JSON.stringify(edges)).toBeLessThanOrEqual(1);
  if (isMobile) near(edges.plus, edges.cardField);
  else {
    near(edges.plus, edges.line);
    near(edges.plus, edges.head);
  }
  near(edges.above, edges.below);
});

test("a new row and a new lot go on with the pack before them", async ({
  page,
}) => {
  const form = await openJobWork(page);
  const pack = (lot: number, box: number) =>
    form.getByRole("group", { name: `Print as, lot ${lot}, box ${box}` });
  const expectPack = (lot: number, box: number, name: "Box" | "Bag") =>
    expect(
      pack(lot, box).getByRole("button", { name, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  const choose = (lot: number, box: number, name: "Box" | "Bag") =>
    pack(lot, box).getByRole("button", { name, exact: true }).click();

  await choose(1, 1, "Bag");
  await form.getByRole("button", { name: "Add row, lot 1" }).click();
  await expectPack(1, 2, "Bag");
  await form.getByLabel("Packing tare, lot 1, box 2").press("Enter");
  await expectPack(1, 3, "Bag");
  // Only the row above counts, and changing one leaves the others.
  await choose(1, 3, "Box");
  await expectPack(1, 2, "Bag");
  await form.getByRole("button", { name: "Add row, lot 1" }).click();
  await expectPack(1, 4, "Box");
  await choose(1, 4, "Bag");
  await form.getByRole("button", { name: "Add lot", exact: true }).click();
  await expectPack(2, 1, "Bag");
});

/** Both boxes of the foot: their tops and bottoms. */
const footBoxes = (form: Locator) =>
  form.locator(".challan-foot").evaluate((foot) => {
    const box = (selector: string) =>
      foot.querySelector(selector)?.getBoundingClientRect();
    return {
      left: box(".challan-foot-notes textarea"),
      notes: box(".challan-foot-notes"),
      right: box(".challan-summary"),
    };
  });

test("remarks and the summary are two boxes on the same lines", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "On a phone they stand one under the other.");
  const level = async (form: Locator, when: string) => {
    const { left, notes, right } = await footBoxes(form);
    if (!left || !notes || !right) throw new Error("No foot");
    expect(Math.abs(left.top - right.top), when).toBeLessThanOrEqual(1);
    expect(Math.abs(notes.bottom - right.bottom), when).toBeLessThanOrEqual(1);
  };
  const form = await openJobWork(page);
  await level(form, "new");
  const { left, right } = await footBoxes(form);
  expect(Math.abs((left?.bottom ?? 0) - (right?.bottom ?? 9))).toBeLessThan(1);
  await form.getByLabel("Gross weight, lot 1, box 1").fill("60");
  await form.getByLabel("Packing tare, lot 1, box 1").fill("1");
  await form.getByRole("button", { name: "Add tare", exact: true }).click();
  await page.getByRole("textbox", { name: "One-time weight" }).fill("0.5");
  await page.getByRole("button", { name: "Per row", exact: true }).click();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(form.locator(".challan-summary-note")).toBeVisible();
  await level(form, "with a tare note");

  await page.goto("/challans?task=edit:a2000000-0000-4000-8000-000000000003");
  const custom = page.locator('[data-work-page="challan-form"]');
  await expect(custom.getByLabel("Reason for changes")).toBeVisible();
  await level(custom, "edited");
  await custom.getByRole("textbox", { name: "Bags, Item 1" }).fill("3");
  await expect(custom.getByText("Total bags")).toBeVisible();
  await level(custom, "edited, with bags");
});

test("the serial counts on through every lot", async ({ page, isMobile }) => {
  const form = await openJobWork(page);
  const serials = (root: Locator) =>
    root
      .locator(isMobile ? ".br-card .br-serial" : ".br-table .br-serial")
      .allTextContents()
      .then((texts) => texts.map((text) => Number(text.replace("Sr.", ""))));
  await form.getByRole("button", { name: "Add row, lot 1" }).click();
  await form.getByRole("button", { name: "Add lot", exact: true }).click();
  await form.getByRole("button", { name: "Add row, lot 2" }).click();
  await expect.poll(() => serials(form)).toEqual([1, 2, 3, 4]);
  await form.getByRole("button", { name: "Remove lot 1, box 1" }).click();
  await expect.poll(() => serials(form)).toEqual([1, 2, 3]);

  await page.goto("/challans");
  await page
    .getByRole("group", { name: "Challan lists" })
    .getByRole("button", { name: /^Job Work Delivery Challan\b/ })
    .click();
  await page.getByRole("button", { name: /^Details for JW1-1\b/ }).click();
  await showDetails(page.locator("[data-work-page]:visible").last());
  const saved = page.locator(".br-saved-table:visible");
  await expect(saved.first()).toBeVisible();
  await expect(saved.first().locator("thead th").first()).toHaveText("Sr.");
  const texts = await saved.locator("td.br-serial").allTextContents();
  expect(texts.map(Number)).toEqual(texts.map((_, index) => index + 1));
  expect(texts.length).toBeGreaterThan(1);
});

test("a three-figure serial fits at 125 percent text", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "A phone has no serial column.");
  await page.setViewportSize({ width: 900, height: 900 });
  const form = await openJobWork(page);
  const fits = await form.locator("td.br-serial").evaluate((cell) => {
    document.documentElement.style.setProperty("--text-scale", "1.25");
    cell.textContent = "100";
    return cell.scrollWidth <= cell.clientWidth;
  });
  expect(fits).toBe(true);
});
