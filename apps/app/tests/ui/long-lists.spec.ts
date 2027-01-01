import type { Locator, Page } from "@playwright/test";
import { createSampleInstance } from "../fixtures/sample-api";
import { expect, phoneLayout, test } from "./fixtures/app";

type Api = ReturnType<typeof createSampleInstance>["app"];

const ORDERS = 300;

/** Orders of 1, 2, 3 and so on up to 300 cones, all on one day. */
async function addManyOrders(api: Api) {
  for (let from = 1; from <= ORDERS; from += 50) {
    const response = await api.request("/api/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Operation-Id": crypto.randomUUID(),
        "X-Operation-Created-At": new Date().toISOString(),
      },
      body: JSON.stringify({
        companyId: "test-company",
        date: "2026-11-01",
        orders: Array.from({ length: 50 }, (_, index) => ({
          partyId: "test-supplier-1",
          deliveryLocationId: null,
          denier: "150/48",
          colorId: null,
          jobWorkerId: null,
          targetKg: null,
          targetCones: 10_000 + from + index,
          notes: null,
        })),
      }),
    });
    expect(response.status).toBe(201);
  }
}

/** Scrolls whatever carries `list` to one of its ends. */
async function scrollTo(list: Locator, end: "top" | "bottom") {
  await list.evaluate((element, to) => {
    let scroller: Element | null = element;
    while (
      scroller &&
      !(
        scroller.scrollHeight > scroller.clientHeight + 1 &&
        /auto|scroll/.test(getComputedStyle(scroller).overflowY)
      )
    )
      scroller = scroller.parentElement;
    scroller ??= document.scrollingElement;
    scroller?.scrollTo({ top: to === "top" ? 0 : scroller.scrollHeight });
  }, end);
}

/** Goes down until `last` is there, then back up to `first`. */
async function readsWholeList(list: Locator, first: Locator, last: Locator) {
  await expect(first).toBeVisible();
  await expect(async () => {
    await scrollTo(list, "bottom");
    await expect(last).toBeVisible({ timeout: 400 });
  }).toPass({ timeout: 40_000 });
  await scrollTo(list, "top");
  await expect(first).toBeVisible();
}

test("Home keeps its first orders after 300 were read, and back again", async ({
  page,
  sampleApi,
}) => {
  await addManyOrders(sampleApi);
  await page.goto("/");
  const lane = page.getByRole("region", { name: "Not sent", exact: true });
  const cards = lane.locator(".home-lane-virtual-item");
  await expect(cards.first()).toBeVisible();
  const first = (await cards.first().locator(".board-card-title").count())
    ? await cards.first().innerText()
    : "";
  const figure = /10,\d{3}/.exec(first)?.[0];
  if (!figure) throw new Error(`No quantity on the first card: ${first}`);
  await readsWholeList(
    lane.locator(".home-lane-virtual-list"),
    cards.filter({ hasText: figure }),
    // The newest order of the sample firm ends an oldest-first list.
    cards.filter({ hasText: /Shah Textiles . ORD-2/ }),
  );
});

/** Right-clicks a row and returns the words of the menu that opens. */
async function rightClickMenu(page: Page, row: Locator): Promise<string[]> {
  await row.click({ button: "right", position: { x: 200, y: 12 } });
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  const words = await menu.getByRole("menuitem").allInnerTexts();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  return words;
}

for (const { name, path, row } of [
  { name: "Orders", path: "/orders", row: ".data-table tbody tr[data-index]" },
  {
    name: "Challans",
    path: "/challans",
    row: ".data-table tbody tr[data-index]",
  },
  { name: "Home", path: "/", row: ".home-lane-virtual-item .board-card" },
])
  test(`a right click on ${name} opens the row's own three-dot menu`, async ({
    page,
  }) => {
    test.skip(phoneLayout(page), "A phone has no right click");
    await page.goto(path);
    const record = page.locator(row).first();
    await expect(record).toBeVisible();
    const words = await rightClickMenu(page, record);
    expect(words.length).toBeGreaterThan(0);
    await record.getByRole("button", { name: /^More actions for / }).click();
    await expect(page.getByRole("menuitem")).toHaveText(words);
  });
