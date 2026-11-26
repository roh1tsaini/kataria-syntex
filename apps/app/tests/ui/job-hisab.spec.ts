import { expect, test, type Page } from "@playwright/test";

async function fits(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
}

async function pickOption(page: Page, comboboxLabel: string, pattern: RegExp) {
  await page
    .getByRole("combobox", { name: comboboxLabel, exact: true })
    .click();
  await page.getByRole("option", { name: pattern }).first().click();
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: Job hisab records gain yarn on arrival, compares dyer figures, settles and reverses shortage, and prints A4 report`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const captured: string[] = [];
      (window as unknown as { __capturedPrints?: string[] }).__capturedPrints =
        captured;
      const descriptor = Object.getOwnPropertyDescriptor(
        HTMLIFrameElement.prototype,
        "srcdoc",
      );
      if (descriptor?.set) {
        Object.defineProperty(HTMLIFrameElement.prototype, "srcdoc", {
          configurable: true,
          get() {
            return descriptor.get?.call(this) ?? "";
          },
          set(value: string) {
            captured.push(value);
            descriptor.set?.call(this, value);
          },
        });
      }
      window.print = () => undefined;
    });

    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto("/job-work");
    await expect(
      page.getByRole("link", { name: "Job hisab", exact: true }),
    ).toBeVisible();

    // 1. Record a worker arrival with explicit Gain yarn kg
    await page.getByRole("link", { name: "Receives", exact: true }).click();
    await expect(page).toHaveURL(/\/job-work\/receives/);
    await page
      .getByRole("button", { name: "Receive yarn", exact: true })
      .click();

    await pickOption(page, "Worker", /Surat Dye Works/i);
    await page.getByLabel("Portion 1 net kg", { exact: true }).fill("105");
    await pickOption(page, "Original send", /KS-|JW-|·/);

    await page
      .getByRole("button", { name: "Challan and notes", exact: true })
      .click();
    await page.getByLabel("Worker challan no", { exact: true }).fill("AM01307");
    await page
      .getByLabel("Worker invoice no", { exact: true })
      .fill("25020722");

    await page
      .getByRole("button", { name: "Original sends and yarn", exact: true })
      .click();
    await page.getByLabel("Portion 1 gain yarn kg", { exact: true }).fill("5");
    await page.getByLabel("Portion 1 denier", { exact: true }).fill("150/48");

    await fits(page);
    await page
      .getByRole("button", { name: "Save arrival", exact: true })
      .click();

    await expect(
      page.getByText("Gain yarn: 5 kg (quantity only)").first(),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();

    // 2. Navigate to Job hisab and verify opening/out/returned/gain/closing
    await page.getByRole("link", { name: "Job hisab", exact: true }).click();
    await expect(page).toHaveURL(/\/job-work\/hisab/);
    await expect(
      page.getByText("Monthly party-wise dyer reconciliation").first(),
    ).toBeVisible();
    await expect(page.getByText("Gain yarn: 5 kg").first()).toBeVisible();
    await expect(page.getByText(/AM01307.*Inv 25020722/).first()).toBeVisible();
    await fits(page);

    // 3. Fill dyer invoice and weight figures & verify difference + save
    await page.getByRole("button", { name: /Fill from arrivals/i }).click();
    await expect(
      page.getByLabel("Dyer invoice numbers", { exact: true }),
    ).toHaveValue("25020722");
    await page
      .getByLabel("Dyer report / bill ref", { exact: true })
      .fill("RPT-WP4");
    await page.getByLabel("Oil / chemical (kg)", { exact: true }).fill("3.5");
    await page
      .getByLabel("Dyer billed / dispatched (kg)", { exact: true })
      .fill("0");
    await expect(page.getByText(/Diff: -/).first()).toBeVisible();
    await page
      .getByRole("button", { name: "Save dyer figures", exact: true })
      .click();
    await expect(
      page.getByText("Saved dyer comparison figures.").first(),
    ).toBeVisible();

    // 4. Monthly shortage settlement & reversal with audit history
    await page
      .getByRole("button", { name: "Settle shortage", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Monthly shortage settlement" }),
    ).toBeVisible();
    await page
      .getByRole("button", {
        name: "Goods shortage (write off loss)",
        exact: true,
      })
      .click();
    await page.getByLabel("Weight (kg)", { exact: true }).fill("4");
    await page
      .getByLabel("Notes", { exact: true })
      .fill("Monthly dyeing shrinkage");
    await fits(page);
    await page
      .getByRole("button", { name: "Save settlement", exact: true })
      .click();
    await expect(
      page.getByText("Monthly shortage settlement saved.").first(),
    ).toBeVisible();
    await expect(
      page.getByText(/150\/48.*Goods shortage/).first(),
    ).toBeVisible();

    await page
      .getByRole("button", { name: "Reverse", exact: true })
      .first()
      .click();
    await page
      .getByLabel("Reason for reversal", { exact: true })
      .fill("Late bale accounted for weight");
    await page
      .getByRole("button", { name: "Confirm reversal", exact: true })
      .click();
    await expect(page.getByText("Settlement reversed.").first()).toBeVisible();
    await page
      .getByRole("button", { name: /Settlement audit history/i })
      .click();
    await expect(page.getByText(/Reversed shortage/).first()).toBeVisible();

    // 5. Print A4 HTML verification & CSV download check
    await page.getByRole("button", { name: "Print A4", exact: true }).click();
    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            (window as unknown as { __capturedPrints?: string[] })
              .__capturedPrints?.length ?? 0,
        ),
      )
      .toBeGreaterThan(0);

    const printedHtml = await page.evaluate(
      () =>
        (
          window as unknown as { __capturedPrints?: string[] }
        ).__capturedPrints?.at(-1) ?? "",
    );
    expect(printedHtml).toContain("@page { size: A4 portrait");
    expect(printedHtml).toContain("PARTY WISE JOB REPORT");
    expect(printedHtml).toContain("AM01307");
    expect(printedHtml).toContain("25020722");
    expect(printedHtml).toContain("Oil / chemical (kg): 3.500");
    expect(printedHtml).not.toMatch(/₹/);

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export CSV", exact: true }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^job-hisab-.*\.csv$/);
  });
}
