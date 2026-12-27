import { test, expect, phoneLayout } from "./fixtures/app";
import type { Page } from "@playwright/test";

type ToastApi = typeof import("../../src/main/ui/components/toast-store").toast;
type Win = {
  __toast: ToastApi;
  __clicks?: number;
  __resolve?: (value: string) => void;
  __reject?: (reason: unknown) => void;
  __settlePendingNotices?: () => Promise<void>;
};

/** The store is a Vite module, so the page imports it from the dev server. */
async function openApp(page: Page) {
  await page.goto("/orders");
  // The boot skeleton's disabled copy of the circle is visible before the
  // shell mounts, so wait for the real, enabled circle: focusing the
  // skeleton copy would be lost when it unmounts.
  await expect(
    phoneLayout(page)
      ? page.locator(
          '.mobile-search-circle[aria-label="Search"]:not(:disabled)',
        )
      : page.getByRole("searchbox", { name: "Search order rows" }),
  ).toBeVisible();
  await page.evaluate(async () => {
    const url = "/src/main/ui/components/toast-store.ts";
    const module = (await import(url)) as { toast: ToastApi };
    (window as unknown as Win).__toast = module.toast;
  });
}

const slots = (page: Page) =>
  page.locator('.toast-slot:not([data-closing="true"])');
const front = (page: Page) =>
  page.locator('.toast-slot[data-tier="front"]:not([data-closing="true"])');

/**
 * A notice takes no pointer events of its own, so a hover is aimed by
 * coordinates at the card's middle instead of through the card's hit box.
 */
async function hoverStack(page: Page) {
  const box = await front(page).first().boundingBox();
  if (!box) throw new Error("Expected a notice to hover");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
}

test.describe("notification stack", () => {
  test("keeps only three notices open and folds the rest into a deck that expands on demand", async ({
    page,
    isMobile,
  }) => {
    await openApp(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      for (let index = 1; index <= 6; index += 1) {
        toast.info(`Notice ${index}`, { duration: 0 });
      }
    });
    await expect(front(page)).toHaveCount(3);
    await expect(front(page).first()).toContainText("Notice 6");
    await expect(page.locator('.toast-slot[data-tier="deck"]')).toHaveCount(2);
    await expect(page.locator('.toast-slot[data-tier="hidden"]')).toHaveCount(
      1,
    );
    const more = page.getByRole("button", {
      name: /Show 3 more notifications/,
    });
    await expect(more).toHaveText("+3 more");

    if (isMobile) await more.click();
    else await hoverStack(page);
    await expect(front(page)).toHaveCount(6);
    await expect(page.locator(".toast-stack")).toHaveAttribute(
      "data-expanded",
      "true",
    );

    await page.getByRole("button", { name: "Show less" }).click();
    await expect(front(page)).toHaveCount(3);
    await expect(more).toBeVisible();
  });

  test("never drops an error to make room for quieter notices", async ({
    page,
  }) => {
    await openApp(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.error("Keep this error", { duration: 0 });
      for (let index = 1; index <= 12; index += 1) {
        toast.success(`Quick ${index}`, { duration: 0 });
      }
    });
    await expect(slots(page)).toHaveCount(8);
    await expect(
      page.locator(".toast-slot", { hasText: "Keep this error" }),
    ).toHaveCount(1);
    await expect(
      page.locator(".toast-slot", { hasText: /Quick 1(?!\d)/ }),
    ).toHaveCount(0);
  });

  test("counts an identical notice instead of stacking copies, without announcing it again", async ({
    page,
  }) => {
    await openApp(page);
    const assertive = page.locator('[data-toast-live="assertive"]');
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.error("Could not save", { description: "Network error" });
    });
    await expect(assertive).toContainText("Could not save");
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      const live = document.querySelector('[data-toast-live="assertive"]');
      if (!live) throw new Error("Missing live region");
      const win = window as unknown as { __mutations: number };
      win.__mutations = 0;
      new MutationObserver((records) => {
        win.__mutations += records.length;
      }).observe(live, { childList: true, subtree: true, characterData: true });
      toast.error("Could not save", { description: "Network error" });
      toast.error("Could not save", { description: "Network error" });
    });
    await expect(slots(page)).toHaveCount(1);
    await expect(page.locator("[data-toast-count]")).toContainText("×3");
    await page.waitForTimeout(150);
    expect(
      await page.evaluate(
        () => (window as unknown as { __mutations: number }).__mutations,
      ),
    ).toBe(0);
  });

  test("updates a notice in place by id and resolves a promise helper", async ({
    page,
  }) => {
    await openApp(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.loading("Saving…", { id: "save" });
    });
    await expect(slots(page)).toHaveCount(1);
    await expect(slots(page).locator('[data-kind="loading"]')).toHaveCount(1);
    await expect(slots(page).locator(".animate-spin")).toHaveCount(1);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.success("Saved", { id: "save", description: "Receipt 214" });
    });
    await expect(slots(page)).toHaveCount(1);
    await expect(slots(page).locator('[data-kind="success"]')).toContainText(
      "Saved",
    );
    await expect(slots(page).locator('[data-kind="loading"]')).toHaveCount(0);

    await page.evaluate(() => {
      const win = window as unknown as Win;
      const work = new Promise<string>((resolve, reject) => {
        win.__resolve = resolve;
        win.__reject = reject;
      });
      win.__toast.dismiss();
      win.__toast
        .promise(work, {
          loading: "Saving receipt…",
          success: (value) => `Saved ${value}`,
          error: (reason) => ({
            title: "Could not save receipt",
            description: reason instanceof Error ? reason.message : "Unknown",
          }),
        })
        .catch(() => undefined);
    });
    await expect(slots(page).locator('[data-kind="loading"]')).toHaveCount(1);
    await page.evaluate(() =>
      (window as unknown as Win).__resolve?.("receipt 9"),
    );
    await expect(slots(page).locator('[data-kind="success"]')).toContainText(
      "Saved receipt 9",
    );
    await expect(slots(page)).toHaveCount(1);

    await page.evaluate(() => {
      const win = window as unknown as Win;
      win.__toast.dismiss();
      const work = new Promise<string>((_resolve, reject) => {
        win.__reject = reject;
      });
      win.__toast
        .promise(work, {
          loading: "Saving again…",
          success: "Saved",
          error: (reason) => ({
            title: "Could not save receipt",
            description: reason instanceof Error ? reason.message : "Unknown",
          }),
        })
        .catch(() => undefined);
    });
    await page.evaluate(() =>
      (window as unknown as Win).__reject?.(new Error("Server said no")),
    );
    const failed = slots(page).locator('[data-kind="error"]');
    await expect(failed).toContainText("Could not save receipt");
    await expect(failed).toContainText("Server said no");
    await expect(slots(page)).toHaveCount(1);
  });

  test("shows each kind with its own icon and accent, and sets time by kind", async ({
    page,
  }) => {
    await page.clock.install();
    await openApp(page);
    // Keep the shortest notice alive while checking rendered styles.
    await page.clock.pauseAt(new Date(Date.now() + 60_000));
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.dismiss();
      toast.loading("Loading kind", { duration: 0 });
      toast.update("Update kind");
      toast.info("Info kind");
      toast.warning("Warning kind");
      toast.error("Error kind");
      toast.success("Success kind");
    });
    const kinds = ["success", "error", "warning", "info", "update", "loading"];
    const icons = new Set<string>();
    const borders = new Set<string>();
    for (const kind of kinds) {
      const card = page.locator(`.toast-card[data-kind="${kind}"]`);
      await expect(card).toHaveCount(1);
      await expect(card.locator(".toast-badge svg")).toHaveCount(1);
      icons.add(
        await card
          .locator(".toast-badge")
          .evaluate((element) => getComputedStyle(element).color),
      );
      borders.add(
        await card.evaluate(
          (element) => getComputedStyle(element).borderTopColor,
        ),
      );
    }
    // Six kinds give six distinct icon accents on one neutral card edge.
    expect(icons.size).toBe(6);
    expect(borders.size).toBe(1);
    await expect(
      page.locator(".toast-progress, .toast-progress-track"),
    ).toHaveCount(0);

    // Only the three newest count down, each for its kind's time; older ones
    // wait in the deck.
    const open = (kind: string) =>
      page.locator(
        `.toast-slot:not([data-closing="true"]) .toast-card[data-kind="${kind}"]`,
      );
    await page.clock.runFor(4_500);
    await expect(open("success")).toHaveCount(0);
    await expect(open("warning")).toHaveCount(1);
    await expect(open("error")).toHaveCount(1);
    await page.clock.runFor(2_000);
    await expect(open("warning")).toHaveCount(0);
    await expect(open("error")).toHaveCount(1);
    await page.clock.runFor(2_000);
    await expect(open("error")).toHaveCount(0);
  });

  test("a hidden window holds every countdown", async ({ page }) => {
    await openApp(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.success("Quick one", { duration: 900 });
      Object.defineProperty(document, "hidden", {
        configurable: true,
        get: () => true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForTimeout(1400);
    await expect(slots(page)).toHaveCount(1);
    await expect(page.locator(".toast-stack")).toHaveAttribute(
      "data-paused",
      "true",
    );
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        get: () => false,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(slots(page)).toHaveCount(0, { timeout: 3000 });
  });

  test("hovering the stack pauses the countdown", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Pointer hover");
    await openApp(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.success("Hold me", { duration: 900 });
    });
    await hoverStack(page);
    await page.waitForTimeout(1500);
    await expect(slots(page)).toHaveCount(1);
    await page.mouse.move(10, 500);
    await expect(slots(page)).toHaveCount(0, { timeout: 3000 });
  });

  test("closing the last notice under the pointer does not leave a hold on the next one", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Pointer hover");
    await openApp(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.info("Under the pointer", { duration: 0 });
    });
    await hoverStack(page);
    await expect(page.locator(".toast-stack")).toHaveAttribute(
      "data-paused",
      "true",
    );
    await page.evaluate(() => (window as unknown as Win).__toast.dismiss());
    await expect(page.locator(".toast-slot")).toHaveCount(0);
    await page.mouse.move(10, 500);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.success("Counts down", { duration: 700 });
    });
    await expect(page.locator(".toast-slot")).toHaveCount(0, { timeout: 4000 });
  });

  test("the close button dismisses one notice and meets the touch minimum", async ({
    page,
    isMobile,
  }) => {
    await openApp(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.info("First", { duration: 0 });
      toast.info("Second", { duration: 0 });
    });
    const close = page.getByRole("button", { name: "Dismiss notification" });
    await expect(close).toHaveCount(2);
    const box = await close.first().boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(isMobile ? 43.5 : 31.5);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(isMobile ? 43.5 : 31.5);
    await close.first().click();
    await expect(slots(page)).toHaveCount(1);
    await expect(slots(page).first()).toContainText("First");
  });

  test("F6 reaches the stack and Escape dismisses the newest notice", async ({
    page,
  }) => {
    await openApp(page);
    // Phone has no inline register field, so the bottom-left circle holds the
    // page's focus instead of the search box.
    const search = phoneLayout(page)
      ? page.locator(".mobile-search-circle")
      : page.getByRole("searchbox", {
          name: "Search order rows",
        });
    await search.focus();
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.info("Older", { duration: 0 });
      toast.info("Newer", { duration: 0 });
    });
    // Appearing never takes focus.
    await expect(search).toBeFocused();
    await page.keyboard.press("F6");
    await expect(
      slots(page).first().getByRole("button", { name: "Dismiss notification" }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(slots(page)).toHaveCount(1);
    await expect(slots(page).first()).toContainText("Older");
    await expect(
      slots(page).first().getByRole("button", { name: "Dismiss notification" }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(slots(page)).toHaveCount(0);
    await expect(search).toBeFocused();
  });

  test("clearing account data removes every notice and ignores pending results", async ({
    page,
  }) => {
    await openApp(page);
    await page.evaluate(() => {
      const win = window as unknown as Win;
      const toast = win.__toast;
      toast.success("One", { duration: 0 });
      toast.error("Two", { duration: 0 });
      const saving = Promise.withResolvers<void>();
      const deleting = Promise.withResolvers<void>();
      const messages = { success: "Finished", error: "Failed" };
      toast.promise(saving.promise, { ...messages, loading: "Saving" });
      toast.promise(deleting.promise, { ...messages, loading: "Deleting" });
      win.__settlePendingNotices = async () => {
        saving.resolve();
        deleting.reject(new Error("Previous account request failed"));
        await Promise.allSettled([saving.promise, deleting.promise]);
      };
    });
    await expect(slots(page)).toHaveCount(4);
    await page.evaluate(async () => {
      const url = "/tests/ui/fixtures/account-caches.ts";
      const module = (await import(
        url
      )) as typeof import("./fixtures/account-caches");
      module.invalidateDataCaches();
    });
    await expect(page.locator(".toast-slot")).toHaveCount(0);
    await expect(page.locator("[data-toast-live=polite]")).toHaveText("");
    await expect(page.locator("[data-toast-live=assertive]")).toHaveText("");
    await page.evaluate(async () => {
      const settle = (window as unknown as Win).__settlePendingNotices;
      if (!settle) throw new Error("Missing pending notices");
      await settle();
    });
    await expect(page.locator(".toast-slot")).toHaveCount(0);
    await expect(page.locator("[data-toast-live=polite]")).toHaveText("");
    await expect(page.locator("[data-toast-live=assertive]")).toHaveText("");
  });

  test("announces success politely and errors assertively", async ({
    page,
  }) => {
    await openApp(page);
    const polite = page.locator('[data-toast-live="polite"]');
    const assertive = page.locator('[data-toast-live="assertive"]');
    await expect(polite).toHaveAttribute("aria-live", "polite");
    await expect(assertive).toHaveAttribute("aria-live", "assertive");
    // Pages own role="alert" for their own errors; the stack adds none.
    await expect(page.getByRole("alert")).toHaveCount(0);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.success("Entry saved.");
      toast.update("Details saved");
      toast.error("Could not save", { description: "Network error" });
      toast.warning("Low stock");
    });
    await expect(polite).toContainText("Details saved");
    await expect(polite).not.toContainText("Could not save");
    await expect(assertive).toContainText("Low stock");
    await expect(assertive).not.toContainText("Entry saved");
  });

  test("runs actions and keeps the notice only when told to", async ({
    page,
  }) => {
    await openApp(page);
    await page.evaluate(() => {
      const win = window as unknown as Win;
      win.__clicks = 0;
      win.__toast.error("Could not send", {
        duration: 0,
        action: {
          label: "Retry",
          onClick: () => {
            win.__clicks = (win.__clicks ?? 0) + 1;
          },
        },
        secondaryAction: {
          label: "Keep open",
          keepOpen: true,
          onClick: () => {
            win.__clicks = (win.__clicks ?? 0) + 10;
          },
        },
      });
    });
    await page.getByRole("button", { name: "Keep open" }).click();
    await expect(slots(page)).toHaveCount(1);
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(slots(page)).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as Win).__clicks)).toBe(
      11,
    );
  });

  test("wraps long content inside the card without overflowing the page", async ({
    page,
  }) => {
    await openApp(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.error(
        `Averyveryverylongtitlewithnobreaks ${"and then many words ".repeat(12)}`,
        {
          duration: 0,
          description: "A long description sentence. ".repeat(40),
          action: { label: "Try the whole operation again", onClick: () => {} },
        },
      );
    });
    const card = page.locator(".toast-card");
    await expect(card).toBeVisible();
    const metrics = await page.evaluate(() => {
      const element = document.querySelector<HTMLElement>(".toast-card");
      const description =
        document.querySelector<HTMLElement>(".toast-description");
      if (!element || !description) throw new Error("Missing toast");
      return {
        width: element.getBoundingClientRect().width,
        overflowX: element.scrollWidth - element.clientWidth,
        descriptionHeight: description.getBoundingClientRect().height,
        pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(metrics.width).toBeLessThanOrEqual(385);
    expect(metrics.overflowX).toBeLessThanOrEqual(0);
    expect(metrics.pageOverflow).toBeLessThanOrEqual(0);
    // Three clamped lines of meta text, not the whole paragraph.
    expect(metrics.descriptionHeight).toBeLessThan(70);
  });

  test("places notices at the top right on wide layouts and top middle on phones", async ({
    page,
    isMobile,
  }) => {
    await openApp(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.info("Placement", { duration: 0 });
    });
    const card = page.locator(".toast-card");
    await expect(card).toBeVisible();
    // Let the slide-in settle before measuring.
    await page.waitForTimeout(300);
    const box = await card.boundingBox();
    const viewport = page.viewportSize();
    if (!box || !viewport) throw new Error("Missing geometry");
    if (isMobile) {
      // A phone keeps the stack at the top middle: strictly centered, below the
      // floating header circles, and far above the bottom cluster of Search,
      // Filter / Sort and the floating action.
      const geometry = await page.evaluate(() => {
        const rect = (selector: string) => {
          const element = document.querySelector(selector);
          if (!element) return null;
          const box = element.getBoundingClientRect();
          return { top: box.top, bottom: box.bottom };
        };
        return {
          menu: rect(".mobile-nav-host .mobile-nav-trigger"),
          calculator: rect(".mobile-calculator-trigger"),
          search: rect(".mobile-search-circle"),
          filter: rect(".mobile-filter-action-host .mobile-filter-circle"),
          action: rect(".mobile-primary-action-host .page-primary-action"),
        };
      });
      if (
        !geometry.menu ||
        !geometry.calculator ||
        !geometry.search ||
        !geometry.filter ||
        !geometry.action
      )
        throw new Error("The phone circles must be on screen");
      expect(box.x + box.width / 2).toBeCloseTo(viewport.width / 2, 0);
      expect(box.y).toBeGreaterThanOrEqual(
        Math.max(geometry.menu.bottom, geometry.calculator.bottom),
      );
      expect(box.y + box.height).toBeLessThan(
        Math.min(geometry.search.top, geometry.filter.top, geometry.action.top),
      );
    } else {
      const bar = await page.locator(".shell-topbar").boundingBox();
      expect(box.y).toBeGreaterThanOrEqual((bar?.y ?? 0) + (bar?.height ?? 0));
      // Wide claims the top right corner, in from the rounded work-area frame
      // and the native window buttons by the gutter.
      expect(viewport.width - (box.x + box.width)).toBeCloseTo(28, 0);
      expect(box.x).toBeGreaterThan(viewport.width / 2);
      expect(box.width).toBeLessThanOrEqual(385);
    }
  });

  test("a notice never blocks the control under it", async ({
    page,
    isMobile,
  }) => {
    await openApp(page);
    await page.evaluate(() => {
      const win = window as unknown as Win;
      win.__clicks = 0;
      win.__toast.info("Version restored", {
        duration: 0,
        action: {
          label: "View",
          onClick: () => {
            win.__clicks = (win.__clicks ?? 0) + 1;
          },
        },
      });
    });
    const card = page.locator(".toast-card");
    await expect(card).toBeVisible();
    // Let the slide-in settle before hit-testing.
    await page.waitForTimeout(300);
    // The notice paints over the page but takes no pointer of its own, so a tap
    // on its words finds the page and not the notice.
    const bodyInStack = await page.evaluate(() => {
      const notice = document.querySelector(".toast-card");
      if (!notice) throw new Error("Missing notice");
      const box = notice.getBoundingClientRect();
      const body = document.elementFromPoint(
        box.left + box.width * 0.45,
        box.top + box.height * 0.3,
      );
      return body ? body.closest(".toast-region") !== null : null;
    });
    expect(bodyInStack, "the notice takes no pointer of its own").toBe(false);
    if (isMobile) {
      // A phone keeps the stack over the page's own controls, which is the case
      // this rule exists for: scroll a control under the notice, let the list
      // settle, then read what a tap at its centre reaches.
      const covered = await page.evaluate(async () => {
        const notice = document.querySelector(".toast-card");
        const scroller = [...document.querySelectorAll(".shell-scroll")].find(
          (element) => element.getClientRects().length > 0,
        );
        if (!notice || !scroller) throw new Error("Missing notice or scroller");
        const frame = () => new Promise(requestAnimationFrame);
        const under = () => {
          const box = notice.getBoundingClientRect();
          const noticeButtons = [...notice.querySelectorAll("button")].map(
            (button) => button.getBoundingClientRect(),
          );
          for (const control of document.querySelectorAll<HTMLElement>(
            "button, a[href]",
          )) {
            if (control.closest(".toast-region")) continue;
            const rect = control.getBoundingClientRect();
            const x = rect.left + rect.width / 2;
            const y = rect.top + rect.height / 2;
            if (x < box.left || x > box.right || y < box.top || y > box.bottom)
              continue;
            if (
              noticeButtons.some(
                (other) =>
                  x >= other.left &&
                  x <= other.right &&
                  y >= other.top &&
                  y <= other.bottom,
              )
            )
              continue;
            const target = document.elementFromPoint(x, y);
            return {
              covered:
                control.getAttribute("aria-label") ??
                control.textContent?.trim().slice(0, 40) ??
                null,
              reached: target !== null && control.contains(target),
              reachedNotice:
                target !== null && target.closest(".toast-region") !== null,
              last: null,
            };
          }
          return null;
        };
        const box = notice.getBoundingClientRect();
        const line = box.top + box.height * 0.3;
        const view = scroller.getBoundingClientRect();
        let last: { top: number; bottom: number; x: number; y: number } | null =
          null;
        for (const control of scroller.querySelectorAll<HTMLElement>(
          "button, a[href]",
        )) {
          if (control.closest(".toast-region")) continue;
          const rect = control.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          if (rect.top < view.top || rect.bottom > view.bottom) continue;
          const centre = {
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
          };
          if (centre.x < box.left || centre.x > box.right) continue;
          if (centre.y <= line) continue;
          const before = scroller.scrollTop;
          scroller.scrollTop += centre.y - line;
          // A virtual list can re-render after a scroll, so the hit test runs
          // once it has settled rather than on the frame the scroll happened.
          await frame();
          await frame();
          const moved = control.getBoundingClientRect();
          last = {
            top: moved.top,
            bottom: moved.bottom,
            x: centre.x,
            y: moved.top + moved.height / 2,
          };
          const hit = under();
          if (hit) return hit;
          scroller.scrollTop = before;
        }
        return {
          covered: null,
          reached: false,
          reachedNotice: false,
          last,
          notice: { top: box.top, bottom: box.bottom },
        };
      });
      expect(
        covered?.covered,
        `a page control the notice can cover: ${JSON.stringify(covered)}`,
      ).not.toBeNull();
      expect(covered?.reached, `a tap reaches ${covered?.covered}`).toBe(true);
      expect(covered?.reachedNotice).toBe(false);
    }
    // A notice with an action stays usable: its own button takes the click.
    await page.getByRole("button", { name: "View", exact: true }).click();
    expect(await page.evaluate(() => (window as unknown as Win).__clicks)).toBe(
      1,
    );
    await expect(slots(page)).toHaveCount(0);
  });

  test("a phone notice clears a sticky save bar's buttons", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Phone save bars");
    await openApp(page);
    await page.getByRole("button", { name: "New order", exact: true }).click();
    const save = page.getByRole("button", {
      name: "Save order",
      exact: true,
    });
    await expect(save).toBeVisible();
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.info("Placement", { duration: 0 });
    });
    const card = page.locator(".toast-card");
    await expect(card).toBeVisible();
    // Let the slide-in settle before measuring.
    await page.waitForTimeout(300);
    const box = await card.boundingBox();
    if (!box) throw new Error("Missing notice geometry");
    const buttons = await page
      .locator(".work-page-actions button")
      .evaluateAll((elements) =>
        elements.map((element) => element.getBoundingClientRect().top),
      );
    expect(buttons.length).toBeGreaterThan(0);
    // The bar is taller than the floating pair it replaces, so the stack is
    // measured against the bar the shell publishes, not against one control.
    expect(box.y + box.height).toBeLessThanOrEqual(Math.min(...buttons));
  });

  test("stays above Settings and keeps working while the dialog is open", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Settings window is wide only");
    await openApp(page);
    await page.keyboard.press("Control+,");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.warning("Above the dialog", { duration: 0 });
    });
    const close = page.getByRole("button", { name: "Dismiss notification" });
    await expect(close).toBeVisible();
    // Let the slide-in settle before hit-testing.
    await page.waitForTimeout(300);
    const paint = await page.evaluate(() => {
      const region = document.querySelector<HTMLElement>(".toast-region");
      const overlay = document.querySelector<HTMLElement>(
        '[data-slot="dialog-overlay"]',
      );
      const dismiss = document.querySelector<HTMLElement>(
        '.toast-region [aria-label="Dismiss notification"]',
      );
      if (!region || !overlay || !dismiss)
        throw new Error("Missing toast region, dialog overlay or Dismiss");
      const box = dismiss.getBoundingClientRect();
      const hit = document.elementFromPoint(
        box.left + box.width / 2,
        box.top + box.height / 2,
      );
      return {
        regionLayer: Number(getComputedStyle(region).zIndex),
        overlayLayer: Number(getComputedStyle(overlay).zIndex),
        dismissReached: hit !== null && dismiss.contains(hit),
      };
    });
    expect(paint.regionLayer).toBeGreaterThan(paint.overlayLayer);
    expect(paint.dismissReached, "the notice paints above the dialog").toBe(
      true,
    );
    await close.click();
    await expect(slots(page)).toHaveCount(0);
    // Settings stays live once the notice leaves: its own Close still works.
    await expect(dialog).toBeVisible();
    await page.getByRole("button", { name: "Close settings" }).click();
    await expect(dialog).toBeHidden();
  });

  test("a right swipe dismisses a notice on touch", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Touch swipe");
    await openApp(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.info("Swipe me away", { duration: 0 });
    });
    const card = page.locator(".toast-card");
    await expect(card).toBeVisible();
    await page.waitForTimeout(300);
    const box = await card.boundingBox();
    if (!box) throw new Error("Missing card");
    const cdp = await page.context().newCDPSession(page);
    const y = box.y + box.height / 2;
    const start = box.x + 60;
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y }],
      });
    await touch("touchStart", start);
    for (const step of [15, 40, 80, 130])
      await touch("touchMove", start + step);
    await touch("touchEnd", start + 130);
    await expect(slots(page)).toHaveCount(0);
  });

  test("a short swipe springs back and keeps the notice", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Touch swipe");
    await openApp(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.info("Stay put", { duration: 0 });
    });
    const card = page.locator(".toast-card");
    await expect(card).toBeVisible();
    await page.waitForTimeout(300);
    const box = await card.boundingBox();
    if (!box) throw new Error("Missing card");
    const cdp = await page.context().newCDPSession(page);
    const y = box.y + box.height / 2;
    const start = box.x + 60;
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y }],
      });
    await touch("touchStart", start);
    // Slow and short: neither far enough nor fast enough to dismiss.
    for (const step of [10, 20, 30]) {
      await touch("touchMove", start + step);
      await page.waitForTimeout(120);
    }
    await touch("touchEnd", start + 30);
    await page.waitForTimeout(400);
    await expect(slots(page)).toHaveCount(1);
  });

  test("forced colors keep the stack bordered and readable", async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: "active" });
    await openApp(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.error("Forced colors", { description: "Still readable" });
    });
    const card = page.locator(".toast-card");
    await expect(card).toBeVisible();
    await expect(card).toHaveCSS("border-top-width", "1px");
    await expect(card).toContainText("Still readable");
  });
});

test.describe("notification motion", () => {
  test.use({ reducedMotion: "no-preference" });

  test("slides in from the right edge and reflows the others", async ({
    page,
  }) => {
    await openApp(page);
    const frames = await page.evaluate(async () => {
      const toast = (window as unknown as Win).__toast;
      toast.success("First", { duration: 0 });
      await new Promise(requestAnimationFrame);
      await new Promise((resolve) => setTimeout(resolve, 400));
      toast.error("Second", { duration: 0 });
      await new Promise(requestAnimationFrame);
      const slotsNow = [...document.querySelectorAll(".toast-slot")];
      // Newest is first in the list.
      const [second, first] = slotsNow;
      const read = (element: Element) => {
        const style = getComputedStyle(element);
        return {
          x: element.getBoundingClientRect().x,
          opacity: Number(style.opacity),
          scaled: style.transform !== "none",
          translate: style.translate,
        };
      };
      return { second: read(second), first: read(first) };
    });
    // The newcomer starts to the right of the settled notice above it, faded
    // and scaled: the entry reads as a slide in from that edge of the stack,
    // wherever the stack itself sits.
    expect(frames.second.x).toBeGreaterThan(frames.first.x + 8);
    expect(frames.second.opacity).toBeLessThan(1);
    expect(frames.second.scaled).toBe(true);
    // The older notice slides down into its new position instead of jumping.
    expect(frames.first.translate).not.toBe("none");
  });

  test("a leaving notice slides out to the right before it is removed", async ({
    page,
  }) => {
    await openApp(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.info("Leaving", { duration: 0 });
    });
    await expect(page.locator(".toast-slot")).toHaveCount(1);
    await page.waitForTimeout(400);
    const during = await page.evaluate(async () => {
      const toast = (window as unknown as Win).__toast;
      const slot = document.querySelector(".toast-slot");
      if (!slot) throw new Error("Missing slot");
      const before = slot.getBoundingClientRect().x;
      toast.dismiss();
      // The exit slide is a WAAPI animation the layout effect creates after
      // the re-render commits, so a fixed timer samples a frame that can
      // land before it starts on a busy run. Read frames until the box has
      // moved clear of its resting x; a finished slide reports itself too.
      let peak = 0;
      const deadline = performance.now() + 2_000;
      while (peak <= 20 && performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
        if (!slot.isConnected) break;
        peak = Math.max(peak, slot.getBoundingClientRect().x - before);
      }
      return { peak };
    });
    expect(during.peak).toBeGreaterThan(20);
    await expect(page.locator(".toast-slot")).toHaveCount(0);
  });

  test("the loading spinner keeps rotating after its entrance scales in", async ({
    page,
  }) => {
    await openApp(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.loading("Spinning", { duration: 0 });
    });
    const spinner = page.locator(
      '.toast-card[data-kind="loading"] .toast-badge svg.animate-spin',
    );
    await expect(spinner).toHaveCount(1);
    // Let the toast-icon-in entrance (opacity + scale) finish so only the
    // infinite spin rotation remains on the transform property.
    await page.waitForTimeout(400);
    const samples = await page.evaluate(async () => {
      const svg = document.querySelector(
        '.toast-card[data-kind="loading"] .toast-badge svg.animate-spin',
      );
      if (!svg) throw new Error("Missing loading spinner");
      const transforms: string[] = [];
      const scales: string[] = [];
      for (let frame = 0; frame < 8; frame += 1) {
        await new Promise(requestAnimationFrame);
        const style = getComputedStyle(svg);
        transforms.push(style.transform);
        scales.push(style.scale);
      }
      return { transforms, scales };
    });
    // The entrance is over: scale has settled at 1 and stays there.
    expect(
      samples.scales.every((value) => value === "1" || value === "none"),
    ).toBe(true);
    // The spin rotation owns `transform` and advances every frame: a frozen
    // spinner repeats one matrix, a rotating one never repeats within 8 frames.
    const unique = new Set(samples.transforms);
    expect(
      unique.size,
      `spinner transform must change across frames, got ${[...unique].join(", ")}`,
    ).toBeGreaterThan(1);
    expect(samples.transforms[0]).not.toBe("none");
  });
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("fades only: no slide, scale or reflow", async ({ page }) => {
    await openApp(page);
    const keys = await page.evaluate(async () => {
      const toast = (window as unknown as Win).__toast;
      toast.success("First", { duration: 0 });
      await new Promise(requestAnimationFrame);
      toast.error("Second", { duration: 0 });
      await new Promise(requestAnimationFrame);
      return [...document.querySelectorAll(".toast-slot")].flatMap((slot) =>
        slot
          .getAnimations()
          .flatMap((animation) =>
            animation.effect instanceof KeyframeEffect
              ? animation.effect
                  .getKeyframes()
                  .flatMap((frame) => Object.keys(frame))
              : [],
          ),
      );
    });
    expect(keys).toContain("opacity");
    expect(keys).not.toContain("transform");
    expect(keys).not.toContain("translate");
  });
});

test.describe("notification colors", () => {
  test("information and update ink stay readable in every skin and mode", async ({
    page,
  }) => {
    await openApp(page);
    const failures = await page.evaluate(() => {
      const parse = (value: string): [number, number, number] => {
        const probe = document.createElement("span");
        probe.style.color = value;
        document.body.append(probe);
        const resolved = getComputedStyle(probe).color;
        probe.remove();
        const numbers = resolved.match(/[\d.]+/g)?.map(Number) ?? [];
        return resolved.startsWith("color(")
          ? [numbers[1] * 255, numbers[2] * 255, numbers[3] * 255]
          : [numbers[0], numbers[1], numbers[2]];
      };
      const luminance = ([r, g, b]: [number, number, number]) => {
        const channel = (value: number) => {
          const unit = value / 255;
          return unit <= 0.03928
            ? unit / 12.92
            : ((unit + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
      };
      const ratio = (a: string, b: string) => {
        const [high, low] = [luminance(parse(a)), luminance(parse(b))].sort(
          (x, y) => y - x,
        );
        return (high + 0.05) / (low + 0.05);
      };
      const root = document.documentElement;
      const problems: string[] = [];
      for (const skin of [
        "tokyo",
        "solar-blue",
        "matcha",
        "nord",
        "graphite",
      ]) {
        for (const dark of [false, true]) {
          root.dataset.skin = skin;
          root.classList.toggle("dark", dark);
          const style = getComputedStyle(root);
          const card = style.getPropertyValue("--card");
          for (const token of ["--info", "--update", "--primary"]) {
            const ink = style.getPropertyValue(token);
            const value = ratio(ink, card);
            if (value < 4.5) {
              problems.push(
                `${skin} ${dark ? "dark" : "light"} ${token} ${value.toFixed(2)}`,
              );
            }
          }
        }
      }
      return problems;
    });
    expect(failures).toEqual([]);
  });
});
