import { expect, test } from "./fixtures/app";
import { SHARED_LINK_CODE_PATTERN } from "@kataria-syntex/shared";
import type { Page } from "@playwright/test";

/** The sample send the demo register already lists. */
const SEND_NUMBER = "JW1-1";

async function openDetails(page: Page) {
  await page.goto("/send-to-job-worker");
  const more = page
    .getByRole("button", {
      name: new RegExp(`^More actions for ${SEND_NUMBER}\\b`),
    })
    .filter({ visible: true });
  const inlineDetails = page
    .getByRole("button", { name: `Details ${SEND_NUMBER}`, exact: true })
    .filter({ visible: true });
  await expect(more.or(inlineDetails).first()).toBeVisible();
  if ((await inlineDetails.count()) === 0) {
    await more.first().click();
  }
  await page
    .getByRole("button", { name: `Details ${SEND_NUMBER}`, exact: true })
    .filter({ visible: true })
    .first()
    .click();
  const details = page.locator('[data-work-page="job-send-details"]');
  await expect(details).toBeVisible();
  return details;
}

function notice(page: Page, text: string) {
  return page.locator(".toast-slot").filter({ hasText: text }).first();
}

/** Runs the click and hands back the link answer the app received. */
async function createLink(page: Page, click: () => Promise<void>) {
  const waiting = page.waitForResponse(
    (response) =>
      response.url().includes("/share-link") &&
      response.request().method() === "POST",
  );
  await click();
  const answer = (await (await waiting).json()) as { url: string };
  return answer.url;
}

test("copies the challan link and turns it off with a warning first", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const details = await openDetails(page);
  const copy = details.getByRole("button", {
    name: "Copy link",
    exact: true,
  });
  const url = await createLink(page, () => copy.click());
  await expect(notice(page, "Link copied")).toBeVisible();
  await expect(copy).toBeEnabled();
  expect(SHARED_LINK_CODE_PATTERN.test(url.split("#")[1] ?? "")).toBe(true);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);

  const turnOff = details.getByRole("button", {
    name: "Turn off link",
    exact: true,
  });
  await turnOff.click();
  const dialog = page.getByRole("alertdialog");
  await expect(
    dialog.getByText("Turn off this challan link?", { exact: true }),
  ).toBeVisible();
  await expect(dialog).toContainText("every printed QR code");
  await expect(dialog).toContainText("stop working at once");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await turnOff.click();
  const revoking = page.waitForResponse(
    (response) =>
      response.url().includes("/share-link") &&
      response.request().method() === "DELETE",
  );
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Turn off link", exact: true })
    .click();
  expect((await revoking).ok()).toBe(true);
  await expect(notice(page, "Link turned off")).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  // Turning the link off replaces the code: the next use makes a new link.
  const next = await createLink(page, () => copy.click());
  expect(next).not.toBe(url);
  expect(SHARED_LINK_CODE_PATTERN.test(next.split("#")[1] ?? "")).toBe(true);
});

test("staff without job-work permission get neither link action", async ({
  page,
  demoApi,
}) => {
  const { user } = (await (await demoApi.request("/api/auth/me")).json()) as {
    user: Record<string, unknown>;
  };
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        user: {
          ...user,
          role: "staff",
          workRole: {
            id: "33333333-3333-4333-8333-333333333333",
            name: "Stock viewer",
            permissions: ["stock.view"],
            allWorkPermissions: false,
            version: 1,
          },
        },
      },
    }),
  );
  const details = await openDetails(page);
  await expect(
    details.getByRole("button", { name: "Print challan", exact: true }),
  ).toBeVisible();
  await expect(
    details.getByRole("button", { name: "Copy link", exact: true }),
  ).toHaveCount(0);
  await expect(
    details.getByRole("button", { name: "Turn off link", exact: true }),
  ).toHaveCount(0);
});

test("the challan QR draws the challan's link as a printable SVG", async ({
  page,
}) => {
  await page.goto("/send-to-job-worker");
  await expect(
    page.getByText(SEND_NUMBER).filter({ visible: true }).first(),
  ).toBeVisible();
  const svg = await page.evaluate(async (number) => {
    // The dev server serves the module, so this is the printer's own path.
    const url = "/src/main/lib/challan-qr.ts";
    const { jobChallanQrSvg } = (await import(url)) as {
      jobChallanQrSvg: (sendId: string) => Promise<string | null>;
    };
    const listed = await fetch("/api/job-work?company=demo-company");
    const { sends } = (await listed.json()) as {
      sends: { id: string; number: string }[];
    };
    const send = sends.find((row) => row.number === number);
    return send ? await jobChallanQrSvg(send.id) : null;
  }, SEND_NUMBER);
  if (!svg) throw new Error("The challan drew no QR code.");
  // One inline drawing, sized by the challan layout, never an XML document.
  expect(svg).toMatch(/^<svg /);
  expect(svg).toContain('viewBox="0 0 1000 1000"');
  expect(svg).not.toContain("<?xml");
  expect(svg).not.toContain('width="1000px"');
  expect(svg).toContain('fill="CanvasText"');
});
