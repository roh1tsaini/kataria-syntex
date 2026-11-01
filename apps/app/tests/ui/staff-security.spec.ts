import { test, expect } from "./fixtures/app";

const packing = "11111111-1111-4111-8111-111111111111";

test("closed requests allow a protected staff creation and resume only that action", async ({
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
    page.getByText("Closed: people cannot request an account.", {
      exact: false,
    }),
  ).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill("New operator");
  await page.getByLabel("Mobile number", { exact: true }).fill("+919111222333");
  await page.getByRole("button", { name: "Add staff", exact: true }).click();
  const proof = page.getByRole("dialog", {
    name: "Confirm with authenticator",
  });
  await expect(proof).toBeVisible();
  await proof.getByLabel("Authenticator code").fill("123456");
  await proof.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByText("New operator", { exact: true })).toBeVisible();
  expect(writes).toEqual([
    {
      path: "/api/auth/staff",
      body: { name: "New operator", phone: "+919111222333", role: "packer" },
    },
    { path: "/api/auth/owner/totp/verify", body: { code: "123456" } },
    {
      path: "/api/auth/staff",
      body: { name: "New operator", phone: "+919111222333", role: "packer" },
    },
  ]);
});

test("staff form retains input after server rejection", async ({ page }) => {
  let attempts = 0;
  await page.route("**/api/auth/staff", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    attempts++;
    await route.fulfill({ status: 400, json: { error: "invalid_request" } });
  });
  await page.goto("/settings?section=security");
  await page.getByLabel("Name", { exact: true }).fill("Retained name");
  await page.getByLabel("Mobile number", { exact: true }).fill("1234567890");
  await page.getByRole("button", { name: "Add staff", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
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
  const row = page
    .getByText("Packing operator", { exact: true })
    .locator("../..");
  await row.getByRole("button", { name: "Disable" }).click();
  const dialog = page.getByRole("alertdialog", {
    name: "Disable Packing operator?",
  });
  await expect(dialog).toContainText("Packing operator");
  await dialog.getByRole("button", { name: "Disable", exact: true }).click();
  await expect.poll(() => patches).toEqual([{ status: "disabled" }]);
});

for (const role of ["admin", "packer"] as const) {
  test(`${role} cannot see owner controls or fetch private staff and QR info`, async ({
    page,
    demoApi,
  }) => {
    const response = await demoApi.request("/api/auth/me");
    const { user } = (await response.json()) as {
      user: Record<string, unknown>;
    };
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({ json: { user: { ...user, role } } }),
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
    if (role === "admin") {
      await expect(page.getByText("Your access: Admin")).toBeVisible();
    } else {
      await expect(
        page.getByRole("heading", { name: "Account access" }),
      ).toBeVisible();
    }
    await expect(
      page.getByRole("heading", { name: "Staff", exact: true }),
    ).toHaveCount(0);
    await page.goto("/devices");
    await expect(
      page.getByRole("button", { name: "Approve a device" }),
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
  await page.getByLabel("Name", { exact: true }).fill("Uncertain operator");
  await page.getByLabel("Mobile number", { exact: true }).fill("1234567890");
  await page.getByRole("button", { name: "Add staff", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
    "Uncertain operator",
  );
  expect(attempts).toBe(1);
});

test("security form remains usable in dark mode without horizontal overflow", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/settings?section=security");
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
  await page
    .getByText("Packing operator", { exact: true })
    .locator("../..")
    .getByRole("button", { name: "Edit" })
    .click();
  await page.getByRole("combobox", { name: "Role" }).click();
  await page.getByRole("option", { name: "Admin", exact: true }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(() => mutations.length).toBe(1);
  expect(mutations).toEqual([
    {
      method: "PATCH",
      path: `/api/auth/staff/${packing}`,
      body: { name: "Packing operator", phone: "+919876543210", role: "admin" },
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
  await page
    .getByText("Packing operator", { exact: true })
    .locator("../..")
    .getByRole("button", { name: "Devices" })
    .click();
  await page
    .getByRole("dialog", { name: "Packing operator's devices" })
    .getByRole("button", { name: "Revoke" })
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
