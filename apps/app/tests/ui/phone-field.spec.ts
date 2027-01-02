import { test, expect, registerRows } from "./fixtures/app";
import type { Locator, Page } from "@playwright/test";

async function guest(page: Page) {
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({ status: 401, json: { error: "unauthorized" } }),
  );
  await page.route("**/api/auth/config", (route) =>
    route.fulfill({ json: { turnstileSiteKey: "test-key" } }),
  );
  await page.addInitScript(() => {
    Object.assign(window, {
      turnstile: {
        render: (
          _element: HTMLElement,
          options: { callback: (token: string) => void },
        ) => {
          options.callback("test-token");
          return "widget";
        },
        remove: () => {},
      },
    });
  });
}

async function expectIndia(field: Locator) {
  const button = field.getByRole("button", { name: "Country, India +91" });
  await expect(button).toBeVisible();
  await expect(button).toHaveText("+91");
  const flag = await button.locator("svg.india-flag").boundingBox();
  expect(flag?.width ?? 0).toBeGreaterThan(20);
  expect((flag?.width ?? 0) / (flag?.height ?? 1)).toBeCloseTo(1.5, 1);
}

test("phone input starts at India, spaces the number and strips pasted prefixes", async ({
  page,
}) => {
  await guest(page);
  await page.goto("/auth");
  // The loading frame shows the same box, so wait for the real field.
  const input = page.getByLabel("Phone number", { exact: true });
  await expect(input).toBeEditable();
  const phoneField = page.locator(".phone-field").first();
  await expectIndia(phoneField);

  await expect(input).toHaveAttribute("type", "tel");
  await expect(input).toHaveAttribute("inputmode", "numeric");
  await expect(input).toHaveAttribute("autocomplete", "tel-national");
  await expect(input).toHaveAttribute("placeholder", "98765 43210");
  await expect(input).toHaveAccessibleDescription(/\+91/);

  // Letters and extra digits are dropped; only 10 digits remain.
  await input.fill("");
  await input.pressSequentially("98a76b54c321099");
  await expect(input).toHaveValue("98765 43210");

  // Pasted formats leave only the 10 national digits.
  for (const pasted of ["+91 98765 43210", "09876543210", "919876543210"]) {
    await input.fill(pasted);
    await expect(input).toHaveValue("98765 43210");
  }

  // Typing 91 followed by 10 digits ends with the 10 national digits.
  await input.fill("");
  await input.pressSequentially("919876543210");
  await expect(input).toHaveValue("98765 43210");
});

test("a number copied with unseen marks or brackets keeps its own country", async ({
  page,
}) => {
  await guest(page);
  await page.goto("/auth");
  const input = page.getByLabel("Phone number", { exact: true });
  await expect(input).toBeEditable();
  for (const [pasted, country, number] of [
    ["\u202a+44 7911 123456\u202c", "United Kingdom +44", "7911 123456"],
    ["\u200e+91 98765 43210", "India +91", "98765 43210"],
    ["(+971) 50 123 4567", "United Arab Emirates +971", "50 123 4567"],
  ] as const) {
    await input.fill(pasted);
    await expect(
      page.getByRole("button", { name: `Country, ${country}` }),
    ).toBeVisible();
    await expect(input).toHaveValue(number);
  }
});

test("another country is found by name, shows its flag and spaces the number its way", async ({
  page,
}) => {
  await page.goto("/masters?list=party");
  await page.getByRole("button", { name: "Add party", exact: true }).click();
  const form = page.locator('[data-work-page="master-form"]');
  await form.getByLabel("Name", { exact: true }).fill("Leeds Yarns");
  const input = form.getByLabel("Phone", { exact: true });

  await form.getByRole("button", { name: "Country, India +91" }).click();
  const search = page.getByRole("searchbox", { name: "Search options" });
  await search.fill("united king");
  // The list must paint, not only be in the page.
  await expect
    .poll(() =>
      search.evaluate((element) => {
        let shown = 1;
        for (let at: Element | null = element; at; at = at.parentElement)
          shown *= Number(getComputedStyle(at).opacity);
        return shown;
      }),
    )
    .toBe(1);
  await page.getByRole("option", { name: /United Kingdom/ }).click();
  const button = form.getByRole("button", {
    name: "Country, United Kingdom +44",
  });
  await expect(button).toBeVisible();
  await expect(button.locator("img.country-flag")).toBeVisible();
  await expect(input).toBeFocused();

  // The 0 dialled at home is dropped, and rubbing out works across the space.
  await input.pressSequentially("07911123456");
  await expect(input).toHaveValue("7911 123456");
  await input.evaluate((element: HTMLInputElement) =>
    element.setSelectionRange(5, 5),
  );
  await page.keyboard.press("Backspace");
  await expect(input).toHaveValue("7911 23456");
  await input.fill("+971 50 123 4567");
  await expect(
    form.getByRole("button", { name: "Country, United Arab Emirates +971" }),
  ).toBeVisible();
  await expect(input).toHaveValue("50 123 4567");
  await form.getByRole("button", { name: "Add party" }).click();
  await expect(form).toBeHidden();
  await expect(
    registerRows(page).filter({ hasText: "Leeds Yarns" }),
  ).toContainText("+971 50 123 4567");
});

test("sign-in switch keeps both entries, moves nothing, persists and sends the right identifier", async ({
  page,
}) => {
  await guest(page);
  const sentIdentifiers: string[] = [];
  await page.route("**/api/auth/login/start", async (route) => {
    const body = route.request().postDataJSON() as { identifier: string };
    sentIdentifiers.push(body.identifier);
    await route.fallback();
  });

  await page.goto("/auth");
  const phoneTab = page.getByRole("button", {
    name: "Phone number",
    exact: true,
  });
  const emailTab = page.getByRole("button", { name: "Email", exact: true });
  const continueButton = page.getByRole("button", {
    name: "Continue",
    exact: true,
  });
  await expect(phoneTab).toHaveAttribute("aria-pressed", "true");
  await expect(continueButton).toBeDisabled();

  const phoneInput = page.getByLabel("Phone number", { exact: true });
  await phoneInput.fill("98765");
  await expect(continueButton).toBeDisabled();
  await phoneInput.fill("9876543210");
  await expect(continueButton).toBeEnabled();
  const phoneBox = await phoneInput.boundingBox();

  await emailTab.click();
  const emailInput = page.getByLabel("Email", { exact: true });
  await expect(emailInput).toBeFocused();
  const emailBox = await emailInput.boundingBox();
  expect(phoneBox).not.toBeNull();
  expect(emailBox).not.toBeNull();
  expect(Math.abs((emailBox?.y ?? 0) - (phoneBox?.y ?? 0))).toBeLessThan(1);
  expect(
    Math.abs((emailBox?.height ?? 0) - (phoneBox?.height ?? 0)),
  ).toBeLessThan(1);

  await expect(continueButton).toBeDisabled();
  await emailInput.fill("ravi@example.com");
  await expect(continueButton).toBeEnabled();

  // Switching back keeps the typed phone number.
  await phoneTab.click();
  await expect(phoneInput).toHaveValue("98765 43210");
  await expect(phoneInput).toBeFocused();
  await continueButton.click();
  await expect(page.getByLabel("Code", { exact: true })).toBeVisible();
  expect(sentIdentifiers).toEqual(["+919876543210"]);

  // Email choice persists across reload.
  await page.getByRole("button", { name: "Start over", exact: true }).click();
  await emailTab.click();
  await expect(emailInput).toHaveValue("ravi@example.com");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Email", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const reloadedEmail = page.getByLabel("Email", { exact: true });
  await reloadedEmail.fill("ravi@example.com");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByLabel("Code", { exact: true })).toBeVisible();
  expect(sentIdentifiers).toEqual(["+919876543210", "ravi@example.com"]);
});

test("short numbers are refused and saved numbers display as +91 98765 43210 for user, party and company", async ({
  page,
}) => {
  // User
  await page.goto("/users?task=new");
  const userForm = page.locator('[data-work-page="user-form"]');
  await userForm.getByLabel("Name", { exact: true }).fill("Priya Shah");
  await userForm.getByLabel("Phone", { exact: true }).fill("98765");
  await page.getByRole("button", { name: "Add user", exact: true }).click();
  await expect(
    page.locator(".toast-slot", {
      hasText: "Enter the full phone number",
    }),
  ).toBeVisible();
  await userForm.getByLabel("Phone", { exact: true }).fill("+91 98765 43210");
  await page.getByRole("button", { name: "Add user", exact: true }).click();
  const userRow = registerRows(page).filter({ hasText: "Priya Shah" });
  await expect(userRow).toContainText("+91 98765 43210");

  // Party
  await page.goto("/masters?list=party");
  await page.getByRole("button", { name: "Add party", exact: true }).click();
  const partyForm = page.locator('[data-work-page="master-form"]');
  await partyForm.getByLabel("Name", { exact: true }).fill("Kiran Textiles");
  await partyForm.getByLabel("Phone", { exact: true }).fill("98765");
  await partyForm.getByRole("button", { name: "Add party" }).click();
  await expect(
    page.locator(".toast-slot", {
      hasText: "Enter the full phone number",
    }),
  ).toBeVisible();
  await partyForm.getByLabel("Phone", { exact: true }).fill("09876543210");
  await partyForm.getByRole("button", { name: "Add party" }).click();
  await expect(partyForm).toBeHidden();
  await expect(
    registerRows(page).filter({ hasText: "Kiran Textiles" }),
  ).toContainText("+91 98765 43210");

  // Company
  await page.goto("/masters?list=company");
  await page.getByRole("button", { name: "Add company", exact: true }).click();
  const companyForm = page.locator('[data-work-page="master-form"]');
  await companyForm.getByLabel("Name", { exact: true }).fill("Surat Mill");
  await companyForm.getByLabel("Phone number 1", { exact: true }).fill("98765");
  await companyForm.getByRole("button", { name: "Add company" }).click();
  await expect(
    page.locator(".toast-slot", {
      hasText: "Enter the full phone number",
    }),
  ).toBeVisible();
  await companyForm
    .getByLabel("Phone number 1", { exact: true })
    .fill("919876543210");
  await companyForm.getByRole("button", { name: "Add company" }).click();
  await expect(companyForm).toBeHidden();
  await expect(
    registerRows(page).filter({ hasText: "Surat Mill" }),
  ).toContainText("+91 98765 43210");
});
