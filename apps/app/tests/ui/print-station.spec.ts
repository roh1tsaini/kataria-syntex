import type { Page } from "@playwright/test";
import type { StationPrinter } from "@kataria-syntex/shared/printing-core";
import { expect, phoneLayout, registerRows, test } from "./fixtures/app";

const LASER: StationPrinter = {
  name: "Brother HL-L5100DN series",
  label: "Brother HL-L5100DN series",
  isDefault: true,
  sheets: ["a5", "a4", "letter"],
  maxCopies: 5,
  twoSided: false,
  color: null,
};
const LABELS: StationPrinter = {
  ...LASER,
  name: "Labels, tray 2",
  label: "Labels, tray 2",
  isDefault: false,
  sheets: ["a4"],
  twoSided: null,
  color: true,
};

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
/** The notification with these words, wherever it stands in the stack. */
const notice = (page: Page, words: string) =>
  page.locator(".toast-card").filter({ hasText: words });
const sheet = (page: Page) => page.locator(".print-sheet");

/** Counts what would open this device's own print window. */
async function watchLocalPrint(page: Page) {
  await page.addInitScript(() => {
    Object.assign(window, { __printed: 0 });
    const count = () => {
      const held = window as unknown as { __printed: number };
      held.__printed += 1;
    };
    window.open = () => {
      count();
      return window;
    };
    HTMLIFrameElement.prototype.focus = count;
    const append = document.createElement.bind(document);
    document.createElement = ((
      tag: string,
      options?: ElementCreationOptions,
    ) => {
      const element = append(tag, options);
      if (tag === "iframe") count();
      return element;
    }) as typeof document.createElement;
  });
}
const localPrints = (page: Page) =>
  page.evaluate(() => (window as unknown as { __printed: number }).__printed);

async function openChallan(page: Page) {
  await page.goto("/challans");
  await page.getByRole("button", { name: /^Details for DC1-1/ }).click();
  await expect(page.locator(".pdf-sheet").first()).toBeVisible();
  await expect(button(page, "Print")).toBeEnabled();
}

/** Print, then a PC in the menu on a PC or the list on a phone. */
async function choosePc(page: Page, name: string) {
  await button(page, "Print").click();
  const row = phoneLayout(page)
    ? page.getByRole("dialog").getByRole("button", { name })
    : page.getByRole("menuitem", { name });
  await row.click();
  await expect(sheet(page)).toBeVisible();
}

test("without a PC online Print is as it always was", async ({ page }) => {
  await watchLocalPrint(page);
  await openChallan(page);
  await expect(button(page, "Print")).not.toHaveAttribute("aria-haspopup");
  await button(page, "Print").click();
  await expect.poll(() => localPrints(page)).toBeGreaterThan(0);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(sheet(page)).toHaveCount(0);
});

test("two taps print the challan on a PC, and one notice follows it", async ({
  page,
  sample,
}) => {
  const office = sample.print.connect("OFFICE-PC", {
    printers: [LASER, LABELS],
  });
  const store = sample.print.connect("STORE-PC");
  await openChallan(page);
  await expect(button(page, "Print")).toHaveAttribute("aria-haspopup", "menu");
  await button(page, "Print").click();
  const rows = phoneLayout(page)
    ? page.getByRole("dialog").locator(".action-sheet-options button")
    : page.getByRole("menuitem");
  await expect(rows).toHaveText(["This device", "OFFICE-PC", "STORE-PC"]);
  await page.screenshot({
    path: test.info().outputPath("print-menu.png"),
  });
  await rows.filter({ hasText: "OFFICE-PC" }).click();

  await expect(
    page.getByRole("heading", { name: "Print on OFFICE-PC" }),
  ).toBeVisible();
  await expect(
    sheet(page).getByRole("combobox", { name: "Paper size" }),
  ).toContainText("A5");
  await expect(sheet(page).getByText("Two-sided")).toBeVisible();
  await expect(sheet(page).getByText("Color", { exact: true })).toHaveCount(0);
  await sheet(page).getByRole("button", { name: "Print", exact: true }).click();
  await expect(sheet(page)).toHaveCount(0);

  await expect(notice(page, "Sent to OFFICE-PC")).toBeVisible();
  await expect.poll(() => office.jobs.length).toBe(1);
  expect(store.jobs).toEqual([]);
  const [job] = office.jobs;
  expect(job).toMatchObject({
    printer: LASER.name,
    kind: "challan",
    document: "challan",
    options: {
      copies: 1,
      sheet: "a5",
      pages: "",
      twoSided: false,
      color: null,
    },
  });
  if (!job) return;
  office.take(job.id);
  await expect(notice(page, "Printing on OFFICE-PC")).toBeVisible();
  await expect(button(page, "Cancel")).toHaveCount(0);
  office.end(job.id);
  await expect(notice(page, "Printed on OFFICE-PC")).toBeVisible();
  await expect(page.locator(".toast-card")).toHaveCount(1);
});

test("labels ask for A4, and another paper says what happens", async ({
  page,
  sample,
}) => {
  const office = sample.print.connect("OFFICE-PC", {
    printers: [LASER, LABELS],
  });
  await openChallan(page);
  await page
    .getByRole("group", { name: "Show" })
    .getByRole("button", { name: "Non-branded label" })
    .click();
  await expect(button(page, "Print")).toBeEnabled();
  await choosePc(page, "OFFICE-PC");
  const paper = sheet(page).getByRole("combobox", { name: "Paper size" });
  await expect(paper).toContainText("A4");
  const pick = async (field: string, option: string) => {
    await sheet(page).getByRole("combobox", { name: field }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  };
  await pick("Paper size", "A5");
  await expect(sheet(page)).toContainText("Made for A4, scaled to 70%.");
  await pick("Printer", "Labels, tray 2");
  await expect(paper).toContainText("A4");
  await expect(sheet(page)).not.toContainText("Made for");
  await sheet(page).getByRole("button", { name: "Increase Copies" }).click();
  await sheet(page).getByRole("button", { name: "Range" }).click();
  await sheet(page).getByRole("button", { name: "Print", exact: true }).click();
  await expect(sheet(page)).toContainText("Type pages such as 1-3");
  await sheet(page).getByRole("textbox", { name: "Page numbers" }).fill("1");
  await page.screenshot({ path: test.info().outputPath("print-sheet.png") });
  await sheet(page).getByRole("button", { name: "Print", exact: true }).click();
  await expect.poll(() => office.jobs.length).toBe(1);
  expect(office.jobs[0]).toMatchObject({
    printer: LABELS.name,
    document: "plain",
    options: { copies: 2, sheet: "a4", pages: "1", color: true },
  });
  // The printer is remembered for this PC and paper; copies and pages are not.
  await choosePc(page, "OFFICE-PC");
  await expect(
    sheet(page).getByRole("combobox", { name: "Printer" }),
  ).toContainText("Labels, tray 2");
  await expect(
    sheet(page).getByRole("group", { name: "Copies" }).locator("output"),
  ).toHaveText("1");
});

test("a job nobody took can be cancelled", async ({ page, sample }) => {
  const office = sample.print.connect("OFFICE-PC");
  await openChallan(page);
  await choosePc(page, "OFFICE-PC");
  await sheet(page).getByRole("button", { name: "Print", exact: true }).click();
  await notice(page, "Sent to OFFICE-PC")
    .getByRole("button", { name: "Cancel" })
    .click();
  await expect(notice(page, "Print cancelled")).toBeVisible();
  const [job] = office.jobs;
  if (job) office.take(job.id);
  await expect(notice(page, "Print cancelled")).toBeVisible();
});

test("a job the server took without saying so is followed, not called failed", async ({
  page,
  sample,
}) => {
  const office = sample.print.connect("OFFICE-PC");
  await openChallan(page);
  await choosePc(page, "OFFICE-PC");
  let lost = 0;
  await page.route("**/api/print/jobs", async (route) => {
    if (lost++ > 0) return route.fallback();
    await route.fetch();
    await route.fulfill({
      status: 502,
      contentType: "application/json",
      body: JSON.stringify({ error: "print_unavailable" }),
    });
  });
  await sheet(page).getByRole("button", { name: "Print", exact: true }).click();
  await expect(notice(page, "Sent to OFFICE-PC")).toBeVisible();
  expect(office.jobs).toHaveLength(1);
});

test("a PC that refuses, or has gone, is said in plain words", async ({
  page,
  sample,
}) => {
  const office = sample.print.connect("OFFICE-PC");
  await openChallan(page);
  await choosePc(page, "OFFICE-PC");
  await sheet(page).getByRole("button", { name: "Print", exact: true }).click();
  await expect.poll(() => office.jobs.length).toBe(1);
  const id = office.jobs[0]?.id ?? "";
  office.take(id);
  office.end(id, "no_access");
  await expect(notice(page, "Could not print on OFFICE-PC")).toBeVisible();
  await expect(
    notice(page, "The person signed in there may not see this record."),
  ).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("print-failed.png") });
  await choosePc(page, "OFFICE-PC");
  office.unplug();
  await sheet(page).getByRole("button", { name: "Print", exact: true }).click();
  await expect(notice(page, "That PC is no longer online")).toBeVisible();
  expect(office.jobs).toHaveLength(1);
});

test("a list row asks where too, and prints 3 copies there", async ({
  page,
  sample,
}) => {
  const office = sample.print.connect("OFFICE-PC");
  await page.goto("/challans");
  const row = registerRows(page).filter({ hasText: "DC1-1" }).first();
  await row.getByRole("button", { name: /^More|actions/i }).click();
  await page
    .getByRole(phoneLayout(page) ? "button" : "menuitem", {
      name: /^Print 3 copies/,
    })
    .click();
  await expect(
    sheet(page).getByRole("button", { name: "This device" }),
  ).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("print-where.png") });
  await sheet(page).getByRole("button", { name: "OFFICE-PC" }).click();
  await sheet(page).getByRole("button", { name: "Print", exact: true }).click();
  await expect.poll(() => office.jobs[0]?.document).toBe("challan_3");
});

test("the desktop app has one switch and its name, and never lists itself", async ({
  page,
  sample,
}) => {
  test.skip(phoneLayout(page), "the desktop app is wide");
  sample.print.connect("OFFICE-PC");
  const [own] = (
    (await (
      await sample.app.request("http://test.local/api/print/stations")
    ).json()) as { stations: { id: string }[] }
  ).stations;
  await page.addInitScript((id) => {
    // A call the page makes and this test does not care about never answers.
    const station = { id, hasPrinter: true, on: true, name: "OFFICE-PC" };
    const changes: unknown[] = [];
    const known: Record<string, unknown> = {
      platform: "win32",
      getStation: () => Promise.resolve({ ...station }),
      setStation: (change: object) => {
        changes.push(change);
        return Promise.resolve(Object.assign(station, change));
      },
      api: async (path: string, init: { method?: string; body?: string }) => {
        const response = await fetch(`/api${path}`, {
          method: init.method,
          body: init.body,
          headers: { "Content-Type": "application/json" },
        });
        return {
          status: response.status,
          body: await response.json().catch(() => null),
          headers: {},
        };
      },
    };
    Object.assign(window, {
      __changes: changes,
      desktop: new Proxy(known, {
        get: (target, name: string) =>
          name in target
            ? target[name]
            : name.startsWith("on")
              ? () => () => undefined
              : () => new Promise(() => undefined),
      }),
    });
  }, own?.id);
  await page.goto("/settings?section=printing");
  const on = page.getByRole("switch", { name: "Print from other devices" });
  await expect(on).toBeChecked();
  const name = page.getByRole("textbox", { name: "Name of this PC" });
  await expect(name).toHaveValue("OFFICE-PC");
  await name.fill("Front desk");
  await name.press("Enter");
  await on.click();
  await expect(on).not.toBeChecked();
  expect(
    await page.evaluate(
      () => (window as unknown as { __changes: unknown[] }).__changes,
    ),
  ).toEqual([{ name: "Front desk" }, { on: false }]);

  await openChallan(page);
  await expect(button(page, "Print")).not.toHaveAttribute("aria-haspopup");
});
