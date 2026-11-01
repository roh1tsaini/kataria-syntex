import { expect, test, type Page } from "@playwright/test";
import {
  fmtKg,
  jobChallanHtml,
  type JobWorkData,
} from "@kataria-syntex/shared";
import { createDemoApi } from "../../scripts/demo/api";

test.beforeEach(async ({ page }) => {
  const api = createDemoApi();
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const response = await api.request(request.url(), {
      method: request.method(),
      headers: { "Content-Type": "application/json" },
      body: request.postData() ?? undefined,
    });
    await route.fulfill({
      status: response.status,
      contentType: "application/json",
      body: await response.text(),
    });
  });
});

async function choose(page: Page, field: string, option: string | RegExp) {
  await page.getByRole("combobox", { name: field, exact: true }).click();
  await page
    .getByRole("option", { name: option, exact: typeof option === "string" })
    .click();
}
async function fits(page: Page) {
  const overflow = await page
    .locator(
      ".job-form-content, .job-field-grid, .job-batch, .job-weight-summary, .job-facts, .job-phone .receipt-card",
    )
    .evaluateAll((nodes) =>
      nodes
        .filter(
          (node) =>
            node.getClientRects().length &&
            node.scrollWidth > node.clientWidth + 1,
        )
        .map((node) => ({
          text: node.textContent,
          width: node.clientWidth,
          scroll: node.scrollWidth,
          children: [...node.querySelectorAll("*")]
            .filter(
              (child) =>
                child.getBoundingClientRect().right >
                node.getBoundingClientRect().right + 1,
            )
            .map((child) => ({
              tag: child.tagName,
              cls: child.className,
              rect: child.getBoundingClientRect().toJSON(),
            })),
        })),
    );
  expect(overflow).toEqual([]);
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: phone filters morph into a choice island and back`, async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Phone field sheets");
    await page.emulateMedia({
      colorScheme: theme,
      reducedMotion: "no-preference",
    });
    await page.goto("/send-to-job-worker");
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    const sheet = page.locator(
      '[data-slot="field-action-sheet-content"]:visible',
    );
    await expect(sheet).toBeVisible();
    await expect(
      sheet.getByRole("heading", { name: "Filter records" }),
    ).toBeVisible();
    const fullHeight = await sheet.evaluate(
      (element) => element.getBoundingClientRect().height,
    );
    await expect
      .poll(() =>
        sheet.evaluate(
          (element) =>
            window.innerHeight - element.getBoundingClientRect().bottom,
        ),
      )
      .toBeGreaterThan(0);
    const insets = await sheet.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return {
        left: rect.left,
        right: window.innerWidth - rect.right,
        bottom: window.innerHeight - rect.bottom,
        radius: getComputedStyle(element).borderBottomLeftRadius,
      };
    });
    expect(insets.left).toBeGreaterThan(0);
    expect(insets.right).toBeGreaterThan(0);
    expect(insets.bottom).toBeGreaterThan(0);
    expect(parseFloat(insets.radius)).toBeGreaterThan(0);

    await sheet.getByRole("combobox", { name: "Worker" }).click();
    await expect(sheet).toHaveAttribute("data-choosing", "true");
    await expect(sheet.getByRole("heading", { name: "Worker" })).toBeVisible();
    await expect(sheet.getByText("Current: All workers")).toBeVisible();
    await expect(
      page.locator('[data-slot="field-action-sheet-content"]:visible'),
    ).toHaveCount(1);
    await expect
      .poll(() =>
        sheet.evaluate((element) =>
          Boolean(
            element
              .querySelector(".ui-field-sheet-choice")
              ?.contains(document.activeElement),
          ),
        ),
      )
      .toBe(true);
    await expect
      .poll(() =>
        sheet.evaluate((element) => element.getBoundingClientRect().height),
      )
      .toBeLessThan(fullHeight);

    await sheet.getByRole("button", { name: "Back to Filter records" }).click();
    await expect(sheet).not.toHaveAttribute("data-choosing", "true");
    await expect(
      sheet.getByRole("heading", { name: "Filter records" }),
    ).toBeVisible();
    await sheet.getByRole("combobox", { name: "Worker" }).click();
    await sheet.getByRole("option", { name: "Surat Dye Works" }).click();
    await expect(
      sheet.getByRole("heading", { name: "Filter records" }),
    ).toBeVisible();
    await expect(sheet.getByRole("combobox", { name: "Worker" })).toContainText(
      "Surat Dye Works",
    );
    await expect
      .poll(() =>
        sheet.evaluate((element) => element.getBoundingClientRect().height),
      )
      .toBeGreaterThan(fullHeight - 2);

    await sheet.getByRole("combobox", { name: "Status" }).click();
    await expect(sheet.getByText("Current: All send-outs")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      sheet.getByRole("heading", { name: "Filter records" }),
    ).toBeVisible();
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Done" }).click();
    await expect(sheet).toBeHidden();
  });
}

test("phone filter choices respect reduced motion", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone field sheets");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/send-to-job-worker");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const sheet = page.locator(
    '[data-slot="field-action-sheet-content"]:visible',
  );
  await sheet.getByRole("combobox", { name: "Worker" }).click();
  await expect(sheet.getByRole("heading", { name: "Worker" })).toBeVisible();
  expect(
    await sheet.evaluate(
      (element) =>
        element
          .getAnimations()
          .filter((animation) =>
            animation.effect instanceof KeyframeEffect
              ? animation.effect
                  .getKeyframes()
                  .some((frame) => "height" in frame)
              : false,
          ).length,
    ),
  ).toBe(0);
  await page.keyboard.press("Escape");
  await expect(
    sheet.getByRole("heading", { name: "Filter records" }),
  ).toBeVisible();
});

test("wide filters keep an anchored popover", async ({ page, isMobile }) => {
  test.skip(isMobile, "Wide layout");
  await page.goto("/send-to-job-worker");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const filters = page.getByRole("dialog", { name: "Filter records" });
  await expect(filters).toBeVisible();
  await filters.getByRole("combobox", { name: "Worker" }).click();
  await expect(
    page.getByRole("option", { name: "Surat Dye Works" }),
  ).toBeVisible();
  await page.getByRole("option", { name: "Surat Dye Works" }).click();
  await expect(filters.getByRole("combobox", { name: "Worker" })).toContainText(
    "Surat Dye Works",
  );
  await expect(
    page.locator('[data-slot="field-action-sheet-content"]:visible'),
  ).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: issue raw yarn, receive a measured partial return, then receive the remainder without weight`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/send-to-job-worker");
    await page.getByRole("button", { name: "Send yarn", exact: true }).click();
    const form = page.getByRole("dialog", {
      name: "Send to job worker",
      exact: true,
    });
    await choose(page, "Job worker", "Surat Dye Works");
    await choose(page, "Source yarn", /KS-1048/);
    await form.getByLabel("Gross (kg)", { exact: true }).fill("100");
    await form.getByLabel("Enter less manually").check();
    await form.getByLabel("Less (kg)", { exact: true }).fill("0");
    await fits(page);
    await form
      .getByRole("button", { name: "Review send-out", exact: true })
      .click();
    const review = page.getByRole("dialog", {
      name: "Review send-out",
      exact: true,
    });
    await expect(
      review.getByText(`${fmtKg(100)} kg`, { exact: true }),
    ).toBeVisible();
    await review
      .getByRole("button", { name: "Issue challan and send" })
      .click();
    const details = page.getByRole("dialog", {
      name: "JW1-2 · Surat Dye Works",
      exact: true,
    });
    await expect(details).toBeVisible();
    await expect(
      details.getByRole("button", { name: "Receive yarn", exact: true }),
    ).toBeEnabled();
    await details
      .getByRole("button", { name: "Receive yarn", exact: true })
      .click();
    const receive = page.getByRole("dialog", {
      name: "Receive from job worker",
      exact: true,
    });
    await receive
      .getByLabel("All remaining yarn in this batch returned")
      .uncheck();
    await receive
      .getByLabel("Sent weight covered (kg)", { exact: true })
      .fill("50");
    await receive
      .getByLabel("Returned weight (kg, optional)", { exact: true })
      .fill("52");
    await fits(page);
    await receive
      .getByRole("button", { name: "Save receipt", exact: true })
      .click();
    await expect(details).toBeVisible();
    await expect(
      details.getByText(`${fmtKg(52)} kg returned · Basis unknown`, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      details.getByRole("button", { name: "Receive yarn", exact: true }),
    ).toBeEnabled();
    await details
      .getByRole("button", { name: "Receive yarn", exact: true })
      .click();
    await receive
      .getByRole("button", { name: "Received in full", exact: true })
      .click();
    await receive
      .getByRole("button", { name: "Save receipt", exact: true })
      .click();
    await expect(
      details.getByText("All sent yarn has been received."),
    ).toBeVisible();
    await expect(
      details.getByText(
        `${fmtKg(50)} kg carried forward · Weight not supplied`,
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      details.getByRole("button", { name: "Receive yarn", exact: true }),
    ).toHaveCount(0);
    await details.getByRole("button", { name: "View history" }).click();
    await expect(
      details.getByText(/Version 3 · Receipt recorded/),
    ).toBeVisible();
    await fits(page);
    await details
      .getByRole("button", { name: "Close", exact: true })
      .last()
      .click();
    await page.goto("/raw-material");
    await expect(
      page
        .getByText(/^1,248\.5(?:\s*kg)?$/)
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
  });
}

test("soft send validates availability, splits by capacity, preserves a failed draft and flags changed return color", async ({
  page,
}) => {
  await page.goto("/send-to-job-worker");
  await page.getByRole("button", { name: "Send yarn", exact: true }).click();
  await choose(page, "Job worker", "Surat Dye Works");
  await choose(page, "Source yarn", /KS-1048/);
  await choose(page, "Yarn being sent", "Soft yarn · known cones");
  const form = page.getByRole("dialog", {
    name: "Send to job worker",
    exact: true,
  });
  await form.getByLabel("Soft cones", { exact: true }).fill("100");
  await choose(page, "Tube tare", "Paper tube · 25 g");
  await choose(page, "Planned color", "Maroon-8016");
  await form.getByLabel("Gross (kg)", { exact: true }).fill("99999");
  await form
    .getByRole("button", { name: "Review send-out", exact: true })
    .click();
  await expect(form.getByText(/Only .* kg is available/)).toBeVisible();
  await form.getByLabel("Gross (kg)", { exact: true }).fill("102.5");
  await expect(form.getByText(/The last dye batch is partial/)).toBeVisible();
  await form
    .getByRole("button", { name: "Review send-out", exact: true })
    .click();
  await page.route(
    "**/api/job-work/send",
    (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "internal_server_error" }),
      }),
    { times: 1 },
  );
  const review = page.getByRole("dialog", {
    name: "Review send-out",
    exact: true,
  });
  await review.getByRole("button", { name: "Issue challan and send" }).click();
  await expect(review.getByRole("alert")).toContainText("Something went wrong");
  await review.getByRole("button", { name: "Issue challan and send" }).click();
  const details = page.getByRole("dialog", {
    name: "JW1-2 · Surat Dye Works",
    exact: true,
  });
  await expect(
    details.getByRole("heading", {
      name: "Batch 2 · Maroon-8016",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    details.getByRole("button", { name: "Receive yarn", exact: true }),
  ).toBeEnabled();
  await details
    .getByRole("button", { name: "Receive yarn", exact: true })
    .click();
  const receive = page.getByRole("dialog", {
    name: "Receive from job worker",
    exact: true,
  });
  await choose(page, "Batch 1 actual color", "None");
  await expect(
    receive.getByText(
      "The returned color differs from the plan. This will be recorded.",
    ),
  ).toBeVisible();
  await fits(page);
  await receive
    .getByRole("button", { name: "Save receipt", exact: true })
    .click();
  await expect(
    details.getByText("Returned color differs from plan.", { exact: true }),
  ).toBeVisible();
});

test("register recovers from loading failure and no-match filters, and prints two A5 copies", async ({
  page,
  browserName,
}, testInfo) => {
  const failPattern = /\/api\/job-work\?company=/;
  await page.route(failPattern, (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "internal_server_error" }),
    }),
  );
  await page.goto("/receive-from-job-worker");
  await expect(page.getByRole("alert")).toContainText("Something went wrong");
  await page.unroute(failPattern);
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(
    page
      .getByRole("button", { name: "Details JW1-1", exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  await page
    .getByRole("searchbox", { name: "Search job work", exact: true })
    .fill("missing-worker");
  await expect(
    page.getByText("No matching records", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Clear all", exact: true })
    .filter({ visible: true })
    .last()
    .click();
  await fits(page);
  const api = createDemoApi();
  const payload: JobWorkData = await (
    await api.request("http://demo/api/job-work?company=demo-company")
  ).json();
  const send = payload.sends[0];
  if (!send) throw new Error("No sample send");
  await page.setContent(
    jobChallanHtml(
      { ...send, remarks: '<script>throw new Error("injected")</script>' },
      true,
    ),
  );
  await expect(page.locator("script")).toHaveCount(0);
  await expect(page.getByText("Original", { exact: true })).toBeVisible();
  await expect(page.getByText("Duplicate", { exact: true })).toBeVisible();
  if (browserName === "chromium") {
    const pdf = await page.pdf({
      path: testInfo.outputPath("job-challan.pdf"),
      format: "A5",
      preferCSSPageSize: true,
    });
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(
      (pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length,
    ).toBe(2);
  }
});

test("all skins keep registers and forms readable with enlarged text", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  if (testInfo.project.name === "wide")
    await page.setViewportSize({ width: 900, height: 1000 });
  await page.goto("/send-to-job-worker");
  for (const skin of ["tokyo", "solar-blue", "matcha", "nord", "graphite"]) {
    for (const mode of ["light", "dark"] as const) {
      await page.evaluate(
        ({ skin, mode }) => {
          localStorage.setItem("kataria-skin.v1", skin);
          localStorage.setItem("kataria-theme", mode);
        },
        { skin, mode },
      );
      await page.reload();
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
      await expect(page.locator("html")).toHaveAttribute("data-skin", skin);
      await expect(page.locator("html")).toHaveCSS("color-scheme", mode);
      await expect(
        page.getByRole("button", { name: "Send yarn", exact: true }),
      ).toBeEnabled();
      await fits(page);
      await page
        .getByRole("button", { name: "Send yarn", exact: true })
        .click();
      await expect(
        page.getByRole("dialog", { name: "Send to job worker", exact: true }),
      ).toBeVisible();
      await fits(page);
      await page.keyboard.press("Escape");
    }
  }
});
