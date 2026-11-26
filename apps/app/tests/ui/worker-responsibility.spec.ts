import { test, expect } from "./fixtures/app";
import {
  jobSendRecordSchema,
  workerResponsibilityPageSchema,
} from "@kataria-syntex/shared";
import type { createDemoApi } from "../../scripts/demo/api";
import type { Page } from "@playwright/test";

type Demo = ReturnType<typeof createDemoApi>;
async function seed(api: Demo) {
  const result = await api.request("/api/job-work/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: crypto.randomUUID(),
      companyId: "demo-company",
      workerId: "demo-worker",
      sourceBatchId: "demo-entry-1",
      date: new Date().toISOString().slice(0, 10),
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
  expect(result.status).toBe(201);
  const envelope = (await result.json()) as { send: unknown };
  const send = jobSendRecordSchema.parse(envelope.send);
  const portionId = crypto.randomUUID();
  const measurements = { grossKg: null, tareKg: null, netKg: 80 };
  const returned = await api.request("/api/job-work/arrivals", {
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
      date: send.date,
      challanNo: "RETURN-80",
      notes: null,
      measurements,
      outputs: [
        {
          id: portionId,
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
  expect(returned.status).toBe(201);
  return send;
}
async function open(page: Page, number: string) {
  await page.goto("/send-to-job-worker");
  if ((page.viewportSize()?.width ?? 1440) < 768) {
    await page
      .locator(".receipt-card")
      .filter({ hasText: number })
      .getByRole("button", { name: /^More actions for / })
      .click();
  }
  await page
    .getByRole("button", { name: "Details " + number, exact: true })
    .click();
  const details = page.locator('[data-work-page="job-send-details"]');
  const panel = details.getByRole("region", {
    name: "Close or report missing",
    exact: true,
  });
  await expect(
    panel.getByText("No missing yarn recorded for this send.", { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Nothing remains there", exact: true }),
  ).toHaveCount(0);
  return { details, panel };
}
async function declare(
  panel: ReturnType<Page["locator"]>,
  kg: string,
  cones = "",
) {
  await panel
    .getByRole("button", { name: "Record missing yarn", exact: true })
    .click();
  await panel.getByLabel("Missing net kg", { exact: true }).fill(kg);
  if (cones)
    await panel.getByLabel("Missing cones", { exact: true }).fill(cones);
  await panel
    .getByLabel("Reason / notes", { exact: true })
    .fill("Worker confirmed a short return.");
  await panel
    .getByRole("button", { name: "Record missing yarn", exact: true })
    .click();
  await expect(
    panel.getByRole("article", { name: "Missing case 1", exact: true }),
  ).toBeVisible();
}
async function fits(page: Page) {
  expect(
    await page
      .locator(
        ".work-page-body > :not(.work-page-actions), .work-page-actions, .job-batch, .job-field-grid, .job-facts",
      )
      .evaluateAll((nodes) =>
        nodes
          .filter(
            (node) =>
              node.getClientRects().length &&
              node.scrollWidth > node.clientWidth + 1,
          )
          .map((node) => node.className),
      ),
  ).toEqual([]);
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: missing yarn can be partially settled, closed and partially reopened without changing actual returns`, async ({
    page,
    demoApi,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    const send = await seed(demoApi);
    const { details, panel } = await open(page, send.number);
    await declare(panel, "20");
    await expect(
      details.getByRole("button", { name: "Mark fully returned", exact: true }),
    ).toHaveCount(0);
    await details
      .getByRole("button", { name: "Nothing remains there", exact: true })
      .click();
    await panel
      .getByRole("button", { name: "Nothing remains there", exact: true })
      .click();
    await expect(
      panel.locator('[data-slot="badge"]', {
        hasText: "Nothing remains there",
      }),
    ).toBeVisible();
    await panel
      .getByRole("button", { name: "Settle this case", exact: true })
      .click();
    await panel.getByLabel("Missing net kg", { exact: true }).fill("10");
    await fits(page);
    await page.screenshot({
      path: `../../tmp/worker-responsibility-${info.project.name}-${theme}.png`,
    });
    await panel
      .getByRole("button", { name: "Settle missing yarn", exact: true })
      .click();
    const currentCase = panel.getByRole("article", {
      name: "Missing case 1",
      exact: true,
    });
    await expect(
      currentCase.getByText("Still open", { exact: true }).locator(".."),
    ).toContainText("10 kg");
    await expect(
      currentCase.getByText("Still settled", { exact: true }).locator(".."),
    ).toContainText("10 kg");
    await panel
      .getByRole("button", { name: "Settle this case", exact: true })
      .click();
    await panel
      .getByLabel("Settle the whole remaining case", { exact: true })
      .check();
    await panel
      .getByRole("button", { name: "Settle missing yarn", exact: true })
      .click();
    await expect(
      details
        .getByRole("region", { name: "Send summary" })
        .getByText("Closed", { exact: true }),
    ).toBeVisible();
    await expect(
      details.getByText("Received net", { exact: true }).locator(".."),
    ).toContainText("80 kg");
    await expect(
      details.getByText("Return difference", { exact: true }).locator(".."),
    ).toContainText("-20 kg");
    await details
      .getByRole("button", { name: "Responsibility history", exact: true })
      .click();
    await expect(panel.locator(".disclosure-row")).toHaveCount(4);
    await panel
      .getByRole("button", { name: "Reopen part of this case", exact: true })
      .click();
    await panel.getByLabel("Missing net kg", { exact: true }).fill("5");
    await panel
      .getByRole("button", {
        name: "Reopen missing responsibility",
        exact: true,
      })
      .click();
    await expect(
      details
        .getByRole("region", { name: "Send summary" })
        .getByText("Open", { exact: true }),
    ).toBeVisible();
    await expect(currentCase.getByText("Open", { exact: true })).toBeVisible();
    await expect(
      currentCase.getByText("Still open", { exact: true }).locator(".."),
    ).toContainText("5 kg");
    await expect(
      currentCase.getByText("Still settled", { exact: true }).locator(".."),
    ).toContainText("15 kg");
    await expect(
      panel.locator('[data-slot="badge"]', {
        hasText: "Nothing remains there",
      }),
    ).toBeVisible();
    await fits(page);
  });
}

test("cone-only partial and whole settlements preserve unknown kg", async ({
  page,
  demoApi,
}) => {
  const send = await seed(demoApi);
  const { panel } = await open(page, send.number);
  await declare(panel, "", "10");
  await panel
    .getByRole("button", { name: "Settle this case", exact: true })
    .click();
  await panel.getByLabel("Missing cones", { exact: true }).fill("4");
  await panel
    .getByRole("button", { name: "Settle missing yarn", exact: true })
    .click();
  const currentCase = panel.getByRole("article", {
    name: "Missing case 1",
    exact: true,
  });
  await expect(
    currentCase.getByText("Still open", { exact: true }).locator(".."),
  ).toContainText("Unknown kg · 6 cones");
  await expect(
    currentCase.getByText("Still settled", { exact: true }).locator(".."),
  ).toContainText("Unknown kg · 4 cones");
  await panel
    .getByRole("button", { name: "Settle this case", exact: true })
    .click();
  await panel
    .getByLabel("Settle the whole remaining case", { exact: true })
    .check();
  await panel
    .getByRole("button", { name: "Settle missing yarn", exact: true })
    .click();
  await expect(
    currentCase.getByText("Still settled", { exact: true }).locator(".."),
  ).toContainText("Unknown kg · 10 cones");
});

test("a committed declaration with a lost reply retains its fields and cannot be dismissed or duplicated", async ({
  page,
  demoApi,
}) => {
  const send = await seed(demoApi);
  const { details, panel } = await open(page, send.number);
  await panel
    .getByRole("button", { name: "Record missing yarn", exact: true })
    .click();
  await panel.getByLabel("Missing net kg", { exact: true }).fill("20");
  const writes: { body: string | null; reference: string | undefined }[] = [];
  await page.route(
    "**/api/job-work/responsibility",
    async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const request = route.request();
      writes.push({
        body: request.postData(),
        reference: request.headers()["x-operation-id"],
      });
      const response = await demoApi.request(request.url(), {
        method: "POST",
        headers: request.headers(),
        body: request.postData() ?? undefined,
      });
      expect(response.status).toBe(200);
      await route.abort("failed");
    },
    { times: 1 },
  );
  await panel
    .getByRole("button", { name: "Record missing yarn", exact: true })
    .click();
  await expect(
    panel.getByRole("button", { name: "Check save status", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Back", exact: true }),
  ).toBeDisabled();
  await expect(panel.getByLabel("Missing net kg", { exact: true })).toHaveValue(
    "20",
  );
  await page.keyboard.press("Escape");
  await expect(details).toBeVisible();
  await panel
    .getByRole("button", { name: "Check save status", exact: true })
    .click();
  await expect(
    panel.getByRole("article", { name: "Missing case 1", exact: true }),
  ).toBeVisible();
  expect(writes).toHaveLength(1);
  const current = workerResponsibilityPageSchema.parse(
    await (
      await demoApi.request(
        `/api/job-work/responsibility?company=${send.companyId}&sendId=${send.id}`,
      )
    ).json(),
  );
  expect(current.cases).toHaveLength(1);
  expect(current.balance.revision).toBe(2);
});

test("a settle-only role sees settlement controls without send or physical-completion controls", async ({
  page,
  demoApi,
}) => {
  const send = await seed(demoApi);
  const declaration = {
    companyId: send.companyId,
    sendId: send.id,
    notes: null,
    expectedBalanceRevision: 1,
    kind: "declare",
    caseId: crypto.randomUUID(),
    date: send.date,
    quantity: { netKg: 20, cones: null },
    coneRelation: "unknown",
  };
  const result = await demoApi.request("/api/job-work/responsibility", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    },
    body: JSON.stringify(declaration),
  });
  expect(result.status).toBe(200);
  const envelope = (await (await demoApi.request("/api/auth/me")).json()) as {
    user: Record<string, unknown>;
  };
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        user: {
          ...envelope.user,
          role: "staff",
          workRole: {
            id: "11111111-1111-4111-8111-111111111111",
            name: "Responsibility manager",
            permissions: ["job_work.settle"],
            allWorkPermissions: false,
            version: 1,
          },
        },
      },
    }),
  );
  await page.goto("/send-to-job-worker");
  await page
    .getByRole("button", { name: "Details " + send.number, exact: true })
    .click();
  const panel = page.getByRole("region", {
    name: "Close or report missing",
    exact: true,
  });
  await expect(
    panel.getByRole("button", { name: "Settle this case", exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Nothing remains there", exact: true }),
  ).toHaveCount(0);
  await expect(
    panel.getByRole("button", { name: "Record missing yarn", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Send yarn", exact: true }),
  ).toHaveCount(0);
});
