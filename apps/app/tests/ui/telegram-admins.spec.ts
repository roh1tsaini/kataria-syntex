import { test, expect } from "./fixtures/app";
import { signInAsStaff } from "./fixtures/staff-route";
import { DEMO_CODE } from "../../scripts/demo/content/records";
import type { Page } from "@playwright/test";

const primaryOwnerId = "900000001";
const enabledAdminId = "712345678";
const ownerUserId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

/**
 * Opens one administrator row's 3-dot menu and picks an action. Wide layouts
 * open a menu; phone opens a sheet of buttons.
 */
async function pickAdminAction(page: Page, id: string, action: string) {
  const label = `Actions for Telegram administrator ${id}`;
  await page.getByRole("button", { name: label, exact: true }).click();
  await page
    .getByRole("menuitem", { name: action, exact: true })
    .or(
      page
        .getByRole("dialog", { name: label, exact: true })
        .getByRole("button", { name: action, exact: true }),
    )
    .click();
}

const viewports = [
  { name: "wide", width: 1280, height: 900 },
  { name: "phone", width: 390, height: 844 },
  { name: "narrow phone", width: 320, height: 720 },
] as const;

for (const viewport of viewports) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`owner security fits ${viewport.name} in ${colorScheme} mode`, async ({
      page,
    }) => {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
      await page.emulateMedia({ colorScheme });
      await page.goto("/settings?section=security");

      await expect(
        page.getByRole("heading", { name: "Telegram administrators" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Management history" }),
      ).toBeVisible();
      // Staff and roles are index sections here; their forms open as
      // dedicated work pages, so no inline staff form renders in the list.
      await expect(
        page.getByRole("heading", { name: "Staff", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Work roles", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByLabel("Mobile number", { exact: true }),
      ).toHaveCount(0);
      await expect(
        page.getByText(primaryOwnerId, { exact: true }),
      ).toBeVisible();
      await expect(
        page
          .locator("#setting-telegram")
          .getByText(enabledAdminId, { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText("App · Demo user", { exact: true }).first(),
      ).toBeVisible();
      await expect(
        page.getByRole("button", {
          name: new RegExp(primaryOwnerId),
        }),
      ).toHaveCount(0);

      const idField = page.getByLabel("Telegram numeric user ID");
      await idField.focus();
      await expect(idField).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(
        page.getByRole("button", { name: "Allow Telegram ID" }),
      ).toBeFocused();
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= window.innerWidth &&
            document.body.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
    });
  }
}

test("staff do not render or request Telegram administration or management history", async ({
  page,
  demoApi,
}) => {
  const response = await demoApi.request("/api/auth/me");
  const { user } = (await response.json()) as {
    user: Record<string, unknown>;
  };
  await signInAsStaff(page, user, {
    id: "33333333-3333-4333-8333-333333333333",
    name: "Stock viewer",
    permissions: ["stock.view"],
  });
  const privateReads: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (
      path === "/api/auth/telegram-admins" ||
      path === "/api/auth/management-events"
    )
      privateReads.push(path);
  });

  await page.goto("/settings?section=security");
  await expect(page.getByText("Your access: Stock viewer")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Telegram administrators" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Management history" }),
  ).toHaveCount(0);
  expect(privateReads).toEqual([]);
});

test("a rejected Telegram administrator add keeps its draft and shows an inline error", async ({
  page,
}) => {
  let attempts = 0;
  await page.route("**/api/auth/telegram-admins", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    attempts++;
    return route.fulfill({
      status: 400,
      json: { error: "invalid_request" },
    });
  });
  await page.goto("/settings?section=security");
  const idField = page.getByLabel("Telegram numeric user ID");
  await idField.fill("745671239");
  await page.getByRole("button", { name: "Allow Telegram ID" }).click();
  await expect(idField).toHaveAccessibleDescription(
    "Check the form fields and try again.",
  );
  await expect(idField).toHaveValue("745671239");
  expect(attempts).toBe(1);
});

test("an uncertain Telegram administrator write is not retried and keeps its draft", async ({
  page,
}) => {
  let attempts = 0;
  await page.route("**/api/auth/telegram-admins", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    attempts++;
    return route.abort("connectionfailed");
  });
  await page.goto("/settings?section=security");
  const idField = page.getByLabel("Telegram numeric user ID");
  await idField.fill("745671239");
  await page.getByRole("button", { name: "Allow Telegram ID" }).click();
  await expect(idField).toHaveAccessibleDescription(
    /Check the list before trying again\./,
  );
  await expect(idField).toHaveValue("745671239");
  expect(attempts).toBe(1);
});

test("the same Telegram administrator add resumes once after the owner code proof", async ({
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
  let codeReads = 0;
  await page.route("**/api/auth/login/codes", async (route) => {
    if (route.request().method() === "GET") codeReads++;
    return route.fallback();
  });
  let attempts = 0;
  await page.route("**/api/auth/telegram-admins", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    attempts++;
    if (attempts === 1)
      return route.fulfill({
        status: 403,
        json: { error: "owner_proof_required" },
      });
    return route.fallback();
  });
  await page.goto("/settings?section=security");
  const idField = page.getByLabel("Telegram numeric user ID");
  await idField.fill("745671239");
  await page.getByRole("button", { name: "Allow Telegram ID" }).click();

  // The write answers owner_proof_required: a fresh code goes to the owner
  // and the neutral Enter code prompt asks for it before the retry.
  const proof = page.getByRole("dialog", { name: "Enter code", exact: true });
  await expect(proof).toBeVisible();
  const proofText = await proof.evaluate(
    (element) => (element as HTMLElement).innerText,
  );
  expect(proofText).toContain("Enter the 8-digit code to continue.");
  expect(proofText).not.toMatch(/telegram|authenticator/i);
  await expect(idField).toHaveValue("745671239");
  await proof.getByLabel("Code", { exact: true }).fill(DEMO_CODE);
  await proof.getByRole("button", { name: "Confirm", exact: true }).click();

  await expect(
    page.getByText("745671239", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByText("Target 745671239", { exact: false }),
  ).toBeVisible();
  await expect.poll(() => codeReads).toBeGreaterThan(1);
  expect(writes).toEqual([
    {
      method: "POST",
      path: "/api/auth/telegram-admins",
      body: { telegramId: "745671239" },
    },
    { method: "POST", path: "/api/auth/owner/proof/start", body: null },
    {
      method: "POST",
      path: "/api/auth/owner/proof/verify",
      body: { code: DEMO_CODE },
    },
    {
      method: "POST",
      path: "/api/auth/telegram-admins",
      body: { telegramId: "745671239" },
    },
  ]);
  await expect(idField).toHaveValue("");
});

test("the primary Telegram owner ID cannot be added and cancel keeps an admin", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() !== "GET" &&
      new URL(request.url()).pathname.startsWith("/api/auth/telegram-admins")
    )
      writes.push(request.method());
  });
  await page.goto("/settings?section=security");
  const idField = page.getByLabel("Telegram numeric user ID");
  await idField.fill(primaryOwnerId);
  await page.getByRole("button", { name: "Allow Telegram ID" }).click();
  await expect(idField).toHaveAccessibleDescription(
    /The primary owner ID is fixed/,
  );
  await expect(idField).toHaveValue(primaryOwnerId);
  expect(writes).toEqual([]);

  await pickAdminAction(page, enabledAdminId, "Remove");
  const confirmation = page.getByRole("alertdialog", {
    name: `Remove Telegram administrator ${enabledAdminId}?`,
  });
  await expect(confirmation).toContainText(
    "cancels their pending confirmations",
  );
  await confirmation.getByRole("button", { name: "Cancel" }).click();
  await expect(confirmation).toHaveCount(0);
  expect(writes).toEqual([]);
  await expect(
    page.getByText(enabledAdminId, { exact: true }).first(),
  ).toBeVisible();
});

test("admin and management history cursors load the next page automatically", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 2400 });
  const adminCursors: Array<string | null> = [];
  const eventCursors: Array<string | null> = [];
  const adminRows = [
    {
      telegramId: "734567890",
      enabled: true,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    },
    {
      telegramId: "756789012",
      enabled: true,
      createdAt: "2026-11-02T00:00:00.000Z",
      updatedAt: "2026-11-02T00:00:00.000Z",
    },
  ];
  await page.route("**/api/auth/telegram-admins**", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    adminCursors.push(cursor);
    return route.fulfill({
      json: {
        admins: cursor ? [adminRows[1]] : [adminRows[0]],
        primaryOwnerId,
        nextCursor: cursor ? null : adminRows[0]?.telegramId,
      },
    });
  });
  await page.route("**/api/auth/management-events**", async (route) => {
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    eventCursors.push(cursor);
    const pageIndex = cursor ? 1 : 0;
    return route.fulfill({
      json: {
        items: [
          {
            id:
              pageIndex === 0
                ? "b1000000-0000-4000-8000-000000000001"
                : "b1000000-0000-4000-8000-000000000002",
            actorSource: pageIndex === 0 ? "session" : "telegram",
            actorId: pageIndex === 0 ? ownerUserId : "712345678",
            ownerUserId,
            action: pageIndex === 0 ? "admin.add" : "admin.remove",
            subjectId: pageIndex === 0 ? "734567890" : "756789012",
            at:
              pageIndex === 0
                ? "2026-11-03T00:00:00.000Z"
                : "2026-11-02T00:00:00.000Z",
          },
        ],
        nextCursor: cursor ? null : "management-next-page",
      },
    });
  });

  await page.goto("/settings?section=security");
  await page
    .getByRole("heading", { name: "Telegram administrators" })
    .scrollIntoViewIfNeeded();
  await page
    .getByRole("heading", { name: "Management history" })
    .scrollIntoViewIfNeeded();
  await expect(
    page.getByText("756789012", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByText("Target 756789012", { exact: false }),
  ).toBeVisible();
  await expect.poll(() => adminCursors).toEqual([null, "734567890"]);
  await expect.poll(() => eventCursors).toEqual([null, "management-next-page"]);
});

test("a failed administrator page keeps rows and offers an inline retry", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 2400 });
  let nextAttempts = 0;
  await page.route("**/api/auth/telegram-admins**", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    if (!cursor)
      return route.fulfill({
        json: {
          admins: [
            {
              telegramId: "734567890",
              enabled: true,
              createdAt: "2026-11-01T00:00:00.000Z",
              updatedAt: "2026-11-01T00:00:00.000Z",
            },
          ],
          primaryOwnerId,
          nextCursor: "734567890",
        },
      });
    nextAttempts++;
    if (nextAttempts === 1)
      return route.fulfill({
        status: 503,
        json: { error: "internal_server_error" },
      });
    return route.fulfill({
      json: {
        admins: [
          {
            telegramId: "756789012",
            enabled: true,
            createdAt: "2026-11-02T00:00:00.000Z",
            updatedAt: "2026-11-02T00:00:00.000Z",
          },
        ],
        primaryOwnerId,
        nextCursor: null,
      },
    });
  });
  await page.goto("/settings?section=security");
  await page
    .getByRole("heading", { name: "Telegram administrators" })
    .scrollIntoViewIfNeeded();
  await page
    .getByRole("heading", { name: "Management history" })
    .scrollIntoViewIfNeeded();
  const retry = page
    .getByRole("region", { name: "Telegram administrators" })
    .getByRole("button", { name: "Try again", exact: true });
  await expect(retry).toBeVisible();
  await expect(
    page.getByText("734567890", { exact: true }).first(),
  ).toBeVisible();
  await retry.click();
  await expect(
    page.getByText("756789012", { exact: true }).first(),
  ).toBeVisible();
  expect(nextAttempts).toBe(2);
});
