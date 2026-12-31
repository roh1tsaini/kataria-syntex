import { expect, test } from "./fixtures/app";

const WIDE_MENU_CHUNKS = /vendor-overlay-(?:menu|select|positioning|utils)-/;

function recordScriptRequests(page: import("@playwright/test").Page) {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith(".js")) requests.push(request.url());
  });
  return requests;
}

test("phone row More opens the action sheet without the wide menu chunks", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone opens the row action sheet");
  const requests = recordScriptRequests(page);
  await page.goto("/orders");
  const trigger = page
    .getByRole("button", { name: /^More actions for / })
    .first();
  await expect(trigger).toBeVisible();
  await page.waitForLoadState("networkidle");
  requests.length = 0;
  await trigger.click();
  const sheet = page.locator(".ui-field-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("button").first()).toBeVisible();
  const loaded = requests.join("\n");
  // The menu's code came in quietly beforehand, so the tap waits for nothing.
  expect(loaded).not.toMatch(/more-menu/);
  expect(loaded).not.toMatch(WIDE_MENU_CHUNKS);
});

test("phone page More opens the action sheet without the wide menu chunks", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone opens the page action sheet");
  const requests = recordScriptRequests(page);
  await page.goto("/orders");
  await page
    .getByRole("button", { name: /^Details for / })
    .first()
    .click();
  const trigger = page.getByRole("button", {
    name: "More order actions",
    exact: true,
  });
  await expect(trigger).toBeVisible();
  await page.waitForLoadState("networkidle");
  requests.length = 0;
  await trigger.click();
  const sheet = page.locator(".ui-field-sheet");
  await expect(sheet).toBeVisible();
  const loaded = requests.join("\n");
  expect(loaded).not.toMatch(/more-menu/);
  expect(loaded).not.toMatch(WIDE_MENU_CHUNKS);
});
