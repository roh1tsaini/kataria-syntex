import { test, expect, openReceiptAction } from "./fixtures/app";
import type { Locator, Page } from "@playwright/test";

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

const packing = "11111111-1111-4111-8111-111111111111";
const viewerRole = "33333333-3333-4333-8333-333333333333";
const allRole = "44444444-4444-4444-8444-444444444444";

async function chooseViewer(page: Page) {
  await page.getByRole("combobox", { name: "Work role", exact: true }).click();
  await page.getByRole("option", { name: "Stock viewer", exact: true }).click();
}

test("owner-created staff uses a protected action and resumes only that action", async ({
  page,
}) => {
  const writes: { path: string; body: unknown }[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/auth/") && request.method() !== "GET")
      writes.push({ path: url.pathname, body: request.postDataJSON() });
  });
  await page.goto("/settings?section=security");
  await expect(
    page.getByRole("button", { name: /Open account requests/ }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Add staff", exact: true }).click();
  const workForm = page.locator('[data-work-page="staff-form"]');
  await expect(workForm).toBeVisible();
  await expect(page).toHaveURL(/task=staff-new/);
  await workForm.getByLabel("Name", { exact: true }).fill("New operator");
  await workForm.getByLabel("Username", { exact: true }).fill("new.operator");
  await workForm
    .getByLabel("Mobile number", { exact: true })
    .fill("+919111222333");
  await chooseViewer(page);
  await workForm
    .getByRole("button", { name: "Add staff", exact: true })
    .click();
  const proof = page.getByRole("dialog", {
    name: "Confirm with authenticator",
  });
  await expect(proof).toBeVisible();
  await proof.getByLabel("Authenticator code").fill("123456");
  await proof.getByRole("button", { name: "Confirm", exact: true }).click();
  // The work page closes back to the staff list.
  await expect(page).not.toHaveURL(/task=/);
  await expect(workForm).toHaveCount(0);
  await expect(page.getByText("New operator", { exact: true })).toBeVisible();
  expect(writes).toEqual([
    {
      path: "/api/auth/staff",
      body: {
        name: "New operator",
        username: "new.operator",
        email: null,
        phone: "+919111222333",
        workRoleId: viewerRole,
      },
    },
    { path: "/api/auth/owner/totp/verify", body: { code: "123456" } },
    {
      path: "/api/auth/staff",
      body: {
        name: "New operator",
        username: "new.operator",
        email: null,
        phone: "+919111222333",
        workRoleId: viewerRole,
      },
    },
  ]);
});

test("a new role can be created from staff selection without losing the staff draft", async ({
  page,
}) => {
  await page.goto("/settings?section=security");
  await page.getByRole("button", { name: "Add staff", exact: true }).click();
  const workForm = page.locator('[data-work-page="staff-form"]');
  await workForm.getByLabel("Name", { exact: true }).fill("Receipt operator");
  await workForm
    .getByLabel("Username", { exact: true })
    .fill("receipt.operator");
  await workForm
    .getByLabel("Mobile number", { exact: true })
    .fill("+919111222334");
  await page.getByRole("combobox", { name: "Work role", exact: true }).click();
  await page
    .getByRole("option", { name: "Add work role…", exact: true })
    .click();
  // The staff form stays mounted beneath the role page with its draft.
  await expect(workForm).toBeHidden();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("task") === "staff-new,role-new",
  );
  const rolePage = page.locator('[data-work-page="work-role"]');
  await expect(rolePage).toBeVisible();
  await rolePage.getByLabel("Role name").fill("Receipt team");
  await rolePage
    .getByLabel("Add and edit raw material receipts", { exact: true })
    .check();
  await rolePage
    .getByRole("button", { name: "Add work role", exact: true })
    .click();
  const proof = page.getByRole("dialog", {
    name: "Confirm with authenticator",
  });
  await proof.getByLabel("Authenticator code").fill("123456");
  await proof.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(rolePage).toHaveCount(0);
  await expect(page).toHaveURL(/task=staff-new$/);
  await expect(workForm).toBeVisible();
  await expect(workForm.getByLabel("Name", { exact: true })).toHaveValue(
    "Receipt operator",
  );
  await expect(
    page.getByRole("combobox", { name: "Work role", exact: true }),
  ).toContainText("Receipt team");
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/auth/staff") &&
      response.request().method() === "POST",
  );
  await workForm
    .getByRole("button", { name: "Add staff", exact: true })
    .click();
  expect((await saved).ok()).toBe(true);
  await expect(
    page.getByText("Receipt operator", { exact: true }),
  ).toBeVisible();
});

test("stock viewers can inspect receipts, masters and worker stock without write controls", async ({
  page,
  demoApi,
}) => {
  // This walkthrough covers five screens and their detail dialogs.
  test.setTimeout(60_000);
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
      /\/api\/(raw-material|job-work|masters)/.test(request.url())
    )
      writes.push(request.url());
  });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Overview", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "New receipt", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('a[href="/recycle-bin"]')).toHaveCount(0);
  await page.goto("/raw-material");
  await expect(
    page.getByRole("button", { name: "New receipt", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: /^Details for / })
    .first()
    .click();
  // Read-only roles keep the read-first page and get no destructive action.
  const receiptDetail = page.locator('[data-work-page="receipt-detail"]');
  await expect(receiptDetail).toBeVisible();
  await expect(
    receiptDetail.getByRole("button", { name: /Delete receipt/ }),
  ).toHaveCount(0);
  await openReceiptAction(page, "Edit receipt");
  const receipt = page.locator('[data-work-page="receipt"]');
  await expect(receipt).toBeVisible();
  await expect(
    receipt.getByLabel("Net weight", { exact: false }),
  ).toBeDisabled();
  await expect(
    receipt.getByRole("button", { name: /Save|Delete/ }),
  ).toHaveCount(0);
  const moreDetails = receipt.getByRole("button", {
    name: "More details",
    exact: true,
  });
  const initialExpanded = await moreDetails.getAttribute("aria-expanded");
  await moreDetails.click();
  await expect(moreDetails).toHaveAttribute(
    "aria-expanded",
    initialExpanded === "true" ? "false" : "true",
  );
  if (initialExpanded === "true") await moreDetails.click();
  await expect(receipt.getByLabel("Notes", { exact: true })).toBeDisabled();
  await receipt.getByRole("button", { name: "Stock", exact: true }).click();
  const stock = page.locator('[data-work-page="receipt-stock"]');
  await expect(stock.getByText("Left here", { exact: true })).toBeVisible();
  await expect(
    stock.getByRole("button", { name: /Fix receipt weight|Count what's left/ }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  // Back returns to the receipt draft; it is still mounted underneath.
  await expect(receipt).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(receipt).toBeHidden();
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
  await page.goto("/receive-from-job-worker");
  await expect(
    page.getByRole("heading", { name: "Job work", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Receive yarn|^Receive / }),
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
            permissions: ["receipts.manage", "job_work.manage"],
            allWorkPermissions: false,
            version: 1,
          },
        },
      },
    }),
  );
  await page.goto("/raw-material");
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const receipt = page.locator('[data-work-page="receipt"]');
  await receipt
    .getByRole("combobox", { name: "Sender", exact: true })
    .fill("New sender");
  await expect(page.getByRole("option", { name: /Add sender/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await receipt
    .getByRole("combobox", { name: "Sender", exact: true })
    .fill("Shreeji");
  await page.getByRole("option", { name: /Shreeji Yarns/ }).click();
  await expect(
    receipt.getByRole("combobox", { name: "Sender", exact: true }),
  ).toHaveValue("Shreeji Yarns");
  await page.goto("/send-to-job-worker");
  await page.getByRole("button", { name: "Send yarn", exact: true }).click();
  const send = page.locator('[data-work-page="job-send"]');
  await send
    .getByRole("combobox", { name: "Worker", exact: true })
    .fill("New worker");
  await expect(
    page.getByRole("option", { name: /Add job worker/ }),
  ).toHaveCount(0);
});

test("staff form retains input after server rejection", async ({ page }) => {
  let attempts = 0;
  await page.route("**/api/auth/staff", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    attempts++;
    await route.fulfill({ status: 400, json: { error: "invalid_request" } });
  });
  await page.goto("/settings?section=security");
  await page.getByRole("button", { name: "Add staff", exact: true }).click();
  const workForm = page.locator('[data-work-page="staff-form"]');
  await workForm.getByLabel("Name", { exact: true }).fill("Retained name");
  await workForm.getByLabel("Username", { exact: true }).fill("retained.name");
  await workForm
    .getByLabel("Mobile number", { exact: true })
    .fill("1234567890");
  await chooseViewer(page);
  await workForm
    .getByRole("button", { name: "Add staff", exact: true })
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
  test(`staff with ${assigned ? "a work role" : "no work role"} cannot see owner controls or fetch private staff and QR info`, async ({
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
        path === "/api/auth/qr/info" ||
        path === "/api/auth/registrations"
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
    await page.goto("/settings?section=security&task=staff-new");
    await expect(
      page.getByRole("heading", { name: "Security", exact: true }),
    ).toBeVisible();
    await expect(page.locator('[data-work-page="staff-form"]')).toHaveCount(0);
    await page.goto("/devices");
    await expect(
      page.getByRole("button", { name: "Sign in device" }),
    ).toHaveCount(0);
    await page.goto("/login/scan/demo-login-request");
    await expect(page).not.toHaveURL(/login\/scan/);
    expect(privateReads).toEqual([]);
    await expect(page.getByText("123456", { exact: true })).toHaveCount(0);
  });
}

test("an uncertain staff write is not retried and keeps the draft", async ({
  page,
}) => {
  let attempts = 0;
  await page.route("**/api/auth/staff", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    attempts++;
    await route.abort("connectionfailed");
  });
  await page.goto("/settings?section=security");
  await page.getByRole("button", { name: "Add staff", exact: true }).click();
  const workForm = page.locator('[data-work-page="staff-form"]');
  await workForm.getByLabel("Name", { exact: true }).fill("Uncertain operator");
  await workForm
    .getByLabel("Username", { exact: true })
    .fill("uncertain.operator");
  await workForm
    .getByLabel("Mobile number", { exact: true })
    .fill("1234567890");
  await chooseViewer(page);
  await workForm
    .getByRole("button", { name: "Add staff", exact: true })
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
  await page.getByRole("button", { name: "Add staff", exact: true }).click();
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
  await devicesPage.getByRole("button", { name: "Revoke" }).click();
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
  await page.getByRole("button", { name: "Add staff", exact: true }).click();
  const workForm = page.locator('[data-work-page="staff-form"]');
  await expect(workForm).toBeVisible();
  await expect(page).toHaveURL(/task=staff-new$/);
  // Focus starts on the page heading.
  await expect(workForm.locator(".page-title")).toBeFocused();
  // Browser Back returns to the index without leaving Settings.
  await page.goBack();
  await expect(workForm).toHaveCount(0);
  await expect(page).not.toHaveURL(/task=/);
  await expect(
    page.getByRole("heading", { name: "Staff", exact: true }),
  ).toBeVisible();
  // Back again retraces the same steps from the role page.
  await page.getByRole("button", { name: "Add staff", exact: true }).click();
  await page
    .locator('[data-work-page="staff-form"]')
    .getByLabel("Name", { exact: true })
    .fill("Back keeper");
  await page
    .locator('[data-work-page="staff-form"]')
    .getByRole("combobox", { name: "Work role", exact: true })
    .click();
  await page
    .getByRole("option", { name: "Add work role…", exact: true })
    .click();
  const rolePage = page.locator('[data-work-page="work-role"]');
  await expect(rolePage).toBeVisible();
  await page.goBack();
  await expect(rolePage).toHaveCount(0);
  await expect(page).toHaveURL(/task=staff-new$/);
  await expect(
    page
      .locator('[data-work-page="staff-form"]')
      .getByLabel("Name", { exact: true }),
  ).toHaveValue("Back keeper");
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
  await page.getByRole("button", { name: "Add staff", exact: true }).click();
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
