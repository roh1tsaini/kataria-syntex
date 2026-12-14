import { test, expect } from "./fixtures/app";
import { rowFields, saveRowSheet } from "./fixtures/row-sheet";
import {
  jobSendRecordSchema,
  workerArrivalCreateSchema,
  workerArrivalEnvelopeSchema,
  workerArrivalSaveResultSchema,
  type WorkerArrivalInput,
} from "@kataria-syntex/shared";
import type { Page } from "@playwright/test";
import type { createDemoApi } from "../../scripts/demo/api";
import { dragCard } from "./fixtures/pointer-drag";
import { openColumn as openBoardColumn, switchView } from "./fixtures/kanban";
import { signInAsStaff } from "./fixtures/staff-route";

/** Binds this board's name so call sites read the column by heading. */
const openColumn = (page: Page, isMobile: boolean, name: string) =>
  openBoardColumn(page, isMobile, "Received yarn board", name);

type Demo = ReturnType<typeof createDemoApi>;
const emptyWeight = { grossKg: null, tareKg: null, netKg: null };

async function createSend(api: Demo) {
  const response = await api.request("/api/job-work/send", {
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
  expect(response.status).toBe(201);
  return jobSendRecordSchema.parse(
    ((await response.json()) as { send: unknown }).send,
  );
}

async function createArrival(
  api: Demo,
  sendId: string,
  name: string,
  states: ("matched" | "needs_matching")[],
  recovered = false,
) {
  const outputs: WorkerArrivalInput["outputs"] = states.map(
    (matchingStatus, index) => ({
      id: crypto.randomUUID(),
      matchingStatus,
      recovered: recovered && index === 0,
      measurements: emptyWeight,
      qcStatus: index === 0 ? "failed" : "good",
      lotNo: null,
      denier: null,
      colorId: null,
      bags: null,
      cones: null,
      sourceLinks:
        matchingStatus === "matched"
          ? [{ sendId, netKg: null, coneRelation: "unknown", cones: null }]
          : [],
    }),
  );
  const input = workerArrivalCreateSchema.parse({
    id: crypto.randomUUID(),
    companyId: "demo-company",
    workerId: "demo-worker",
    date: new Date().toISOString().slice(0, 10),
    challanNo: name,
    notes: null,
    measurements: emptyWeight,
    outputs,
  });
  const response = await api.request("/api/job-work/arrivals", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Operation-Id": crypto.randomUUID(),
      "X-Operation-Created-At": new Date().toISOString(),
    },
    body: JSON.stringify(input),
  });
  expect(response.status).toBe(201);
  return workerArrivalSaveResultSchema.parse(await response.json()).record;
}

function watchWrites(page: Page) {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() !== "GET" &&
      /\/api\/job-work\/arrivals(?:\/|$)/.test(new URL(request.url()).pathname)
    )
      writes.push(request.method());
  });
  return writes;
}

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

test("list and board show the same arrivals with matching, failed quality and recovery separate", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const send = await createSend(demoApi);
  const unmatched = await createArrival(
    demoApi,
    send.id,
    "BOARD-UNMATCHED",
    ["needs_matching"],
    true,
  );
  const partial = await createArrival(demoApi, send.id, "BOARD-PARTIAL", [
    "matched",
    "needs_matching",
  ]);
  const matched = await createArrival(demoApi, send.id, "BOARD-MATCHED", [
    "matched",
  ]);
  await page.goto("/receive-from-job-worker?extra=keep");
  for (const name of ["BOARD-UNMATCHED", "BOARD-PARTIAL", "BOARD-MATCHED"])
    await expect(
      page.getByText(new RegExp(name)).filter({ visible: true }).first(),
    ).toBeVisible();
  await switchView(page, "Board");
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("view") === "board" &&
      url.searchParams.get("extra") === "keep",
  );
  const needs = await openColumn(page, isMobile, "Needs matching");
  await expect(
    needs.locator(`[data-record-id="${unmatched.arrival.id}"]`),
  ).toContainText("BOARD-UNMATCHED");
  await expect(needs).toContainText("1 failed portion");
  await expect(needs).not.toContainText("awaiting allocation");
  await expect(needs).toContainText("Unknown");
  const partly = await openColumn(page, isMobile, "Partly matched");
  await expect(
    partly.locator(`[data-record-id="${partial.arrival.id}"]`),
  ).toContainText("BOARD-PARTIAL");
  const done = await openColumn(page, isMobile, "Matched");
  await expect(
    done.locator(`[data-record-id="${matched.arrival.id}"]`),
  ).toContainText("BOARD-MATCHED");
  await expect(done).toContainText("1 failed portion");
  // Every card's foot row stays inside its own card at this column width.
  expect(await boardFootOverhang(page)).toBeLessThanOrEqual(0.5);
  await switchView(page, "List");
  for (const name of ["BOARD-UNMATCHED", "BOARD-PARTIAL", "BOARD-MATCHED"])
    await expect(
      page.getByText(new RegExp(name)).filter({ visible: true }).first(),
    ).toBeVisible();
});

test("Match by keyboard opens the real arrival form and Back makes no write", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const send = await createSend(demoApi);
  const arrival = await createArrival(demoApi, send.id, "MOVE-CANCEL", [
    "needs_matching",
  ]);
  const writes = watchWrites(page);
  await page.goto("/receive-from-job-worker?view=board");
  const needs = await openColumn(page, isMobile, "Needs matching");
  const card = needs.locator(`[data-record-id="${arrival.arrival.id}"]`);
  const match = card.getByRole("button", { name: /^Match arrival / });
  await match.focus();
  await page.keyboard.press("Enter");
  const form = page.locator('[data-work-page="worker-arrival"]');
  await expect(form).toBeVisible();
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("task") === `edit:${arrival.arrival.id}` &&
      url.searchParams.get("view") === "board",
  );
  await expect(
    form.getByLabel("Worker challan no", { exact: true }),
  ).toHaveValue("MOVE-CANCEL");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(card).toBeVisible();
  await switchView(page, "List");
  await page
    .getByRole("button", {
      name: new RegExp(`^Match arrival .*${arrival.arrival.id}`),
    })
    .filter({ visible: true })
    .click();
  await expect(
    form.getByLabel("Worker challan no", { exact: true }),
  ).toHaveValue("MOVE-CANCEL");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  expect(writes).toEqual([]);
});

test("drag to Matched requests the same edit without changing the arrival", async ({
  page,
  demoApi,
  isMobile,
}) => {
  test.skip(isMobile, "Tests the wide board with both columns visible.");
  const send = await createSend(demoApi);
  const arrival = await createArrival(demoApi, send.id, "DRAG-CANCEL", [
    "needs_matching",
  ]);
  const writes = watchWrites(page);
  await page.goto("/receive-from-job-worker?view=board");
  const card = page.locator(`[data-record-id="${arrival.arrival.id}"]`);
  await dragCard(
    page,
    card.locator(".register-board-card"),
    page
      .getByRole("region", { name: "Matched", exact: true })
      .getByRole("heading"),
  );
  const form = page.locator('[data-work-page="worker-arrival"]');
  await expect(
    form.getByLabel("Worker challan no", { exact: true }),
  ).toHaveValue("DRAG-CANCEL");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(
    page
      .getByRole("region", { name: "Needs matching", exact: true })
      .locator(`[data-record-id="${arrival.arrival.id}"]`),
  ).toBeVisible();
  expect(writes).toEqual([]);
});

test("a partial matching save stays in the actual server group", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const send = await createSend(demoApi);
  const arrival = await createArrival(demoApi, send.id, "PARTIAL-SAVE", [
    "matched",
    "needs_matching",
    "needs_matching",
  ]);
  const writes = watchWrites(page);
  await page.goto("/receive-from-job-worker?view=board");
  const partly = await openColumn(page, isMobile, "Partly matched");
  await partly
    .locator(`[data-record-id="${arrival.arrival.id}"]`)
    .getByRole("button", { name: /^Match arrival / })
    .click();
  const form = page.locator('[data-work-page="worker-arrival"]');
  const portion = isMobile
    ? await rowFields(page, form, isMobile, "Edit portion 2")
    : form.getByRole("region", { name: "Arrival portion 2" });
  await portion
    .getByRole("combobox", { name: "Original send", exact: true })
    .click();
  await page.getByRole("option", { name: new RegExp(send.number) }).click();
  await portion.getByLabel("Some original sends are still unknown").uncheck();
  if (isMobile) await saveRowSheet(portion, "Save changes");
  await form.getByRole("button", { name: "Save changes", exact: true }).click();
  const detail = page.locator('[data-work-page="worker-arrival-details"]');
  await expect(detail).toBeVisible();
  await expect(
    detail.getByText("Partly matched", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(
    (await openColumn(page, isMobile, "Partly matched")).locator(
      `[data-record-id="${arrival.arrival.id}"]`,
    ),
  ).toBeVisible();
  expect(writes).toEqual(["PUT"]);
  const latest = workerArrivalEnvelopeSchema.parse(
    await (
      await demoApi.request(
        `/api/job-work/arrivals/${arrival.arrival.id}?company=demo-company`,
      )
    ).json(),
  );
  expect(latest.record.matchingStatus).toBe("partially_matched");
});

test("next cursor loads automatically, retries without losing rows, and deduplicates overlapping pages", async ({
  page,
  isMobile,
}) => {
  const rows = Array.from({ length: 51 }, (_, index) => ({
    id: crypto.randomUUID(),
    companyId: "demo-company",
    workerId: "demo-worker",
    date: index === 50 ? "2025-12-31" : "2026-01-01",
    challanNo: `CURSOR-${index}`,
    notes: null,
    netKg: null,
    revision: 1,
    matchingStatus: "needs_matching",
    portionCount: 1,
    pendingRecoveryPortionCount: 0,
    uncheckedPortionCount: 1,
    failedPortionCount: 0,
  }));
  let firstRequests = 0;
  let nextRequests = 0;
  await page.route("**/api/job-work/arrivals?**", async (route) => {
    const url = new URL(route.request().url());
    if (!url.searchParams.has("beforeId")) {
      firstRequests += 1;
      return route.fulfill({
        json: {
          arrivals: rows.slice(0, 50),
          nextCursor: { date: rows[49].date, id: rows[49].id },
        },
      });
    }
    nextRequests += 1;
    if (nextRequests === 1)
      return route.fulfill({
        status: 503,
        json: { error: "internal_server_error" },
      });
    return route.fulfill({
      json: { arrivals: [rows[49], rows[50]], nextCursor: null },
    });
  });
  await page.goto("/receive-from-job-worker");
  await expect(page.getByText("CURSOR-0").first()).toBeVisible();
  const initialRequests = firstRequests;
  if (!isMobile) {
    const table = page.getByRole("region", {
      name: "Received yarn",
      exact: true,
    });
    // The page scrolls the table rows.
    await table.evaluate((element) => {
      const scroller = element.closest<HTMLElement>(
        ".shell-tab-pane, .shell-scroll",
      );
      scroller?.scrollTo({ top: scroller.scrollHeight });
    });
    await expect(
      table.getByRole("button", { name: "Try again", exact: true }),
    ).toBeVisible();
  }
  await switchView(page, "Board");
  await expect(
    page.getByRole("region", { name: "Received yarn board" }),
  ).toBeVisible();
  const needs = await openColumn(page, isMobile, "Needs matching");
  await page.locator(".ui-register").evaluate((element) => {
    const scroller = element.closest<HTMLElement>(
      ".shell-tab-pane, .shell-scroll",
    );
    scroller?.scrollTo({ top: scroller.scrollHeight });
  });
  const retry = page.getByRole("button", {
    name: "Try again",
    exact: true,
  });
  await expect(retry).toBeVisible();
  await expect(needs.getByLabel("50 records")).toBeAttached();
  await retry.click();
  await expect(needs.getByLabel("51 records")).toBeAttached();
  await switchView(page, "List");
  const lastArrival = page.getByText("CURSOR-50").filter({ visible: true });
  await expect
    .poll(async () => {
      await page.locator(".ui-register").evaluate((element) => {
        const scroller = element.closest<HTMLElement>(
          ".shell-scroll, .shell-tab-pane",
        );
        scroller?.scrollTo({ top: scroller.scrollHeight });
      });
      return lastArrival.isVisible();
    })
    .toBe(true);
  expect(firstRequests).toBe(initialRequests);
  expect(nextRequests).toBe(2);
});

test("seed survives reload and Back/Forward; an invalid or stale seed has an inline error", async ({
  page,
  demoApi,
  isMobile,
}) => {
  test.setTimeout(60_000);
  const send = await createSend(demoApi);
  const writes = watchWrites(page);
  await page.goto("/send-to-job-worker");
  // Let the old address finish redirecting so Back has a settled entry.
  await expect(page).toHaveURL(/\/job-work$/);
  await page.goto(`/receive-from-job-worker?send=${send.id}&recovered=1`);
  const form = page.locator('[data-work-page="worker-arrival"]');
  const checkSeed = async () => {
    await expect(page).toHaveURL(
      (url) => url.searchParams.get("task") === `new:send:${send.id}:recovered`,
    );
    await expect(
      form.getByRole("combobox", { name: "Original send", exact: true }),
    ).toHaveValue(new RegExp(send.number));
    await expect(
      form.getByLabel("Portion 1 is recovered missing yarn"),
    ).toBeChecked();
    const sendDetails = form.getByRole("button", {
      name: "More sends and recovery",
    });
    if ((await sendDetails.getAttribute("aria-expanded")) !== "true")
      await sendDetails.click();
    const yarnDetails = form.getByRole("button", { name: "Yarn details" });
    if ((await yarnDetails.getAttribute("aria-expanded")) !== "true")
      await yarnDetails.click();
    for (const name of [
      "Portion 1 net kg",
      "Portion 1 cones",
      "Portion 1 bags",
    ])
      await expect(form.getByLabel(name, { exact: true })).toHaveValue("");
  };
  await checkSeed();
  await page.reload();
  await checkSeed();
  await page.goBack({ waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/job-work$/);
  await expect(
    page.getByRole("heading", { name: "Job work", exact: true }),
  ).toBeVisible();
  await page.goForward({ waitUntil: "domcontentloaded" });
  await checkSeed();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: "Receive yarn", exact: true }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("task") === "new");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  for (const id of ["invalid!", crypto.randomUUID()]) {
    await page.goto(`/receive-from-job-worker?send=${encodeURIComponent(id)}`);
    await expect(
      form.getByText(
        "That original send is unavailable. Go back and choose a send.",
      ),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
  }
  expect(writes).toEqual([]);
});

test("viewers can open details but cannot move, edit or create", async ({
  page,
  demoApi,
}) => {
  const send = await createSend(demoApi);
  const arrival = await createArrival(demoApi, send.id, "VIEW-ONLY", [
    "needs_matching",
  ]);
  const { user } = (await (await demoApi.request("/api/auth/me")).json()) as {
    user: Record<string, unknown>;
  };
  await signInAsStaff(page, user, {
    id: "33333333-3333-4333-8333-333333333333",
    name: "Stock viewer",
    permissions: ["stock.view"],
  });
  const writes = watchWrites(page);
  await page.goto("/receive-from-job-worker?view=board");
  const card = page.locator(`[data-record-id="${arrival.arrival.id}"]`);
  await expect(
    card.getByRole("button", { name: /^Move |^Match arrival / }),
  ).toHaveCount(0);
  await expect(card.locator("[data-pointer-draggable]")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Receive yarn", exact: true }),
  ).toHaveCount(0);
  await card
    .getByRole("button", { name: `View arrival ${arrival.arrival.id}` })
    .click();
  const detail = page.locator('[data-work-page="worker-arrival-details"]');
  await expect(detail).toBeVisible();
  await expect(
    detail.getByRole("button", { name: "Match or update arrival" }),
  ).toHaveCount(0);
  await page.goto(`/receive-from-job-worker?task=edit:${arrival.arrival.id}`);
  await expect(page.locator('[data-work-page="worker-arrival"]')).toHaveCount(
    0,
  );
  expect(writes).toEqual([]);
});

test("empty arrivals register keeps one create action and its mounted toolbar", async ({
  page,
}) => {
  await page.goto("/receive-from-job-worker?view=board");
  await expect(
    page.getByText("No yarn received yet", { exact: true }),
  ).toBeVisible();
  // The toolbar stays mounted for an empty register, so saving its first
  // arrival never grows a new row above the list. Its List or board switch is
  // mounted with it and follows the URL's view.
  const view = page.getByRole("group", { name: "List or board", exact: true });
  await expect(view).toHaveCount(1);
  await expect(
    view.getByRole("button", { name: "Board", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const receive = page.getByRole("button", {
    name: "Receive yarn",
    exact: true,
  });
  await expect(receive).toHaveCount(1);
  await receive.click();
  await expect(page.locator('[data-work-page="worker-arrival"]')).toBeVisible();
});

test("a forbidden original-send lookup keeps an error and Back in the task", async ({
  page,
}) => {
  await page.route("**/api/job-work/**", (route) =>
    route.fulfill({ status: 403, json: { error: "forbidden" } }),
  );
  const writes = watchWrites(page);
  await page.goto(
    `/receive-from-job-worker?task=${encodeURIComponent(`new:send:${crypto.randomUUID()}`)}`,
  );
  const task = page.locator('[data-work-page="worker-arrival"]');
  await expect(task).toBeVisible();
  await expect(
    task.getByText("We could not load this arrival form."),
  ).toBeVisible();
  await expect(task.getByRole("button", { name: "Save arrival" })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page).not.toHaveURL(/task=/);
  expect(writes).toEqual([]);
});

test("an uncertain matching save keeps the task guarded until the original save is confirmed", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const send = await createSend(demoApi);
  const arrival = await createArrival(demoApi, send.id, "UNCERTAIN-MATCH", [
    "needs_matching",
  ]);
  const writes = watchWrites(page);
  await page.goto("/receive-from-job-worker?view=board");
  const needs = await openColumn(page, isMobile, "Needs matching");
  await needs
    .locator(`[data-record-id="${arrival.arrival.id}"]`)
    .getByRole("button", { name: /^Match arrival / })
    .click();
  const form = page.locator('[data-work-page="worker-arrival"]');
  const portion = form;
  await portion
    .getByRole("combobox", { name: "Original send", exact: true })
    .click();
  await page.getByRole("option", { name: new RegExp(send.number) }).click();
  await portion.getByLabel("Some original sends are still unknown").uncheck();
  await page.route(
    `**/api/job-work/arrivals/${arrival.arrival.id}`,
    async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      const request = route.request();
      const response = await demoApi.request(request.url(), {
        method: "PUT",
        headers: request.headers(),
        body: request.postData() ?? undefined,
      });
      expect(response.status).toBe(200);
      await route.abort("failed");
    },
    { times: 1 },
  );
  await form.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(
    form.getByRole("button", { name: "Check save status", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Back", exact: true }),
  ).toBeDisabled();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("task") === `edit:${arrival.arrival.id}`,
  );
  expect(writes).toEqual(["PUT"]);
  await form
    .getByRole("button", { name: "Check save status", exact: true })
    .click();
  const details = page.locator('[data-work-page="worker-arrival-details"]');
  await expect(details).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(
    (await openColumn(page, isMobile, "Matched")).locator(
      `[data-record-id="${arrival.arrival.id}"]`,
    ),
  ).toBeVisible();
  expect(writes).toEqual(["PUT"]);
});

test("receives register avoids eager whole-list job-work/master loads and paginates with total count", async ({
  page,
  demoApi,
  isMobile,
}) => {
  const send = await createSend(demoApi);
  for (let i = 0; i < 55; i++) {
    await createArrival(demoApi, send.id, `RCV-${String(i).padStart(2, "0")}`, [
      "needs_matching",
    ]);
  }
  const eagerCalls: string[] = [];
  page.on("request", (req) => {
    const path = new URL(req.url()).pathname;
    if (path === "/api/job-work" || path.startsWith("/api/masters/"))
      eagerCalls.push(path);
  });
  await page.goto("/receive-from-job-worker");
  const end = page.locator(".register-server-end");
  await expect(end).toHaveAttribute("data-shown", "50");
  await expect(end).toHaveAttribute("data-total", "55");
  // The register states no total at its end: the heading pill owns the count.
  await expect(page.locator(".register-reveal-end")).toHaveCount(0);
  await expect(end).toHaveText("");
  await expect(page.getByText(/Showing (?:all )?\d+/)).toHaveCount(0);
  expect(eagerCalls).toEqual([]);
  // Phone has no register field any more, so its rows stay whole. Only wide
  // can show the field narrowing 55 rows to one.
  if (!isMobile) {
    await page
      .getByRole("searchbox", { name: "Search received yarn" })
      .fill("RCV-03");
    await expect(page.locator(".register-result-count")).toContainText(
      /1 of 55/,
    );
    await expect(end).toHaveAttribute("data-shown", "1");
    await expect(end).toHaveAttribute("data-total", "1");
    await expect(page.locator(".register-reveal-end")).toHaveCount(0);
    await expect(end).toHaveText("");
    await expect(page.getByText(/Showing (?:all )?\d+/)).toHaveCount(0);
  }
});
