import { test, expect, menuChoice, registerRows } from "./fixtures/app";
import type { Locator, Page } from "@playwright/test";

const phoneLayout = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

const form = (page: Page) => page.locator('[data-work-page="user-form"]');

/** The segmented choice for one area in the add or edit page. */
const level = (page: Page, area: string, name: string) =>
  form(page)
    .getByRole("group", { name: area, exact: true })
    .getByRole("button", { name, exact: true });

async function openRowMenu(row: Locator, name: string) {
  await row.getByRole("button", { name: `More actions for ${name}` }).click();
}

async function addPerson(page: Page, name: string, phone: string) {
  await page.getByRole("button", { name: "Add user", exact: true }).click();
  await form(page).getByLabel("Name", { exact: true }).fill(name);
  await form(page).getByLabel("Phone", { exact: true }).fill(phone);
}

const save = (page: Page, label: string) =>
  page.getByRole("button", { name: label, exact: true }).click();

test("adds staff with presets, edits them and keeps the list searchable", async ({
  page,
}) => {
  await page.goto("/users");
  await expect(page.getByText("No users yet")).toBeVisible();
  await addPerson(page, "Ravi Kumar", "98765 43210");
  // New staff see nothing until an area is opened.
  await expect(level(page, "Orders", "Hidden")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(level(page, "Tracker", "Edit")).toHaveCount(0);
  await form(page)
    .getByRole("button", { name: "View everything", exact: true })
    .click();
  await level(page, "Orders", "Edit").click();
  await form(page)
    .getByRole("switch", { name: "Can delete and restore" })
    .click();
  await save(page, "Add user");
  await expect(registerRows(page)).toHaveCount(1);
  const row = registerRows(page).filter({ hasText: "Ravi Kumar" });
  await expect(row).toContainText("Staff");
  await expect(row).toContainText("+91 98765 43210");
  await expect(row).toContainText("Active");
  await expect(row).toContainText("Never signed in");

  await openRowMenu(row, "Ravi Kumar");
  await menuChoice(page, /^Edit /).click();
  await expect(level(page, "Orders", "Edit")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(level(page, "Challans", "View")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await form(page)
    .getByRole("button", { name: "Edit everything", exact: true })
    .click();
  await expect(level(page, "Tracker", "View")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await save(page, "Save changes");
  await expect(row).toBeVisible();

  // A changed number signs them out, so it asks first.
  await openRowMenu(row, "Ravi Kumar");
  await menuChoice(page, /^Edit /).click();
  await form(page).getByLabel("Phone", { exact: true }).fill("9876500000");
  await save(page, "Save changes");
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("Sign Ravi Kumar out everywhere?");
  await ask.getByRole("button", { name: "Save", exact: true }).click();
  await expect(row).toContainText("+91 98765 00000");

  if (!phoneLayout(page)) {
    await page.getByRole("searchbox", { name: "Search users" }).fill("nobody");
    await expect(page.getByText("No matching records")).toBeVisible();
  }
});

test("needs a phone number or an email, and offers admins no access rows", async ({
  page,
}) => {
  await page.goto("/users?task=new");
  await form(page).getByLabel("Name", { exact: true }).fill("Meena");
  await save(page, "Add user");
  await expect(
    page.locator(".toast-slot", {
      hasText: "Give a phone number, an email or both.",
    }),
  ).toBeVisible();
  await expect(form(page).getByLabel("Phone", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await form(page)
    .getByRole("group", { name: "Role", exact: true })
    .getByRole("button", { name: "Admin", exact: true })
    .click();
  await expect(form(page).getByText("Admins can do everything.")).toBeVisible();
  await expect(
    form(page).getByRole("group", { name: "Orders", exact: true }),
  ).toHaveCount(0);
  await form(page)
    .getByLabel("Email", { exact: true })
    .fill("meena@example.test");
  await save(page, "Add user");
  await expect(registerRows(page).filter({ hasText: "Meena" })).toContainText(
    "Admin",
  );
});

test("creates a code, then blocks and unblocks the person", async ({
  page,
}) => {
  await page.goto("/users");
  await addPerson(page, "Ravi", "9876543210");
  await save(page, "Add user");
  const row = registerRows(page).filter({ hasText: "Ravi" });
  await openRowMenu(row, "Ravi");
  await menuChoice(page, /^Create code/).click();
  const dialog = page.getByRole("dialog", { name: "Sign-in code for Ravi" });
  await expect(dialog).toContainText(
    "Call the person on their saved number. They enter their phone or email as usual, then type this code.",
  );
  await expect(dialog).toContainText(/Works once\. Expires \d/);
  const code = dialog.locator(".user-code");
  await expect(code).toHaveText(
    /^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}$/,
  );
  const shown = (await code.textContent()) ?? "";
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await dialog.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(
    dialog.getByRole("button", { name: "Copied", exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shown);
  // The code is held by the dialog alone: not the address, not storage.
  expect(page.url()).not.toContain(shown.replace("-", ""));
  expect(
    await page.evaluate(() => JSON.stringify({ ...localStorage })),
  ).not.toContain(shown.replace("-", ""));
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toBeHidden();

  await openRowMenu(row, "Ravi");
  await menuChoice(page, /^Block /).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("Block Ravi?");
  await ask.getByRole("button", { name: "Block", exact: true }).click();
  await expect(row).toContainText("Blocked");
  await openRowMenu(row, "Ravi");
  await expect(menuChoice(page, /^Create code/)).toHaveCount(0);
  await menuChoice(page, /^Unblock /).click();
  await expect(row).toContainText("Active");
});

test("lists a person's devices and signs one out", async ({ page, sample }) => {
  sample.data.managedUsers.push({
    id: "staff-with-device",
    name: "Asha",
    phone: "+919800000000",
    email: null,
    role: "staff",
    access: {
      orders: "view",
      job_work: "hidden",
      challans: "hidden",
      tracker: "hidden",
      color_recipes: "hidden",
      masters: "hidden",
      delete: false,
    },
    status: "active",
    authVersion: 1,
    createdAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
  });
  sample.data.managedDevices["staff-with-device"] = [
    {
      id: "asha-phone",
      label: "Asha's phone",
      platform: "android",
      lastSeenAt: new Date().toISOString(),
    },
  ];
  await page.goto("/users");
  const row = registerRows(page).filter({ hasText: "Asha" });
  await openRowMenu(row, "Asha");
  await menuChoice(page, /^Devices /).click();
  const details = page.locator('[data-work-page="user-details"]');
  await expect(
    details.getByRole("heading", { name: "Devices", exact: true }),
  ).toBeFocused();
  await expect(details).toContainText("Orders");
  await details.getByRole("button", { name: "Sign out Asha's phone" }).click();
  const ask = page.getByRole("alertdialog");
  await ask.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(details.getByText("Not signed in on any device.")).toBeVisible();
});

test("an admin adds staff only and sees no other admins", async ({
  page,
  sample,
  sampleApi,
}) => {
  await sampleApi.request("http://test.local/api/users", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Second admin",
      phone: "9800000001",
      email: null,
      role: "admin",
      access: {
        orders: "hidden",
        job_work: "hidden",
        challans: "hidden",
        tracker: "hidden",
        color_recipes: "hidden",
        masters: "hidden",
        delete: false,
      },
    }),
  });
  sample.data.user.role = "admin";
  await page.goto("/users");
  await expect(page.getByText("No users yet")).toBeVisible();
  await page.getByRole("button", { name: "Add user", exact: true }).click();
  const role = form(page).getByLabel("Role", { exact: true });
  await expect(role).toHaveValue("Staff");
  await expect(role).toHaveAttribute("readonly", "");
  await expect(
    form(page).getByRole("button", { name: "Admin", exact: true }),
  ).toHaveCount(0);
});

test("the main admin edits their own profile in Settings", async ({ page }) => {
  await page.goto("/settings?section=account");
  const account = page.locator("#setting-account");
  await expect(account).toContainText("Main admin");
  await expect(page.getByText("Developer", { exact: true })).toHaveCount(0);
  await account.getByRole("button", { name: "Edit profile" }).click();
  const popup = page.getByRole("dialog", { name: "Edit profile" });
  await popup.getByLabel("Name").fill("Rohit Kataria");
  await popup.getByRole("button", { name: "Save changes" }).click();
  await expect(popup).toHaveCount(0);
  await expect(account).toContainText("Rohit Kataria");

  // A new number signs out everywhere, so it asks first.
  await account.getByRole("button", { name: "Edit profile" }).click();
  await popup.getByLabel("Phone").fill("9876501234");
  await popup.getByRole("button", { name: "Save changes" }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("signs you out on every device");
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(popup.getByLabel("Phone")).toHaveValue("9876501234");
});
