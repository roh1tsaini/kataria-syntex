import {
  test as base,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import { createDemoApi } from "../../scripts/demo/api";
import { createDemoRecords } from "../../scripts/demo/content/records";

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
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const result = await demoApi.request(request.url(), {
      method: request.method(),
      headers: { "Content-Type": "application/json" },
      body: request.postData() ?? undefined,
    });
    await route.fulfill({
      status: result.status,
      contentType: "application/json",
      body: await result.text(),
    });
  });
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
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  const form = page.locator(`[data-work-page="receipt"]`);
  for (const unit of ["g", "kg"]) {
    await form.getByRole("combobox", { name: /^Weight unit:/ }).click();
    await page.getByRole("option", { name: unit, exact: true }).click();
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
          await expectTextFits(form.locator('[data-slot="select-value"]'));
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
  await page.goto("/raw-material");
  const initialWidth = page.viewportSize()?.width ?? 1440;
  await expect(
    page.getByRole("searchbox", { name: "Search raw material entries" }),
  ).toBeVisible();
  const parentScroll = page.locator(".shell-scroll:visible").first();
  await parentScroll.evaluate((element) => {
    element.scrollTop = 180;
  });
  const savedPosition = await parentScroll.evaluate(
    (element) => element.scrollTop,
  );
  expect(savedPosition).toBeGreaterThan(100);
  await (await companyControl(page)).click();
  await expect(page.locator('[data-work-page="choice"]')).toBeVisible();
  if (initialWidth < 768)
    await expect(parentScroll).toHaveJSProperty("scrollTop", 0);
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
  await expect
    .poll(() => parentScroll.evaluate((element) => element.scrollTop))
    .toBeCloseTo(savedPosition, 0);
  for (const width of [
    initialWidth,
    initialWidth < 768 ? 1024 : 390,
    initialWidth,
  ]) {
    await page.setViewportSize({ width, height: 900 });
    const trigger = await companyControl(page);
    await trigger.click();
    // A long company list opens as a dedicated page, replacing the content.
    await expect(page.locator('[data-work-page="choice"]')).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Choose company", exact: true }),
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
    await last.click();
    await expectCompanyName(page, names[23] ?? "Company 24");
    await trigger.click();
    await expect(options).toHaveCount(26);
    await expect(last).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-work-page="choice"]')).toHaveCount(0);
    if ((page.viewportSize()?.width ?? 1440) >= 768) {
      await expect(trigger).toBeFocused();
    } else {
      await expect(
        page.getByRole("button", {
          name: "Open navigation",
          exact: true,
        }),
      ).toBeFocused();
    }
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
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  const form = page.locator(`[data-work-page="receipt"]`);
  const supplier = form.getByRole("combobox", {
    name: "Sender (optional)",
    exact: true,
  });
  await supplier.fill("Shree");
  await expect(
    page.getByRole("option").filter({ hasText: "Shreeji Yarns" }),
  ).toHaveCount(1);
  await page.getByRole("option").filter({ hasText: "Shreeji Yarns" }).click();
  await form
    .getByRole("button", {
      name: "Show sender (optional) options",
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
      name: "Show sender (optional) options",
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
    { label: "Denier", query: "150", count: 4 },
  ]) {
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

test("long pickers open a page that keeps the parent and its draft; Back returns focus", async ({
  page,
}) => {
  await page.goto("/raw-material");
  const search = page.getByRole("searchbox", {
    name: "Search raw material entries",
  });
  await search.fill("sort-draft-query");
  const sortTrigger = page.getByRole("combobox", {
    name: "Sort records",
    exact: true,
  });
  await expect(sortTrigger).toBeVisible();
  await sortTrigger.click();
  // A long stand-alone choice is a dedicated page, not a popup or sheet.
  const choicePage = page.locator('[data-work-page="choice"]');
  await expect(choicePage).toBeVisible();
  await expect(
    choicePage.getByRole("heading", { name: "Sort records", exact: true }),
  ).toBeVisible();
  // The register is replaced, not overlapped; the draft stays in it.
  await expect(search).toBeHidden();
  // No dialog semantics, no scrim.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Keyboard: arrow into the list and choose with Enter.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(choicePage).toHaveCount(0);
  await expect(search).toBeVisible();
  await expect(search).toHaveValue("sort-draft-query");
  await expect(sortTrigger).toBeFocused();
});
