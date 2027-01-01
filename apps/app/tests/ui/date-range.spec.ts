import type { Locator, Page } from "@playwright/test";
import {
  daysRange,
  rangeChoices,
  rangeDays,
  rangeLabel,
  type DateRange,
} from "@kataria-syntex/app-core/date-range";
import { addDays, indiaDay } from "@kataria-syntex/shared/india-time";
import type { createSampleApi } from "../fixtures/sample-api";
import { expect, phoneLayout, registerRows, test } from "./fixtures/app";
import { hold } from "./fixtures/hold";

type SampleApi = ReturnType<typeof createSampleApi>;

/** The delivery challans' dates, which the page opens on. */
async function deliveryDates(api: SampleApi): Promise<string[]> {
  const response = await api.request(
    "http://localhost/api/challans?company=test-company",
  );
  const { records } = (await response.json()) as {
    records: { typeId: string; date: string }[];
  };
  const dates = records
    .filter((record) => record.typeId === "delivery")
    .map((record) => record.date)
    .sort();
  expect(dates).toHaveLength(2);
  return dates;
}

function within(dates: readonly string[], range: DateRange) {
  const days = rangeDays(range);
  return dates.filter(
    (date) => !days || (date >= days.first && date <= days.last),
  ).length;
}

/** A label whose non-breaking spaces match however a name is read. */
const exactly = (label: string) =>
  new RegExp(
    `^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s/g, "\\s")}$`,
  );

const trigger = (page: Page, label = "Challan date") =>
  page.getByRole("button", { name: new RegExp(`^${label}:`) });

async function expectChosen(
  page: Page,
  range: DateRange,
  label = "Challan date",
) {
  await expect(trigger(page, label)).toHaveAccessibleName(
    exactly(`${label}: ${rangeLabel(range)}`),
  );
}

async function openRange(page: Page, label = "Challan date") {
  await expect(trigger(page, label)).toBeEnabled();
  await trigger(page, label).click();
  const popup = page.getByRole("dialog", { name: label });
  await expect(popup).toBeVisible();
  return popup;
}

/** A ready choice: a row of the list on wide, a chip on phone. */
const readyChoice = (page: Page, popup: Locator, label: string) =>
  popup.getByRole(phoneLayout(page) ? "button" : "option", {
    name: exactly(label),
  });

const typed = (popup: Locator) =>
  popup.getByRole("combobox", { name: "Type a date range" });

async function expectCount(page: Page, shown: number, total = 2) {
  const noun = (count: number) => (count === 1 ? "challan" : "challans");
  await expect(page.locator(".register-result-count")).toContainText(
    `Showing ${shown} of ${total} ${noun(total)}`,
  );
  await expect(registerRows(page)).toHaveCount(shown);
}

/** Clicks one day of the calendar, turning back months until it is shown. */
async function pickDay(popup: Locator, iso: string) {
  const [year = 0, month = 1, day = 1] = iso.split("-").map(Number);
  const name = new Intl.DateTimeFormat("en-IN", { month: "long" }).format(
    new Date(year, month - 1, 1),
  );
  const cell = popup.getByRole("button", {
    name: new RegExp(`\\b${day} ${name},? ${year}$`),
  });
  for (let back = 0; back < 3 && !(await cell.count()); back += 1)
    await popup.getByRole("button", { name: "Previous month" }).click();
  await cell.click();
}

const overflow = (locator: Locator) =>
  locator.evaluate((element) => element.scrollWidth - element.clientWidth);

test.beforeEach(async ({ page }) => {
  await page.goto("/challans");
  await expect(registerRows(page)).toHaveCount(2);
});

test("a ready choice filters the list and shows on the button", async ({
  page,
  sampleApi,
}) => {
  const dates = await deliveryDates(sampleApi);
  await expectChosen(page, "all");
  await expect(
    page.getByRole("button", { name: "Filters", exact: true }),
  ).toHaveCount(0);

  let popup = await openRange(page);
  await expect(readyChoice(page, popup, "Any date")).toHaveAttribute(
    phoneLayout(page) ? "aria-pressed" : "aria-selected",
    "true",
  );
  await readyChoice(page, popup, "Yesterday").click();
  await expect(popup).toBeHidden();
  await expectChosen(page, "yesterday");
  await expect(trigger(page)).toHaveAttribute("data-active", "true");
  await expect(page.locator(".register-result-count")).toContainText(
    `Showing ${within(dates, "yesterday")} of 2 challans`,
  );
  await expect(registerRows(page)).toHaveCount(within(dates, "yesterday"));

  popup = await openRange(page);
  await readyChoice(page, popup, "Last 7 days").click();
  await expectChosen(page, "last:7:days");
  await expectCount(page, within(dates, "last:7:days"));
  // The range draws no filter chip: the count line only offers to clear it.
  await expect(
    page.getByRole("group", { name: "Active filters" }).getByRole("button"),
  ).toHaveText(["Clear all"]);
});

test("typing 30 gives three guesses and Enter takes the first", async ({
  page,
}) => {
  const popup = await openRange(page);
  const before = await popup.boundingBox();
  const calendar = popup.getByRole("grid");
  const gridBefore = await calendar.boundingBox();
  await typed(popup).fill("30");
  await expect(popup.getByRole("option")).toHaveText([
    "Last 30 days",
    "Last 30 weeks",
    "Last 30 months",
  ]);
  // Only the range that stands is filled, never a guess.
  await expect(popup.getByRole("option", { selected: true })).toHaveCount(0);
  // Typing moves nothing.
  expect(await popup.boundingBox()).toEqual(before);
  expect(await calendar.boundingBox()).toEqual(gridBefore);
  await typed(popup).press("Enter");
  await expect(popup).toBeHidden();
  await expectChosen(page, "last:30:days");
  await expectCount(page, 2);

  const again = await openRange(page);
  await typed(again).fill("nothing like this");
  await expect(again.getByText("No match", { exact: true })).toBeVisible();
  await expect(again.getByRole("option")).toHaveCount(0);
});

test("two days picked in the calendar apply as one range", async ({
  page,
  sampleApi,
}) => {
  const [first = "", last = ""] = await deliveryDates(sampleApi);
  const popup = await openRange(page);
  // Either order: the later day first.
  await pickDay(popup, last);
  // Days being chosen are no ready choice, so none stays marked.
  await expect(
    popup.locator(
      '.date-range-option[aria-selected="true"], .section-chip[aria-pressed="true"]',
    ),
  ).toHaveCount(0);
  await expect(
    popup.locator('[aria-selected="true"][role="gridcell"]'),
  ).toHaveCount(1);
  await pickDay(popup, first);
  await expect(popup.getByRole("grid")).toHaveAttribute(
    "aria-multiselectable",
    "true",
  );
  await expect(
    popup.locator('[role="gridcell"][data-band="start"]'),
  ).toHaveCount(1);
  await expect(popup.locator('[role="gridcell"][data-band="end"]')).toHaveCount(
    1,
  );
  // Nothing is read until it is applied.
  await expect(registerRows(page)).toHaveCount(2);
  await popup.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(popup).toBeHidden();
  await expectChosen(page, daysRange(first, last));
  await expectCount(page, 2);

  // Reopened, the range stands in the calendar and a third click starts again.
  const again = await openRange(page);
  await pickDay(again, first);
  await expect(again.locator('[role="gridcell"][data-band]')).toHaveCount(0);
  await again.getByRole("button", { name: "Apply", exact: true }).click();
  await expectChosen(page, daysRange(first, first));
  await expectCount(page, 1);
});

test("a financial year", async ({ page, sampleApi }) => {
  const dates = await deliveryDates(sampleApi);
  const [current, previous] = rangeChoices().years;
  if (!current || !previous) throw new Error("Missing financial years");

  let popup = await openRange(page);
  await readyChoice(page, popup, previous.label).click();
  await expectChosen(page, previous.value);
  await expect(page.locator(".register-result-count")).toContainText(
    `Showing ${within(dates, previous.value)} of 2 challans`,
  );

  popup = await openRange(page);
  await readyChoice(page, popup, current.label).click();
  await expectChosen(page, current.value);
  await expect(registerRows(page)).toHaveCount(within(dates, current.value));
});

test("From and To are typed and Clear all resets them", async ({
  page,
  sampleApi,
}) => {
  const [first = ""] = await deliveryDates(sampleApi);
  const [year, month, day] = first.split("-");
  const popup = await openRange(page);
  const from = popup.getByRole("textbox", { name: "From", exact: true });
  const to = popup.getByRole("textbox", { name: "To", exact: true });
  await from.fill(`${day}/${month}/${year}`);
  // A phone's number keypad has no slash.
  await to.fill(`${day}${month}${year}`);
  await to.press("Enter");
  await expect(popup).toBeHidden();
  await expectChosen(page, daysRange(first, first));
  await expectCount(page, 1);

  await page.getByRole("button", { name: "Clear all", exact: true }).click();
  await expectChosen(page, "all");
  await expect(trigger(page)).not.toHaveAttribute("data-active", "true");
  await expect(page.locator(".register-result-count")).toContainText(
    /^2 challans/,
  );
  await expect(registerRows(page)).toHaveCount(2);
});

test("the keyboard opens, chooses, picks days and closes", async ({ page }) => {
  test.skip(phoneLayout(page), "Wide keyboard use");
  await expect(trigger(page)).toBeEnabled();
  await trigger(page).focus();
  await page.keyboard.press("Enter");
  const popup = page.getByRole("dialog", { name: "Challan date" });
  await expect(typed(popup)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  const today = popup.getByRole("option", { name: "Today", exact: true });
  await expect(today).toHaveAttribute("data-highlighted", "");
  await expect(typed(popup)).toHaveAttribute(
    "aria-activedescendant",
    (await today.getAttribute("id")) ?? "",
  );
  await page.keyboard.press("Enter");
  await expect(popup).toBeHidden();
  await expect(trigger(page)).toBeFocused();
  await expectChosen(page, "today");

  await page.keyboard.press("Enter");
  await expect(typed(popup)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(popup).toBeHidden();
  await expect(trigger(page)).toBeFocused();

  // Today stands as a whole range, so the first Enter starts a new one.
  await page.keyboard.press("Enter");
  await popup.locator('.calendar-day[tabindex="0"]').focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await popup
    .getByRole("button", { name: "Apply", exact: true })
    .press("Enter");
  const day = indiaDay(new Date());
  await expectChosen(page, daysRange(addDays(day, -2), day));
});

test("the phone sheet opens with the keyboard down", async ({ page }) => {
  test.skip(!phoneLayout(page), "Phone sheet");
  const popup = await openRange(page);
  await expect(typed(popup)).not.toBeFocused();
  await expect(popup.getByRole("listbox")).toHaveCount(0);
  await popup.getByRole("button", { name: "Close", exact: true }).click();
  await expect(popup).toBeHidden();
  await expect(trigger(page)).toBeFocused();
});

for (const size of ["16", "20"]) {
  test(`nothing runs sideways at the narrowest width, text ${size}`, async ({
    page,
  }) => {
    const phone = phoneLayout(page);
    await page.setViewportSize(
      phone ? { width: 320, height: 640 } : { width: 768, height: 700 },
    );
    await page.addInitScript((value) => {
      localStorage.setItem("threads-text-size.v1", value);
    }, size);
    await page.reload();
    await expect(registerRows(page)).toHaveCount(2);
    const root = page.locator("html");
    const popup = await openRange(page);
    // The popup stands whole inside the window.
    await expect
      .poll(async () => {
        const box = await popup.boundingBox();
        return !!box && box.x >= 0 && box.x + box.width <= (phone ? 320 : 768);
      })
      .toBe(true);
    if (phone)
      expect(
        await overflow(popup.locator(".ui-field-sheet-scroll")),
      ).toBeLessThanOrEqual(0);
    else expect(await overflow(popup)).toBeLessThanOrEqual(0);
    await typed(popup).fill("1 dec to 31 dec");
    await typed(popup).press("Enter");
    await expect(popup).toBeHidden();
    await expect(trigger(page)).toHaveAccessibleName(/ to /);
    expect(await overflow(root)).toBeLessThanOrEqual(0);
  });
}

test("Recycle bin reads its own dates and keeps them out of Filters", async ({
  page,
}) => {
  await page.goto("/recycle-bin");
  await expect(
    page.getByText("Nothing in the bin", { exact: true }),
  ).toBeVisible();
  // Nothing to narrow, so the control waits like the rest of the toolbar.
  await expect(trigger(page, "Deleted date")).toBeDisabled();
  await expectChosen(page, "all", "Deleted date");
});

test("values kept by an older version open every date", async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    const views = {
      "/challans:filters": { period: "custom:2020-01-01:2020-01-02" },
      "/challans:range": "week",
      "/recycle-bin:filters": { period: "month", deadline: "all" },
    };
    sessionStorage.setItem(
      "threads-restart.v1",
      JSON.stringify({
        at: Date.now(),
        userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        href: "/challans",
        page: views,
        tabs: [{ path: "/challans", href: "/challans", views }],
        active: 0,
        calculatorOpen: false,
        calculator: null,
      }),
    );
  });
  await page.goto("/");
  await expect(page).toHaveURL(/\/challans/);
  await expect(registerRows(page)).toHaveCount(2);
  await expectChosen(page, "all");
  await expect(page.locator(".register-result-count")).toContainText(
    /^2 challans/,
  );
  await page.goto("/recycle-bin");
  await expect(
    page.getByText("Nothing in the bin", { exact: true }),
  ).toBeVisible();
});

/** The other lists: where each opens, its date and what its request asks. */
const LISTS = [
  { path: "/orders", label: "Order date", api: "/api/orders" },
  { path: "/job-work", label: "Sent date", api: "/api/job-work/lots" },
  { path: "/logs", label: "Date", api: "/api/history" },
] as const;

/** One saved change, so Logs has something to read. */
async function changeColor(api: SampleApi) {
  const list = (await (
    await api.request("http://test.local/api/masters/color")
  ).json()) as { records: { id: string }[] };
  const response = await api.request(
    `http://test.local/api/masters/color/${list.records[0]?.id}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "color", name: "Deep teal" }),
    },
  );
  expect(response.ok).toBe(true);
}

for (const { path, label, api } of LISTS) {
  test(`${path} asks for the chosen dates and clears them`, async ({
    page,
    sampleApi,
  }) => {
    if (path === "/logs") await changeColor(sampleApi);
    await page.goto(path);
    if (path === "/job-work") {
      // The balances of all job workers are not a dated list.
      await expect(
        page.getByRole("button", { name: /^Returned\s*\d/ }),
      ).toBeVisible();
      await expect(trigger(page, label)).toHaveCount(0);
      await page.getByRole("button", { name: /^Returned/ }).click();
    }
    const asked = (range: DateRange) => {
      const days = rangeDays(range);
      return page.waitForRequest((request) => {
        const url = new URL(request.url());
        return (
          url.pathname === api &&
          url.searchParams.get("first") === (days?.first ?? null) &&
          url.searchParams.get("last") === (days?.last ?? null)
        );
      });
    };

    let request = asked("last:30:days");
    let popup = await openRange(page, label);
    await readyChoice(page, popup, "Last 30 days").click();
    await request;
    await expectChosen(page, "last:30:days", label);
    await expect(trigger(page, label)).toHaveAttribute("data-active", "true");
    await page.getByRole("button", { name: "Clear all", exact: true }).click();
    await expectChosen(page, "all", label);

    // A range with nothing in it says so, and Clear brings the list back.
    const [, , oldest] = rangeChoices().years;
    if (!oldest) throw new Error("Missing financial years");
    request = asked(oldest.value);
    popup = await openRange(page, label);
    await readyChoice(page, popup, oldest.label).click();
    await request;
    await expect(page.getByText("No matching records")).toBeVisible();
    await expectChosen(page, oldest.value, label);
    await page
      .getByRole("button", { name: /^Clear/ })
      .filter({ visible: true })
      .first()
      .click();
    await expectChosen(page, "all", label);
    await expect(page.getByText("No matching records")).toHaveCount(0);
  });
}

for (const path of [
  "/orders",
  "/job-work?worker=test-worker",
  "/challans",
  "/recycle-bin",
  "/logs",
]) {
  test(`${path} holds the date range in one place while it loads`, async ({
    page,
    sampleApi,
  }) => {
    if (path === "/logs") await changeColor(sampleApi);
    await page.addInitScript(() => {
      const places: string[] = [];
      Object.assign(window, { rangePlaces: places });
      const look = () => {
        const button = [
          ...document.querySelectorAll<HTMLElement>(".date-range-trigger"),
        ].find((item) => item.checkVisibility());
        if (button) {
          const { x, y, width } = button.getBoundingClientRect();
          const place = [x, y, width].map(Math.round).join();
          if (places.at(-1) !== place) places.push(place);
        }
        requestAnimationFrame(look);
      };
      look();
    });
    const gate = hold();
    await page.route(
      /\/api\/(orders|job-work\/lots|challans|recycle-bin|history)\?|\/api\/history$/,
      async (route) => {
        await gate.promise;
        await route.fallback();
      },
    );
    await page.goto(path);
    const button = page.locator(".date-range-trigger:visible");
    await expect(button).toBeVisible();
    await expect(button).toBeDisabled();
    gate.release();
    await expect(page.locator(".register-result-count").first()).toHaveText(
      /\d/,
    );
    const places = await page.evaluate(
      () => (window as unknown as { rangePlaces: string[] }).rangePlaces,
    );
    expect(places).toHaveLength(1);
  });
}

for (const width of [390, 320])
  for (const size of ["16", "20"])
    test(`the count and the date button never meet at ${width}px, text ${size}`, async ({
      page,
    }) => {
      test.skip(!phoneLayout(page), "Phone count line");
      await page.setViewportSize({ width, height: 800 });
      await page.addInitScript((value) => {
        localStorage.setItem("threads-text-size.v1", value);
      }, size);
      for (const [path, label] of [
        ["/challans", "Challan date"],
        ["/orders", "Order date"],
      ] as const) {
        await page.goto(path);
        for (const text of ["28 nov to 31 dec", "28 nov 2025 to 31 dec 2026"]) {
          const popup = await openRange(page, label);
          await typed(popup).fill(text);
          await typed(popup).press("Enter");
          await expect(popup).toBeHidden();
          await expect(trigger(page, label)).toHaveAccessibleName(/ to /);
          await expect(page.locator(".register-result-count")).toContainText(
            "Showing",
          );
          const seen = await page.evaluate(() => {
            const row = document.querySelector(".register-status-row");
            const line = row?.querySelector(".register-status-line");
            const value = row?.querySelector(".date-range-value");
            const button = row?.querySelector(".date-range-trigger");
            if (!line || !value || !button) throw new Error("No count line");
            const boxes = (node: Element) => {
              const range = document.createRange();
              range.selectNodeContents(node);
              return [...range.getClientRects()];
            };
            const edge = button.getBoundingClientRect();
            return {
              labelLines: new Set(boxes(value).map(({ top }) => top)).size,
              labelCut: value.scrollWidth - value.clientWidth,
              hidden: line.scrollWidth - line.clientWidth,
              met: boxes(line).filter(
                (box) =>
                  box.right > edge.left &&
                  box.left < edge.right &&
                  box.bottom > edge.top &&
                  box.top < edge.bottom,
              ).length,
            };
          });
          expect(seen).toEqual({
            labelLines: 1,
            labelCut: 0,
            hidden: 0,
            met: 0,
          });
        }
      }
    });
