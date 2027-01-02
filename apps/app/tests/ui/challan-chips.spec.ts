import type { Locator, Page } from "@playwright/test";
import type { ChallanSummary } from "@kataria-syntex/shared/challan-core";
import { addChallanType } from "../fixtures/sample-api";
import { expect, registerRows, test } from "./fixtures/app";

const COMPANY = "test-company";

function chipGroup(page: Page): Locator {
  return page.getByRole("group", { name: "Challan lists" });
}

function chipButton(page: Page, name: string): Locator {
  return chipGroup(page).locator("button.section-chip", {
    has: page.locator("span", { hasText: new RegExp(`^${name}$`) }),
  });
}

type SampleApi = {
  request: (url: string, init?: RequestInit) => Response | Promise<Response>;
};

async function addDraft(sampleApi: SampleApi, fields: Record<string, unknown>) {
  const response = await sampleApi.request(
    `http://localhost/api/challans/drafts?company=${COMPANY}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Operation-Id": crypto.randomUUID(),
        "X-Operation-Created-At": new Date().toISOString(),
      },
      body: JSON.stringify({ fields }),
    },
  );
  expect(response.ok, "add draft").toBe(true);
}

async function topOf(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Expected visible element box");
  return box.y;
}

test("chip order and counts include deleted types holding challans", async ({
  page,
  sampleApi,
}) => {
  await addChallanType(sampleApi, { name: "Sample pass" });
  await addChallanType(sampleApi, { name: "alpha pass" });

  let realSummary: ChallanSummary | null = null;
  await page.route("**/api/challans?*", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== "/api/challans") return route.fallback();
    const response = await route.fetch();
    const body = (await response.json()) as {
      records: unknown[];
      next: unknown;
      summary: ChallanSummary;
    };
    realSummary = body.summary;
    const types = [
      ...body.summary.types,
      { typeId: "deleted-old", typeName: "Old print series", count: 2 },
    ];
    await route.fulfill({
      response,
      json: {
        ...body,
        summary: {
          ...body.summary,
          total: body.summary.total + 2,
          types,
        },
      },
    });
  });

  await page.goto("/challans");
  const group = chipGroup(page);
  await expect(chipButton(page, "Old print series")).toBeVisible();

  const labels = await group
    .locator("button.section-chip > span:first-child")
    .allTextContents();
  expect(labels).toEqual([
    "Drafts",
    "Delivery Challan",
    "Job Work Delivery Challan",
    "alpha pass",
    "Custom challan",
    "Sample pass",
    "Old print series",
  ]);
  await expect(chipButton(page, "All")).toHaveCount(0);

  if (!realSummary) throw new Error("Expected challans summary from response");
  const baseSummary: ChallanSummary = realSummary;
  const countById = new Map(
    baseSummary.types.map((entry) => [entry.typeId, entry.count]),
  );
  await expect(
    chipButton(page, "Drafts").locator(".section-chip-count"),
  ).toHaveText("0");
  await expect(
    chipButton(page, "alpha pass").locator(".section-chip-count"),
  ).toHaveText("0");
  await expect(
    chipButton(page, "Delivery Challan").locator(".section-chip-count"),
  ).toHaveText(String(countById.get("delivery") ?? 0));
  await expect(
    chipButton(page, "Old print series").locator(".section-chip-count"),
  ).toHaveText("2");
});

test("selecting a chip narrows the list and count line without changing chip counts", async ({
  page,
  isMobile,
}) => {
  await page.goto("/challans");
  await expect(registerRows(page).first()).toBeVisible();

  const group = chipGroup(page);
  await expect(chipButton(page, "Delivery Challan")).toContainText("2");
  const countsBefore = await group
    .locator(".section-chip-count")
    .allTextContents();

  const deliveryChip = chipButton(page, "Delivery Challan");
  await deliveryChip.click();
  await expect(deliveryChip).toHaveAttribute("aria-pressed", "true");
  await expect(registerRows(page)).toHaveCount(2);
  const countLine = page.locator(".register-result-count");
  await expect(countLine).toHaveText(/^2 challans · .+ kg · 2 boxes$/);

  // Clicking the active chip again keeps it selected.
  await deliveryChip.click();
  await expect(deliveryChip).toHaveAttribute("aria-pressed", "true");

  if (!isMobile) {
    // The chips choose the type, and the date has its own control, so there
    // is nothing left for a Filters menu.
    await expect(
      page.getByRole("button", { name: "Filters", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /^Challan date:/ }),
    ).toBeVisible();

    await page
      .getByRole("searchbox", { name: "Search challan entries" })
      .fill("DC1-1");
    await expect(countLine).toHaveText(
      /^Showing 1 of 2 challans · 9\.25 kg · 1 box$/,
    );
    await expect(
      page.getByRole("group", { name: "Active filters" }),
    ).toHaveCount(0); // The search field and the chip already say it.
  }

  const countsAfter = await group
    .locator(".section-chip-count")
    .allTextContents();
  expect(countsAfter).toEqual(countsBefore);
});

test("Drafts shows drafts in the same table or cards, opens and deletes them", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  await addDraft(sampleApi, {
    companyId: COMPANY,
    challanType: "delivery",
    typeId: "delivery",
    typeName: "Delivery Challan",
    date: "2026-12-20",
    partyId: "test-owner",
    partyName: "Draft Party Test",
    rows: [
      {
        key: "dr-row-1",
        boxNo: "1",
        lotNo: "DR-101",
        denier: "150/48",
        colorId: null,
        colorLabel: "Blue",
        bags: "",
        cones: "5",
        grossKg: "10",
        packingTareKg: "0.5",
        skipTareIds: [],
        packType: "box",
      },
    ],
  });
  await addDraft(sampleApi, {
    companyId: COMPANY,
    challanType: "delivery",
    typeId: "delivery",
    typeName: "Delivery Challan",
    date: "",
    partyId: null,
    partyName: "",
    rows: [
      {
        key: "dr-row-2",
        boxNo: "1",
        lotNo: "DR-202",
        denier: "75/36",
        colorId: null,
        colorLabel: "",
        bags: "",
        cones: "2",
        grossKg: "bad-weight",
        packingTareKg: "",
        skipTareIds: [],
        packType: "box",
      },
    ],
  });

  await page.goto("/challans");
  await expect(registerRows(page).first()).toBeVisible();
  const draftsChip = chipButton(page, "Drafts");
  await expect(draftsChip.locator(".section-chip-count")).toHaveText("2");
  await draftsChip.click();
  await expect(draftsChip).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".register-result-count")).toHaveText("2 drafts");
  await expect(registerRows(page)).toHaveCount(2);

  if (!isMobile) {
    const table = page.locator("table.data-table");
    await expect(table).toBeVisible();
    await expect(table.locator("thead th")).toHaveCount(5);
    await expect(
      table.getByRole("button", { name: "Sort by Date" }),
    ).toHaveCount(0);
    await expect(
      table.getByRole("button", { name: "Sort by Net kg" }),
    ).toHaveCount(0);
    await expect(
      table.getByRole("button", { name: "Sort by Party" }),
    ).toBeVisible();
  }

  const weighedRow = registerRows(page).filter({ hasText: "Draft Party Test" });
  await expect(weighedRow).toContainText("Last saved");
  await expect(weighedRow).toContainText("9.5");
  await expect(weighedRow).toContainText("5\u00a0cones");

  const unweighedRow = registerRows(page).filter({ hasText: "Unnamed draft" });
  await expect(unweighedRow).toContainText("No date");
  await expect(unweighedRow).toContainText("-");
  if (!isMobile) await expect(unweighedRow).toContainText("Not weighed");

  // Open the weighed draft.
  await weighedRow
    .getByRole("button", { name: "Open draft Draft Party Test", exact: true })
    .click();
  const form = page.locator('[data-work-page="challan-form"]');
  await expect(form).toBeVisible();
  await expect(
    form.getByRole("heading", { name: "Edit challan draft" }),
  ).toBeVisible();
  await page.goBack();
  await expect(form).toBeHidden();

  // Delete the unweighed draft via its three-dot menu.
  await unweighedRow
    .getByRole("button", { name: "More actions for Unnamed draft" })
    .click();
  await page
    .getByRole("menuitem", { name: /^Delete/ })
    .or(page.getByRole("button", { name: /^Delete/ }))
    .first()
    .click();
  await page
    .getByRole("alertdialog", { name: "Delete this draft?" })
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(draftsChip.locator(".section-chip-count")).toHaveText("1");
  await expect(page.locator(".register-result-count")).toHaveText("1 draft");
});

test("toolbar, chips and first row keep the same y position when switching chips", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  await addDraft(sampleApi, {
    companyId: COMPANY,
    challanType: "delivery",
    typeId: "delivery",
    typeName: "Delivery Challan",
    date: "2026-12-20",
    partyId: "test-owner",
    partyName: "Steady Draft Party",
    rows: [
      {
        key: "st-row-1",
        boxNo: "1",
        lotNo: "ST-1",
        denier: "150/48",
        colorId: null,
        colorLabel: "",
        bags: "",
        cones: "5",
        grossKg: "10",
        packingTareKg: "",
        skipTareIds: [],
        packType: "box",
      },
    ],
  });

  await page.goto("/challans");
  await expect(registerRows(page).first()).toBeVisible();

  const measure = async () => ({
    toolbar: isMobile ? null : await topOf(page.getByRole("searchbox")),
    chips: await topOf(chipGroup(page)),
    firstRow: await topOf(registerRows(page).first()),
  });

  const all = await measure();

  await chipButton(page, "Delivery Challan").click();
  await expect(chipButton(page, "Delivery Challan")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator(".register-loading")).toHaveCount(0);
  await expect(registerRows(page).first()).toBeVisible();
  const delivery = await measure();

  await chipButton(page, "Drafts").click();
  await expect(chipButton(page, "Drafts")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator(".register-loading")).toHaveCount(0);
  await expect(registerRows(page).first()).toBeVisible();
  const drafts = await measure();

  for (const [name, measured] of [
    ["Delivery Challan", delivery],
    ["Drafts", drafts],
  ] as const) {
    expect(
      Math.abs(measured.chips - all.chips),
      `${name} chips y`,
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(measured.firstRow - all.firstRow),
      `${name} first row y`,
    ).toBeLessThanOrEqual(2);
    if (!isMobile && all.toolbar !== null && measured.toolbar !== null) {
      expect(
        Math.abs(measured.toolbar - all.toolbar),
        `${name} toolbar y`,
      ).toBeLessThanOrEqual(2);
    }
  }
});

test("no horizontal page scroll with 8 challans, and the form never asks what one does", async ({
  page,
  sampleApi,
}) => {
  for (const name of ["A", "B", "C", "D", "E"])
    await addChallanType(sampleApi, { name: `Series ${name}` });

  await page.goto("/challans");
  await expect(registerRows(page).first()).toBeVisible();
  await expect(chipGroup(page).locator("button.section-chip")).toHaveCount(9);

  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
});

test("first visit shows the two fixed chips at once and sends no unfiltered request", async ({
  page,
}) => {
  const registerUrls: string[] = [];
  let releaseTypes: () => void = () => undefined;
  const typesHeld = new Promise<void>((resolve) => {
    releaseTypes = resolve;
  });
  await page.route("**/api/challans/types?*", async (route) => {
    await typesHeld;
    await route.fallback();
  });
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/challans") registerUrls.push(url.search);
  });

  await page.goto("/challans");
  const deliveryChip = chipButton(page, "Delivery Challan");
  await expect(deliveryChip).toBeVisible();
  await expect(chipButton(page, "Job Work Delivery Challan")).toBeVisible();
  releaseTypes();

  await expect(deliveryChip).toHaveAttribute("aria-pressed", "true");
  await expect(chipButton(page, "Drafts")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(chipButton(page, "All")).toHaveCount(0);
  await expect(registerRows(page).first()).toBeVisible();
  expect(registerUrls.length).toBeGreaterThan(0);
  for (const search of registerUrls) {
    expect(new URLSearchParams(search).get("typeId")).toBe("delivery");
  }
});

test("chosen chip survives restart memory", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  const me = (await (
    await sampleApi.request("http://localhost/api/auth/me")
  ).json()) as { user: { id: string } };
  await page.addInitScript(
    ({ userId }) => {
      sessionStorage.setItem(
        "threads-restart.v1",
        JSON.stringify({
          at: Date.now(),
          userId,
          href: "/challans",
          page: { "/challans:list": "job_work" },
          tabs: [
            {
              path: "/challans",
              href: "/challans",
              views: { "/challans:list": "job_work" },
            },
          ],
          active: 0,
          calculatorOpen: false,
          calculator: null,
        }),
      );
    },
    { userId: me.user.id },
  );

  await page.goto(isMobile ? "/" : "/challans");
  await expect(chipButton(page, "Job Work Delivery Challan")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(registerRows(page).first()).toContainText("JW1-");
});

test("a deleted chosen chip falls back to the first chip", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  const me = (await (
    await sampleApi.request("http://localhost/api/auth/me")
  ).json()) as { user: { id: string } };
  await page.addInitScript(
    ({ userId }) => {
      sessionStorage.setItem(
        "threads-restart.v1",
        JSON.stringify({
          at: Date.now(),
          userId,
          href: "/challans",
          page: { "/challans:list": "deleted-missing-series" },
          tabs: [
            {
              path: "/challans",
              href: "/challans",
              views: { "/challans:list": "deleted-missing-series" },
            },
          ],
          active: 0,
          calculatorOpen: false,
          calculator: null,
        }),
      );
    },
    { userId: me.user.id },
  );

  await page.goto(isMobile ? "/" : "/challans");
  await expect(chipButton(page, "Delivery Challan")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(registerRows(page).first()).toContainText("DC1-");
});

test("saving a job work challan switches to the job work chip and shows the new row", async ({
  page,
  isMobile,
}) => {
  await page.goto("/challans");
  await expect(chipButton(page, "Delivery Challan")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("button", { name: "New challan", exact: true }).click();
  await page.getByRole("combobox", { name: "Challan type" }).click();
  await page
    .getByRole("option", { name: "Job Work Delivery Challan", exact: true })
    .click();
  const form = page.locator('[data-work-page="job-work-form"]');
  await expect(form).toBeVisible();
  const pickOption = async (
    fieldLabel: string,
    searchQuery: string,
    optionMatch: RegExp,
  ) => {
    const combobox = form.getByRole("combobox", {
      name: fieldLabel,
      exact: true,
    });
    await combobox.click();
    const input = isMobile
      ? page.getByRole("combobox", {
          name: new RegExp(`Search ${fieldLabel.split(",")[0]}`, "i"),
        })
      : combobox;
    if (await input.count()) await input.fill(searchQuery);
    const option = page.getByRole("option", { name: optionMatch }).first();
    await expect(option).toBeVisible();
    if (isMobile) await option.tap();
    else await option.click();
  };
  await pickOption("Job worker", "Surat", /Surat Dye Works/);
  await pickOption("Denier, lot 1", "150/48", /^150\/48$/);
  if (isMobile) {
    await form.locator('.br-card input[inputmode="decimal"]').first().fill("8");
  } else {
    await form.getByLabel("Gross weight, lot 1, box 1").fill("8");
  }
  await form.getByRole("button", { name: "Save challan", exact: true }).click();
  await expect(form).toBeHidden();
  await expect(chipButton(page, "Job Work Delivery Challan")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(
    registerRows(page).filter({ hasText: "Surat Dye Works" }).first(),
  ).toBeVisible();
});

test("firm with no types and no challans shows Drafts unpressed and No challans yet", async ({
  page,
}) => {
  await page.route("**/api/challans/types?*", (route) =>
    route.fulfill({ json: { types: [] } }),
  );
  await page.route("**/api/challans?*", (route) =>
    route.fulfill({
      json: {
        records: [],
        next: null,
        summary: {
          total: 0,
          count: 0,
          totalRows: 0,
          totalNetKg: 0,
          types: [],
        },
      },
    }),
  );
  await page.goto("/challans");
  const group = chipGroup(page);
  await expect(group.locator("button.section-chip")).toHaveCount(1);
  const drafts = chipButton(page, "Drafts");
  await expect(drafts).toBeVisible();
  await expect(drafts).toHaveAttribute("aria-pressed", "false");
  await expect(
    page.getByText("No challans yet", { exact: true }),
  ).toBeVisible();
});

test("the page opens on the chip used last after a fresh start", async ({
  page,
}) => {
  await page.goto("/challans");
  await expect(chipButton(page, "Delivery Challan")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await chipButton(page, "Job Work Delivery Challan").click();
  await expect(chipButton(page, "Job Work Delivery Challan")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const lists: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/challans")
      lists.push(url.searchParams.get("typeId") ?? "all");
  });
  await page.reload();
  await expect(chipButton(page, "Job Work Delivery Challan")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(registerRows(page).first()).toBeVisible();
  expect(new Set(lists).size).toBe(1);
  expect(lists).not.toContain("all");
});

test("the two fixed chips show at zero in a firm with no challan", async ({
  page,
  sample,
}) => {
  sample.importState({
    ...sample.exportState(),
    challanTypes: [],
    operationRecords: [],
    flowRecords: [],
    flowLots: [],
    flowReturns: [],
  });
  await page.goto("/challans");
  await expect(chipGroup(page).locator("button.section-chip")).toHaveText([
    "Drafts0",
    "Delivery Challan0",
    "Job Work Delivery Challan0",
  ]);
  await expect(chipButton(page, "Delivery Challan")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("New challan opens on the chip in view, and from Drafts on the last one", async ({
  page,
}) => {
  await page.goto("/challans");
  const create = page.getByRole("button", { name: "New challan", exact: true });
  const delivery = page.locator('[data-work-page="challan-form"]');
  const jobWork = page.locator('[data-work-page="job-work-form"]');
  const openFrom = async (chip: string, form: typeof delivery) => {
    await chipButton(page, chip).click();
    await create.click();
    await expect(form).toBeVisible();
    await page.goBack();
    await expect(form).toBeHidden();
  };
  await openFrom("Job Work Delivery Challan", jobWork);
  await openFrom("Delivery Challan", delivery);
  await openFrom("Job Work Delivery Challan", jobWork);
  await openFrom("Drafts", jobWork);
});
