import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";

const SHOT_DIR =
  "/tmp/claude-1000/-data-workspace-kataria-syntex-kataria-syntex/a01d5594-a3e4-467a-b4e8-0964a5b404d5/scratchpad/whatsapp";

type Account = { id: string; label: string };
type WaState = {
  accounts: Account[];
  activeAccountId: string;
  maxAccounts: number;
  paneState: "loading" | "signed-out" | "ready" | "failed" | null;
  busy: "attaching" | "clearing" | null;
  waiting: { accountId: string; count: number } | null;
};
type Presentation = {
  id: string;
  revision: number;
  bounds: { x: number; y: number; width: number; height: number } | null;
  radius: number;
} | null;
type CallRecord = { name: string; args: unknown[] };
type Bridge = {
  state: WaState;
  calls: CallRecord[];
  presentations: Presentation[];
  pushState: (next: WaState) => void;
  focusResult: boolean;
  renameResult: { ok: true } | { ok: false; error: "invalid" | "failed" };
};
type DesktopWindow = Window & { __wa: Bridge };

const LONG_NAME_A = "Primary Sales Desk Kataria Syntex Office"; // 40 chars
const LONG_NAME_B = "Dyeing Floor Dispatch Account Number Two"; // 40 chars
const LONG_NAME_C = "Third Branch Yarn Godown WhatsApp Mobile"; // 40 chars

async function installDesktopBridge(page: Page, initial: WaState) {
  await page.addInitScript((startState: WaState) => {
    const stateListeners = new Set<(state: WaState) => void>();
    const bridge: Bridge = {
      state: structuredClone(startState),
      calls: [],
      presentations: [],
      focusResult: true,
      renameResult: { ok: true },
      pushState(next: WaState) {
        bridge.state = structuredClone(next);
        for (const listener of stateListeners)
          listener(structuredClone(bridge.state));
      },
    };
    const record = (name: string, args: unknown[]) => {
      bridge.calls.push({ name, args });
    };
    const off = () => () => undefined;
    const known: Record<string, unknown> = {
      platform: "win32",
      api: async (path: string, init?: RequestInit) => {
        const response = await fetch(`/api${path}`, init);
        return {
          status: response.status,
          headers: { "X-Auth-Version": response.headers.get("X-Auth-Version") },
          body: (await response.json().catch(() => null)) as unknown,
        };
      },
      checkForUpdate: () => Promise.resolve({ kind: "idle" }),
      appIdle: () => Promise.resolve({ seconds: 0, away: false, busy: false }),
      isMaximizedWindow: () => Promise.resolve(false),
      // A green page stands for WhatsApp.
      captureWhatsApp: async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 800;
        canvas.height = 600;
        const paint = canvas.getContext("2d");
        if (!paint) return null;
        paint.fillStyle = "rgb(0, 160, 90)";
        paint.fillRect(0, 0, 800, 600);
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/jpeg"),
        );
        return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
      },
      getWhatsAppState: () => Promise.resolve(structuredClone(bridge.state)),
      onWhatsAppState: (listener: (state: WaState) => void) => {
        stateListeners.add(listener);
        return () => {
          stateListeners.delete(listener);
        };
      },
      setWhatsAppTab: (presentation: Presentation) => {
        bridge.presentations.push(presentation);
        return Promise.resolve();
      },
      focusWhatsAppTab: (id: string, target = "whatsapp") => {
        record("focusWhatsAppTab", [id, target]);
        return Promise.resolve(bridge.focusResult);
      },
      reloadWhatsApp: (tabId: string) => {
        record("reloadWhatsApp", [tabId]);
        bridge.pushState({ ...bridge.state, paneState: "loading" });
        return Promise.resolve({ ok: true });
      },
      selectWhatsAppAccount: (tabId: string, accountId: string) => {
        record("selectWhatsAppAccount", [tabId, accountId]);
        bridge.pushState({
          ...bridge.state,
          activeAccountId: accountId,
          paneState: "ready",
        });
        return Promise.resolve({ ok: true });
      },
      addWhatsAppAccount: (tabId: string, label: string) => {
        record("addWhatsAppAccount", [tabId, label]);
        if (bridge.state.accounts.length >= bridge.state.maxAccounts) {
          return Promise.resolve({ ok: false, error: "limit" });
        }
        const id = `acc-${bridge.state.accounts.length + 1}`;
        bridge.pushState({
          ...bridge.state,
          accounts: [...bridge.state.accounts, { id, label }],
          activeAccountId: id,
          paneState: "signed-out",
        });
        return Promise.resolve({ ok: true });
      },
      renameWhatsAppAccount: (
        tabId: string,
        accountId: string,
        label: string,
      ) => {
        record("renameWhatsAppAccount", [tabId, accountId, label]);
        if (!bridge.renameResult.ok) {
          return Promise.resolve(bridge.renameResult);
        }
        bridge.pushState({
          ...bridge.state,
          accounts: bridge.state.accounts.map((a) =>
            a.id === accountId ? { ...a, label } : a,
          ),
        });
        return Promise.resolve({ ok: true });
      },
      removeWhatsAppAccount: (tabId: string, accountId: string) => {
        record("removeWhatsAppAccount", [tabId, accountId]);
        const remaining = bridge.state.accounts.filter(
          (a) => a.id !== accountId,
        );
        bridge.pushState({
          ...bridge.state,
          accounts: remaining,
          activeAccountId: remaining[0]?.id ?? "default",
          paneState: "ready",
        });
        return Promise.resolve({ ok: true });
      },
      forgetWhatsAppAccount: (tabId: string, accountId: string) => {
        record("forgetWhatsAppAccount", [tabId, accountId]);
        bridge.pushState({ ...bridge.state, paneState: "signed-out" });
        return Promise.resolve({ ok: true });
      },
    };
    Object.assign(window, {
      __wa: bridge,
      desktop: new Proxy(known, {
        get: (target, name: string) =>
          target[name] ??
          (name.startsWith("on") ? off : () => Promise.resolve(undefined)),
      }),
    });
  }, initial);
}

const waCalls = (page: Page) =>
  page.evaluate(() => (window as unknown as DesktopWindow).__wa.calls);
const waPresentations = (page: Page) =>
  page.evaluate(() => (window as unknown as DesktopWindow).__wa.presentations);
const pushWaState = (page: Page, next: WaState) =>
  page.evaluate(
    (s) => (window as unknown as DesktopWindow).__wa.pushState(s),
    next,
  );
const clearWaCalls = (page: Page) =>
  page.evaluate(() => {
    (window as unknown as DesktopWindow).__wa.calls = [];
  });

async function openWhatsAppTab(page: Page) {
  await page.goto("/orders");
  await page.getByRole("button", { name: "New work tab", exact: true }).click();
  await page.getByRole("menuitem", { name: "WhatsApp", exact: true }).click();
  await expect(page.getByRole("toolbar", { name: "WhatsApp" })).toBeVisible();
}

const singleAccountState: WaState = {
  accounts: [{ id: "default", label: "Account 1" }],
  activeAccountId: "default",
  maxAccounts: 8,
  paneState: "ready",
  busy: null,
  waiting: null,
};

const threeAccountState: WaState = {
  accounts: [
    { id: "default", label: "Account 1" },
    { id: "acc-2", label: "Sales Desk" },
    { id: "acc-3", label: "Dyeing Floor" },
  ],
  activeAccountId: "acc-2",
  maxAccounts: 8,
  paneState: "ready",
  busy: null,
  waiting: { accountId: "acc-3", count: 2 },
};

const limitAccountState: WaState = {
  accounts: Array.from({ length: 8 }, (_, i) => ({
    id: i === 0 ? "default" : `acc-${i + 1}`,
    label: `Account ${i + 1}`,
  })),
  activeAccountId: "default",
  maxAccounts: 8,
  paneState: "ready",
  busy: null,
  waiting: null,
};

test("canvas is edge to edge with radius 0 across sidebar and calculator layouts", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Desktop WhatsApp tab");
  await page.setViewportSize({ width: 1440, height: 900 });
  await installDesktopBridge(page, singleAccountState);
  await openWhatsAppTab(page);

  const checkEdgeToEdge = async (label: string) => {
    await expect
      .poll(async () => {
        const metrics = await page.evaluate(() => {
          const pane = document.querySelector(".shell-tab-pane-whatsapp");
          const bar = document.querySelector(".whatsapp-toolbar");
          const stage = document.querySelector(".whatsapp-stage");
          const frame = document.querySelector(".whatsapp-canvas-frame");
          const canvas = document.querySelector(".whatsapp-canvas");
          if (!pane || !bar || !stage || !frame || !canvas) return null;
          const p = pane.getBoundingClientRect();
          const b = bar.getBoundingClientRect();
          const f = frame.getBoundingClientRect();
          const c = canvas.getBoundingClientRect();
          const fs = getComputedStyle(frame);
          const bs = getComputedStyle(bar);
          return {
            paneLeft: Math.round(p.left),
            paneRight: Math.round(p.right),
            paneBottom: Math.round(p.bottom),
            barHeight: Math.round(b.height),
            barBottom: Math.round(b.bottom),
            barBorderBottom: Number.parseFloat(bs.borderBottomWidth) || 0,
            frameLeft: Math.round(f.left),
            frameTop: Math.round(f.top),
            frameRight: Math.round(f.right),
            frameBottom: Math.round(f.bottom),
            canvasLeft: Math.round(c.left),
            canvasTop: Math.round(c.top),
            canvasRight: Math.round(c.right),
            canvasBottom: Math.round(c.bottom),
            frameBorderTop: Number.parseFloat(fs.borderTopWidth) || 0,
            frameRadius: Number.parseFloat(fs.borderTopLeftRadius) || 0,
          };
        });
        return metrics;
      })
      .toMatchObject({
        frameBorderTop: 0,
        frameRadius: 0,
        barBorderBottom: 1,
        barHeight: 48,
      });

    const m = await page.evaluate(() => {
      const pane = document
        .querySelector(".shell-tab-pane-whatsapp")!
        .getBoundingClientRect();
      const bar = document
        .querySelector(".whatsapp-toolbar")!
        .getBoundingClientRect();
      const canvas = document
        .querySelector(".whatsapp-canvas")!
        .getBoundingClientRect();
      const dock = document.querySelector(".calculator-dock:not([inert])");
      const dockRect = dock ? dock.getBoundingClientRect() : null;
      const dockSide = dock?.getAttribute("data-side") ?? null;
      return { pane, bar, canvas, dockRect, dockSide };
    });

    expect(
      Math.abs(m.canvas.left - m.pane.left),
      `${label} left`,
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(m.canvas.right - m.pane.right),
      `${label} right`,
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(m.canvas.bottom - m.pane.bottom),
      `${label} bottom`,
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(m.canvas.top - m.bar.bottom),
      `${label} top`,
    ).toBeLessThanOrEqual(1);
    if (m.dockRect && m.dockSide === "left") {
      expect(
        Math.abs(m.canvas.left - m.dockRect.right),
        `${label} calc left`,
      ).toBeLessThanOrEqual(1);
    }
    if (m.dockRect && m.dockSide === "right") {
      expect(
        Math.abs(m.canvas.right - m.dockRect.left),
        `${label} calc right`,
      ).toBeLessThanOrEqual(1);
    }

    const lastShown = (await waPresentations(page))
      .filter((p) => p && p.bounds !== null)
      .at(-1);
    expect(lastShown?.radius, `${label} published radius`).toBe(0);
  };

  await checkEdgeToEdge("sidebar open");

  // Reload sits directly beside the account button with 4px gap.
  const pairMetrics = await page.evaluate(() => {
    const account = document
      .querySelector(".whatsapp-account-button")!
      .getBoundingClientRect();
    const reload = document
      .querySelector(".whatsapp-toolbar-reload")!
      .getBoundingClientRect();
    return {
      gap: Math.round(reload.left - account.right),
      accountHeight: Math.round(account.height),
      reloadHeight: Math.round(reload.height),
      accountRadius: getComputedStyle(
        document.querySelector(".whatsapp-account-button")!,
      ).borderTopLeftRadius,
      reloadRadius: getComputedStyle(
        document.querySelector(".whatsapp-toolbar-reload")!,
      ).borderTopLeftRadius,
    };
  });
  expect(pairMetrics.gap).toBe(4);
  expect(pairMetrics.accountHeight).toBe(32);
  expect(pairMetrics.reloadHeight).toBe(32);
  expect(pairMetrics.accountRadius).toBe("8px");
  expect(pairMetrics.reloadRadius).toBe("8px");

  // Sidebar closed.
  await page.getByRole("button", { name: "Close sidebar" }).click();
  await page.waitForTimeout(250);
  await checkEdgeToEdge("sidebar closed");

  // Calculator left.
  await page
    .getByRole("complementary", { name: "Sidebar", exact: true })
    .getByRole("button", { name: "Calculator", exact: true })
    .click();
  await page.waitForTimeout(250);
  await checkEdgeToEdge("calculator left");

  // Calculator right.
  await page.getByRole("button", { name: "Move to right side" }).click();
  await page.waitForTimeout(250);
  await checkEdgeToEdge("calculator right");
});

test("account popup covers WhatsApp, switches, adds, hits limit, renames in place, removes and forgets", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Desktop WhatsApp tab");
  await page.setViewportSize({ width: 1440, height: 900 });
  await installDesktopBridge(page, threeAccountState);
  await openWhatsAppTab(page);

  const accountBtn = page.getByRole("button", {
    name: /WhatsApp account: Sales Desk/,
  });
  await expect(accountBtn).toBeVisible();

  // Open popup -> focus starts on account in use, WhatsApp is covered.
  await accountBtn.click();
  const dialog = page.getByRole("dialog", { name: "WhatsApp accounts" });
  await expect(dialog).toBeVisible();

  const coveredPresentations = await waPresentations(page);
  expect(coveredPresentations.at(-1)?.bounds).toBeNull();

  const activeRow = dialog.getByRole("button", { name: /Sales Desk/ }).first();
  await expect(activeRow).toBeFocused();
  // Every row is one full-width surface of one height, with Rename in one
  // column, and the pointer opens the popup without a focus box.
  const rows = await dialog.locator(".wa-account-row").evaluateAll((nodes) =>
    nodes.map((node) => {
      const pencil = node.querySelector('[aria-label^="Rename"]');
      const hit = node.querySelector(".wa-account-row-main");
      return {
        height: Math.round(node.getBoundingClientRect().height),
        pencil: Math.round(pencil?.getBoundingClientRect().left ?? 0),
        ring: hit ? getComputedStyle(hit, "::after").outlineStyle : null,
      };
    }),
  );
  expect(new Set(rows.map((row) => row.height)).size).toBe(1);
  expect(new Set(rows.map((row) => row.pencil)).size).toBe(1);
  expect(new Set(rows.map((row) => row.ring))).toEqual(new Set(["none"]));

  // Only active row shows real state; inactive waiting row shows only waiting text.
  await expect(activeRow).toContainText("Signed in");
  const dyeingRow = dialog
    .getByRole("button", { name: /Dyeing Floor/ })
    .first();
  await expect(dyeingRow).toContainText("2 challans waiting");
  await expect(dyeingRow).not.toContainText("Signed in");
  await expect(dyeingRow).not.toContainText("Opening");
  await expect(
    dialog.getByRole("button", { name: /Account 1/ }).first(),
  ).not.toContainText("Signed in");

  // Remove/Forget button only on active row.
  await expect(
    dialog.getByRole("button", { name: "Remove Sales Desk" }),
  ).toBeVisible();
  const pencilRadius = await dialog
    .getByRole("button", { name: "Rename Sales Desk" })
    .evaluate((el) => getComputedStyle(el).borderTopLeftRadius);
  expect(pencilRadius).toBe("8px");
  await expect(
    dialog.getByRole("button", { name: "Forget sign-in" }),
  ).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Remove Dyeing Floor" }),
  ).toHaveCount(0);

  // Arrow keys move through rows and actions.
  await page.keyboard.press("ArrowDown");
  await expect(
    dialog.getByRole("button", { name: "Remove Sales Desk" }),
  ).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(
    dialog.getByRole("button", { name: "Rename Sales Desk" }),
  ).toBeFocused();

  // Escape closes popup and returns focus to account button.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(accountBtn).toBeFocused();

  // Clicking active row closes popup without calling select.
  await clearWaCalls(page);
  await accountBtn.click();
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("button", { name: /Sales Desk/ })
    .first()
    .click();
  await expect(dialog).toHaveCount(0);
  expect(
    (await waCalls(page)).filter((c) => c.name === "selectWhatsAppAccount"),
  ).toEqual([]);

  // Toolbar Escape still forwards focus into WhatsApp after popup closes.
  await expect(accountBtn).toBeFocused();
  await page.keyboard.press("Escape");
  await expect
    .poll(() => waCalls(page))
    .toContainEqual(expect.objectContaining({ name: "focusWhatsAppTab" }));

  // F6 moves focus into toolbar.
  await page.getByRole("tab", { name: "WhatsApp" }).focus();
  await page.keyboard.press("F6");
  await expect(accountBtn).toBeFocused();

  // In-place rename: Escape cancels only the edit, not the popup.
  await accountBtn.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Rename Dyeing Floor" }).click();
  const input = dialog.getByLabel("Account name", { exact: true });
  await expect(input).toBeFocused();
  await input.fill("Temp Name");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(input).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Rename Dyeing Floor" }),
  ).toBeFocused();

  // In-place rename: invalid (spaces only) shows error on Enter and stays open.
  await dialog.getByRole("button", { name: "Rename Dyeing Floor" }).click();
  await input.fill("   ");
  await expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
  await input.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(
    page.locator(".toast-title", {
      hasText: "Enter a name of 1 to 40 characters.",
    }),
  ).toBeVisible();

  // In-place rename: Cancel closes edit without saving.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(input).toHaveCount(0);
  await expect(dialog).toBeVisible();

  // In-place rename: valid Save updates label.
  await dialog.getByRole("button", { name: "Rename Dyeing Floor" }).click();
  await input.fill("Packing Floor");
  await input.press("Enter");
  await expect(input).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: /Packing Floor/ }).first(),
  ).toBeVisible();
  await expect(dialog).toBeVisible();

  // Switch to Packing Floor closes popup.
  await dialog
    .getByRole("button", { name: /Packing Floor/ })
    .first()
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /WhatsApp account: Packing Floor/ }),
  ).toBeVisible();

  // Remove added account opens confirmation with exact copy and removes on confirm.
  await page
    .getByRole("button", { name: /WhatsApp account: Packing Floor/ })
    .click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Remove Packing Floor" }).click();
  const removeConfirm = page.getByRole("alertdialog", {
    name: "Remove Packing Floor?",
  });
  await expect(removeConfirm).toBeVisible();
  await expect(removeConfirm).toContainText(
    "This PC signs out of WhatsApp for Packing Floor and removes it from the list. Files waiting for it are discarded.",
  );
  await removeConfirm.getByRole("button", { name: "Cancel" }).click();
  await expect(removeConfirm).toHaveCount(0);
  // Confirm again and accept.
  await page
    .getByRole("button", { name: /WhatsApp account: Packing Floor/ })
    .click();
  await dialog.getByRole("button", { name: "Remove Packing Floor" }).click();
  await removeConfirm.getByRole("button", { name: "Remove account" }).click();
  await expect(removeConfirm).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /WhatsApp account: Account 1/ }),
  ).toBeVisible();

  // Forget sign-in on primary account.
  await page
    .getByRole("button", { name: /WhatsApp account: Account 1/ })
    .click();
  await dialog.getByRole("button", { name: "Forget sign-in" }).click();
  const forgetConfirm = page.getByRole("alertdialog", {
    name: "Forget the sign-in of Account 1?",
  });
  await expect(forgetConfirm).toBeVisible();
  await expect(forgetConfirm).toContainText(
    "This PC signs out of WhatsApp for Account 1 and shows a new QR code.",
  );
  await forgetConfirm.getByRole("button", { name: "Forget sign-in" }).click();
  await expect(forgetConfirm).toHaveCount(0);
  expect(
    (await waCalls(page)).some((c) => c.name === "forgetWhatsAppAccount"),
  ).toBe(true);

  // Add account asks for the name first: nothing is added until it has one.
  await page
    .getByRole("button", { name: /WhatsApp account: Account 1/ })
    .click();
  const addButton = dialog.getByRole("button", { name: "Add account" });
  await addButton.click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await expect(
    dialog.getByRole("button", { name: "Add", exact: true }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(input).toHaveCount(0);
  await expect(addButton).toBeFocused();
  const adds = async () =>
    (await waCalls(page)).filter((c) => c.name === "addWhatsAppAccount");
  expect(await adds()).toEqual([]);
  await addButton.click();
  await input.fill("  New  Branch ");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect((await adds()).map((call) => call.args[1])).toEqual(["New Branch"]);

  // Limit reached disables Add account with exact label.
  await pushWaState(page, limitAccountState);
  await page
    .getByRole("button", { name: /WhatsApp account: Account 1/ })
    .click();
  const limitBtn = dialog.getByRole("button", {
    name: "Account limit reached",
  });
  await expect(limitBtn).toBeDisabled();

  // Busy disables all account actions and reload.
  await pushWaState(page, { ...threeAccountState, busy: "attaching" });
  await expect(
    dialog.getByRole("button", { name: /Sales Desk/ }).first(),
  ).toBeDisabled();
  await expect(
    dialog.getByRole("button", { name: "Rename Sales Desk" }),
  ).toBeDisabled();
  await expect(
    dialog.getByRole("button", { name: "Remove Sales Desk" }),
  ).toBeDisabled();
  await expect(
    dialog.getByRole("button", { name: "Add account" }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Reload WhatsApp" }),
  ).toBeDisabled();
});

test("WhatsApp stays in view behind a dialog instead of going blank", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Desktop WhatsApp tab");
  await installDesktopBridge(page, threeAccountState);
  await openWhatsAppTab(page);
  const canvas = page.locator(".whatsapp-canvas");
  const still = canvas.locator(".whatsapp-still");
  await expect(still).toBeVisible();
  const shown = async () => {
    const [pane, picture] = await Promise.all([
      canvas.boundingBox(),
      still.boundingBox(),
    ]);
    expect(picture, "the picture lies exactly where WhatsApp does").toEqual(
      pane,
    );
  };
  await shown();
  await page.getByRole("button", { name: /WhatsApp account:/ }).click();
  const dialog = page.getByRole("dialog", { name: "WhatsApp accounts" });
  await expect(dialog).toBeVisible();
  expect((await waPresentations(page)).at(-1)?.bounds).toBeNull();
  await shown();
  await expect(canvas.locator(".whatsapp-pane-covered")).toHaveCount(0);

  // An account still opening says so, behind the dialog as well, and never
  // shows the picture of the account before it.
  await pushWaState(page, {
    ...threeAccountState,
    activeAccountId: "default",
    paneState: "loading",
  });
  await expect(still).toHaveCount(0);
  await expect(canvas).toContainText("Opening WhatsApp");
  await expect(dialog).toBeVisible();
});

test("docked notice does not change toolbar height and stays centered", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Desktop WhatsApp tab");
  await page.setViewportSize({ width: 1440, height: 900 });
  await installDesktopBridge(page, {
    ...threeAccountState,
    busy: null,
  });
  await openWhatsAppTab(page);

  const bar = page.locator(".whatsapp-toolbar");
  const beforeHeight = (await bar.boundingBox())!.height;
  expect(Math.round(beforeHeight)).toBe(48);

  // Trigger a docked error notice by failing a rename.
  await page.evaluate(() => {
    (window as unknown as DesktopWindow).__wa.renameResult = {
      ok: false,
      error: "failed",
    };
  });
  await page
    .getByRole("button", { name: /WhatsApp account: Sales Desk/ })
    .click();
  const dialog = page.getByRole("dialog", { name: "WhatsApp accounts" });
  await dialog.getByRole("button", { name: "Rename Sales Desk" }).click();
  const input = dialog.getByLabel("Account name", { exact: true });
  await input.fill("Will Fail");
  await input.press("Enter");
  const toastCard = page.locator(".toast-region[data-docked] .toast-card");
  await expect(toastCard).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  const afterHeight = (await bar.boundingBox())!.height;
  expect(afterHeight).toBe(beforeHeight);

  const alignment = await page.evaluate(() => {
    const b = document
      .querySelector(".whatsapp-toolbar")!
      .getBoundingClientRect();
    const borderBottom =
      Number.parseFloat(
        getComputedStyle(document.querySelector(".whatsapp-toolbar")!)
          .borderBottomWidth,
      ) || 0;
    const t = document
      .querySelector(".toast-region[data-docked] .toast-card")!
      .getBoundingClientRect();
    const innerBottom = b.bottom - borderBottom;
    const title = document
      .querySelector(".toast-region[data-docked] .toast-title")!
      .getBoundingClientRect();
    const desc = document
      .querySelector(".toast-region[data-docked] .toast-description")!
      .getBoundingClientRect();
    return {
      topGap: t.top - b.top,
      bottomGap: innerBottom - t.bottom,
      titleHeight: title.height,
      descHeight: desc.height,
      toastHeight: t.height,
      innerHeight: innerBottom - b.top,
    };
  });
  expect(alignment.toastHeight).toBeLessThanOrEqual(alignment.innerHeight);
  expect(alignment.topGap).toBeGreaterThanOrEqual(0);
  expect(alignment.bottomGap).toBeGreaterThanOrEqual(0);
  expect(Math.abs(alignment.topGap - alignment.bottomGap)).toBeLessThanOrEqual(
    2,
  );
  expect(alignment.titleHeight).toBeGreaterThanOrEqual(16);
  expect(alignment.descHeight).toBeGreaterThanOrEqual(14);
});

test("captures screenshots across viewports and themes", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Desktop WhatsApp tab");
  test.setTimeout(120_000);
  mkdirSync(SHOT_DIR, { recursive: true });
  await installDesktopBridge(page, singleAccountState);
  await openWhatsAppTab(page);

  for (const vp of [
    { width: 1440, height: 900, tag: "1440x900" },
    { width: 1000, height: 700, tag: "1000x700" },
  ]) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((mode) => {
        document.documentElement.classList.toggle("dark", mode === "dark");
        document.documentElement.dataset.theme = mode;
      }, theme);
      const prefix = `${SHOT_DIR}/${vp.tag}-${theme}`;

      // 1. Bar with one account.
      await pushWaState(page, singleAccountState);
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${prefix}-01-bar-one.png` });

      // 2. Waiting chip.
      await pushWaState(page, threeAccountState);
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${prefix}-02-waiting-chip.png` });

      // 3. Docked notice (via failed rename, then close dialog).
      await page.evaluate(() => {
        (window as unknown as DesktopWindow).__wa.renameResult = {
          ok: false,
          error: "failed",
        };
      });
      await page
        .getByRole("button", { name: /WhatsApp account: Sales Desk/ })
        .click();
      const dialog = page.getByRole("dialog", { name: "WhatsApp accounts" });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Rename Sales Desk" }).click();
      const input = dialog.getByLabel("Account name", { exact: true });
      await input.fill("Rename Fail Test");
      await input.press("Enter");
      await expect(
        page.locator(".toast-region[data-docked] .toast-card"),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${prefix}-03-docked-notice.png` });

      // Dismiss notice before popup shots.
      const closeToast = page.locator(
        ".toast-region[data-docked] .toast-close",
      );
      if (await closeToast.isVisible()) await closeToast.click();
      await page.waitForTimeout(150);

      // 4. Popup with one account.
      await pushWaState(page, singleAccountState);
      await page
        .getByRole("button", { name: /WhatsApp account: Account 1/ })
        .click();
      await expect(dialog).toBeVisible();
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${prefix}-04-popup-one.png` });

      // 5. Popup with three accounts (and waiting text).
      await pushWaState(page, threeAccountState);
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${prefix}-05-popup-three.png` });

      // 6. Rename open.
      await dialog.getByRole("button", { name: "Rename Sales Desk" }).click();
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${prefix}-06-rename-open.png` });
      await page.keyboard.press("Escape");

      // 7. Limit reached.
      await pushWaState(page, limitAccountState);
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${prefix}-07-limit-reached.png` });

      // 8. Long names (40 chars).
      await pushWaState(page, {
        accounts: [
          { id: "default", label: LONG_NAME_A },
          { id: "acc-2", label: LONG_NAME_B },
          { id: "acc-3", label: LONG_NAME_C },
        ],
        activeAccountId: "acc-2",
        maxAccounts: 8,
        paneState: "ready",
        busy: null,
        waiting: { accountId: "acc-3", count: 3 },
      });
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${prefix}-08-long-names.png` });

      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }
  }
});
