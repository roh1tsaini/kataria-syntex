import { test, expect } from "./fixtures/app";
import type { Locator, Page } from "@playwright/test";
import { DEMO_CODE, DEMO_LOGIN } from "../../scripts/demo/content/records";

/** Staff details keep secondary actions in one "More staff actions" menu. */
async function openStaffAction(page: Page, detail: Locator, name: string) {
  await detail
    .getByRole("button", { name: "More staff actions", exact: true })
    .click();
  // Wide layouts open a menu; phone opens a sheet of buttons.
  await page
    .getByRole("menuitem", { name, exact: true })
    .or(
      page
        .getByRole("dialog", { name: "More staff actions", exact: true })
        .getByRole("button", { name, exact: true }),
    )
    .click();
}

/** Opens the edit page for one staff row from the security index. */
async function openStaffEdit(page: Page, name: RegExp) {
  await page.getByRole("button", { name }).click();
  const detail = page.locator('[data-work-page="staff-detail"]');
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "Edit staff", exact: true }).click();
  const workForm = page.locator('[data-work-page="staff-form"]');
  await expect(workForm).toBeVisible();
  return workForm;
}

/**
 * The neutral step-up prompt: an Enter code dialog with one Code field, no
 * delivery channel and no authenticator named anywhere in it.
 */
async function expectProofDialog(page: Page) {
  const proof = page.getByRole("dialog", { name: "Enter code", exact: true });
  await expect(proof).toBeVisible();
  const text = await proof.evaluate(
    (element) => (element as HTMLElement).innerText,
  );
  expect(text).not.toMatch(/telegram|authenticator/i);
  await expect(proof.getByLabel("Code", { exact: true })).toBeVisible();
  return proof;
}

async function confirmProof(page: Page) {
  const proof = await expectProofDialog(page);
  await proof.getByLabel("Code", { exact: true }).fill(DEMO_CODE);
  await proof.getByRole("button", { name: "Confirm", exact: true }).click();
}

const packing = "11111111-1111-4111-8111-111111111111";
const viewerRole = "33333333-3333-4333-8333-333333333333";
const allRole = "44444444-4444-4444-8444-444444444444";

/** The task stack as the URL search params decode it, colons and all. */
function taskIs(expected: string) {
  return (url: URL) => url.searchParams.get("task") === expected;
}

test("a protected staff edit resumes only that action after the owner code proof", async ({
  page,
}) => {
  const writes: { method: string; path: string; body: unknown }[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/auth/") && request.method() !== "GET") {
      const raw = request.postData();
      writes.push({
        method: request.method(),
        path: url.pathname,
        body: raw ? JSON.parse(raw) : null,
      });
    }
  });
  await page.goto("/settings?section=security");
  // Registration happens only in the owner's channel: no in-app Add staff.
  await expect(
    page.getByRole("button", { name: "Add staff", exact: true }),
  ).toHaveCount(0);
  const workForm = await openStaffEdit(page, /Packing operator/);
  await expect(page).toHaveURL(
    taskIs(`staff-detail:${packing},staff-edit:${packing}`),
  );
  await page.getByRole("combobox", { name: "Work role", exact: true }).click();
  await page
    .getByRole("option", { name: "All work permissions", exact: true })
    .click();
  await workForm
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  // The write answers owner_proof_required, so the app sends a fresh code and
  // asks for it before retrying.
  await confirmProof(page);
  // The work page closes back to the staff detail.
  await expect(workForm).toHaveCount(0);
  await expect(page).toHaveURL(taskIs(`staff-detail:${packing}`));
  const edit = {
    name: "Packing operator",
    username: "packing.operator",
    email: null,
    phone: "+919876543210",
    workRoleId: allRole,
  };
  expect(writes).toEqual([
    { method: "PATCH", path: `/api/auth/staff/${packing}`, body: edit },
    { method: "POST", path: "/api/auth/owner/proof/start", body: null },
    {
      method: "POST",
      path: "/api/auth/owner/proof/verify",
      body: { code: DEMO_CODE },
    },
    { method: "PATCH", path: `/api/auth/staff/${packing}`, body: edit },
  ]);
});

test("a new role can be created from staff edit without losing the draft", async ({
  page,
}) => {
  await page.goto("/settings?section=security");
  const workForm = await openStaffEdit(page, /Packing operator/);
  await workForm.getByLabel("Name", { exact: true }).fill("Receipt operator");
  await page.getByRole("combobox", { name: "Work role", exact: true }).click();
  await page
    .getByRole("option", { name: "Add work role…", exact: true })
    .click();
  // The staff form stays mounted beneath the role page with its draft.
  await expect(workForm).toBeHidden();
  await expect(page).toHaveURL(
    taskIs(`staff-detail:${packing},staff-edit:${packing},role-new`),
  );
  const rolePage = page.locator('[data-work-page="work-role"]');
  await expect(rolePage).toBeVisible();
  await rolePage.getByLabel("Role name").fill("Order team");
  await rolePage.getByLabel("Add and edit orders", { exact: true }).check();
  await rolePage
    .getByRole("button", { name: "Add work role", exact: true })
    .click();
  // Role writes are protected too: the owner code proof gates the retry.
  await confirmProof(page);
  await expect(rolePage).toHaveCount(0);
  await expect(page).toHaveURL(
    taskIs(`staff-detail:${packing},staff-edit:${packing}`),
  );
  await expect(workForm).toBeVisible();
  await expect(workForm.getByLabel("Name", { exact: true })).toHaveValue(
    "Receipt operator",
  );
  await expect(
    page.getByRole("combobox", { name: "Work role", exact: true }),
  ).toContainText("Order team");
});

test("stock viewers can inspect masters without write controls", async ({
  page,
  demoApi,
}) => {
  const { user } = (await (await demoApi.request("/api/auth/me")).json()) as {
    user: Record<string, unknown>;
  };
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        user: {
          ...user,
          role: "staff",
          workRole: {
            id: viewerRole,
            name: "Stock viewer",
            permissions: ["stock.view"],
            allWorkPermissions: false,
            version: 1,
          },
        },
      },
    }),
  );
  const writes: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() !== "GET" &&
      /\/api\/(orders|packing|challans|masters)/.test(request.url())
    )
      writes.push(request.url());
  });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Home", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "New order", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('a[href="/recycle-bin"]')).toHaveCount(0);
  await page.goto("/masters?list=company", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("button", { name: "Add company", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: /^Details for / })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "View company", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Save changes", exact: true }),
  ).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("workflow managers can choose existing references without permission to create masters", async ({
  page,
  demoApi,
}) => {
  const { user } = (await (await demoApi.request("/api/auth/me")).json()) as {
    user: Record<string, unknown>;
  };
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        user: {
          ...user,
          role: "staff",
          workRole: {
            id: viewerRole,
            name: "Yarn operations",
            permissions: ["stock.view", "packing.manage"],
            allWorkPermissions: false,
            version: 1,
          },
        },
      },
    }),
  );
  await page.goto("/packing");
  await page.getByRole("button", { name: "New packing", exact: true }).click();
  const packingForm = page.locator('[data-work-page="packing-form"]');
  await packingForm
    .getByRole("combobox", { name: "Customer", exact: true })
    .fill("New customer");
  await expect(page.getByRole("option", { name: /Add customer/ })).toHaveCount(
    0,
  );
  await page.keyboard.press("Escape");
  await packingForm
    .getByRole("combobox", { name: "Customer", exact: true })
    .fill("Shah");
  await page.getByRole("option", { name: /Shah Textiles/ }).click();
  await expect(
    packingForm.getByRole("combobox", { name: "Customer", exact: true }),
  ).toHaveValue("Shah Textiles");
});

test("staff edit retains input after server rejection", async ({ page }) => {
  let attempts = 0;
  await page.route(`**/api/auth/staff/${packing}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    attempts++;
    await route.fulfill({ status: 400, json: { error: "invalid_request" } });
  });
  await page.goto("/settings?section=security");
  const workForm = await openStaffEdit(page, /Packing operator/);
  await workForm.getByLabel("Name", { exact: true }).fill("Retained name");
  await workForm
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await expect(
    workForm.getByText("Check the form fields and try again."),
  ).toBeVisible();
  await expect(workForm.getByLabel("Name", { exact: true })).toHaveValue(
    "Retained name",
  );
  expect(attempts).toBe(1);
});

test("disable confirmation names and patches the selected account", async ({
  page,
}) => {
  const patches: unknown[] = [];
  await page.route(`**/api/auth/staff/${packing}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    patches.push(route.request().postDataJSON());
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto("/settings?section=security");
  await page.getByRole("button", { name: /Packing operator/ }).click();
  const detail = page.locator('[data-work-page="staff-detail"]');
  await expect(detail).toBeVisible();
  await openStaffAction(page, detail, "Disable");
  const dialog = page.getByRole("alertdialog", {
    name: "Disable Packing operator?",
  });
  await expect(dialog).toContainText("Packing operator");
  await dialog.getByRole("button", { name: "Disable", exact: true }).click();
  await expect.poll(() => patches).toEqual([{ status: "disabled" }]);
});

for (const assigned of [true, false]) {
  test(`staff with ${assigned ? "a work role" : "no work role"} cannot see owner controls or fetch private admin data`, async ({
    page,
    demoApi,
  }) => {
    const response = await demoApi.request("/api/auth/me");
    const { user } = (await response.json()) as {
      user: Record<string, unknown>;
    };
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({
        json: {
          user: {
            ...user,
            role: "staff",
            workRole: assigned
              ? {
                  id: viewerRole,
                  name: "Stock viewer",
                  permissions: ["stock.view"],
                  allWorkPermissions: false,
                  version: 1,
                }
              : null,
          },
        },
      }),
    );
    const privateReads: string[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (
        path === "/api/auth/staff" ||
        path === "/api/auth/login/codes" ||
        path === "/api/auth/telegram-admins" ||
        path === "/api/auth/management-events"
      )
        privateReads.push(path);
    });
    await page.goto("/settings?section=security");
    await expect(
      page.getByText(
        `Your access: ${assigned ? "Stock viewer" : "No work role"}`,
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Staff", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Staff sign-in codes", exact: true }),
    ).toHaveCount(0);
    await expect(page.getByText("48151623", { exact: true })).toHaveCount(0);
    // A deep link to an owner task page renders nothing for staff.
    await page.goto(`/settings?section=security&task=staff-edit:${packing}`);
    await expect(
      page.getByRole("heading", { name: "Security", exact: true }),
    ).toBeVisible();
    await expect(page.locator('[data-work-page="staff-form"]')).toHaveCount(0);
    // Every signed-in user can approve their own new device from Settings.
    await page.goto("/settings?section=devices");
    await expect(
      page.getByRole("button", { name: "Sign in device" }),
    ).toBeVisible();
    // And any signed-in user can open QR self-approval on this device.
    await page.goto(`/login/scan/${DEMO_LOGIN.id}`);
    await expect(page).toHaveURL(new RegExp(`/login/scan/${DEMO_LOGIN.id}$`));
    await expect(
      page.getByRole("heading", { name: "Sign in another device?" }),
    ).toBeVisible();
    expect(privateReads).toEqual([]);
  });
}

test("an uncertain staff edit is not retried and keeps the draft", async ({
  page,
}) => {
  let attempts = 0;
  await page.route(`**/api/auth/staff/${packing}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    attempts++;
    await route.abort("connectionfailed");
  });
  await page.goto("/settings?section=security");
  const workForm = await openStaffEdit(page, /Packing operator/);
  await workForm.getByLabel("Name", { exact: true }).fill("Uncertain operator");
  await workForm
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await expect(
    workForm.getByText(
      "Could not reach the server. Check your connection and try again.",
    ),
  ).toBeVisible();
  await expect(workForm.getByLabel("Name", { exact: true })).toHaveValue(
    "Uncertain operator",
  );
  expect(attempts).toBe(1);
});

test("security form remains usable in dark mode without horizontal overflow", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/settings?section=security");
  await openStaffEdit(page, /Packing operator/);
  const name = page.getByLabel("Name", { exact: true });
  await name.focus();
  await expect(name).toBeFocused();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("role change patches the selected staff without revoking devices", async ({
  page,
}) => {
  const mutations: { method: string; path: string; body: unknown }[] = [];
  await page.route(`**/api/auth/staff/${packing}`, async (route) => {
    mutations.push({
      method: route.request().method(),
      path: new URL(route.request().url()).pathname,
      body: route.request().postDataJSON(),
    });
    await route.fulfill({ json: { ok: true } });
  });
  page.on("request", (request) => {
    if (request.method() === "DELETE" && request.url().includes("/devices/"))
      mutations.push({
        method: "DELETE",
        path: new URL(request.url()).pathname,
        body: null,
      });
  });
  await page.goto("/settings?section=security");
  await page.getByRole("button", { name: /Packing operator/ }).click();
  const detail = page.locator('[data-work-page="staff-detail"]');
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "Edit staff", exact: true }).click();
  const staffPage = page.locator('[data-work-page="staff-form"]');
  await expect(staffPage).toBeVisible();
  await expect(
    staffPage.getByRole("heading", { name: "Edit Packing operator" }),
  ).toBeVisible();
  await staffPage.getByRole("combobox", { name: "Work role" }).click();
  await page
    .getByRole("option", { name: "All work permissions", exact: true })
    .click();
  await staffPage.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(() => mutations.length).toBe(1);
  expect(mutations).toEqual([
    {
      method: "PATCH",
      path: `/api/auth/staff/${packing}`,
      body: {
        name: "Packing operator",
        username: "packing.operator",
        email: null,
        phone: "+919876543210",
        workRoleId: allRole,
      },
    },
  ]);
});

test("device revoke identifies the selected person and device", async ({
  page,
}) => {
  let deleted = "";
  await page.route(`**/api/auth/staff/${packing}/devices`, (route) =>
    route.fulfill({
      json: {
        devices: [
          {
            id: "device-one",
            label: "Factory tablet",
            platform: "android",
            lastSeenAt: "2026-01-01T00:00:00.000Z",
            revokedAt: null,
          },
        ],
        nextCursor: null,
      },
    }),
  );
  await page.route(
    `**/api/auth/staff/${packing}/devices/device-one`,
    (route) => {
      deleted = new URL(route.request().url()).pathname;
      return route.fulfill({ json: { ok: true } });
    },
  );
  await page.goto("/settings?section=security");
  await page.getByRole("button", { name: /Packing operator/ }).click();
  const detail = page.locator('[data-work-page="staff-detail"]');
  await expect(detail).toBeVisible();
  await openStaffAction(page, detail, "Devices");
  const devicesPage = page.locator('[data-work-page="staff-devices"]');
  await expect(devicesPage).toBeVisible();
  await expect(
    devicesPage.getByRole("heading", {
      name: "Packing operator's devices",
    }),
  ).toBeVisible();
  // The row's Revoke lives in its 3-dot menu: a menu item on wide, a button
  // in the phone's action sheet.
  await devicesPage
    .getByRole("button", { name: "Actions for Factory tablet", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Revoke", exact: true })
    .or(
      page
        .getByRole("dialog", {
          name: "Actions for Factory tablet",
          exact: true,
        })
        .getByRole("button", { name: "Revoke", exact: true }),
    )
    .click();
  const confirm = page.getByRole("alertdialog", {
    name: "Revoke Factory tablet?",
  });
  await expect(confirm).toContainText("Packing operator");
  await confirm.getByRole("button", { name: "Revoke device" }).click();
  await expect
    .poll(() => deleted)
    .toBe(`/api/auth/staff/${packing}/devices/device-one`);
});

test("the staff editor is a dedicated page; browser Back traverses the task first", async ({
  page,
}) => {
  await page.goto("/settings?section=security");
  await expect(page.locator('[data-work-page="staff-form"]')).toHaveCount(0);
  // Opening the editor is a real page in the URL-driven task stack.
  const workForm = await openStaffEdit(page, /Packing operator/);
  await expect(page).toHaveURL(
    taskIs(`staff-detail:${packing},staff-edit:${packing}`),
  );
  // Focus starts on the page heading.
  await expect(workForm.locator(".page-title")).toBeFocused();
  // Browser Back returns to the staff detail without leaving Settings.
  await page.goBack();
  await expect(workForm).toHaveCount(0);
  await expect(page).toHaveURL(taskIs(`staff-detail:${packing}`));
  await expect(page.locator('[data-work-page="staff-detail"]')).toBeVisible();
  // Back again returns to the index.
  await page.goBack();
  await expect(page).not.toHaveURL(/task=/);
  await expect(
    page.getByRole("heading", { name: "Staff", exact: true }),
  ).toBeVisible();
  // Back again retraces the same steps from the role page.
  const reopened = await openStaffEdit(page, /Packing operator/);
  await reopened.getByLabel("Name", { exact: true }).fill("Back keeper");
  await page.getByRole("combobox", { name: "Work role", exact: true }).click();
  await page
    .getByRole("option", { name: "Add work role…", exact: true })
    .click();
  const rolePage = page.locator('[data-work-page="work-role"]');
  await expect(rolePage).toBeVisible();
  await page.goBack();
  await expect(rolePage).toHaveCount(0);
  await expect(page).toHaveURL(
    taskIs(`staff-detail:${packing},staff-edit:${packing}`),
  );
  await expect(
    page
      .locator('[data-work-page="staff-form"]')
      .getByLabel("Name", { exact: true }),
  ).toHaveValue("Back keeper");
  await page.goBack();
  await expect(page).toHaveURL(taskIs(`staff-detail:${packing}`));
  await page.goBack();
  await expect(page).not.toHaveURL(/task=/);
  await expect(
    page.getByRole("heading", { name: "Staff", exact: true }),
  ).toBeVisible();
});

test("staff form fits a narrow phone without horizontal overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/settings?section=security");
  await openStaffEdit(page, /Packing operator/);
  await expect(page.locator('[data-work-page="staff-form"]')).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("staff devices is a dedicated page and Back returns to the staff list", async ({
  page,
}) => {
  await page.goto("/settings?section=security");
  await page.getByRole("button", { name: /Packing operator/ }).click();
  const detail = page.locator('[data-work-page="staff-detail"]');
  await expect(detail).toBeVisible();
  await openStaffAction(page, detail, "Devices");
  const devicesPage = page.locator('[data-work-page="staff-devices"]');
  await expect(devicesPage).toBeVisible();
  await expect(
    devicesPage.getByRole("heading", {
      name: "Packing operator's devices",
    }),
  ).toBeVisible();
  await expect(
    devicesPage.getByText("No devices yet", { exact: false }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(devicesPage).toHaveCount(0);
  await expect(detail).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(detail).toHaveCount(0);
  await expect(page).not.toHaveURL(/task=/);
  await expect(
    page.getByRole("heading", { name: "Staff", exact: true }),
  ).toBeVisible();
});
