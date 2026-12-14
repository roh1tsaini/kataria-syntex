import { expect, registerRows, searchAndSettle, test } from "./fixtures/app";
import { jobSendRecordSchema } from "@kataria-syntex/shared";
import type { createDemoApi } from "../../scripts/demo/api";
import type { Page } from "@playwright/test";
import { dragCard } from "./fixtures/pointer-drag";
import { openColumn as openBoardColumn, switchView } from "./fixtures/kanban";

/** Binds this board's name so call sites read the column by heading. */
const openColumn = (page: Page, isMobile: boolean, name: string) =>
  openBoardColumn(page, isMobile, "Job-work sends", name);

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

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: Board and List show the same partial send, and cancelling its review leaves it open`, async ({
    page,
    demoApi,
    isMobile,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: theme });
    const send = await seed(demoApi);
    await page.goto("/send-to-job-worker");
    const search = page.getByRole("searchbox", { name: "Search job work" });
    await searchAndSettle(page, search, registerRows(page), send.number);
    await switchView(page, "Board");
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
    await switchView(page, "List");
    // The retained field is a wide reading: phone never filled one, and the
    // new send sits at the top of its own register instead.
    if (!isMobile) await expect(search).toHaveValue(send.number);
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
  // The worker name in the card title stays the one way into the send.
  await expect(
    card.getByRole("button", {
      name: `Details for ${send.number} · ${send.workerName}`,
      exact: true,
    }),
  ).toBeVisible();
});

test("a missing balance stays unknown in both views and offers no move", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const send = await seed(demoApi);
  // Balances travel with the sends page now, so a missing entry there is
  // what leaves this send's balance unknown. The page's API calls are
  // fulfilled from the demo fixture's own instance, so read through it
  // rather than fetching the page server (a different, unseeded state).
  await page.route("**/api/job-work/sends?**", async (route) => {
    const request = route.request();
    const response = await demoApi.request(request.url(), {
      method: request.method(),
      headers: { "Content-Type": "application/json" },
    });
    const body = (await response.json()) as Record<string, unknown>;
    await route.fulfill({
      status: response.status,
      contentType: "application/json",
      body: JSON.stringify(
        Array.isArray(body.sends) ? { ...body, balances: {} } : body,
      ),
    });
  });
  await page.goto("/send-to-job-worker");
  if (isMobile) {
    // Phone has no register field any more, so the row keeps its own text
    // rather than a narrowed list of one.
    await expect(
      registerRows(page).filter({ hasText: send.number }),
    ).toContainText("Balance unknown");
  } else {
    const search = page.getByRole("searchbox", { name: "Search job work" });
    await search.fill(send.number);
    await expect(page.locator(".register-result-count")).toContainText("1");
    await expect(
      page.getByText("Balance unknown", { exact: true }),
    ).toBeVisible();
  }
  await expect(
    page.getByRole("button", {
      name: new RegExp(`^(Move|Receive|Review) ${send.number}`),
    }),
  ).toHaveCount(0);
  await switchView(page, "Board");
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
  await choose(page, "Worker", "Surat Dye Works");
  await choose(page, "Yarn source", /KS-1048/);
  await form.getByLabel("Gross weight", { exact: true }).fill("40");
  await form.getByRole("button", { name: "Packaging tare and bags" }).click();
  await form.getByLabel("Enter tare manually").check();
  await form.getByLabel("Tare weight", { exact: true }).fill("0");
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

test("a committed send keeps Back and Try again available when its details cannot load", async ({
  page,
}) => {
  await page.goto("/send-to-job-worker");
  await page.getByRole("button", { name: "Send yarn", exact: true }).click();
  const form = page.locator('[data-work-page="job-send"]');
  await choose(page, "Worker", "Surat Dye Works");
  await choose(page, "Yarn source", /KS-1048/);
  await form.getByLabel("Gross weight", { exact: true }).fill("40");
  await form.getByRole("button", { name: "Packaging tare and bags" }).click();
  await form.getByLabel("Enter tare manually").check();
  await form.getByLabel("Tare weight", { exact: true }).fill("0");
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
    "**/api/job-work/sends/*?**",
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
    page.getByRole("heading", { name: "Job work", exact: true }),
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
  await expect(task.getByRole("combobox", { name: "Yarn source" })).toHaveCount(
    0,
  );
});

test("job sends bounds cache to five pages, skips send-form dependencies on initial load, and restores earlier rows on upward scroll", async ({
  page,
  demoApi,
}) => {
  const baseline = (await (
    await demoApi.request("/api/job-work/sends?company=demo-company")
  ).json()) as { sends: import("@kataria-syntex/shared").JobSend[] };
  const template = baseline.sends[0];
  expect(template).toBeDefined();
  const allSends = Array.from({ length: 264 }, (_, index) => ({
    ...template!,
    id: `send-virtual-${String(index + 1).padStart(3, "0")}`,
    number: `JW1-${9000 - index}`,
    date: `2026-10-${String((index % 28) + 1).padStart(2, "0")}`,
    createdAt: `2026-10-28T10:00:${String(index % 60).padStart(2, "0")}.000Z`,
    lotNo: `KS-${2000 + index}`,
  }));

  let stockFetches = 0;
  let masterFetches = 0;
  page.on("request", (req) => {
    if (req.url().includes("/api/job-work/stock")) stockFetches += 1;
    if (req.url().includes("/api/masters")) masterFetches += 1;
  });

  await page.route("**/api/job-work/sends?*", async (route) => {
    const url = new URL(route.request().url());
    const cursorRaw = url.searchParams.get("cursor");
    const cursor = cursorRaw
      ? (JSON.parse(cursorRaw) as { id: string; edge?: "prev" })
      : null;
    const reverse = cursor?.edge === "prev";
    const foundIndex = cursor
      ? allSends.findIndex((row) => row.id === cursor.id)
      : -1;
    const end = reverse
      ? Math.max(0, foundIndex)
      : Math.min(
          allSends.length,
          (foundIndex === -1 ? 0 : foundIndex + 1) + 50,
        );
    const start = reverse
      ? Math.max(0, end - 50)
      : foundIndex === -1
        ? 0
        : foundIndex + 1;
    const sends = allSends.slice(start, end);
    const first = sends[0];
    const last = sends.at(-1);
    const scope = "s".repeat(43);
    await route.fulfill({
      json: {
        sends,
        balances: {},
        summary: {
          total: allSends.length,
          count: allSends.length,
          openCount: allSends.length,
          closedCount: 0,
          knownPendingKg: allSends.length * 10,
          unweighedPending: 0,
          openWorkers: 1,
          hasAvailableStock: true,
        },
        workers: cursor
          ? undefined
          : [{ id: template!.workerId, name: template!.workerName }],
        nextCursor:
          last && end < allSends.length
            ? { scope, id: last.id, date: last.date, createdAt: last.createdAt }
            : null,
        prevCursor:
          first && start > 0
            ? {
                scope,
                id: first.id,
                date: first.date,
                createdAt: first.createdAt,
                edge: "prev",
              }
            : null,
      },
    });
  });

  await page.goto("/send-to-job-worker");
  const end = page.locator(".register-server-end");
  await expect(end).toHaveAttribute("data-shown", "50");
  await expect(end).toHaveAttribute("data-total", "264");
  // The register states no total at its end: the heading pill owns the count.
  await expect(page.locator(".register-reveal-end")).toHaveCount(0);
  await expect(end).toHaveText("");
  await expect(page.getByText(/Showing (?:all )?\d+/)).toHaveCount(0);
  expect(stockFetches).toBe(0);
  expect(masterFetches).toBe(0);

  const scrollRegion = page.locator(".shell-scroll:visible").first();
  for (const shown of ["100", "150", "200", "250", "214"]) {
    // Return to the bottom until the next page loads: once the virtualized
    // rows measure in, one jump can land short of the reached bottom
    // (narrowest phones). Headless Chromium also recalculates the reveal
    // observer only after a layout change, so each return toggles a
    // padding nudge on the register content to force that recalculation.
    await expect
      .poll(
        async () => {
          await scrollRegion.evaluate((node) => {
            const parent = node.querySelector(".register-server-end")
              ?.parentElement as HTMLElement | null;
            if (parent)
              parent.style.paddingBottom =
                parent.style.paddingBottom === "20px" ? "" : "20px";
            node.scrollTop = node.scrollHeight;
          });
          return end.getAttribute("data-shown");
        },
        { timeout: 30_000 },
      )
      .toBe(shown);
    await expect(end).toHaveAttribute("data-total", "264");
  }
  await scrollRegion.evaluate((node) => {
    const parent = node.querySelector(".register-server-end")
      ?.parentElement as HTMLElement | null;
    if (parent) parent.style.paddingBottom = "";
  });

  const prevResponse = page.waitForResponse(
    (res) =>
      res.url().includes("/api/job-work/sends") &&
      res.url().includes("edge") &&
      res.status() === 200,
  );
  await scrollRegion.evaluate((node) => {
    node.scrollTop = 0;
  });
  await prevResponse;
  await expect(end).toHaveAttribute("data-shown", "250");
});

/**
 * The furthest any painted part of a board card's foot row reaches past that
 * card's inner edge. Zero or less means the foot sits inside the card.
 */
async function boardFootOverhang(page: Page): Promise<number> {
  return page.evaluate(() => {
    let worst = 0;
    for (const card of document.querySelectorAll(".register-board-card")) {
      const box = card.getBoundingClientRect();
      // A phone shows one column, so the other columns' cards have no box.
      if (box.width === 0) continue;
      const style = getComputedStyle(card);
      const innerRight =
        box.right -
        parseFloat(style.borderRightWidth) -
        parseFloat(style.paddingRight);
      const parts = card.querySelectorAll(
        ".register-board-foot, .register-board-foot > *, .register-board-foot .ui-button",
      );
      for (const part of parts)
        worst = Math.max(
          worst,
          part.getBoundingClientRect().right - innerRight,
        );
    }
    return worst;
  });
}

test("the send board keeps every card foot inside its card", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Wide board columns.");
  await page.goto("/send-to-job-worker");
  await switchView(page, "Board");
  await expect(page.locator(".register-board-card").first()).toBeVisible();
  await expect.poll(() => boardFootOverhang(page)).toBeLessThanOrEqual(0.5);

  // A 1024px window leaves about 198px inside a card, the tightest wide column.
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect.poll(() => boardFootOverhang(page)).toBeLessThanOrEqual(0.5);
});
