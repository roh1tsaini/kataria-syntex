import type { Locator, Page, Request, Response } from "@playwright/test";
import { createDemoApi } from "../../scripts/demo/api";
import {
  test,
  expect,
  newReceipt,
  receiptRows,
  searchAndSettle,
} from "./fixtures/app";

/**
 * Focused acceptance for the raw-create recovery wiring around live context
 * changes: the held POST, the held receipt GET, SPA unmount and company
 * retargeting, plus the dark UNKNOWN/PENDING recovery state at every project
 * viewport. The controller-level invalidation rules are covered in
 * tests/unit/raw-create-save.test.ts; these tests drive the real app shell
 * (App.tsx visibilitychange bootstrap, real nav links, the real company
 * switcher) so no test-only hooks exist.
 */

const DEMO_ORIGIN = "http://127.0.0.1:1422";

type DemoApi = ReturnType<typeof createDemoApi>;

function operationHeaders(headers: Record<string, string>) {
  const next: Record<string, string> = { "Content-Type": "application/json" };
  const id = headers["x-operation-id"];
  const createdAt = headers["x-operation-created-at"];
  if (id !== undefined) next["X-Operation-Id"] = id;
  if (createdAt !== undefined) next["X-Operation-Created-At"] = createdAt;
  return next;
}

const DEMO_USER = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  name: "Demo user",
  email: "demo@example.test",
  phone: "+919987654321",
  username: null,
  workRole: null,
  role: "super_admin",
  permissionVersion: 1,
} as const;

/**
 * Until armed, /api/auth/me falls through to the demo profile (page bootstrap,
 * including StrictMode's double effect). Once armed, the next call returns a
 * valid profile with a raised permission version — what a returning device
 * sees when its permissions changed server-side. Callers assert the raised
 * version on the response body instead of counting calls, so StrictMode's
 * double bootstrap cannot skew the assertion.
 */
async function permissionChangeOnReturn(page: Page) {
  let armed = false;
  await page.route("**/api/auth/me", async (route) => {
    if (!armed) return route.fallback();
    await route.fulfill({
      json: { user: { ...DEMO_USER, permissionVersion: 2 } },
    });
  });
  return {
    arm: () => {
      armed = true;
    },
  };
}

/** Asserts the observed /api/auth/me response carried the changed profile. */
async function expectPermissionVersionRaised(meRequest: Request) {
  const response = await meRequest.response();
  expect(response).not.toBeNull();
  const body = (await response?.json()) as {
    user: { permissionVersion: number };
  };
  expect(body.user.permissionVersion).toBe(2);
}

/**
 * Dispatches the real visibilitychange event App.tsx listens to and returns
 * the /api/auth/me request it triggers (the listener only re-bootstraps when
 * the document is visible and authed).
 */
async function returnVisible(page: Page) {
  expect(await page.evaluate(() => document.visibilityState)).toBe("visible");
  const meRequest = page.waitForRequest(
    (request) =>
      request.method() === "GET" && request.url().includes("/api/auth/me"),
  );
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  return meRequest;
}

function settle(page: Page) {
  return page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

async function openNewReceipt(page: Page, lot: string) {
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const form = page.locator(`[data-work-page="receipt"]`);
  await form
    .getByRole("combobox", { name: "Sender", exact: true })
    .fill("Shreeji");
  await page.getByRole("option", { name: /Shreeji Yarns/ }).click();
  const net = form.getByLabel("Net weight", { exact: false });
  await net.fill("12.345");
  await net.blur();
  await form.getByRole("button", { name: "More details", exact: true }).click();
  await form.getByLabel("Lot number", { exact: false }).fill(lot);
  return form;
}

/**
 * Simulate an external history change. Normal sidebar navigation is blocked
 * while a modal is open; the save must also survive navigation outside it.
 */
async function spaNavViaLink(page: Page, to: string) {
  await page.evaluate((href) => {
    window.history.pushState(null, "", href);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, to);
}

/**
 * Holds the create POST. On release it forwards to the real demo API and
 * fulfills with the actual response, so releasing is a genuine server-side
 * commit whose acknowledgement the old context then receives late.
 */
async function holdCreatePost(page: Page, demoApi: DemoApi) {
  let posts = 0;
  let release = () => {};
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/raw-material", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.fallback();
    posts += 1;
    await hold;
    const response = await demoApi.request(request.url(), {
      method: "POST",
      headers: operationHeaders(request.headers()),
      body: request.postData() ?? undefined,
    });
    await route.fulfill({
      status: response.status,
      contentType: "application/json",
      body: await response.text(),
    });
  });
  return { posts: () => posts, release };
}

async function demoLotNos(demoApi: DemoApi, company: string) {
  const response = await demoApi.request(
    `${DEMO_ORIGIN}/api/raw-material?company=${company}`,
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    entries: Array<{ lotNo: string | null }>;
  };
  return body.entries.map((entry) => entry.lotNo);
}

function isPostToRawMaterial(response: Response) {
  return (
    response.request().method() === "POST" &&
    response.url().endsWith("/api/raw-material")
  );
}

test("an in-flight create is discarded when the permission version changes before the response lands", async ({
  page,
  demoApi,
}) => {
  const permissionChange = await permissionChangeOnReturn(page);
  const lot = "CTX-INFLIGHT";
  const form = await newReceipt(page, lot);
  const held = await holdCreatePost(page, demoApi);

  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  await expect(
    form.getByText("Saving receipt. Keep this open until it finishes.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(held.posts()).toBe(1);

  // The signed-in permission version changes while the POST is held: the real
  // visibilitychange -> bootstrap() -> GET /api/auth/me path.
  permissionChange.arm();
  const meRequest = await returnVisible(page);
  await expectPermissionVersionRaised(meRequest);
  await expect(form).toBeHidden();
  await settle(page);

  // Release the held POST: the demo commits and the 201 comes back late.
  held.release();
  await page.waitForResponse(isPostToRawMaterial);
  await settle(page);
  await settle(page);

  expect(held.posts()).toBe(1);
  await expect(page.getByText("Entry saved", { exact: true })).toHaveCount(0);
  await expect(form).toBeHidden();

  // The released save really committed server-side; only the stale UI must
  // stay silent about it.
  expect(await demoLotNos(demoApi, "demo-company")).toContain(lot);

  // A fresh page in the new context opens an empty form: no private values
  // from the old intent leak into it.
  await page.goto("/raw-material");
  await expect(receiptRows(page)).toHaveCount(9);
  await page.getByRole("button", { name: "New receipt", exact: true }).click();
  const reopened = page.locator('[data-work-page="receipt"]');
  await expect(reopened).toBeVisible();
  await expect(
    reopened.getByRole("button", { name: "More details", exact: true }),
  ).toHaveAttribute("aria-expanded", "false");
  await expect(
    reopened.getByLabel("Lot number", { exact: false }),
  ).toBeHidden();
  await expect(reopened.getByLabel("Net weight", { exact: false })).toHaveValue(
    "",
  );
  await expect(page.getByText("Entry saved", { exact: true })).toHaveCount(0);
});

test("a held receipt lookup is discarded when the permission version changes before the receipt lands", async ({
  page,
  demoApi,
}) => {
  const permissionChange = await permissionChangeOnReturn(page);
  const lot = "CTX-HELD-GET";
  const form = await newReceipt(page, lot);

  let posts = 0;
  let operationId: string | undefined;
  await page.route("**/api/raw-material", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.fallback();
    posts += 1;
    operationId = request.headers()["x-operation-id"];
    // Commit on the real demo API, then lose the acknowledgement.
    const response = await demoApi.request(request.url(), {
      method: "POST",
      headers: operationHeaders(request.headers()),
      body: request.postData() ?? undefined,
    });
    expect(response.status).toBe(201);
    await route.abort("failed");
  });

  let gets = 0;
  const lookup = Promise.withResolvers<Request>();
  const holdGet = Promise.withResolvers<void>();
  await page.route("**/api/raw-material/operations/**", async (route) => {
    gets += 1;
    lookup.resolve(route.request());
    await holdGet.promise;
    // Release the otherwise valid committed receipt for the original ref.
    const response = await demoApi.request(route.request().url());
    await route.fulfill({
      status: response.status,
      contentType: "application/json",
      body: await response.text(),
    });
  });

  // Wait until the route has actually held the GET before changing permissions.
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  const heldRequest = await lookup.promise;
  expect(heldRequest.method()).toBe("GET");
  expect(heldRequest.url()).toContain(
    `/api/raw-material/operations/${operationId ?? ""}`,
  );
  expect(posts).toBe(1);
  expect(gets).toBe(1);
  // The automatic reconcile keeps the submit pending, so the visible status
  // stays on the saving label while the receipt GET is held.
  await expect(form.locator(".receipt-recovery-status")).toHaveText(
    "Saving receipt. Keep this open until it finishes.",
  );
  await expect(
    form.getByRole("button", { name: "Check save status", exact: true }),
  ).toBeDisabled();

  // Context change while the receipt GET is held.
  permissionChange.arm();
  const meRequest = await returnVisible(page);
  await expectPermissionVersionRaised(meRequest);
  await expect(form).toBeHidden();
  await settle(page);

  const lookupResponse = page.waitForResponse(
    (response) => response.request() === heldRequest,
  );
  holdGet.resolve();
  await lookupResponse;
  await settle(page);
  await settle(page);

  // No extra write, no further reconciliation, no stale success in the old
  // context.
  expect(posts).toBe(1);
  expect(gets).toBe(1);
  await expect(page.getByText("Entry saved", { exact: true })).toHaveCount(0);
  await expect(form).toBeHidden();

  // The original save really committed; the released receipt was valid.
  expect(await demoLotNos(demoApi, "demo-company")).toContain(lot);
});

test("SPA navigation mid-save unmounts the form without touching the new screen", async ({
  page,
  demoApi,
}) => {
  await page.goto("/raw-material");
  await expect(receiptRows(page)).toHaveCount(8);

  const lot = "CTX-UNMOUNT";
  await page.evaluate(() => {
    (window as unknown as { spaMarker?: number }).spaMarker = 1;
  });
  const form = await openNewReceipt(page, lot);
  const held = await holdCreatePost(page, demoApi);

  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  await expect(
    form.getByText("Saving receipt. Keep this open until it finishes.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(held.posts()).toBe(1);

  // Real SPA route navigation mid-save (history pushState, not a reload):
  // the raw-material page and its work page unmount within the same document.
  await spaNavViaLink(page, "/masters");
  await expect(page).toHaveURL(/\/masters$/);
  await expect(
    page.getByRole("heading", { name: "Masters", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await settle(page);
  expect(
    await page.evaluate(
      () => (window as unknown as { spaMarker?: number }).spaMarker,
    ),
  ).toBe(1);

  held.release();
  await page.waitForResponse(isPostToRawMaterial);
  await settle(page);
  await settle(page);

  // The old completion does not affect the new screen.
  expect(held.posts()).toBe(1);
  await expect(page.getByText("Entry saved", { exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(/\/masters$/);
  await expect(
    page.getByRole("heading", { name: "Masters", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as unknown as { spaMarker?: number }).spaMarker,
    ),
  ).toBe(1);

  // The released POST still committed server-side (disposal only suppresses
  // the UI result, not durable recovery — that remains unimplemented).
  expect(await demoLotNos(demoApi, "demo-company")).toContain(lot);
});

test("switching company through the header retargets the next create to the new company", async ({
  page,
}) => {
  await page.goto("/raw-material");
  await expect(receiptRows(page)).toHaveCount(8);
  if (
    (page.viewportSize()?.width ?? 0) < 768 &&
    !(await page.locator(".shell-nav-drawer").isVisible())
  ) {
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  }
  const trigger = page.locator(
    ".shell-nav-drawer .company-switcher:visible, .shell-sidebar .company-switcher:visible",
  );
  await trigger.click();
  await page
    .getByRole("option", { name: "Second demo company", exact: true })
    .click();
  // On phone the switcher lives in the nav drawer; close it so the page is
  // reachable again (same pattern as controls.spec.ts). The visible switcher
  // only exists in the drawer on narrow screens, so assert its label on wide.
  if ((page.viewportSize()?.width ?? 0) < 768) {
    if (await page.locator(".shell-nav-drawer").isVisible())
      await page
        .getByRole("button", { name: "Close navigation", exact: true })
        .click();
  } else {
    await expect(trigger).toContainText("Second demo company");
  }
  // The new company's register loads (one sample row).
  await expect(receiptRows(page)).toHaveCount(1);

  const lot = "CTX-COMPANY";
  const form = await openNewReceipt(page, lot);
  const save = page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      request.url().endsWith("/api/raw-material"),
  );
  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  const request = await save;
  expect(request.postDataJSON()).toMatchObject({ companyId: "demo-company-2" });
  await expect(form).toBeHidden();
  // The field narrows the register on wide; phone keeps every row and reads
  // the new receipt by its own lot text.
  const saved = await searchAndSettle(
    page,
    page.getByRole("searchbox"),
    receiptRows(page),
    lot,
  );
  await expect(saved).toHaveCount(1);
});

function activeElementText(page: Page) {
  return page.evaluate(() => document.activeElement?.textContent?.trim() ?? "");
}

function activeHasClass(page: Page, className: string) {
  return page.evaluate(
    (cls) => document.activeElement?.classList.contains(cls) ?? false,
    className,
  );
}

/** WCAG contrast ratio of an element's text against its effective background. */
function textContrast(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const element = document.querySelector(sel);
    if (!element) return null;
    const parse = (value: string) => (value.match(/[\d.]+/g) ?? []).map(Number);
    const luminance = (parts: number[]) => {
      const channel = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      const [r = 0, g = 0, b = 0] = parts;
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    let background = "rgb(0, 0, 0)";
    let node: Element | null = element;
    while (node) {
      const value = getComputedStyle(node).backgroundColor;
      const parts = parse(value);
      if (parts.length >= 3 && (parts.length === 3 || (parts[3] ?? 1) > 0)) {
        background = value;
        break;
      }
      node = node.parentElement;
    }
    const l1 = luminance(parse(getComputedStyle(element).color));
    const l2 = luminance(parse(background));
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }, selector);
}

async function expectRecoveryTargets(
  page: Page,
  actions: Locator[],
  { wrapped = false }: { wrapped?: boolean } = {},
) {
  const viewportWidth = page.viewportSize()?.width ?? 0;
  const coarse = await page.evaluate(
    () => window.matchMedia("(pointer: coarse)").matches,
  );
  // design.md 2.2: --touch-min is 44px on phone and coarse pointers, 32px on
  // wide fine pointers.
  const minTarget = viewportWidth < 768 || coarse ? 44 : 32;
  const boxes: NonNullable<Awaited<ReturnType<Locator["boundingBox"]>>>[] = [];
  for (const button of actions) {
    const box = await button.boundingBox();
    expect(box, "recovery action is laid out").not.toBeNull();
    if (box) {
      expect(box.height).toBeGreaterThanOrEqual(minTarget);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewportWidth + 1);
      boxes.push(box);
    }
  }
  // Narrow screens wrap the actions instead of overflowing.
  if (wrapped && boxes.length === 2) {
    const [first, second] = boxes;
    if (first && second)
      expect(second.y).toBeGreaterThanOrEqual(first.y + first.height - 1);
  }
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
}

test("dark: the unknown save state is readable, focused, locked and operable", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ colorScheme: "dark" });
  const lot = "DARK-UNKNOWN";
  const form = await newReceipt(page, lot);
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.classList.contains("dark")),
    )
    .toBe(true);

  let posts = 0;
  await page.route("**/api/raw-material", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    posts += 1;
    await route.abort("failed");
  });

  await form.getByRole("button", { name: "Save receipt", exact: true }).click();
  const status = form.locator(".receipt-recovery-status");
  await expect(status).toHaveText(
    "Save not confirmed. Check its status before trying again.",
  );

  // The live status receives keyboard focus when the form locks.
  await expect
    .poll(() => activeHasClass(page, "receipt-recovery-status"))
    .toBe(true);
  // Keyboard order from the status: Check save status, then Retry.
  await page.keyboard.press("Tab");
  expect(await activeElementText(page)).toBe("Check save status");
  await page.keyboard.press("Tab");
  expect(await activeElementText(page)).toBe("Retry original save");

  // Locked fields and locked dismissal while unresolved.
  await expect(form.getByLabel("Net weight", { exact: false })).toBeDisabled();
  await expect(form.getByLabel("Lot number", { exact: false })).toBeDisabled();
  await expect(
    form.getByRole("combobox", { name: "Sender", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Back", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Back", exact: true }),
  ).toBeDisabled();

  const check = form.getByRole("button", {
    name: "Check save status",
    exact: true,
  });
  const retry = form.getByRole("button", {
    name: "Retry original save",
    exact: true,
  });
  await expect(check).toBeEnabled();
  await expect(retry).toBeEnabled();
  await expectRecoveryTargets(page, [check, retry], {
    wrapped: (page.viewportSize()?.width ?? 0) <= 320,
  });

  // Check is read-only even in this state: one GET, no new POST.
  const lookup = page.waitForRequest(
    (request) =>
      request.method() === "GET" &&
      request.url().includes("/api/raw-material/operations/"),
  );
  await check.click();
  await lookup;
  await expect(status).toHaveText(
    "Save not confirmed. Check its status before trying again.",
  );
  expect(posts).toBe(1);
  await expect(retry).toBeEnabled();

  // DOM-measured dark contrast of the status text (house floor 4.5:1).
  const ratio = await textContrast(page, ".receipt-recovery-status");
  testInfo.annotations.push({
    type: "contrast",
    description: `dark ${testInfo.project.name} status contrast ${ratio?.toFixed(2)}`,
  });
  expect(ratio).not.toBeNull();
  if (ratio !== null) expect(ratio).toBeGreaterThanOrEqual(4.5);

  await page.screenshot({
    path: testInfo.outputPath(`dark-unknown-${testInfo.project.name}.png`),
    fullPage: true,
  });
});

test("dark: the pending save state locks the form and offers no retry", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ colorScheme: "dark" });
  const lot = "DARK-PENDING";
  const form = await newReceipt(page, lot);
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.classList.contains("dark")),
    )
    .toBe(true);

  let posts = 0;
  let release = () => {};
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/raw-material", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    posts += 1;
    await hold;
    await route.fallback();
  });

  try {
    await form
      .getByRole("button", { name: "Save receipt", exact: true })
      .click();
    const status = form.locator(".receipt-recovery-status");
    await expect(status).toHaveText(
      "Saving receipt. Keep this open until it finishes.",
    );
    await expect
      .poll(() => activeHasClass(page, "receipt-recovery-status"))
      .toBe(true);
    await expect(
      form.getByLabel("Net weight", { exact: false }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Back", exact: true }),
    ).toBeDisabled();
    // While saving, Check is unavailable and Retry is not offered.
    const check = form.getByRole("button", {
      name: "Check save status",
      exact: true,
    });
    await expect(check).toBeDisabled();
    await expect(
      form.getByRole("button", { name: "Retry original save", exact: true }),
    ).toHaveCount(0);
    await expectRecoveryTargets(page, [check]);
    await page.screenshot({
      path: testInfo.outputPath(`dark-pending-${testInfo.project.name}.png`),
      fullPage: true,
    });
  } finally {
    release();
  }
  await expect(form).toBeHidden();
  expect(posts).toBe(1);
  // The field narrows the register on wide; phone keeps every row and reads
  // the new receipt by its own lot text.
  const saved = await searchAndSettle(
    page,
    page.getByRole("searchbox"),
    receiptRows(page),
    lot,
  );
  await expect(saved).toHaveCount(1);
});
