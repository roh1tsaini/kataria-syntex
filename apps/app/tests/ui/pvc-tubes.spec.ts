import { expect, test } from "@playwright/test";
import { createDemoApi } from "../../scripts/demo/api";

let demoApi: ReturnType<typeof createDemoApi>;

test.beforeEach(async ({ page }) => {
  demoApi = createDemoApi();
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(request.headers())) {
      headers[key] = value;
    }
    const result = await demoApi.request(request.url(), {
      method: request.method(),
      headers,
      body: request.postData() ?? undefined,
    });
    await route.fulfill({
      status: result.status,
      contentType: "application/json",
      body: await result.text(),
    });
  });
});

test("PVC tubes register, new item, ledger movement and correction work across wide and phone", async ({
  page,
  isMobile,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/pvc-tubes");
  await expect(
    page.getByRole("heading", { name: "PVC tubes", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Details for Shreeji Yarns 57x170",
      exact: true,
    }),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "Open the ledger for Shreeji Yarns 57x170" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Shreeji Yarns · 57x170", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Tube item details" }).getByText("80.9 g"),
  ).toBeVisible();

  const directionSelect = page.getByRole("combobox", { name: "Movement" });
  await directionSelect.click();
  const outOption = page.getByRole("option", { name: "Outward" });
  if (isMobile) await outOption.tap();
  else await outOption.click();

  await page.getByLabel("Challan number").fill("JW-105");
  await page.getByLabel("Weight").fill("100");
  await expect(page.getByText("2% allowance takes off 2 kg.")).toBeVisible();

  await page.getByRole("button", { name: "Add movement" }).click();
  await expect(page.getByText("Challan JW-105")).toBeVisible();
  await expect(
    page.getByText("Net 98 kg · 2% allowance (−2 kg)"),
  ).toBeVisible();

  await page
    .getByRole("button", { name: /Correct the Outward of/ })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "Correct movement", level: 2 }),
  ).toBeVisible();
  await page.getByLabel("Weight").fill("150");
  await expect(page.getByText("2% allowance takes off 3 kg.")).toBeVisible();
  await page.getByRole("button", { name: "Save correction" }).click();
  await expect(
    page.getByText("Net 147 kg · 2% allowance (−3 kg)"),
  ).toBeVisible();

  await page.getByRole("button", { name: "Back" }).first().click();
  await expect(
    page.getByRole("heading", { name: "PVC tubes", level: 1 }),
  ).toBeVisible();
  await expect(
    page
      .locator(isMobile ? ".receipt-card" : ".data-table tbody")
      .getByText(isMobile ? /286\.928\s*kg balance/ : /^286\.928$/),
  ).toBeVisible();

  expect(errors).toEqual([]);
});

test("the PVC summary keeps both notes whole on one line under the figures", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Phone shows the same notes in its card footer");
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/pvc-tubes");
  const strip = page.locator(".register-summary").first();
  await expect(strip).toHaveAttribute("data-notes", "row");
  const notes = strip.locator(".metric-strip-notes");
  await expect(notes).toBeVisible();
  await expect(notes).toContainText("After loss allowance");
  await expect(notes).toContainText("Includes");
  const fits = await notes.evaluate(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  );
  expect(fits, "the notes line is never cut short").toBe(true);
  // The tiles drop their own note seat, so no second, clipped copy remains.
  await expect(strip.locator(".metric-detail").first()).toBeHidden();
});

test("a phone PVC card never splits the opening year across two lines", async ({
  page,
  isMobile,
}) => {
  test.skip(
    !isMobile,
    "Only the phone card prints the year range in its meta line",
  );
  await page.goto("/pvc-tubes");
  // The skeleton cards carry a `.receipt-details` line of their own, so the
  // measurement waits for the real rows.
  await expect(page.locator(".register-loading")).toHaveCount(0);
  const facts = page.locator(".receipt-card .receipt-details");
  await expect(facts.first()).toBeVisible();
  const lines = await facts.evaluateAll((nodes) =>
    nodes.map((node) => {
      // The year range and every reference code sit in a nowrap span of their
      // own, so each one measures as a single box however the line wraps.
      const ranges = [
        ...node.querySelectorAll<HTMLElement>(".whitespace-nowrap"),
      ].map((range) => ({
        text: range.textContent ?? "",
        boxes: range.getClientRects().length,
      }));
      return { text: node.textContent ?? "", ranges };
    }),
  );
  const withRange = lines.filter((line) =>
    line.ranges.some((range) => /^\d{4}-\d{2}$/.test(range.text)),
  );
  expect(withRange.length, "a card prints its opening year").toBeGreaterThan(0);
  for (const line of withRange) {
    for (const range of line.ranges) {
      if (!/^\d{4}-\d{2}$/.test(range.text)) continue;
      expect(range.boxes, `${line.text}: ${range.text} stays on one line`).toBe(
        1,
      );
    }
  }
});

/**
 * The facts line stops at two lines with a clean clip, never a clamp ellipsis:
 * a line clamp printed its own ellipsis right after the separator dot that
 * belongs to the last whole fact, so the line read "·…". A card whose facts fit
 * is not cut at all.
 */
test("a phone PVC card's facts line clips its cut instead of printing an ellipsis", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Only the phone card prints the facts line");
  await page.goto("/pvc-tubes");
  // The skeleton cards carry a `.receipt-details` line of their own, so the
  // measurement waits for the real rows.
  await expect(page.locator(".register-loading")).toHaveCount(0);
  const facts = page.locator(".receipt-card .receipt-details");
  await expect(facts.first()).toBeVisible();
  const lines = await facts.evaluateAll((nodes) =>
    nodes.map((node) => {
      const style = getComputedStyle(node);
      const lineHeight = Number.parseFloat(style.lineHeight);
      return {
        text: (node.textContent ?? "").trim(),
        lines: node.clientHeight / lineHeight,
        clipped: node.scrollHeight > node.clientHeight + 1,
        clamp: style.webkitLineClamp,
        maskImage: style.maskImage,
        factFade: Number.parseFloat(style.getPropertyValue("--fact-fade")) || 0,
      };
    }),
  );
  expect(lines.length).toBeGreaterThan(0);
  // The sample facts fill two lines on a card, so both states are measured.
  expect(lines.some((line) => line.clipped)).toBe(true);
  for (const line of lines) {
    expect(line.lines, `${line.text}: at most two lines`).toBeLessThanOrEqual(
      2.05,
    );
    expect(
      line.clamp,
      `${line.text}: no line clamp, so the browser prints no ellipsis`,
    ).toBe("none");
    expect(
      line.maskImage,
      `${line.text}: the cut is a clean clip, never a feather mask`,
    ).toBe("none");
    expect(line.factFade, `${line.text}: no fact fade is left`).toBe(0);
  }
});
