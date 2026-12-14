import { expect, test } from "./fixtures/app";
import { choose } from "./fixtures/choose";
import type { Page } from "@playwright/test";
import {
  fmtKg,
  jobChallanHtml,
  type JobWorkData,
} from "@kataria-syntex/shared";
import { createDemoApi } from "../../scripts/demo/api";

async function fits(page: Page) {
  const overflow = await page
    .locator(
      ".work-page-body > :not(.work-page-actions), .work-page-actions, .job-field-grid, .job-batch, .job-weight-summary, .job-facts, .receipt-card",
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

function filterSurface(page: Page) {
  return (page.viewportSize()?.width ?? 1440) < 768
    ? page.locator('[data-slot="field-action-sheet-content"]:visible')
    : page.locator('[data-slot="popover-content"]:visible');
}

test("a send form link survives the first company load", async ({ page }) => {
  const companies = Promise.withResolvers<void>();
  await page.route("**/api/companies", async (route) => {
    await companies.promise;
    await route.fallback();
  });
  try {
    await page.goto("/send-to-job-worker?task=send");
    await expect(page.locator(".work-page-layer")).toBeVisible();
  } finally {
    companies.resolve();
  }
  const form = page.locator('[data-work-page="job-send"]');
  await expect(form.getByRole("combobox", { name: "Worker" })).toBeVisible();
  await expect(page).toHaveURL(/\/job-work\?task=send$/);
});

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: filters open in context and retain selections on return`, async ({
    page,
  }) => {
    await page.emulateMedia({
      colorScheme: theme,
      reducedMotion: "no-preference",
    });
    await page.goto("/send-to-job-worker");
    const phone = (page.viewportSize()?.width ?? 1440) < 768;
    const search = page.getByRole("searchbox", {
      name: "Search job work",
      exact: true,
      includeHidden: true,
    });
    const trigger = page.getByRole("button", {
      name: phone ? "Filter and sort" : "Filters",
      exact: true,
    });
    await trigger.click();
    const filters = filterSurface(page);
    await expect(filters).toBeVisible();
    await expect(
      page.locator('[data-work-page="register-filters"]'),
    ).toHaveCount(0);
    // Wide keeps the register's own field beside the filters; the phone sheet
    // carries no field any more, because phone searches its own Search page.
    if (!phone) await expect(search).toBeVisible();
    await expect(
      filters.getByText(phone ? "Filter and sort" : "Filter records", {
        exact: true,
      }),
    ).toBeVisible();
    await choose(page, "Worker", "Surat Dye Works");
    await expect(
      filters.getByRole("combobox", { name: "Worker", exact: true }),
    ).toContainText("Surat Dye Works");
    const status = filters.getByRole("combobox", {
      name: "Status",
      exact: true,
    });
    await status.click();
    const statusOption = page.getByRole("option", {
      name: "All sends",
      exact: true,
    });
    await expect(statusOption).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(statusOption).toBeHidden();
    if (phone) {
      await expect(filters).not.toHaveAttribute("data-choosing", "true");
    }
    await expect(filters).toBeVisible();
    await expect(status).toBeFocused();
    await fits(page);
    await page.keyboard.press("Escape");
    await expect(filters).toHaveCount(0);
    const activeTrigger = page.getByRole("button", {
      name: phone ? "Filter and sort, 1 active" : "Filters, 1 active",
      exact: true,
    });
    await expect(activeTrigger).toBeFocused();
    await activeTrigger.click();
    await expect(filters).toBeVisible();
    await expect(
      filters.getByRole("combobox", { name: "Worker", exact: true }),
    ).toContainText("Surat Dye Works");
    await page.keyboard.press("Escape");
    await expect(filters).toHaveCount(0);
    await expect(activeTrigger).toBeFocused();
  });
}

test("filter surface respects reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/send-to-job-worker");
  const phone = (page.viewportSize()?.width ?? 1440) < 768;
  await page
    .getByRole("button", {
      name: phone ? "Filter and sort" : "Filters",
      exact: true,
    })
    .click();
  const filters = filterSurface(page);
  await expect(filters).toBeVisible();
  await expect(page.locator('[data-work-page="register-filters"]')).toHaveCount(
    0,
  );
  expect(
    await filters.evaluate(
      (element) =>
        element
          .getAnimations({ subtree: true })
          // The edge fade rides a scroll timeline, so reduced motion keeps it
          // as a position readout: only timed animations stand down here.
          .filter((animation) => animation.timeline instanceof DocumentTimeline)
          .length,
    ),
  ).toBe(0);
  await page.keyboard.press("Escape");
  await expect(filters).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: issue measured raw yarn without rewriting its original receipt`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/send-to-job-worker");
    await page.getByRole("button", { name: "Send yarn", exact: true }).click();
    const form = page.locator('[data-work-page="job-send"]');
    await expect(form).toBeVisible();
    // Nothing is weighed yet, so the live net waits as a quiet dash.
    await expect(form.getByText("Net sent -", { exact: true })).toBeVisible();
    await choose(page, "Worker", "Surat Dye Works");
    await choose(page, "Yarn source", /KS-1048/);
    await form.getByLabel("Gross weight", { exact: true }).fill("100");
    await expect(
      form.getByText(`Net sent ${fmtKg(100)} kg`, { exact: true }),
    ).toBeVisible();
    await form.getByRole("button", { name: "Packaging tare and bags" }).click();
    await form.getByLabel("Enter tare manually").check();
    await form.getByLabel("Tare weight", { exact: true }).fill("0");
    await fits(page);
    await form
      .getByRole("button", { name: "Review send-out", exact: true })
      .click();
    const review = page.locator('[data-work-page="job-send"]');
    await expect(
      review.getByText(`${fmtKg(100)} kg`, { exact: true }),
    ).toBeVisible();
    const issueButton = review.getByRole("button", {
      name: "Issue challan and send",
    });
    await issueButton.focus();
    await page.keyboard.press("ControlOrMeta+Enter");
    const details = page.locator('[data-work-page="job-send-details"]');
    await expect(details).toBeVisible();
    await expect(
      details.getByText("Pending at worker", { exact: true }).locator(".."),
    ).toContainText("100 kg");
    await expect(
      details.getByText("Weight sent", { exact: true }).locator(".."),
    ).toContainText("100 kg");
    const sectionTitles = await details
      .locator(".job-detail-title")
      .allTextContents();
    expect(sectionTitles).toContain("Arrivals");
    expect(sectionTitles).toContain("Challan");
    expect(sectionTitles).toContain("Quality balance");
    expect(sectionTitles.indexOf("Arrivals")).toBeLessThan(
      sectionTitles.indexOf("Challan"),
    );
    expect(sectionTitles.indexOf("Challan")).toBeLessThan(
      sectionTitles.indexOf("Quality balance"),
    );
    await expect(
      details.getByRole("button", { name: "Receive yarn", exact: true }),
    ).toBeEnabled();
    // WhatsApp sharing is Desktop only; the web build offers printing alone.
    await expect(
      details.getByRole("button", { name: "Print challan", exact: true }),
    ).toBeVisible();
    await expect(
      details.getByRole("button", { name: "Share on WhatsApp" }),
    ).toHaveCount(0);
    await details
      .getByRole("button", { name: "More send actions", exact: true })
      .click();
    const isPhone = (page.viewportSize()?.width ?? 1440) < 768;
    await (
      isPhone
        ? page
            .getByRole("dialog", { name: "More send actions" })
            .getByRole("button", { name: "Change history", exact: true })
        : page.getByRole("menuitem", { name: "Change history", exact: true })
    ).click();
    const history = page.locator('[data-work-page="job-send-history"]');
    await expect(history).toBeVisible();
    await expect(
      history.getByRole("heading", { name: "Change history", exact: true }),
    ).toBeVisible();
    await expect(history.getByText("Version 1", { exact: true })).toBeVisible();
    await expect(history.getByText("Created", { exact: true })).toBeVisible();
    await fits(page);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(details).toBeVisible();
    await page.goto("/raw-material");
    if ((page.viewportSize()?.width ?? 1440) < 768) {
      await page
        .getByRole("button", { name: "More actions for Lot KS-1048" })
        .click();
    }
    await page.getByRole("button", { name: "Stock for KS-1048" }).click();
    const stock = page.locator('[data-work-page="receipt-stock"]');
    for (const [label, amount] of [
      ["On receipt", 1248.5],
      ["Left here", 1148.5],
    ] as const) {
      await expect(
        stock.getByText(label, { exact: true }).locator("..").locator("dd"),
      ).toHaveText(
        new RegExp(`^${fmtKg(amount).replaceAll(".", "\\.")}\\s*kg$`),
      );
    }
  });
}

test("soft send validates availability, plans cone groups and preserves a failed draft", async ({
  page,
}) => {
  await page.goto("/send-to-job-worker");
  await page.getByRole("button", { name: "Send yarn", exact: true }).click();
  await choose(page, "Worker", "Surat Dye Works");
  await choose(page, "Yarn source", /KS-1048/);
  await choose(page, "Yarn being sent", "Soft yarn (cones)");
  const form = page.locator('[data-work-page="job-send"]');
  await expect(
    form.getByRole("button", { name: "Soft-cone count" }),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(
    form.getByRole("button", { name: "Packaging tare and bags" }),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(
    form.getByRole("button", { name: "Planned color groups" }),
  ).toHaveAttribute("aria-expanded", "true");
  await form.getByLabel("Soft cones", { exact: true }).fill("100");
  await choose(page, "Tube tare", "Paper tube · 25 g");
  await choose(page, "Planned color", "Maroon-8016");
  await form.getByLabel("Gross weight", { exact: true }).fill("99999");
  await form
    .getByRole("button", { name: "Review send-out", exact: true })
    .click();
  await expect(form.getByText(/Only .* kg is available/)).toBeVisible();
  await form.getByLabel("Gross weight", { exact: true }).fill("102.5");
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
  const review = page.locator('[data-work-page="job-send"]');
  await review.getByRole("button", { name: "Issue challan and send" }).click();
  await expect(review.getByRole("alert")).toContainText("Something went wrong");
  await expect(
    page.getByRole("button", { name: "Back", exact: true }),
  ).toBeDisabled();
  await review.getByRole("button", { name: "Retry original save" }).click();
  const details = page.locator('[data-work-page="job-send-details"]');
  await details.getByRole("button", { name: "Planned color groups" }).click();
  await expect(
    details.getByText("Group 2 · Maroon-8016", { exact: true }),
  ).toBeVisible();
  await expect(
    details.getByRole("button", { name: "Receive yarn", exact: true }),
  ).toBeEnabled();
  await fits(page);
});

test("register recovers from loading failure and no-match filters, and prints two A5 copies", async ({
  page,
  browserName,
  isMobile,
}, testInfo) => {
  const failPattern = /\/api\/job-work\/sends\?company=/;
  await page.route(failPattern, (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "internal_server_error" }),
    }),
  );
  await page.goto("/send-to-job-worker");
  await expect(page.getByRole("alert")).toContainText("Something went wrong");
  await page.unroute(failPattern);
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(
    page.getByText("JW1-1").filter({ visible: true }).first(),
  ).toBeVisible();
  // Only the wide register has a field that can reach a no-match state.
  if (!isMobile) {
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
    await expect(
      page.getByText("JW1-1").filter({ visible: true }).first(),
    ).toBeVisible();
  }
  await fits(page);
  const api = createDemoApi();
  const payload = (await (
    await api.request("http://demo/api/job-work/sends?company=demo-company")
  ).json()) as { sends: JobWorkData["sends"] };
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
  await page.addInitScript(() => {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        document.documentElement.style.fontSize = "200%";
      },
      { once: true },
    );
  });
  if (testInfo.project.name === "wide")
    await page.setViewportSize({ width: 900, height: 1000 });
  await page.goto("/send-to-job-worker");
  for (const skin of ["tokyo", "solar-blue", "matcha", "nord", "graphite"]) {
    for (const mode of ["light", "dark"] as const) {
      await page.evaluate(
        ({ skin, mode }) => {
          // Apply preferences through the same listener that syncs other tabs.
          for (const [key, newValue] of [
            ["kataria-skin.v1", skin],
            ["kataria-theme", mode],
          ]) {
            localStorage.setItem(key, newValue);
            window.dispatchEvent(
              new StorageEvent("storage", { key, newValue }),
            );
          }
        },
        { skin, mode },
      );
      await expect(page.locator("html")).toHaveCSS("font-size", "32px");
      await expect(page.locator("html")).toHaveAttribute("data-skin", skin);
      await expect(page.locator("html")).toHaveCSS("color-scheme", mode);
      await expect(
        page.getByRole("button", { name: "Send yarn", exact: true }),
      ).toBeEnabled();
      await fits(page);
      await page
        .getByRole("button", { name: "Send yarn", exact: true })
        .click();
      const sendPage = page.locator('[data-work-page="job-send"]');
      await expect(sendPage).toBeVisible();
      await fits(page);
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await expect(sendPage).toBeHidden();
    }
  }
});

test("the sent register keeps its actions reachable and its summary note whole at 1024", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/job-work");
  const scroller = page.locator(".register-table-scroll").first();
  await expect(scroller).toHaveAttribute("data-overflow", "scroll");
  const measured = await scroller.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const cell = element.querySelector("tbody td[data-actions]");
    if (!cell) throw new Error("The register needs a row action cell.");
    const rect = cell.getBoundingClientRect();
    // The row carries both groups, so only the painted one is measured.
    const buttons = [
      ...cell.querySelectorAll(".register-row-actions > .ui-button"),
    ].filter((button) => button.getBoundingClientRect().width > 0);
    return {
      gap: box.right - rect.right,
      width: rect.width,
      buttons: buttons.length,
      lines: new Set(
        buttons.map((button) => Math.round(button.getBoundingClientRect().top)),
      ).size,
      pageOverflow:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    };
  });
  // The action column pins to the scroller's trailing edge, so the row's own
  // action stays clickable without scrolling the table sideways. Under the
  // content column's 70rem cap the row paints its first action and one More
  // menu, and the column asks for exactly that pair's width.
  expect(
    measured.gap,
    "the actions end at the scroller's edge",
  ).toBeLessThanOrEqual(1);
  expect(
    measured.width,
    "the compact pair takes its own width instead of a 15rem floor",
  ).toBeLessThan(240);
  expect(
    measured.buttons,
    "the painted group holds one action and its More menu",
  ).toBeLessThanOrEqual(2);
  expect(measured.lines, "the action group stays on one line").toBe(1);
  expect(
    measured.pageOverflow,
    "the page never scrolls sideways",
  ).toBeLessThanOrEqual(1);

  // The note that explains the pending figure does not fit beside it at this
  // width, so the strip states it on one row under the figures, whole.
  const strip = page.locator(".register-summary").first();
  await expect(strip).toHaveAttribute("data-notes", "row");
  const notes = strip.locator(".metric-strip-notes");
  await expect(notes).toContainText("From returns and settlements");
  expect(
    await notes.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
    "the note is never cut with an ellipsis",
  ).toBe(true);
});
