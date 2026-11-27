import { test, expect, receiptPage, receiptRows } from "./fixtures/app";

for (const { path, request, label, summary } of [
  {
    path: "/",
    request: "**/api/overview?*",
    label: "Loading process records",
    summary: true,
  },
  {
    path: "/raw-material",
    request: "**/api/raw-material/register?**",
    label: "Loading entries",
    summary: true,
  },
  {
    path: "/send-to-job-worker",
    request: "**/api/job-work/sends?**",
    label: "Loading sent yarn",
    summary: true,
  },
  {
    path: "/receive-from-job-worker",
    request: "**/api/job-work/arrivals?**",
    label: "Loading received yarn",
    summary: true,
  },
]) {
  for (const view of ["list", "board"] as const) {
    test(`${path} keeps its ${view} presentation while data loads`, async ({
      page,
    }) => {
      let release: () => void = () => undefined;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(request, async (route) => {
        await pending;
        await route.fallback();
      });
      try {
        await page.goto(`${path}?view=${view}`);
        const phone = (page.viewportSize()?.width ?? 0) < 768;
        const isHomeBoard = path === "/" && view === "board";
        const register = isHomeBoard
          ? page
              .locator(".ui-register")
              .filter({ has: page.locator(".register-board-loading").first() })
          : page.locator(".ui-register").filter({
              has: page
                .locator(".register-loading")
                .getByText(label, { exact: true }),
            });
        await expect(register).toBeVisible();
        if (summary) {
          await expect(page.locator(".register-summary")).toBeVisible();
        }
        await expect(
          page.locator(".register-section .register-toolbar, .process-toolbar"),
        ).toBeVisible();
        if (isHomeBoard) {
          await expect(
            register.locator(".register-board-loading").first(),
          ).toBeVisible();
          if (phone) {
            await expect(
              register.locator(".register-board-tabs"),
            ).toBeVisible();
            await expect(
              register.locator(".register-board-column"),
            ).toHaveCount(1);
          } else {
            await expect(
              register.locator(".register-board-column"),
            ).toHaveCount(4);
          }
        } else if (view === "board") {
          await expect(
            register.locator(".register-loading-column"),
          ).toHaveCount(phone ? 1 : 3);
        } else if (phone) {
          await expect(
            register.locator(".register-loading-card").first(),
          ).toBeVisible();
          await expect(register.locator("table")).toHaveCount(0);
        } else {
          await expect(register.locator("table thead")).toBeVisible();
        }
        const issues = await register.evaluate((node) => ({
          width: node.clientWidth,
          content: node.scrollWidth,
          hiddenFromPage: node.getBoundingClientRect().right > innerWidth + 1,
        }));
        expect(issues.content).toBeLessThanOrEqual(issues.width + 1);
        expect(issues.hiddenFromPage).toBe(false);
      } finally {
        release();
      }
      await expect(
        page.locator(".register-loading, .register-board-loading"),
      ).toHaveCount(0);
      await expect(page.locator(".app-shell-root")).toBeVisible();
    });
  }
}

test("receipt validation returns to the first invalid field and keeps the draft", async ({
  page,
}) => {
  await page.goto("/raw-material");
  await expect(receiptRows(page)).toHaveCount(8);
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const form = receiptPage(page);
  await expect(form).toBeVisible();
  const net = form.getByLabel("Net weight", { exact: false });
  await net.fill("-1");
  await net.blur();
  await form.getByRole("button", { name: "More details", exact: true }).click();
  await form.getByLabel("Lot number", { exact: false }).fill("RETAIN-DRAFT");
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  await expect(net).toHaveAttribute("aria-invalid", "true");
  await expect(net).toBeFocused();
  await expect(net).toBeInViewport();
  await expect(form.getByLabel("Lot number", { exact: false })).toHaveValue(
    "RETAIN-DRAFT",
  );
  await net.fill("12");
  await expect(net).not.toHaveAttribute("aria-invalid", "true");
});

test("registers have no manual refresh buttons", async ({ page }) => {
  for (const [path, name] of [
    ["/orders", "Refresh orders"],
    ["/send-to-job-worker", "Refresh job work"],
    ["/receive-from-job-worker", "Refresh worker arrivals"],
    ["/masters", "Refresh masters"],
  ]) {
    await page.goto(path);
    await expect(page.locator(".ui-register")).toBeVisible();
    await expect(page.locator(".register-loading")).toHaveCount(0);
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(
      0,
    );
  }
});

test("job-work load failure can be retried", async ({ page }) => {
  let fail = true;
  await page.route("**/api/job-work/sends?**", async (route) => {
    if (fail) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: '{"error":"service_unavailable"}',
      });
    } else {
      await route.fallback();
    }
  });
  await page.goto("/send-to-job-worker");
  const retry = page.getByRole("button", { name: "Try again", exact: true });
  await expect(retry).toBeVisible();
  fail = false;
  await retry.click();
  await expect(retry).toHaveCount(0);
});
