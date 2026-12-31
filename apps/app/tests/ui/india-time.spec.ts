import { expect, test } from "./fixtures/app";

// The evening of 30 December in Los Angeles is already 31 December in India.
test.use({ timezoneId: "America/Los_Angeles" });

test("a new challan and the calendar follow India's day on a foreign clock", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-12-30T19:00:00Z"));
  await page.goto("/challans?task=new");
  const form = page.locator('[data-work-page="challan-form"]');
  await expect(form).toBeVisible();
  await expect(form.getByLabel("Challan date").first()).toContainText(
    "31 Dec 2026",
  );
});
