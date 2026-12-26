import { expect, test } from "./fixtures/app";

test("phone date picker sheet shows its full title on two lines", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone sheet only");
  await page.goto("/orders?task=new");
  const form = page.locator('[data-work-page="order-form"]');
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: /^Choose delivery date,/ }).click();
  const dialog = page.getByRole("dialog", {
    name: "Choose delivery date",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  const title = dialog.locator(".sheet-top-bar-title");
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

test("phone Edit party sheet keeps the first address buttons reachable", async ({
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
  const dialog = page.locator(".master-dialog");
  await expect(dialog).toBeVisible();
  const edit = dialog.getByRole("button", {
    name: "Edit Godown",
    exact: true,
  });
  const remove = dialog.getByRole("button", {
    name: "Remove Godown",
    exact: true,
  });
  await expect(edit).toBeVisible();
  await expect(remove).toBeVisible();
  const measure = () =>
    dialog.evaluate((element) => {
      const body = element.querySelector(".master-dialog-body");
      if (!body) throw new Error("Missing sheet body");
      const bodyRect = body.getBoundingClientRect();
      const buttons = ["Edit Godown", "Remove Godown"].map((label) => {
        const button = element.querySelector(`button[aria-label="${label}"]`);
        if (!button) throw new Error(`Missing ${label}`);
        const rect = button.getBoundingClientRect();
        return { label, top: rect.top, bottom: rect.bottom };
      });
      return { bodyTop: bodyRect.top, bodyBottom: bodyRect.bottom, buttons };
    });
  const assertInside = (geometry: Awaited<ReturnType<typeof measure>>) => {
    for (const button of geometry.buttons) {
      expect(
        button.top,
        `${button.label} starts inside the sheet`,
      ).toBeGreaterThanOrEqual(geometry.bodyTop);
      expect(
        button.bottom,
        `${button.label} ends inside the sheet`,
      ).toBeLessThanOrEqual(geometry.bodyBottom + 1);
    }
  };
  // At the 390x844 phone size the first address and its buttons fit above
  // the fold without scrolling.
  if ((page.viewportSize()?.height ?? 0) >= 844) {
    assertInside(await measure());
  } else {
    // On a shorter phone the sheet scrolls; the buttons stay whole once
    // scrolled into view.
    await edit.scrollIntoViewIfNeeded();
    assertInside(await measure());
  }
});

test("phone validation toast lets a tap reach the field beneath it", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone toast placement");
  await page.goto("/orders?task=new");
  const form = page.locator('[data-work-page="order-form"]');
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: "Save order", exact: true }).click();
  const toast = page.locator(".toast-card");
  await expect(toast).toBeVisible();
  await page.waitForTimeout(300);
  const hit = await page.evaluate(() => {
    const notice = document.querySelector(".toast-card");
    const field = document.querySelector(
      '[data-work-page="order-form"] [role="combobox"][aria-label="Party"]',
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
