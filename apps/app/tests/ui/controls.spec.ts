import {
  test as base,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import { createDemoApi } from "../../scripts/demo/api";
import { createDemoRecords } from "../../scripts/demo/content/records";
import { serveDemoApi } from "./fixtures/demo-api";

const test = base.extend<{ demoApi: ReturnType<typeof createDemoApi> }>({
  demoApi: async ({}, use) => use(createDemoApi()),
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
  const trigger = await companyControl(page);
  await expect(trigger).toHaveAccessibleName(`Company: ${name}`);
  return trigger;
}

test("the phone company picker blurs the open drawer behind it and drops blur under high contrast", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Phone company picker");
  await page.goto("/raw-material");
  await (await companyControl(page)).click();
  const picker = page.getByRole("dialog", { name: "Choose company" });
  const backdrop = page.locator(
    '[data-slot="field-action-sheet-overlay"]:visible',
  );
  await expect(picker).toBeVisible();
  // Phone choice sheets soften the screen behind `--overlay-backdrop-filter`
  // while keeping the sheet panel itself sharp; high contrast drops blur cleanly.
  await expect(backdrop).toHaveCSS("backdrop-filter", /^blur\(/);
  await expect(picker).toHaveCSS("filter", "none");
  await expect(page.locator(".shell-nav-drawer")).toHaveCSS("filter", "none");

  await page.emulateMedia({ contrast: "more" });
  await expect(backdrop).toHaveCSS("backdrop-filter", "none");
  await expect(picker).toBeVisible();
  await expect(picker).toHaveCSS("filter", "none");
  await expect(page.locator(".shell-nav-drawer")).toHaveCSS("filter", "none");
  await picker.getByRole("button", { name: "Close", exact: true }).click();
  await expect(picker).toBeHidden();
  await expect(backdrop).toBeHidden();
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

test.beforeEach(async ({ page, demoApi }) => {
  await serveDemoApi(page, demoApi);
});

test("register controls, page actions and phone sheet headers stay aligned", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  if (isMobile) {
    // Phone has no register field of its own: the circle opens the Search page
    // already narrowed to this register, and its field names that category.
    await page.locator(".mobile-search-circle").click();
    await expect(
      page.getByRole("dialog", { name: "Search" }).getByRole("combobox", {
        name: "Search",
      }),
    ).toHaveAttribute("placeholder", "Search receipts");
    await page
      .getByRole("button", { name: "Exit search", exact: true })
      .click();
  } else {
    await expect(
      page.getByRole("searchbox", { name: "Search raw material entries" }),
    ).toHaveAttribute("placeholder", "Search receipts");
  }
  const sort = page.getByRole("combobox", { name: "Sort records" });
  const filters = page.getByRole("button", {
    name: isMobile ? "Filter and sort" : "Filters",
    exact: true,
  });
  const create = page.getByRole("button", { name: "New receipt", exact: true });
  const heading = page.getByRole("heading", {
    name: "Raw material",
    exact: true,
  });
  const expectCentersAligned = async (first: Locator, second: Locator) => {
    const [a, b] = await Promise.all([
      first.boundingBox(),
      second.boundingBox(),
    ]);
    if (!a || !b) throw new Error("Expected both controls to be visible");
    expect(Math.abs(a.y + a.height / 2 - b.y - b.height / 2)).toBeLessThan(2);
  };
  if (isMobile) {
    await expect(create).toHaveCSS("position", "fixed");
    const before = await create.boundingBox();
    if (!before) throw new Error("Expected create action to be visible");
    expect(before.height).toBeGreaterThanOrEqual(44);
    expect(before.width).toBeGreaterThan(before.height);
    const label = await create.locator("span").boundingBox();
    if (!label) throw new Error("Expected action label to be visible");
    expect(label.width).toBeGreaterThan(20);
    expect(label.height).toBeGreaterThan(10);
    const placement = await create.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        right: window.innerWidth - rect.right,
        bottom: window.innerHeight - rect.bottom,
        expectedRight: parseFloat(style.right),
        expectedBottom: parseFloat(style.bottom),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(Math.abs(placement.right - placement.expectedRight)).toBeLessThan(2);
    expect(Math.abs(placement.bottom - placement.expectedBottom)).toBeLessThan(
      2,
    );
    expect(placement.overflow).toBeLessThanOrEqual(0);
    await page
      .locator(".shell-scroll:visible")
      .first()
      .evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
    // A downward scroll folds the capsule into an icon circle. The fold is a
    // state, not motion, so it holds under reduced motion too: the trailing and
    // bottom edges stay on their pixels and the width closes to the one phone
    // control box every floating circle uses.
    await expect(
      page
        .locator('.mobile-primary-action-host[data-scroll-direction="down"]')
        .first(),
    ).toHaveCount(1);
    const after = await create.boundingBox();
    if (!after) throw new Error("Expected the folded action to stay visible");
    expect(after.x + after.width).toBeCloseTo(before.x + before.width, 0);
    expect(after.y + after.height).toBeCloseTo(before.y + before.height, 0);
    const circle = await page.locator(".mobile-search-circle").boundingBox();
    if (!circle) throw new Error("Expected the search circle to be visible");
    expect(after.width).toBeCloseTo(circle.height, 0);
    expect(after.height).toBeCloseTo(before.height, 0);
    // Phone has no register search in its toolbar, so the List/Board switch
    // and the compact Filter or Sort button share one page row: the switch at
    // the start edge, the button at the end.
    await expect(page.locator(".register-search")).toHaveCount(0);
    const view = page.locator(".register-toolbar .register-view-control");
    const [viewBox, filterBox] = await Promise.all([
      view.boundingBox(),
      filters.boundingBox(),
    ]);
    if (!viewBox || !filterBox)
      throw new Error("Expected both toolbar controls to be visible");
    expect(
      Math.abs(
        viewBox.y + viewBox.height / 2 - filterBox.y - filterBox.height / 2,
      ),
    ).toBeLessThan(2);
    expect(viewBox.x).toBeLessThan(filterBox.x);
    expect(viewBox.x + viewBox.width).toBeLessThanOrEqual(filterBox.x);
    expect(
      await page
        .locator(".register-toolbar")
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
    for (const label of ["List", "Board"]) {
      const segment = view.getByRole("button", { name: label, exact: true });
      const size = await segment.boundingBox();
      expect(size?.height).toBeGreaterThanOrEqual(44);
      expect(size?.width).toBeGreaterThanOrEqual(44);
    }
    await filters.click();
    const filterSheet = page.getByRole("dialog", {
      name: "Filter and sort",
      exact: true,
    });
    // The view switch lives on the page now, so the sheet holds sort and the
    // filter fields only.
    await expect(
      filterSheet.getByRole("group", { name: "List or board", exact: true }),
    ).toHaveCount(0);
    await expect(
      filterSheet.getByText("Sort by", { exact: true }),
    ).toBeVisible();
    // The top bar's X closes the sheet; no bottom Done duplicates it.
    await expect(filterSheet.getByRole("button", { name: "Done" })).toHaveCount(
      0,
    );
    await filterSheet
      .getByRole("button", { name: "Close", exact: true })
      .click();
  } else {
    // A tabbed wide workspace clips the page title to a one-pixel label (the
    // work tab names the page), so the heading carries no visible centre to
    // align: the create action then aligns with the header row itself.
    const headingBox = await heading.boundingBox();
    if (!headingBox) throw new Error("Expected the page heading to be painted");
    if (headingBox.height > 2) {
      await expectCentersAligned(heading, create);
    } else {
      expect(headingBox.height).toBeLessThanOrEqual(1.5);
      await expectCentersAligned(
        page.locator(".page-header-main:visible").first(),
        create,
      );
    }
    await expectCentersAligned(sort, filters);
    const radius = await filters.evaluate(
      (el) => getComputedStyle(el).borderRadius,
    );
    await expect(sort).toHaveCSS("border-radius", radius);
    await expect(page.locator(".register-search")).toHaveCSS(
      "border-radius",
      radius,
    );
    const view = page.getByRole("group", {
      name: "List or board",
      exact: true,
    });
    const filterHeight = await filters.evaluate(
      (element) => getComputedStyle(element).height,
    );
    await expect(view).toHaveCSS("height", filterHeight);
  }

  if (isMobile) {
    const menu = page.getByRole("button", { name: "Open navigation" });
    const menuRadius = await menu.evaluate(
      (el) => getComputedStyle(el).borderRadius,
    );
    await menu.click();
    const close = page.getByRole("button", { name: "Close navigation" });
    await expect(close).toHaveCSS("border-radius", menuRadius);
    await expect(close).toHaveCSS("border-top-style", "solid");
    await close.click();

    await create.click();
    await expect(create).toBeHidden();
    await page.getByRole("button", { name: /^Choose date,/ }).click();
    const sheet = page.getByRole("dialog", {
      name: "Choose date",
      exact: true,
    });
    const title = sheet.getByRole("heading", {
      name: "Choose date",
      exact: true,
    });
    await expectCentersAligned(
      title,
      sheet.getByRole("button", { name: "Close", exact: true }),
    );
    await expect(sheet.getByText(/^Current:/)).toHaveCount(0);

    await page.evaluate(() => {
      document.documentElement.style.setProperty("--text-scale", "1.5");
    });
    const quickDates = sheet.getByRole("group", { name: "Quick dates" });
    for (const label of ["Yesterday", "Today", "Tomorrow"]) {
      const shortcut = quickDates.getByRole("button", { name: label });
      await expectTextFits(shortcut);
      const lines = await shortcut.evaluate((element) => {
        const label = element.lastChild;
        if (!label) throw new Error("Missing shortcut label");
        const range = document.createRange();
        range.selectNodeContents(label);
        return range.getClientRects().length;
      });
      expect(lines).toBe(1);
    }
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

test("receipt unit choices and weight suffixes fit every skin and larger text", async ({
  page,
}) => {
  await page.goto("/raw-material");
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const form = page.locator(`[data-work-page="receipt"]`);
  const unitChoices = form.getByRole("group", { name: "Weight unit" });
  for (const unit of ["g", "kg"]) {
    const choice = unitChoices.getByRole("button", { name: unit, exact: true });
    await choice.click();
    await expect(choice).toHaveAttribute("aria-pressed", "true");
    for (const textSize of [16, 32]) {
      await page.evaluate(
        (size) => (document.documentElement.style.fontSize = `${size}px`),
        textSize,
      );
      for (const skin of [
        "tokyo",
        "solar-blue",
        "matcha",
        "nord",
        "graphite",
      ]) {
        for (const dark of [false, true]) {
          await page.evaluate(
            ({ skin, dark }) => {
              document.documentElement.dataset.skin = skin;
              document.documentElement.classList.toggle("dark", dark);
            },
            { skin, dark },
          );
          await expectTextFits(choice);
          for (const suffix of await form
            .locator('[data-slot="input-group-addon"]')
            .filter({ hasText: unit })
            .all())
            await expectTextFits(suffix);
        }
      }
    }
    await page.evaluate(
      () => (document.documentElement.style.fontSize = "16px"),
    );
  }
});

test("company dropdown keeps every option after switching, keyboard selection and adding a company", async ({
  page,
}) => {
  await page.goto("/raw-material");
  const trigger = await companyControl(page);
  for (let index = 0; index < 8; index++) {
    await trigger.click();
    await expect(page.getByRole("option")).toHaveCount(2);
    await expect(page.getByRole("option").first()).toBeVisible();
    const chosen = index % 2 === 0 ? "Second demo company" : "Kataria Syntex";
    if (index % 3 === 0) {
      await page.keyboard.press("Home");
      if (chosen === "Second demo company")
        await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
    } else
      await page.getByRole("option", { name: chosen, exact: true }).click();
    await expectCompanyName(page, chosen);
  }
  await trigger.click();
  await page.getByRole("button", { name: "Add company", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add company", exact: true });
  await dialog.getByRole("textbox").fill("Third company for regression");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expectCompanyName(page, "Third company for regression");
  await trigger.click();
  await expect(page.getByRole("option")).toHaveCount(3);
  await expect(
    page.getByRole("option", {
      name: "Third company for regression",
      exact: true,
    }),
  ).toHaveAttribute("aria-selected", "true");
});

test("long company lists stay complete across scrolling, navigation and phone/wide changes", async ({
  page,
  demoApi,
}) => {
  const names = Array.from(
    { length: 24 },
    (_, index) =>
      `ZZ Company ${String(index + 1).padStart(2, "0")} for yarn packaging and dyeing ${"x".repeat(64)}`,
  );
  for (const name of names) {
    const result = await demoApi.request("http://demo.test/api/companies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    expect(result.status).toBe(201);
  }
  await page.setViewportSize({
    width: page.viewportSize()?.width ?? 1440,
    height: 500,
  });
  await page.goto("/raw-material");
  const initialWidth = page.viewportSize()?.width ?? 1440;
  const search = page.getByRole("searchbox", {
    name: "Search raw material entries",
    includeHidden: true,
  });
  if (initialWidth >= 768) await expect(search).toBeVisible();
  await expect(page.getByText(/\bKS-1048\b/).first()).toBeVisible();
  // The page scrolls the register on every layout.
  const parentScroll = page.locator(".shell-scroll:visible").first();
  await parentScroll.evaluate((element) => {
    element.scrollTop = 180;
  });
  const savedPosition = await parentScroll.evaluate(
    (element) => element.scrollTop,
  );
  expect(savedPosition).toBeGreaterThan(100);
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
          name: "Receipts",
          exact: true,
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
    .getByRole("option", { name: "Second demo company", exact: true })
    .click();
  await expectCompanyName(page, "Second demo company");
  if (await page.locator(".shell-nav-drawer").isVisible())
    await page
      .getByRole("button", { name: "Close navigation", exact: true })
      .click();
  await expect(
    page.locator(".mobile-shell-header .shell-page-topic"),
  ).toHaveText("Raw material");
  const trigger = await companyControl(page);
  await expect(trigger).toHaveAccessibleName("Company: Second demo company");
  await trigger.click();
  await expect(page.getByRole("option")).toHaveCount(26);
  await expect(
    page.getByRole("option", { name: "Second demo company", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Add company", exact: true }).click();
  await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
  const create = page.getByRole("dialog", { name: "Add company", exact: true });
  await expect(create).toBeVisible();
  await create.getByRole("textbox").fill("Company from a long list");
  await create.getByRole("button", { name: "Add", exact: true }).click();
  await expect(create).toBeHidden();
  await expectCompanyName(page, "Company from a long list");
});

test("master fields reset visible searches, retain all options and wrap long names when adding", async ({
  page,
  demoApi,
}) => {
  const longName = `Packaging and dyeing yarn supplier ${"LongSupplierName".repeat(5)}`;
  const created = await demoApi.request("http://demo.test/api/parties", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: longName,
      tag: "Yarn packaging supplier",
    }),
  });
  expect(created.status).toBe(201);
  const partyCount = createDemoRecords().parties.length + 1;
  await page.goto("/raw-material");
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const form = page.locator(`[data-work-page="receipt"]`);
  const supplier = form.getByRole("combobox", {
    name: "Sender",
    exact: true,
  });
  await supplier.fill("Shree");
  await expect(
    page.getByRole("option").filter({ hasText: "Shreeji Yarns" }),
  ).toHaveCount(1);
  await page.getByRole("option").filter({ hasText: "Shreeji Yarns" }).click();
  await form
    .getByRole("button", {
      name: "Show sender options",
      exact: true,
    })
    .click();
  await expect(page.getByRole("option")).toHaveCount(partyCount + 1);
  await expect(
    page.getByRole("option", { name: "No sender", exact: true }),
  ).toBeVisible();
  const longOption = page.getByRole("option").filter({ hasText: longName });
  for (const size of [16, 32]) {
    await page.evaluate(
      (value) => (document.documentElement.style.fontSize = `${value}px`),
      size,
    );
    await longOption.scrollIntoViewIfNeeded();
    await expectTextFits(longOption);
  }
  await page.evaluate(() => (document.documentElement.style.fontSize = "16px"));
  await page.keyboard.press("Escape");
  await supplier.fill("A new supplier for yarn packaging and dyeing");
  const add = page.getByRole("option", { name: /Add “A new supplier/ });
  await expectTextFits(add);
  await add.click();
  await expect(supplier).toHaveValue(
    "A new supplier for yarn packaging and dyeing",
  );
  await form
    .getByRole("button", {
      name: "Show sender options",
      exact: true,
    })
    .click();
  await expect(page.getByRole("option")).toHaveCount(partyCount + 2);
  await page.keyboard.press("Escape");

  for (const { label, query, count } of [
    {
      label: "Owner",
      query: "Second",
      count: createDemoRecords().companies.length + partyCount + 1,
    },
    {
      label: "Denier / quality",
      query: "150",
      count:
        createDemoRecords().masters.filter((m) => m.kind === "quality").length +
        1,
    },
  ]) {
    // Denier lives in the collapsed More details group below the weights.
    if (label === "Denier / quality")
      await form
        .getByRole("button", { name: "More details", exact: true })
        .click();
    const field = form.getByRole("combobox", { name: label, exact: true });
    await field.fill(query);
    await expect(page.getByRole("option").first()).toBeVisible();
    await page.keyboard.press("Escape");
    await form
      .getByRole("button", {
        name: `Show ${label.toLowerCase()} options`,
        exact: true,
      })
      .click();
    await expect(page.getByRole("option")).toHaveCount(count);
    await page.keyboard.press("Escape");
  }
});

test("sort pickers open as in-context lists that keep the register and draft visible; Escape returns focus", async ({
  page,
  isMobile,
}) => {
  await page.goto("/raw-material");
  const phone = isMobile;
  // Wide keeps a register search draft behind the list. Phone has no register
  // field of its own, so only the wide path has words to keep.
  const search = page.getByRole("searchbox", {
    name: "Search raw material entries",
    includeHidden: true,
  });
  if (!phone) await search.fill("sort-draft-query");
  // On phone the sort list sits inside the Filter and sort sheet.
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
  await page.goto("/raw-material");
  const sort = page.getByRole("combobox", { name: "Sort records" });
  await sort.click();
  const menu = page.locator('[data-slot="select-content"]:visible');
  const option = menu.getByRole("option", {
    name: "Received net kg: high to low",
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
  const weight = page.getByRole("textbox", { name: "Weight", exact: true });
  const group = page.locator('[data-slot="input-group"]');
  const select = page.getByRole("combobox", { name: "Wrapped selected value" });

  for (const skin of ["tokyo", "solar-blue", "matcha", "nord", "graphite"]) {
    for (const dark of [false, true]) {
      await page.evaluate(
        ({ skin, dark }) => {
          document.documentElement.dataset.skin = skin;
          document.documentElement.classList.toggle("dark", dark);
        },
        { skin, dark },
      );
      await weight.focus();
      await expect(group).toHaveCSS("outline-style", "solid");
      await expect(group).toHaveCSS("outline-width", "2px");
      await expect(group).toHaveCSS("outline-offset", "-2px");
      // Focused fields paint one soft outer halo on the group, while the inner
      // control never draws a second ring or shadow of its own.
      await expect(group).not.toHaveCSS("box-shadow", "none");
      await expect(weight).toHaveCSS("outline-style", "none");
      await expect(weight).toHaveCSS("box-shadow", "none");
      await select.focus();
      await expect(select).toHaveCSS("outline-offset", "-2px");
    }
  }

  await weight.focus();
  const validShadow = await group.evaluate(
    (element) => getComputedStyle(element).boxShadow,
  );
  await weight.evaluate((element) =>
    element.setAttribute("aria-invalid", "true"),
  );
  await weight.focus();
  const errorEdge = await group.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      border: style.borderTopColor,
      outline: style.outlineColor,
      boxShadow: style.boxShadow,
    };
  });
  expect(errorEdge.outline).toBe(errorEdge.border);
  expect(errorEdge.boxShadow).not.toBe("none");
  expect(errorEdge.boxShadow).not.toBe(validShadow);
  await weight.evaluate((element) => element.removeAttribute("aria-invalid"));
  await page.screenshot({
    path: testInfo.outputPath("field-focus.png"),
    fullPage: true,
  });

  // High contrast drops the soft outer halo while keeping the crisp focus edge.
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = "high";
  });
  await weight.focus();
  await expect(group).toHaveCSS("outline-style", "solid");
  await expect(group).toHaveCSS("outline-width", "2px");
  await expect(group).toHaveCSS("outline-offset", "-2px");
  await expect(group).toHaveCSS("box-shadow", "none");
  await expect(weight).toHaveCSS("outline-style", "none");
  await expect(weight).toHaveCSS("box-shadow", "none");
  await page.evaluate(() => {
    delete document.documentElement.dataset.contrast;
  });

  await weight.evaluate((element) => element.setAttribute("disabled", ""));
  await expect(group).toHaveCSS("opacity", "0.45");
});
