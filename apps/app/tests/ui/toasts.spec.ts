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
  // Wait for the live shell's Filter / Sort circle (phone) or inline search
  // (wide) so focus never lands on a boot skeleton element.
  await expect(
    phoneLayout(page)
      ? page.locator(".mobile-filter-circle:not(:disabled)")
      : page.getByRole("searchbox", { name: "Search orders" }),
  ).toBeVisible();
  await page.evaluate(async () => {
    const url = "/src/main/ui/components/toast-store.ts";
    const module = (await import(url)) as { toast: ToastApi };
    (window as unknown as Win).__toast = module.toast;
  });
}

/** The app with a clock the test moves by hand. */
async function openWithClock(page: Page) {
  await page.clock.install();
  await openApp(page);
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
}

/** The window goes to the background, or comes back. */
const setHidden = (page: Page, hidden: boolean) =>
  page.evaluate((value) => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => value,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);

const expectStack = (page: Page, state: "expanded" | "paused", on: boolean) =>
  expect(page.locator(".toast-stack")).toHaveAttribute(
    `data-${state}`,
    String(on),
  );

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
  test("keeps only one notice open and folds the rest into a deck that expands on demand", async ({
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
    await expect(front(page)).toHaveCount(1);
    await expect(front(page).first()).toContainText("Notice 6");
    await expect(page.locator('.toast-slot[data-tier="deck"]')).toHaveCount(2);
    await expect(page.locator('.toast-slot[data-tier="hidden"]')).toHaveCount(
      3,
    );
    const more = page.getByRole("button", {
      name: /Show 5 more notifications/,
    });

    if (isMobile) {
      await expect(more).toBeVisible();
      await expect(more).toHaveText("+5 more");
      await more.click();
      await expect(front(page)).toHaveCount(6);
      await expectStack(page, "expanded", true);
      const showLess = page.getByRole("button", { name: "Show less" });
      const clearAll = page.getByRole("button", { name: "Clear all" });
      await expect(showLess).toBeVisible();
      await expect(clearAll).toBeVisible();

      await showLess.click();
      await expect(front(page)).toHaveCount(1);
      await expect(more).toBeVisible();

      await more.click();
      await clearAll.click();
      await expect(slots(page)).toHaveCount(0);
    } else {
      // With a mouse, "+N more" stays hidden and hovering the card opens all.
      await expect(more).toBeHidden();
      await hoverStack(page);
      await expect(front(page)).toHaveCount(6);
      await expectStack(page, "expanded", true);
      await expect(page.getByRole("button", { name: "Show less" })).toHaveCount(
        0,
      );
      const clearAll = page.getByRole("button", { name: "Clear all" });
      await expect(clearAll).toBeVisible();

      await page.mouse.move(10, 500);
      await expect(front(page)).toHaveCount(1);
      await expectStack(page, "expanded", false);

      await hoverStack(page);
      await expect(clearAll).toBeVisible();
      await clearAll.click();
      await expect(slots(page)).toHaveCount(0);
    }
  });

  test("folded notices are real cards behind the newest one and spread out in order", async ({
    page,
    isMobile,
  }) => {
    await openApp(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.info("Tall one", {
        duration: 0,
        description: "A longer detail line that wraps. ".repeat(4),
      });
      toast.info("Middle one", { duration: 0 });
      toast.info("Newest one", { duration: 0 });
    });
    await page.waitForTimeout(300);
    const boxes = () =>
      page.locator(".toast-card").evaluateAll((cards) =>
        cards.map((card) => {
          const { top, bottom, left, width } = card.getBoundingClientRect();
          return { top, bottom, left, width };
        }),
      );
    const [newest, middle, oldest] = await boxes();
    // Each older card is narrower and shows one more even edge below.
    expect(middle.width).toBeLessThan(newest.width);
    expect(oldest.width).toBeLessThan(middle.width);
    const edge = 10;
    expect(middle.bottom - newest.bottom).toBeCloseTo(edge, 0);
    expect(oldest.bottom - middle.bottom).toBeCloseTo(edge, 0);

    if (isMobile)
      await page.getByRole("button", { name: /Show 2 more/ }).click();
    else await hoverStack(page);
    await expect(front(page)).toHaveCount(3);
    const open = await boxes();
    for (const [index, card] of open.entries()) {
      expect(card.width).toBeCloseTo(newest.width, 0);
      const above = open[index - 1];
      if (above) expect(card.top - above.bottom).toBeCloseTo(12, 0);
    }
  });

  test("leaving the open list folds it and notices go away by themselves", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Pointer hover");
    await openWithClock(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.success("First auto", { duration: 4000 });
      toast.success("Second auto", { duration: 4000 });
      toast.success("Third auto", { duration: 4000 });
    });
    await hoverStack(page);
    await page.clock.runFor(200);
    await expectStack(page, "expanded", true);
    await expectStack(page, "paused", true);
    await expect(front(page)).toHaveCount(3);

    await page.mouse.move(10, 500);
    await page.clock.runFor(250);
    await expectStack(page, "expanded", false);
    await expectStack(page, "paused", false);
    await expect(front(page)).toHaveCount(1);

    await page.clock.runFor(4_500);
    await expect(slots(page)).toHaveCount(0);
  });

  test("after a hold ends, a notice keeps at least two seconds or its own duration if shorter", async ({
    page,
  }) => {
    await openWithClock(page);

    // Duration longer than 2000 ms: topped up to 2000 ms after hold ends.
    await page.evaluate(() => {
      (window as unknown as Win).__toast.success("Longer", { duration: 4000 });
    });
    await page.clock.runFor(3_500);
    await expect(slots(page)).toHaveCount(1);
    await setHidden(page, true);
    await expectStack(page, "paused", true);
    await page.clock.runFor(3_000);
    await expect(slots(page)).toHaveCount(1);
    await setHidden(page, false);
    await expectStack(page, "paused", false);
    await page.clock.runFor(1_500);
    await expect(slots(page)).toHaveCount(1);
    await page.clock.runFor(800);
    await expect(slots(page)).toHaveCount(0);

    // Duration shorter than 2000 ms: capped at its own duration after hold.
    await page.evaluate(() => {
      (window as unknown as Win).__toast.success("Shorter", { duration: 900 });
    });
    await page.clock.runFor(500);
    await expect(slots(page)).toHaveCount(1);
    await setHidden(page, true);
    await expectStack(page, "paused", true);
    await setHidden(page, false);
    await expectStack(page, "paused", false);
    await page.clock.runFor(600);
    await expect(slots(page)).toHaveCount(1);
    await page.clock.runFor(500);
    await expect(slots(page)).toHaveCount(0);
  });

  test("a folded notice comes to the front when it changes kind by id or finishes a promise", async ({
    page,
  }) => {
    await openApp(page);
    // Same id and same kind stays folded; kind change brings it to front.
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.dismiss();
      toast.info("Working", { id: "job", duration: 0 });
      toast.info("Other", { duration: 0 });
    });
    await expect(front(page).first()).toContainText("Other");
    await page.evaluate(() => {
      (window as unknown as Win).__toast.info("Still working", {
        id: "job",
        duration: 0,
      });
    });
    await expect(front(page).first()).toContainText("Other");
    await page.evaluate(() => {
      (window as unknown as Win).__toast.success("Job finished", {
        id: "job",
        duration: 0,
      });
    });
    await expect(front(page).first()).toContainText("Job finished");

    // Promise settling while folded brings it to front (resolve and reject).
    await page.evaluate(() => {
      const win = window as unknown as Win;
      win.__toast.dismiss();
      const work = new Promise<string>((resolve) => {
        win.__resolve = resolve;
      });
      win.__toast
        .promise(work, {
          loading: "Uploading...",
          success: (value) => `Uploaded ${value}`,
          error: "Upload failed",
        })
        .catch(() => undefined);
      win.__toast.info("Distraction", { duration: 0 });
    });
    await expect(front(page).first()).toContainText("Distraction");
    await page.evaluate(() =>
      (window as unknown as Win).__resolve?.("order 42"),
    );
    await expect(front(page).first()).toContainText("Uploaded order 42");

    await page.evaluate(() => {
      const win = window as unknown as Win;
      win.__toast.dismiss();
      const work = new Promise<string>((_resolve, reject) => {
        win.__reject = reject;
      });
      win.__toast
        .promise(work, {
          loading: "Deleting...",
          success: "Deleted",
          error: "Delete failed",
        })
        .catch(() => undefined);
      win.__toast.info("Another distraction", { duration: 0 });
    });
    await expect(front(page).first()).toContainText("Another distraction");
    await page.evaluate(() =>
      (window as unknown as Win).__reject?.(new Error("Boom")),
    );
    await expect(front(page).first()).toContainText("Delete failed");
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

  test("a repeated notice is a card of its own, never a count", async ({
    page,
  }) => {
    await openWithClock(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      for (let index = 0; index < 4; index += 1)
        toast.error("Close the open page first");
    });
    await expect(slots(page)).toHaveCount(4);
    await expect(front(page)).toHaveCount(1);
    await expect(page.locator('.toast-slot[data-tier="deck"]')).toHaveCount(2);
    await expect(page.locator(".toast-region")).not.toContainText("×");
    // The repeats leave together instead of each waiting for its own turn.
    await page.clock.runFor(9_000);
    await expect(slots(page)).toHaveCount(0);
  });

  for (const width of [1440, 1100, 800])
    test(`a notice covers no tab, button or field at ${width}`, async ({
      page,
      isMobile,
    }) => {
      test.skip(isMobile, "A phone keeps its own place");
      await page.setViewportSize({ width, height: 900 });
      await openApp(page);
      const say = (long: boolean) =>
        page.evaluate(async (long) => {
          const toast = (window as unknown as Win).__toast;
          if (long)
            toast.error("Could not save the delivery challan", {
              duration: 0,
              description: "The connection dropped before it was saved.",
              action: { label: "Try again", onClick: () => undefined },
            });
          else toast.success("Draft deleted", { duration: 0 });
          await new Promise((done) => setTimeout(done, 400));
        }, long);
      /** What the newest card lies over. A chip may lose its top edge. */
      const covered = () =>
        page.evaluate(() => {
          const card = document
            .querySelector('.toast-slot[data-tier="front"] .toast-card')
            ?.getBoundingClientRect();
          if (!card) throw new Error("Missing notice");
          const scope = document.querySelector('[role="dialog"]') ?? document;
          const controls = [
            ...document.querySelectorAll(".work-tab-select, .work-tab-add"),
            ...scope.querySelectorAll("button, input, textarea"),
          ].filter(
            (element) =>
              !element.closest(".toast-region, [inert], h1, h2") &&
              element.checkVisibility({ visibilityProperty: true }),
          );
          return controls.flatMap((element) => {
            const box = element.getBoundingClientRect();
            const edge = element.matches(".section-chip") ? box.height / 3 : 0;
            return box.width > 1 &&
              box.left < card.right &&
              box.right > card.left &&
              box.top + edge < card.bottom &&
              box.bottom > card.top
              ? [element.getAttribute("aria-label") ?? element.textContent]
              : [];
          });
        });
      const clear = async () => {
        await page.evaluate(() => (window as unknown as Win).__toast.dismiss());
        await expect(page.locator(".toast-slot")).toHaveCount(0);
      };
      const showBoth = async () => {
        for (const long of [false, true]) {
          await say(long);
          expect(await covered(), long ? "long" : "short").toEqual([]);
          await clear();
        }
      };

      await say(false);
      // The chips leave no gap at 800, so it stands over the last of them.
      expect(await covered()).toEqual(
        width === 800 ? ["Completed1", "Cancelled1"] : [],
      );
      await clear();

      await page
        .getByRole("button", { name: "New order", exact: true })
        .click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await showBoth();
      await page.getByRole("button", { name: "Close", exact: true }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);

      await page.getByRole("link", { name: "Challans", exact: true }).click();
      await page
        .getByRole("button", { name: "New challan", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Save challan", exact: true }),
      ).toBeVisible();
      await showBoth();

      if (width !== 1440) return;
      // A second one that fits leaves the stack where it is.
      const left = async () =>
        (await front(page).first().locator(".toast-card").boundingBox())?.x;
      await say(false);
      const before = await left();
      await say(false);
      expect(await left()).toBe(before);
      await say(true);
      expect(await left()).not.toBe(before);
      expect(await covered()).toEqual([]);
      await clear();

      await page
        .getByRole("button", { name: /calculator/i })
        .first()
        .click();
      await page
        .getByRole("button", { name: "Move to right side", exact: true })
        .click();
      await showBoth();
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
      toast.loading("Loading kind");
      toast.update("Update kind");
      toast.info("Info kind");
      toast.warning("Warning kind");
      toast.error("Error kind");
      toast.success("Success kind");
    });
    const kinds = ["success", "error", "warning", "info", "update", "loading"];
    const icons = new Set<string>();
    for (const kind of kinds) {
      const card = page.locator(`.toast-card[data-kind="${kind}"]`);
      await expect(card).toHaveCount(1);
      await expect(card.locator(".toast-icon svg")).toHaveCount(1);
      icons.add(
        await card
          .locator(".toast-icon")
          .evaluate((element) => getComputedStyle(element).color),
      );
    }
    // Six kinds give six distinct icon accents.
    expect(icons.size).toBe(6);

    // Plain success/info/update count down even when folded (4s each).
    // Error (8s) and warning (6s) wait folded and count only when in front.
    // Loading never expires.
    const open = (kind: string) =>
      page.locator(
        `.toast-slot:not([data-closing="true"]) .toast-card[data-kind="${kind}"]`,
      );
    await page.clock.runFor(3_500);
    for (const kind of kinds) {
      await expect(open(kind)).toHaveCount(1);
    }
    await page.clock.runFor(1_000);
    await expect(open("success")).toHaveCount(0);
    await expect(open("info")).toHaveCount(0);
    await expect(open("update")).toHaveCount(0);
    await expect(open("error")).toHaveCount(1);
    await expect(open("warning")).toHaveCount(1);
    await expect(open("loading")).toHaveCount(1);

    // Error moved to front at 4s and lasts 8s (closes at 12s).
    await page.clock.runFor(7_000);
    await expect(open("error")).toHaveCount(1);
    await expect(open("warning")).toHaveCount(1);
    await expect(open("loading")).toHaveCount(1);
    await page.clock.runFor(1_000);
    await expect(open("error")).toHaveCount(0);
    await expect(open("warning")).toHaveCount(1);
    await expect(open("loading")).toHaveCount(1);

    // Warning moved to front at 12s and lasts 6s (closes at 18s).
    await page.clock.runFor(5_000);
    await expect(open("warning")).toHaveCount(1);
    await expect(open("loading")).toHaveCount(1);
    await page.clock.runFor(1_200);
    await expect(open("warning")).toHaveCount(0);
    await expect(open("loading")).toHaveCount(1);

    // Loading stays on screen indefinitely.
    await page.clock.runFor(30_000);
    await expect(open("loading")).toHaveCount(1);

    // Plain kinds with an action wait folded until they reach the front.
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.dismiss();
      toast.success("Success with action", {
        action: { label: "Undo", onClick: () => {} },
      });
      toast.info("Info with action", {
        action: { label: "View", onClick: () => {} },
      });
      toast.update("Update with action", {
        secondaryAction: { label: "Revert", onClick: () => {} },
      });
      toast.loading("Top blocker");
    });
    await page.clock.runFor(10_000);
    await expect(open("update")).toHaveCount(1);
    await expect(open("info")).toHaveCount(1);
    await expect(open("success")).toHaveCount(1);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.dismiss();
      toast.success("Success action front", {
        action: { label: "Undo", onClick: () => {} },
      });
    });
    await page.clock.runFor(4_500);
    await expect(open("success")).toHaveCount(0);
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
    await expectStack(page, "paused", true);
    await setHidden(page, false);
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
      toast.success("Hold me", { duration: 2500 });
    });
    await hoverStack(page);
    await page.waitForTimeout(3200);
    await expect(slots(page)).toHaveCount(1);
    await page.mouse.move(10, 500);
    await expect(slots(page)).toHaveCount(0, { timeout: 5000 });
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
    await expectStack(page, "paused", true);
    await page.evaluate(() => (window as unknown as Win).__toast.dismiss());
    await expect(page.locator(".toast-slot")).toHaveCount(0);
    await page.mouse.move(10, 500);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.success("Counts down", { duration: 700 });
    });
    await expect(page.locator(".toast-slot")).toHaveCount(0, { timeout: 4000 });
  });

  test("shrinking an open hovered list out from under an unmoved mouse releases the hold", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Pointer hover");
    await openApp(page);
    const ids = await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      return [1, 2, 3, 4, 5].map((index) =>
        toast.info(`Shrink ${index}`, { duration: 0 }),
      );
    });
    await hoverStack(page);
    await expectStack(page, "expanded", true);
    await expectStack(page, "paused", true);

    // Move to the bottom-most card in the open list.
    const bottomBox = await front(page).last().boundingBox();
    if (!bottomBox) throw new Error("Expected bottom notice in open list");
    await page.mouse.move(
      bottomBox.x + bottomBox.width / 2,
      bottomBox.y + bottomBox.height / 2,
    );
    await expectStack(page, "paused", true);

    // Remove the bottom notices without moving the mouse so the list shrinks
    // above the pointer.
    await page.evaluate(
      (removeIds) => {
        const toast = (window as unknown as Win).__toast;
        for (const id of removeIds) toast.dismiss(id);
      },
      ids.slice(0, 3),
    );
    await expectStack(page, "paused", false);
  });

  test("an open list stays open under a still mouse while notices come and go", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Pointer hover");
    await openApp(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      for (let index = 1; index <= 4; index += 1)
        toast.info(`Still ${index}`, { duration: 0 });
    });
    await page.waitForTimeout(300);
    await hoverStack(page);
    await expectStack(page, "expanded", true);
    await page.evaluate(() =>
      (window as unknown as Win).__toast.info("Late", { duration: 0 }),
    );
    await expect(front(page)).toHaveCount(5);
    await page.waitForTimeout(400);
    await expectStack(page, "expanded", true);
    // The next card moves up under the mouse, so X works down the list.
    for (const left of [4, 3, 2]) {
      await front(page).first().locator(".toast-close").click();
      await expect(page.locator(".toast-slot")).toHaveCount(left);
      await page.waitForTimeout(300);
      await expectStack(page, "expanded", true);
      await expectStack(page, "paused", true);
    }
  });

  test("a notice revived while it is leaving comes back into view", async ({
    page,
  }) => {
    await openApp(page);
    await page.evaluate(async () => {
      const toast = (window as unknown as Win).__toast;
      toast.info("Going", { id: "again", duration: 0 });
      await new Promise((resolve) => setTimeout(resolve, 400));
      toast.dismiss("again");
      await new Promise((resolve) => setTimeout(resolve, 15));
      toast.error("Back", { id: "again", duration: 0 });
    });
    await page.waitForTimeout(500);
    const slot = slots(page).first();
    await expect(slot).toContainText("Back");
    await expect(slot).toHaveCSS("opacity", "1");
    await expect(slot).toHaveCSS("transform", "none");
  });

  test("a notice folded in the middle of a swipe holds no countdown", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Touch swipe");
    await openApp(page);
    await page.evaluate(() =>
      (window as unknown as Win).__toast.info("Swiped", { duration: 0 }),
    );
    await page.waitForTimeout(300);
    const box = await page.locator(".toast-card").boundingBox();
    if (!box) throw new Error("Missing card");
    const cdp = await page.context().newCDPSession(page);
    const y = box.y + box.height / 2;
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y }],
      });
    await touch("touchStart", box.x + 60);
    await touch("touchMove", box.x + 75);
    await touch("touchMove", box.x + 95);
    await expectStack(page, "paused", true);
    await page.evaluate(() =>
      (window as unknown as Win).__toast.info("Newer", { duration: 0 }),
    );
    await touch("touchEnd", box.x + 95);
    await expectStack(page, "paused", false);
    await expect(page.locator(".toast-card", { hasText: "Swiped" })).toHaveCSS(
      "translate",
      "none",
    );
  });

  test("closing notices from the keyboard never loses the focus", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Keyboard");
    await openApp(page);
    const search = page.getByRole("searchbox", { name: "Search orders" });
    await search.focus();
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.info("Older", { duration: 0 });
      toast.info("Newer", { duration: 0 });
    });
    await page.keyboard.press("F6");
    await page.keyboard.press("Enter");
    await expect(page.locator(".toast-slot")).toHaveCount(1);
    await expect(front(page).locator(".toast-close")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator(".toast-slot")).toHaveCount(0);
    await expect(search).toBeFocused();
  });

  test("a notice follows the page when the calculator changes sides", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "A phone has no attached calculator");
    await openApp(page);
    await page.getByRole("link", { name: "Download app" }).click();
    await page.evaluate(() => {
      (window as unknown as Win).__toast.info("Placement", { duration: 0 });
    });
    const offMiddle = () =>
      page.evaluate(() => {
        const centre = (selector: string) => {
          const box = document.querySelector(selector)?.getBoundingClientRect();
          if (!box) throw new Error(`Missing ${selector}`);
          return box.left + box.width / 2;
        };
        return Math.abs(
          centre(".toast-card") - centre(".shell-scroll:not([hidden])"),
        );
      });
    await expect.poll(offMiddle).toBeLessThan(2);
    await page
      .getByRole("button", { name: /calculator/i })
      .first()
      .click();
    for (const side of ["right", "left"]) {
      await page
        .getByRole("button", { name: `Move to ${side} side`, exact: true })
        .click();
      await expect.poll(offMiddle).toBeLessThan(2);
    }
  });

  test("a mouse resting on a phone notice never opens the list over the page", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Phone layout");
    await openApp(page);
    await page.evaluate(() => {
      const toast = (window as unknown as Win).__toast;
      toast.info("Older", { duration: 0 });
      toast.info("Newer", { duration: 0 });
    });
    await page.waitForTimeout(300);
    await hoverStack(page);
    await expectStack(page, "paused", true);
    await expectStack(page, "expanded", false);
    await page.getByRole("button", { name: /Show 1 more/ }).click();
    await expectStack(page, "expanded", true);
  });

  test("hovering a control below a resting notice does not pause it", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Pointer hover");
    await openApp(page);
    const control = page.getByRole("button", {
      name: "New order",
      exact: true,
    });
    await page.evaluate(() => {
      (window as unknown as Win).__toast.info("Draft note", { duration: 0 });
    });
    const card = front(page).first().locator(".toast-card");
    await expect(card).toBeVisible();
    await page.waitForTimeout(300);
    const box = await control.boundingBox();
    if (!box) throw new Error("Expected New order");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(300);
    await expectStack(page, "paused", false);

    await hoverStack(page);
    await expectStack(page, "paused", true);
  });

  test("the close button dismisses one notice and matches layout sizing", async ({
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
    // Only the front card exposes a visible close button when folded.
    await expect(close).toHaveCount(1);
    const card = front(page).first().locator(".toast-card");
    await page.waitForTimeout(300);
    const closeBox = await close.boundingBox();
    const cardBox = await card.boundingBox();
    const viewport = page.viewportSize();
    if (!closeBox || !cardBox || !viewport) {
      throw new Error("Missing close button or card geometry");
    }
    // The same small corner circle everywhere, a step larger for a finger.
    const size = isMobile ? 28 : 24;
    expect(closeBox.width).toBeCloseTo(size, 0);
    expect(closeBox.height).toBeCloseTo(size, 0);
    // About 6px past the padding box, 5px past the 1px outer border.
    const topOut = cardBox.y - closeBox.y;
    const rightOut = closeBox.x + closeBox.width - (cardBox.x + cardBox.width);
    for (const out of [topOut, rightOut]) {
      expect(out).toBeGreaterThanOrEqual(4);
      expect(out).toBeLessThanOrEqual(7);
    }
    // Fully inside the viewport.
    expect(closeBox.x).toBeGreaterThanOrEqual(0);
    expect(closeBox.y).toBeGreaterThanOrEqual(0);
    expect(closeBox.x + closeBox.width).toBeLessThanOrEqual(viewport.width);
    expect(closeBox.y + closeBox.height).toBeLessThanOrEqual(viewport.height);
    if (isMobile) {
      // A finger gets the full 44px, grown into the card.
      const reached = await close.evaluate((button) => {
        const rect = button.getBoundingClientRect();
        return button.contains(
          document.elementFromPoint(rect.right - 38, rect.top + 38),
        );
      });
      expect(reached).toBe(true);
    }
    await close.click();
    await expect(slots(page)).toHaveCount(1);
    await expect(slots(page).first()).toContainText("First");
  });

  test("F6 reaches the stack and Escape dismisses the newest notice", async ({
    page,
  }) => {
    await openApp(page);
    // Phone has no inline register field, so the bottom-left Filter circle
    // holds the page's focus instead of the search box.
    const search = phoneLayout(page)
      ? page.locator(".mobile-filter-circle")
      : page.getByRole("searchbox", {
          name: "Search orders",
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
    isMobile,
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
    const metrics = await page.evaluate((mobile) => {
      const element = document.querySelector<HTMLElement>(".toast-card");
      const body = document.querySelector<HTMLElement>(".toast-body");
      const description =
        document.querySelector<HTMLElement>(".toast-description");
      const actions = document.querySelector<HTMLElement>(".toast-actions");
      const close = document.querySelector<HTMLElement>(".toast-close");
      if (!element || !body || !description || !actions) {
        throw new Error("Missing toast");
      }
      const cardRect = element.getBoundingClientRect();
      const borderRight =
        Number.parseFloat(getComputedStyle(element).borderRightWidth) || 0;
      const innerRight = cardRect.right - borderRight;
      // The corner close circle intentionally overhangs the padding box by 6px,
      // and its finger target by 5px more on a phone, which contributes to scrollWidth. Content itself must stay
      // strictly inside the card.
      const closeOverhang = close
        ? Math.max(
            0,
            Math.ceil(close.getBoundingClientRect().right - innerRight),
          )
        : 0;
      const allowedOverhang = mobile ? 11 : Math.min(closeOverhang, 7);
      return {
        width: cardRect.width,
        overflowX: element.scrollWidth - element.clientWidth,
        allowedOverhang,
        bodyOverflowX: body.scrollWidth - body.clientWidth,
        bodyOutside: body.getBoundingClientRect().right - innerRight,
        actionsOutside: actions.getBoundingClientRect().right - innerRight,
        descriptionHeight: description.getBoundingClientRect().height,
        pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    }, isMobile);
    expect(metrics.width).toBeLessThanOrEqual(385);
    expect(metrics.overflowX).toBeLessThanOrEqual(metrics.allowedOverhang);
    expect(metrics.bodyOverflowX).toBeLessThanOrEqual(0);
    expect(metrics.bodyOutside).toBeLessThanOrEqual(0.5);
    expect(metrics.actionsOutside).toBeLessThanOrEqual(0.5);
    expect(metrics.pageOverflow).toBeLessThanOrEqual(0);
    // Three clamped lines of meta text, not the whole paragraph.
    expect(metrics.descriptionHeight).toBeLessThan(70);
  });

  test("places notices at the top middle on wide layouts and phones", async ({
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
          filter: rect(".mobile-filter-action-host .mobile-filter-circle"),
          action: rect(".mobile-primary-action-host .page-primary-action"),
        };
      });
      if (
        !geometry.menu ||
        !geometry.calculator ||
        !geometry.filter ||
        !geometry.action
      )
        throw new Error("The phone circles must be on screen");
      expect(box.x + box.width / 2).toBeCloseTo(viewport.width / 2, 0);
      expect(box.y).toBeGreaterThanOrEqual(
        Math.max(geometry.menu.bottom, geometry.calculator.bottom),
      );
      expect(box.y + box.height).toBeLessThan(
        Math.min(geometry.filter.top, geometry.action.top),
      );
    } else {
      const bar = await page.locator(".shell-topbar").boundingBox();
      expect(box.y).toBeGreaterThanOrEqual((bar?.y ?? 0) + (bar?.height ?? 0));
      // Near the middle of the page beside the sidebar, past the last chip.
      const pane = await page
        .locator(".shell-scroll:not([hidden])")
        .first()
        .boundingBox();
      const chip = await page.locator(".section-chip").last().boundingBox();
      if (!pane || !chip) throw new Error("Missing page geometry");
      const middle = pane.x + pane.width / 2;
      expect(Math.abs(box.x + box.width / 2 - middle)).toBeLessThan(60);
      expect(box.x).toBeGreaterThan(chip.x + chip.width);
      expect(box.width).toBeLessThanOrEqual(385);
    }
  });

  test("a notice has the same full build on a phone and a PC", async ({
    page,
    isMobile,
  }) => {
    await openApp(page);
    await page.evaluate(() => {
      (window as unknown as Win).__toast.success("Challan saved", {
        duration: 0,
        description: "Shah Textiles",
      });
    });
    const card = front(page).first().locator(".toast-card");
    await expect(card).toBeVisible();
    await page.waitForTimeout(300);
    const parts = await card.evaluate((element) => {
      const box = (selector: string) => {
        const { left, top, right, height } = (
          element.querySelector(selector) as Element
        ).getBoundingClientRect();
        return { left, top, right, height };
      };
      return {
        height: element.getBoundingClientRect().height,
        icon: box(".toast-icon"),
        title: box(".toast-title"),
        detail: box(".toast-description"),
      };
    });
    expect(parts.height).toBeGreaterThanOrEqual(isMobile ? 72 : 64);
    expect(parts.icon.height).toBeCloseTo(40, 0);
    // Title and detail share one left edge beside the icon.
    expect(parts.title.left).toBeCloseTo(parts.detail.left, 0);
    expect(parts.title.left).toBeGreaterThan(parts.icon.right);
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
    await expect(card).not.toHaveCSS("border-top-width", "0px");
    await expect(card).toContainText("Still readable");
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
      for (const skin of ["indigo", "blue", "green", "slate", "black"]) {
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
