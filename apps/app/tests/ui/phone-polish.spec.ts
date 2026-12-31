import { expect, test } from "./fixtures/app";

test("phone date picker sheet shows its full title on two lines", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet only");
  await page.goto("/orders?task=new");
  const form = page.locator('[data-work-page="order-form"]');
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: "Add order", exact: true }).click();
  await page.getByRole("button", { name: /^Choose delivery date,/ }).click();
  const dialog = page.getByRole("dialog", {
    name: "Choose delivery date",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  const title = dialog.getByRole("heading", {
    name: "Choose delivery date",
    exact: true,
  });
  await expect(title).toHaveText("Choose delivery date");
  const metrics = await title.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
  }));
  expect(
    metrics.scrollWidth,
    "the sheet title is not cut horizontally",
  ).toBeLessThanOrEqual(metrics.clientWidth + 1);
  expect(
    metrics.scrollHeight,
    "the sheet title is not cut vertically",
  ).toBeLessThanOrEqual(metrics.clientHeight + 1);
});

test("phone Edit party sheet keeps the first address and its Remove reachable", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet only");
  await page.goto("/masters?list=party");
  await page
    .getByRole("button", {
      name: "More actions for Shah Textiles",
      exact: true,
    })
    .click();
  const sheet = page.locator(
    '[data-slot="field-action-sheet-content"]:visible',
  );
  await expect(sheet).toBeVisible();
  await sheet
    .getByRole("button", { name: "Edit Shah Textiles", exact: true })
    .click();
  const dialog = page.locator('[data-work-page="master-form"]');
  await expect(dialog).toBeVisible();
  const address = dialog.getByRole("textbox", {
    name: "Address 1",
    exact: true,
  });
  const remove = dialog.getByRole("button", {
    name: "Remove address 1",
    exact: true,
  });
  for (const control of [address, remove]) {
    await control.scrollIntoViewIfNeeded();
    await expect(control).toBeInViewport({ ratio: 1 });
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("phone validation toast lets a tap reach the field beneath it", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone toast placement");
  await page.goto("/challans?task=new");
  const form = page.locator('[data-work-page="challan-form"]');
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: "Save challan", exact: true }).click();
  const toast = page.locator(".toast-card");
  await expect(toast).toBeVisible();
  await page.waitForTimeout(300);
  const hit = await page.evaluate(() => {
    const notice = document.querySelector(".toast-card");
    const field = document.querySelector(
      '[data-work-page="challan-form"] [role="combobox"]',
    );
    if (!notice || !field) throw new Error("Missing notice or field");
    const noticeBox = notice.getBoundingClientRect();
    const fieldBox = field.getBoundingClientRect();
    const x = fieldBox.left + fieldBox.width / 2;
    const y = Math.max(fieldBox.top + 8, noticeBox.top + 8);
    const target = document.elementFromPoint(x, y);
    return {
      overlaps:
        noticeBox.bottom > fieldBox.top && noticeBox.top < fieldBox.bottom,
      reachedField: target !== null && field.contains(target),
      reachedNotice:
        target !== null && target.closest(".toast-region") !== null,
    };
  });
  expect(hit.overlaps, "the phone toast sits over the first field").toBe(true);
  expect(hit.reachedField, "a tap under the toast reaches the field").toBe(
    true,
  );
  expect(hit.reachedNotice, "the toast takes no pointer of its own").toBe(
    false,
  );
});
