import { expect, test } from "./fixtures/app";
import { jobSendRecordSchema } from "@kataria-syntex/shared";
import type { createDemoApi } from "../../scripts/demo/api";
import type { Page } from "@playwright/test";
import { dragCard } from "./fixtures/pointer-drag";

async function seed(api: ReturnType<typeof createDemoApi>) {
  const date = new Date().toISOString().slice(0, 10);
  const response = await api.request("/api/job-work/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: crypto.randomUUID(),
      companyId: "demo-company",
      workerId: "demo-worker",
      sourceBatchId: "demo-entry-1",
      date,
      material: "raw",
      grossKg: 100,
      manualLessKg: 0,
      cones: null,
      bags: 0,
      allMaterialMoved: false,
      tubeTareId: null,
      bagTareId: null,
      colorIds: [null],
      remarks: null,
    }),
  });
  expect(response.status).toBe(201);
  const send = jobSendRecordSchema.parse(
    ((await response.json()) as { send: unknown }).send,
  );
  const measurements = { grossKg: null, tareKg: null, netKg: 40 };
  const arrival = await api.request("/api/job-work/arrivals", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    },
    body: JSON.stringify({
      id: crypto.randomUUID(),
      companyId: send.companyId,
      workerId: send.workerId,
      date,
      challanNo: "PARTIAL",
      notes: null,
      measurements,
      outputs: [
        {
          id: crypto.randomUUID(),
          matchingStatus: "matched",
          measurements,
          recovered: false,
          qcStatus: "good",
          lotNo: null,
          denier: null,
          colorId: null,
          bags: null,
          cones: null,
          sourceLinks: [
            {
              sendId: send.id,
              netKg: null,
              cones: null,
              coneRelation: "unknown",
            },
          ],
        },
      ],
    }),
  });
  expect(arrival.status).toBe(201);
  return send;
}
async function choose(page: Page, field: string, option: RegExp | string) {
  await page.getByRole("combobox", { name: field, exact: true }).click();
  await page.getByRole("option", { name: option }).click();
}

async function switchView(
  page: Page,
  isMobile: boolean,
  view: "Board" | "List",
) {
  if (isMobile) {
    await page.getByRole("button", { name: /^Filter and sort/ }).click();
    await page.getByRole("button", { name: view, exact: true }).click();
    await page.getByRole("button", { name: "Done", exact: true }).click();
  } else {
    await page.getByRole("button", { name: view, exact: true }).click();
  }
}

async function openColumn(page: Page, isMobile: boolean, name: string) {
  const board = page.getByRole("region", {
    name: "Job-work send-outs",
    exact: true,
  });
  if (isMobile) {
    await page.getByRole("tab", { name: new RegExp(`^${name}\\b`) }).click();
    return board.getByRole("tabpanel", { name, exact: true });
  }
  return board.getByRole("region", { name, exact: true });
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: Board and List show the same partial send, and cancelling its review leaves it open`, async ({
    page,
    demoApi,
    isMobile,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: theme });
    const send = await seed(demoApi);
    await page.goto("/send-to-job-worker");
    await page
      .getByRole("searchbox", { name: "Search job work" })
      .fill(send.number);
    await expect(page.getByText(send.number).first()).toBeVisible();
    await switchView(page, isMobile, "Board");
    await expect(page).toHaveURL(/view=board/);
    const openCol = await openColumn(page, isMobile, "Open");
    const card = openCol.locator(`[data-record-id="${send.id}"]`);
    await expect(card).toContainText("60 kg pending");
    await card.getByRole("button", { name: /^More actions for / }).click();
    await page
      .getByRole("button", { name: `Review ${send.number}`, exact: true })
      .click();
    const details = page.locator('[data-work-page="job-send-details"]');
    await expect(
      details.getByRole("button", { name: "Mark fully returned", exact: true }),
    ).toBeVisible();
    await details.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(
      (await openColumn(page, isMobile, "Open")).locator(
        `[data-record-id="${send.id}"]`,
      ),
    ).toBeVisible();
    if (testInfo.project.name === "wide") {
      await dragCard(
        page,
        card.locator(".register-board-card"),
        page
          .getByRole("region", { name: "Closed", exact: true })
          .getByRole("heading"),
      );
      await expect(
        details.getByRole("button", {
          name: "Mark fully returned",
          exact: true,
        }),
      ).toBeVisible();
      await details
        .getByRole("button", { name: "Cancel", exact: true })
        .click();
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await expect(
        page
          .getByRole("region", { name: "Open", exact: true })
          .locator(`[data-record-id="${send.id}"]`),
      ).toBeVisible();
    }
    await switchView(page, isMobile, "List");
    await expect(
      page.getByRole("searchbox", { name: "Search job work" }),
    ).toHaveValue(send.number);
    await expect(page.getByText(send.number).first()).toBeVisible();
  });
}

test("settlement-only staff cannot move or receive a send", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const send = await seed(demoApi);
  const auth = (await (await demoApi.request("/api/auth/me")).json()) as {
    user: Record<string, unknown>;
  };
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        user: {
          ...auth.user,
          role: "staff",
          workRole: {
            id: "11111111-1111-4111-8111-111111111111",
            name: "Settlement",
            permissions: ["job_work.settle"],
            allWorkPermissions: false,
            version: 1,
          },
        },
      },
    }),
  );
  await page.goto("/send-to-job-worker?view=board");
  const openSends = await openColumn(page, isMobile, "Open");
  // A cold demo server may still be loading the board after navigation.
  await expect(openSends).toBeVisible({ timeout: 10_000 });
  const card = openSends.locator(`[data-record-id="${send.id}"]`);
  await expect(card).toBeVisible();
  await expect(
    card.getByRole("button", { name: /Move|Receive|Review/ }),
  ).toHaveCount(0);
  await expect(card.locator("[data-pointer-draggable]")).toHaveCount(0);
  await expect(
    card.getByRole("button", { name: `Details ${send.number}` }),
  ).toBeVisible();
});

test("a missing balance stays unknown in both views and offers no move", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const send = await seed(demoApi);
  await page.route("**/api/job-work/balances?**", (route) =>
    route.fulfill({ json: { balances: {} } }),
  );
  await page.goto("/send-to-job-worker");
  await page
    .getByRole("searchbox", { name: "Search job work" })
    .fill(send.number);
  await expect(
    page.getByText("Balance unknown", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: new RegExp(`^(Move|Receive|Review) ${send.number}`),
    }),
  ).toHaveCount(0);
  await switchView(page, isMobile, "Board");
  const unknownCol = await openColumn(page, isMobile, "Balance unknown");
  const card = unknownCol.locator(`[data-record-id="${send.id}"]`);
  await expect(card).toContainText("Balance unknown");
  await expect(card).toContainText("Pending kg unknown");
  await expect(
    card.getByRole("button", { name: /Move|Receive|Review/ }),
  ).toHaveCount(0);
  await expect(card.locator("[data-pointer-draggable]")).toHaveCount(0);
});

test("an uncertain send stays guarded through resize and retries the exact original body", async ({
  page,
}) => {
  await page.goto("/send-to-job-worker");
  await page.getByRole("button", { name: "Send yarn", exact: true }).click();
  const form = page.locator('[data-work-page="job-send"]');
  await choose(page, "Job worker", "Surat Dye Works");
  await choose(page, "Source yarn", /KS-1048/);
  await form.getByLabel("Gross (kg)", { exact: true }).fill("40");
  await form.getByLabel("Enter less manually").check();
  await form.getByLabel("Less (kg)", { exact: true }).fill("0");
  await form.getByRole("button", { name: "Review send-out" }).click();
  let body: string | null = null;
  let posts = 0;
  await page.route("**/api/job-work/send", async (route) => {
    posts++;
    if (posts === 1) {
      body = route.request().postData();
      await route.abort("failed");
      return;
    }
    expect(route.request().postData()).toBe(body);
    await route.fallback();
  });
  await form.getByRole("button", { name: "Issue challan and send" }).click();
  await expect(
    form.getByRole("button", { name: "Retry original save" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Back", exact: true }),
  ).toBeDisabled();
  await page.setViewportSize({ width: 375, height: 780 });
  await expect(
    page.getByRole("button", { name: "Back", exact: true }),
  ).toBeDisabled();
  await page.goBack();
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: "Check save status" }).click();
  await expect(
    form.getByRole("button", { name: "Retry original save" }),
  ).toBeVisible();
  expect(posts).toBe(1);
  await form.getByRole("button", { name: "Retry original save" }).click();
  await expect(
    page.locator('[data-work-page="job-send-details"]'),
  ).toBeVisible();
  expect(posts).toBe(2);
});

test("a committed send keeps Back and Retry available when its details cannot load", async ({
  page,
}) => {
  await page.goto("/send-to-job-worker");
  await page.getByRole("button", { name: "Send yarn", exact: true }).click();
  const form = page.locator('[data-work-page="job-send"]');
  await choose(page, "Job worker", "Surat Dye Works");
  await choose(page, "Source yarn", /KS-1048/);
  await form.getByLabel("Gross (kg)", { exact: true }).fill("40");
  await form.getByLabel("Enter less manually").check();
  await form.getByLabel("Less (kg)", { exact: true }).fill("0");
  await form.getByRole("button", { name: "Review send-out" }).click();
  let posts = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().endsWith("/api/job-work/send")
    )
      posts += 1;
  });
  await page.route(
    "**/api/job-work?**",
    (route) =>
      route.fulfill({ status: 503, json: { error: "internal_server_error" } }),
    { times: 1 },
  );
  await form.getByRole("button", { name: "Issue challan and send" }).click();
  const details = page.locator('[data-work-page="job-send-details"]');
  await expect(details.getByRole("alert")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Back", exact: true }),
  ).toBeEnabled();
  await details.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(
    details.getByRole("heading", { name: /JW1-.*Surat Dye Works/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Send to job worker", exact: true }),
  ).toBeVisible();
  expect(posts).toBe(1);
});

test("a viewer cannot open a send form through a direct task URL", async ({
  page,
  demoApi,
}) => {
  const auth = (await (await demoApi.request("/api/auth/me")).json()) as {
    user: Record<string, unknown>;
  };
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        user: {
          ...auth.user,
          role: "staff",
          workRole: {
            id: "11111111-1111-4111-8111-111111111111",
            name: "Viewer",
            permissions: ["stock.view"],
            allWorkPermissions: false,
            version: 1,
          },
        },
      },
    }),
  );
  await page.goto("/send-to-job-worker?task=send");
  const task = page.locator('[data-work-page="job-send"]');
  await expect(task.getByRole("alert")).toContainText(
    "not available with your current access",
  );
  await expect(
    page.getByRole("button", { name: "Back", exact: true }),
  ).toBeEnabled();
  await expect(task.getByRole("combobox", { name: "Source yarn" })).toHaveCount(
    0,
  );
});
