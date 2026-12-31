import { addOpenOrders } from "./fixtures/app";
import {
  test as base,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import { createSampleApi } from "../fixtures/sample-api";
import { serveSampleApi } from "./fixtures/serve-api";

const test = base.extend<{ sampleApi: ReturnType<typeof createSampleApi> }>({
  sampleApi: async ({}, use) => use(createSampleApi()),
});

const companyTrigger =
  ".shell-nav-drawer .company-switcher:visible, .shell-sidebar .company-switcher:visible";

async function companyControl(page: Page) {
  if (
    (page.viewportSize()?.width ?? 1440) < 768 &&
    !(await page.locator(".shell-nav-drawer").isVisible())
  ) {
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  }
  return page.locator(companyTrigger);
}

async function expectCompanyName(page: Page, name: string) {
  // A firm change remounts the workspace and closes the phone drawer.
  await expect(page.locator(".company-switcher").first()).toHaveAttribute(
    "aria-label",
    `Company: ${name}`,
  );
  // Wait for it to be gone: a drawer on its way out still counts as open.
  if ((page.viewportSize()?.width ?? 1440) < 768)
    await expect(page.locator(".shell-nav-drawer")).toBeHidden();
  const trigger = await companyControl(page);
  await expect(trigger).toHaveAccessibleName(`Company: ${name}`);
  return trigger;
}

test("closing the phone company picker returns to the open drawer", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone company picker");
  await page.goto("/orders");
  await (await companyControl(page)).click();
  const picker = page.getByRole("dialog", { name: "Choose company" });
  await expect(picker).toBeVisible();
  await picker.getByRole("button", { name: "Close", exact: true }).click();
  await expect(picker).toBeHidden();
  await expect(page.locator(".shell-nav-drawer")).toBeVisible();
});

async function expectTextFits(locator: Locator) {
  const issues = await locator.evaluate((element) => {
    const failures: string[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      if (
        node.textContent?.trim() &&
        node.parentElement?.getClientRects().length
      ) {
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          let parent: HTMLElement | null = node.parentElement;
          while (parent) {
            const style = getComputedStyle(parent);
            const box = parent.getBoundingClientRect();
            const check =
              parent === element ||
              /(hidden|clip|auto|scroll)/.test(
                `${style.overflowX} ${style.overflowY}`,
              );
            if (
              check &&
              (rect.left < box.left - 1 ||
                rect.right > box.right + 1 ||
                rect.top < box.top - 1 ||
                rect.bottom > box.bottom + 1)
            )
              failures.push(node.textContent.trim());
            if (parent === element) break;
            parent = parent.parentElement;
          }
        }
      }
      node = walker.nextNode();
    }
    return failures;
  });
  expect(issues).toEqual([]);
}

test.beforeEach(async ({ page, sampleApi }) => {
  await serveSampleApi(page, sampleApi);
});

test("the order toolbar lines up on wide and phone floating controls never overlap", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  const create = page.getByRole("button", { name: "New order", exact: true });
  await expect(
    page
      .locator(
        ".orders-list-line:not([aria-hidden]), .orders-list-card:not([aria-hidden])",
      )
      .first(),
  ).toBeVisible();
  if (!isMobile) {
    const controls = [
      page.getByRole("searchbox", { name: "Search orders" }),
      page.getByRole("combobox", { name: "Sort records" }),
      page.getByRole("button", { name: "Filters", exact: true }),
      create,
    ];
    const centers: number[] = [];
    for (const control of controls) {
      const box = await control.boundingBox();
      if (!box) throw new Error("Expected every toolbar control to be visible");
      centers.push(box.y + box.height / 2);
    }
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(2);
    return;
  }
  const floating = [
    page.getByRole("button", { name: "Filter and sort", exact: true }),
    create,
  ];
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Expected a viewport");
  // The floating circles mount just after the first rows, so the geometry is
  // read once all three have settled.
  await expect(async () => {
    let right = 0;
    for (const control of floating) {
      const box = await control.boundingBox();
      if (!box)
        throw new Error("Expected every floating control to be visible");
      // Left to right without touching, each a full touch target on screen.
      expect(box.x).toBeGreaterThanOrEqual(right);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
      right = box.x + box.width;
    }
    expect(right).toBeLessThanOrEqual(viewport.width);
  }).toPass({ timeout: 10_000 });

  await floating[0].click();
  const filterSheet = page.getByRole("dialog", {
    name: "Filter and sort",
    exact: true,
  });
  await expect(filterSheet.getByText("Sort by", { exact: true })).toBeVisible();
  await filterSheet.getByRole("button", { name: "Close", exact: true }).click();
  await expect(filterSheet).toBeHidden();
});

test("phone quick dates stay whole and on one line at larger text", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone date sheet");
  await page.goto("/orders?task=new");
  await page.getByRole("button", { name: /^Choose order date,/ }).click();
  const sheet = page.getByRole("dialog", {
    name: "Choose order date",
    exact: true,
  });
  await expect(sheet).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--text-scale", "1.5");
  });
  const quickDates = sheet.getByRole("group", { name: "Quick dates" });
  for (const label of ["Yesterday", "Today", "Tomorrow"]) {
    const shortcut = quickDates.getByRole("button", { name: label });
    await expectTextFits(shortcut);
    const lines = await shortcut.evaluate((element) => {
      const text = element.lastChild;
      if (!text) throw new Error("Missing shortcut label");
      const range = document.createRange();
      range.selectNodeContents(text);
      return range.getClientRects().length;
    });
    expect(lines).toBe(1);
  }
});

test("compact values, wrapped values, actions and suffixes stay readable at doubled text size", async ({
  page,
}) => {
  await page.goto("/tests/ui/fixtures/controls.html");
  await page.getByRole("combobox", { name: "Compact kilograms" }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  for (const textSize of [16, 32]) {
    await page.evaluate(
      (size) => (document.documentElement.style.fontSize = `${size}px`),
      textSize,
    );
    for (const selector of [
      '[data-slot="select-value"]',
      '[data-slot="input-group-addon"]',
      'button[data-slot="button"]',
    ]) {
      for (const control of await page.locator(selector).all())
        await expectTextFits(control);
    }
    await page
      .getByRole("combobox", { name: "Wrapped selected value" })
      .click();
    const option = page.getByRole("option").first();
    await expectTextFits(option);
    await page.keyboard.press("Escape");
  }
});

test("challan tare controls, weight headings and suffixes fit every skin and larger text", async ({
  page,
  isMobile,
}) => {
  await page.goto("/challans?task=new");
  const form = page.locator(`[data-work-page="challan-form"]`);
  const addTare = form.getByRole("button", { name: "Add tare", exact: true });
  await expect(addTare).toBeVisible();
  const addonsIn = (scope: Locator) =>
    scope.locator('[data-slot="input-group-addon"]');
  const checkAcrossSkins = async (check: () => Promise<void>) => {
    for (const textSize of [16, 32]) {
      await page.evaluate(
        (size) => (document.documentElement.style.fontSize = `${size}px`),
        textSize,
      );
      for (const skin of ["indigo", "blue", "green", "slate", "black"]) {
        for (const dark of [false, true]) {
          await page.evaluate(
            ({ skin, dark }) => {
              document.documentElement.dataset.skin = skin;
              document.documentElement.classList.toggle("dark", dark);
            },
            { skin, dark },
          );
          await check();
        }
      }
    }
    await page.evaluate(
      () => (document.documentElement.style.fontSize = "16px"),
    );
  };
  if (isMobile) {
    const boxLabels = form.locator('.br-card [data-slot="field-label"]');
    await expect(boxLabels.filter({ hasText: "Gross kg" })).toHaveCount(1);
    await checkAcrossSkins(async () => {
      await expectTextFits(addTare);
      for (const label of await boxLabels.all()) await expectTextFits(label);
    });
    // Custom challan rows carry the unit suffixes inside their sheet.
    await form
      .getByRole("combobox", { name: "Challan type", exact: true })
      .click();
    await page
      .getByRole("option", { name: "Custom challan", exact: true })
      .click();
    await form.getByRole("button", { name: "Add item", exact: true }).click();
    const suffixScope = page.getByRole("dialog", {
      name: "Add item",
      exact: true,
    });
    await expect(suffixScope).toBeVisible();
    const addons = addonsIn(suffixScope);
    await expect(addons.filter({ hasText: "kg" })).not.toHaveCount(0);
    await expect(addons.filter({ hasText: "cones" })).not.toHaveCount(0);
    await checkAcrossSkins(async () => {
      for (const suffix of await addons.all()) await expectTextFits(suffix);
    });
  } else {
    // Wide keeps the units in the column headings and the weight inputs plain.
    const headings = form
      .getByRole("group", { name: "Yarn and boxes" })
      .getByRole("table")
      .getByRole("columnheader")
      .filter({ hasNotText: "Actions" });
    await expect(headings.filter({ hasText: "Gross kg" })).toHaveCount(1);
    await expect(headings.filter({ hasText: "Cones" })).toHaveCount(1);
    await checkAcrossSkins(async () => {
      await expectTextFits(addTare);
      for (const heading of await headings.all()) await expectTextFits(heading);
    });
  }
});

test("company dropdown keeps every option after switching and keyboard selection, and a company added from Masters appears in it", async ({
  page,
}) => {
  await page.goto("/orders");
  const trigger = await companyControl(page);
  for (let index = 0; index < 8; index++) {
    await trigger.click();
    await expect(page.getByRole("option")).toHaveCount(2);
    await expect(page.getByRole("option").first()).toBeVisible();
    const chosen = index % 2 === 0 ? "Second test company" : "Kataria Syntex";
    if (index % 3 === 0) {
      await expect(
        page
          .locator(
            '[data-slot="select-content"]:focus, [data-slot="select-content"] :focus',
          )
          .first(),
      ).toBeVisible();
      await page.keyboard.press("Home");
      if (chosen === "Second test company")
        await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
    } else
      await page.getByRole("option", { name: chosen, exact: true }).click();
    await expectCompanyName(page, chosen);
  }
  await trigger.click();
  const menu = page.locator('[data-slot="select-content"]:visible');
  await expect(menu).toBeVisible();
  await expect(
    menu.getByRole("button", { name: "Add company", exact: true }),
  ).toHaveCount(0);
  await expect(menu.locator(".ui-menu-add-row")).toHaveCount(0);
  // Escape belongs to the menu only once the menu holds the focus.
  await expect(
    page
      .locator(
        '[data-slot="select-content"]:focus, [data-slot="select-content"] :focus',
      )
      .first(),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  // Adding a company stays on Masters > Companies; the new company joins the
  // switcher list without changing the active company.
  await page.goto("/masters?list=company");
  await page.getByRole("button", { name: "Add company", exact: true }).click();
  const form = page.locator('[data-work-page="master-form"]');
  await expect(form).toBeVisible();
  await expect(
    form.getByRole("heading", { name: "Add company", exact: true }),
  ).toBeVisible();
  await form
    .getByLabel("Name", { exact: true })
    .fill("Third company for regression");
  await form.getByRole("button", { name: "Add company", exact: true }).click();
  await expect(form).toBeHidden();
  const nextTrigger = await companyControl(page);
  await nextTrigger.click();
  await expect(page.getByRole("option")).toHaveCount(3);
  await expect(
    page.getByRole("option", {
      name: "Third company for regression",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("option", { name: "Kataria Syntex", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
});

test("long company lists stay complete across scrolling, navigation and phone/wide changes", async ({
  page,
  sampleApi,
}) => {
  await addOpenOrders(sampleApi, 6);
  const names = Array.from(
    { length: 24 },
    (_, index) =>
      `ZZ Company ${String(index + 1).padStart(2, "0")} for yarn packaging and dyeing ${"x".repeat(64)}`,
  );
  for (const name of names) {
    const result = await sampleApi.request(
      "http://test.test/api/masters/company",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "company", name }),
      },
    );
    expect(result.status).toBe(201);
  }
  await page.setViewportSize({
    width: page.viewportSize()?.width ?? 1440,
    height: 420,
  });
  await page.goto("/orders");
  const initialWidth = page.viewportSize()?.width ?? 1440;
  const search = page.getByRole("searchbox", {
    name: "Search orders",
    includeHidden: true,
  });
  if (initialWidth >= 768) await expect(search).toBeVisible();
  await expect(page.getByText(/Shah Textiles/).first()).toBeVisible();
  // The page scrolls the register on every layout.
  const parentScroll = page.locator(".shell-scroll:visible").first();
  await parentScroll.evaluate((element) => {
    element.scrollTop = 180;
  });
  const savedPosition = await parentScroll.evaluate(
    (element) => element.scrollTop,
  );
  // The 420px-tall viewport leaves about 94px of scroll range on Orders.
  expect(savedPosition).toBeGreaterThan(50);
  await (await companyControl(page)).click();
  // Even with >4 companies, Select opens as a bounded popup/island list rather
  // than replacing the workspace with a full choice page.
  await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
  const initialSurface =
    initialWidth < 768
      ? page.getByRole("dialog", { name: "Choose company", exact: true })
      : page.locator('[data-slot="select-content"]:visible');
  await expect(initialSurface).toBeVisible();
  if (initialWidth >= 768) await expect(search).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(initialSurface).toBeHidden();
  await expect
    .poll(() => parentScroll.evaluate((element) => element.scrollTop))
    .toBeCloseTo(savedPosition, 0);
  for (const width of [
    initialWidth,
    initialWidth < 768 ? 1024 : 390,
    initialWidth,
  ]) {
    await page.setViewportSize({ width, height: 900 });
    const phone = width < 768;
    const trigger = await companyControl(page);
    await trigger.click();
    await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
    const surface = phone
      ? page.getByRole("dialog", { name: "Choose company", exact: true })
      : page.locator('[data-slot="select-content"]:visible');
    await expect(surface).toBeVisible();
    if (!phone)
      await expect(
        page.getByRole("heading", {
          name: "Orders",
          exact: true,
          level: 2,
          includeHidden: true,
        }),
      ).toBeVisible();
    const options = page.getByRole("option");
    await expect(options).toHaveCount(26);
    const last = page.getByRole("option", {
      name: names[23] ?? "Company 24",
      exact: true,
    });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await expectTextFits(last);
    const optionSearch = surface.getByRole("searchbox", {
      name: "Search options",
    });
    await optionSearch.click();
    await optionSearch.fill("ZZ Company 24");
    await expect(options).toHaveCount(1);
    await last.click();
    await expectCompanyName(page, names[23] ?? "Company 24");
    await trigger.click();
    await expect(options).toHaveCount(26);
    await expect(last).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Escape");
    await expect(surface).toBeHidden();
    await expect(trigger).toBeFocused();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await (await companyControl(page)).click();
  await expect(page.getByRole("option")).toHaveCount(26);
  await page
    .getByRole("option", { name: "Second test company", exact: true })
    .click();
  await expectCompanyName(page, "Second test company");
  const drawer = page.locator(".shell-nav-drawer");
  if (await drawer.isVisible()) await page.keyboard.press("Escape");
  // A menu still sliding away would hand over a control that then leaves.
  await expect(drawer).toBeHidden();
  await expect(
    page.locator(".mobile-shell-header .shell-page-topic"),
  ).toHaveText("Orders");
  const trigger = await companyControl(page);
  await expect(trigger).toHaveAccessibleName("Company: Second test company");
  await trigger.click();
  await expect(page.getByRole("option")).toHaveCount(26);
  await expect(
    page.getByRole("option", { name: "Second test company", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  const sheet = page.getByRole("dialog", {
    name: "Choose company",
    exact: true,
  });
  await expect(
    sheet.getByRole("button", { name: "Add company", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
});

test("master fields reset visible searches, retain all options and wrap long names", async ({
  page,
  sampleApi,
  isMobile,
}) => {
  const longName = `Packaging and dyeing yarn supplier ${"LongSupplierName".repeat(5)}`;
  const created = await sampleApi.request(
    "http://test.test/api/masters/party",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "party",
        name: longName,
        locations: [],
      }),
    },
  );
  expect(created.status).toBe(201);
  await page.goto("/challans?task=new");
  const form = page.locator(`[data-work-page="challan-form"]`);
  const party = form.getByRole("combobox", {
    name: "Party",
    exact: true,
  });
  await party.fill("Shah");
  await expect(
    page.getByRole("option").filter({ hasText: "Shah Textiles" }),
  ).toHaveCount(1);
  const shah = page.getByRole("option").filter({ hasText: "Shah Textiles" });
  if (isMobile) await shah.tap();
  else await shah.click();
  await expect(party).toHaveValue("Shah Textiles");
  // Picking a name resets the search and keeps every option available.
  await party.click();
  await expect(
    page.getByRole("option", { name: "Shreeji Yarns", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  // A long name wraps inside its option row instead of clipping.
  await party.fill("Packaging and dyeing yarn supplier");
  const longOption = page
    .getByRole("option")
    .filter({ hasText: "Packaging and dyeing yarn supplier" });
  await expect(longOption).toHaveCount(1);
  await expectTextFits(longOption);
  if (isMobile) await longOption.tap();
  else await longOption.click();
  await expect(party).toHaveValue(longName);
  // A name nobody carries shows the empty state and never offers to create it.
  const missingName = "A new yarn packaging customer";
  await party.fill(missingName);
  await expect(page.getByRole("option", { name: /^Add / })).toHaveCount(0);
  await expect(page.getByText("No matches.", { exact: true })).toBeVisible();
  // Closing without picking restores the picked party, never the draft text.
  await page.keyboard.press("Escape");
  await expect(party).toHaveValue(longName);
});

test("sort pickers open as in-context lists that keep the register and draft visible; Escape returns focus", async ({
  page,
  isMobile,
}) => {
  await page.goto("/orders");
  const phone = isMobile;
  // Wide keeps a register search draft behind the list. Phone has no register
  // field of its own, so only the wide path has words to keep.
  const search = page.getByRole("searchbox", {
    name: "Search orders",
    includeHidden: true,
  });
  if (!phone) await search.fill("sort-draft-query");
  // On phone the floating Filter / Sort circle beside the Search circle opens
  // the sheet whose sort list sits inside it.
  if (phone)
    await page
      .getByRole("button", { name: "Filter and sort", exact: true })
      .click();
  const sortTrigger = phone
    ? page
        .getByRole("dialog", { name: "Filter and sort", exact: true })
        .getByRole("combobox", { name: "Sort by", exact: true })
    : page.getByRole("combobox", { name: "Sort records", exact: true });
  await expect(sortTrigger).toBeVisible();
  await sortTrigger.click();
  // Even with >4 sort options, Select opens as a wide popup or phone island
  // rather than replacing the register with a choice page.
  await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
  // A phone choice names its own island from the bar title.
  const surface = phone
    ? page.getByRole("dialog", { name: "Sort by", exact: true })
    : page.locator('[data-slot="select-content"]:visible');
  await expect(surface).toBeVisible();
  if (!phone) {
    await expect(search).toBeVisible();
    await expect(search).toHaveValue("sort-draft-query");
  }
  // Escape dismisses without changing the selection and returns focus.
  await page.keyboard.press("Escape");
  await expect(surface).toBeHidden();
  await expect(sortTrigger).toBeFocused();
  // Reopen and choose with keyboard navigation.
  await sortTrigger.click();
  await expect(surface).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(surface).toBeHidden();
  await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
  if (!phone) {
    await expect(search).toBeVisible();
    await expect(search).toHaveValue("sort-draft-query");
  }
  await expect(sortTrigger).toBeFocused();
});

test("wide sort menus have room for full labels and stay inside the viewport", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Anchored sort menu");
  await page.setViewportSize({ width: 820, height: 740 });
  await page.goto("/orders");
  const sort = page.getByRole("combobox", { name: "Sort records" });
  await sort.click();
  const menu = page.locator('[data-slot="select-content"]:visible');
  const option = menu.getByRole("option", {
    name: "Due date: earliest first",
    exact: true,
  });
  await option.scrollIntoViewIfNeeded();
  const wrapped = await option.evaluate((element) => {
    const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const lines = new Set<number>();
    while (text.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(text.currentNode);
      for (const rect of range.getClientRects()) {
        if (rect.width) lines.add(Math.round(rect.top));
      }
    }
    return lines.size > 1;
  });
  expect(wrapped).toBe(false);
  expect((await menu.boundingBox())?.width).toBeGreaterThan(
    (await sort.boundingBox())?.width ?? 0,
  );

  for (const scale of [1, 2]) {
    await page.evaluate((value) => {
      document.documentElement.style.setProperty("--text-scale", String(value));
    }, scale);
    await option.scrollIntoViewIfNeeded();
    await expectTextFits(option);
    const box = await menu.boundingBox();
    if (!box) throw new Error("Expected the sort menu to remain visible");
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(820);
  }
});

test("fields use one focus edge in every skin and retain error feedback", async ({
  page,
}, testInfo) => {
  await page.goto("/tests/ui/fixtures/controls.html");
  await page.evaluate(() => {
    const section = document.createElement("section");
    section.setAttribute("aria-label", "Text fields");
    section.style.cssText =
      "display:grid;gap:var(--space-grid);width:14rem;max-width:100%";
    const input = document.createElement("input");
    input.className =
      "ui-input rounded-(--radius-control) border border-input bg-card px-(--control-px) text-foreground outline-none";
    input.setAttribute("aria-label", "Plain input");
    input.defaultValue = "test";
    const textarea = document.createElement("textarea");
    textarea.dataset.slot = "textarea";
    textarea.className =
      "min-h-[calc(var(--control-h)*2)] rounded-(--radius-control) border border-input bg-card px-(--control-px) py-2 text-foreground outline-none";
    textarea.setAttribute("aria-label", "Plain textarea");
    textarea.defaultValue = "test";
    section.append(input, textarea);
    document.querySelector("main")?.append(section);
  });
  const input = page.getByRole("textbox", { name: "Plain input", exact: true });
  const textarea = page.getByRole("textbox", {
    name: "Plain textarea",
    exact: true,
  });
  const weight = page.getByRole("textbox", { name: "Weight", exact: true });
  const group = page.locator('[data-slot="input-group"]');
  const select = page.getByRole("combobox", { name: "Wrapped selected value" });
  const fields = [
    { painted: input, focus: input },
    { painted: textarea, focus: textarea },
    { painted: select, focus: select },
    { painted: group, focus: weight },
  ];

  const tokens = async () =>
    page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.display = "none";
      probe.style.color = "var(--ring)";
      probe.style.borderColor = "var(--destructive)";
      document.body.append(probe);
      const style = getComputedStyle(probe);
      const values = {
        ring: style.color,
        destructive: style.borderTopColor,
        foreground: "",
      };
      probe.style.color = "var(--foreground)";
      values.foreground = style.color;
      probe.remove();
      return values;
    });
  const readField = async (locator: Locator) =>
    locator.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        rect: element.getBoundingClientRect().toJSON(),
        borderToken: style.getPropertyValue("--border-w").trim(),
        borderWidth: style.borderTopWidth,
        borderColor: style.borderTopColor,
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
        outlineOffset: style.outlineOffset,
        outlineColor: style.outlineColor,
        boxShadow: style.boxShadow,
      };
    });
  const checkField = async (
    field: { painted: Locator; focus: Locator },
    width: string,
    color: string,
  ) => {
    await expect
      .poll(() =>
        field.painted.evaluate((element) =>
          getComputedStyle(element).getPropertyValue("--border-w").trim(),
        ),
      )
      .toBe(width);
    // Chromium snaps a fractional resting border down to a whole CSS pixel.
    // Compare it with a probe of the specified width so Bold checks the real
    // 1.5px token without hiding that browser behavior.
    const restingCssWidth = await page.evaluate((tokenWidth) => {
      const probe = document.createElement("div");
      probe.style.borderStyle = "solid";
      probe.style.borderTopWidth = tokenWidth;
      document.body.append(probe);
      const resolved = getComputedStyle(probe).borderTopWidth;
      probe.remove();
      return resolved;
    }, width);
    await expect(field.painted).toHaveCSS("border-top-width", restingCssWidth);
    await expect
      .poll(() =>
        field.painted.evaluate((element) =>
          getComputedStyle(element).getPropertyValue("--field-focus-w").trim(),
        ),
      )
      .toBe("2px");
    const resting = await readField(field.painted);
    expect(resting.borderToken).toBe(width);
    expect(resting.borderWidth).toBe(restingCssWidth);
    await field.focus.focus();
    await expect(field.focus).toBeFocused();
    await expect(field.painted).toHaveCSS("outline-style", "solid");
    await expect(field.painted).toHaveCSS("outline-width", "2px");
    await expect(field.painted).toHaveCSS("outline-offset", "-2px");
    await expect(field.painted).toHaveCSS("outline-color", color);
    await expect(field.painted).toHaveCSS("border-top-color", color);
    await expect(field.painted).toHaveCSS("box-shadow", "none");
    const focused = await readField(field.painted);
    expect(focused.rect).toEqual(resting.rect);
    expect(focused.outlineColor).toBe(focused.borderColor);
  };

  for (const skin of ["indigo", "blue", "green", "slate", "black"]) {
    for (const dark of [false, true]) {
      await page.evaluate(
        ({ skin, dark }) => {
          document.documentElement.dataset.skin = skin;
          document.documentElement.classList.toggle("dark", dark);
        },
        { skin, dark },
      );
      const { ring } = await tokens();
      for (const field of fields) await checkField(field, "1px", ring);
      await expect(weight).toHaveCSS("outline-style", "none");
      await expect(weight).toHaveCSS("box-shadow", "none");
    }
  }

  const { destructive } = await tokens();
  await weight.evaluate((element) =>
    element.setAttribute("aria-invalid", "true"),
  );
  await checkField({ painted: group, focus: weight }, "1px", destructive);
  await expect(weight).toHaveCSS("outline-style", "none");
  await expect(weight).toHaveCSS("box-shadow", "none");
  await page.screenshot({
    path: testInfo.outputPath("field-focus-invalid.png"),
    fullPage: true,
  });
  await weight.evaluate((element) => element.removeAttribute("aria-invalid"));
  await page.screenshot({
    path: testInfo.outputPath("field-focus.png"),
    fullPage: true,
  });

  for (const contrast of ["high", "max"]) {
    await page.evaluate((value) => {
      document.documentElement.dataset.contrast = value;
    }, contrast);
    const { ring, foreground } = await tokens();
    if (contrast === "max") expect(ring).toBe(foreground);
    const width = contrast === "max" ? "1.5px" : "1px";
    for (const field of fields) await checkField(field, width, ring);
    await expect(weight).toHaveCSS("outline-style", "none");
    await expect(weight).toHaveCSS("box-shadow", "none");
    await page.screenshot({
      path: testInfo.outputPath(`field-focus-${contrast}.png`),
      fullPage: true,
    });
  }
  await page.evaluate(() => {
    delete document.documentElement.dataset.contrast;
  });
  await page.emulateMedia({ forcedColors: "active" });
  const highlight = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.color = "Highlight";
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  for (const field of fields) {
    await expect(field.painted).toHaveCSS("border-top-width", "1px");
    const resting = await readField(field.painted);
    await field.focus.focus();
    await expect(field.painted).toHaveCSS("outline-style", "solid");
    await expect(field.painted).toHaveCSS("outline-width", "2px");
    await expect(field.painted).toHaveCSS("outline-offset", "-2px");
    await expect(field.painted).toHaveCSS("border-top-color", highlight);
    await expect(field.painted).toHaveCSS("outline-color", highlight);
    await expect(field.painted).toHaveCSS("box-shadow", "none");
    expect((await readField(field.painted)).rect).toEqual(resting.rect);
  }
  await page.screenshot({
    path: testInfo.outputPath("field-focus-forced-colors.png"),
    fullPage: true,
  });
  await page.emulateMedia({ forcedColors: "none" });

  await weight.evaluate((element) => element.setAttribute("disabled", ""));
  await expect(group).toHaveCSS("opacity", "0.45");
});
