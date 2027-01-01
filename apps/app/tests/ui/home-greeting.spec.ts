import { expect, test } from "./fixtures/app";

const PARTS = [
  { at: "2027-01-01T09:11:00+05:30", words: "Good morning", time: "9:11 am" },
  { at: "2027-01-01T14:35:00+05:30", words: "Good afternoon", time: "2:35 pm" },
  { at: "2027-01-01T23:50:00+05:30", words: "Good evening", time: "11:50 pm" },
];

for (const { at, words, time } of PARTS)
  test(`Home says ${words} with the name, date and time`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(at));
    await page.goto("/");
    const greeting = page.locator(".home-greeting:visible");
    await expect(greeting).toContainText(`${words}, `);
    await expect(greeting).toContainText(`Friday, 01 Jan 2027 · ${time}`);
    await expect(greeting).not.toContainText("undefined");
    // The date belongs to the greeting: the next line, on the same left edge.
    // Read again when the page takes over from its loading frame in between.
    await expect(async () => {
      const name = await greeting.locator("p").boundingBox();
      const date = await greeting.locator("time").boundingBox();
      expect(date?.x).toBeCloseTo(name?.x ?? -1, 0);
      const gap = (date?.y ?? 999) - ((name?.y ?? 0) + (name?.height ?? 0));
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThanOrEqual(8);
    }).toPass();
  });

test("the greeting stays small and never widens the page", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");
  const greeting = page.locator(".home-greeting:visible");
  await expect(greeting).toBeVisible();
  // The page takes over from its loading frame, so the line is measured again
  // when it was swapped between being found and being read.
  await expect
    .poll(async () => (await greeting.boundingBox())?.height ?? 999)
    .toBeLessThanOrEqual(60);
  if (!isMobile) return;
  await page.addInitScript(() =>
    localStorage.setItem("threads-text-size.v1", "20"),
  );
  await page.setViewportSize({ width: 320, height: 640 });
  await page.reload();
  await expect(greeting).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
});
