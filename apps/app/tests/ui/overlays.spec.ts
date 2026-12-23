import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

test.use({ reducedMotion: "no-preference" });

test("a dialog dims the page and an anchored popover paints a solid surface", async ({
  page,
}) => {
  // Dialogs and sheets dim the background behind a flat scrim on both form
  // factors while keeping the modal panel itself opaque and sharp; anchored
  // popovers paint a solid surface with no backdrop blur.
  await page.goto("/tests/ui/fixtures/overlays.html?kind=dialog");
  await page.getByTestId("toggle").click();
  const backdrop = page.locator('[data-slot="dialog-overlay"]');
  await expect(backdrop).toHaveCSS("backdrop-filter", "none");
  await expect(page.getByRole("dialog")).toHaveCSS("backdrop-filter", "none");

  await page.goto("/tests/ui/fixtures/overlays.html?kind=popover");
  await page.getByTestId("toggle").click();
  const popover = page.locator('[data-slot="popover-content"]');
  await expect(popover).toHaveCSS("backdrop-filter", "none");
  await expect(backdrop).toHaveCount(0);
  await page.emulateMedia({ forcedColors: "active" });
  await expect(popover).toHaveCSS("backdrop-filter", "none");
});

for (const mode of ["light", "dark"]) {
  for (const kind of [
    "dialog",
    "form",
    "alert",
    "fullscreen",
    "sheet",
    "popover",
    "select",
  ]) {
    test(`${mode} ${kind} closes without flashing and reverses interrupted motion`, async ({
      page,
    }) => {
      await page.goto(`/tests/ui/fixtures/overlays.html?kind=${kind}`);
      await page.evaluate(
        (mode) =>
          document.documentElement.classList.toggle("dark", mode === "dark"),
        mode,
      );
      const surface = page.locator(
        kind === "sheet"
          ? '[data-slot="field-action-sheet-content"]'
          : kind === "alert"
            ? '[data-slot="alert-dialog-content"]'
            : kind === "popover"
              ? '[data-slot="popover-content"]'
              : kind === "select"
                ? '[data-slot="select-content"]'
                : '[data-slot="dialog-content"]',
      );
      const toggle = page.getByTestId("toggle");
      await toggle.click();
      await expect(surface).toHaveCSS("opacity", "1");
      // Sample the real CSS transition at fixed positions. A busy runner may
      // only render one or two frames during the normal 120 ms exit.
      const checkExit = (reverse: boolean) =>
        surface.evaluate(async (element, reverse) => {
          const toggle = document.querySelector<HTMLButtonElement>(
            '[data-testid="toggle"]',
          );
          if (!toggle) throw new Error("Missing toggle");
          const opacity = () => Number(getComputedStyle(element).opacity);
          const exit = await new Promise<CSSTransition>((resolve, reject) => {
            const observer = new MutationObserver(() => {
              if (!element.hasAttribute("data-ending-style")) return;
              observer.disconnect();
              const transition = element
                .getAnimations()
                .find(
                  (animation): animation is CSSTransition =>
                    animation instanceof CSSTransition &&
                    animation.transitionProperty === "opacity",
                );
              if (!transition) {
                reject(new Error("Missing opacity transition on close"));
                return;
              }
              transition.pause();
              resolve(transition);
            });
            observer.observe(element, {
              attributes: true,
              attributeFilter: ["data-ending-style"],
            });
            toggle.click();
          });
          const duration = exit.effect?.getComputedTiming().activeDuration;
          if (typeof duration !== "number" || duration <= 0) {
            throw new Error("Missing exit duration");
          }
          const samples = [0, 0.25, 0.5, 0.75, 0.9].map((fraction) => {
            exit.currentTime = fraction * duration;
            return opacity();
          });
          if (!reverse) {
            exit.play();
            return { samples, reversal: null };
          }

          exit.currentTime = duration * 0.25;
          const before = opacity();
          const after = await new Promise<number>((resolve) => {
            const observer = new MutationObserver(() => {
              if (!element.hasAttribute("data-open")) return;
              observer.disconnect();
              resolve(opacity());
            });
            observer.observe(element, {
              attributes: true,
              attributeFilter: ["data-open"],
            });
            toggle.click();
          });
          return { samples, reversal: { before, after } };
        }, reverse);

      const { samples } = await checkExit(false);
      expect(samples[0]).toBeCloseTo(1, 2);
      expect(samples[1]).toBeLessThan(1);
      expect(samples.at(-1)).toBeLessThan(samples[1]);
      for (let index = 1; index < samples.length; index++)
        expect(samples[index]).toBeLessThanOrEqual(samples[index - 1] + 0.02);
      await expect(surface).toBeHidden();

      await toggle.click();
      await expect(surface).toHaveCSS("opacity", "1");
      const { reversal } = await checkExit(true);
      if (!reversal) throw new Error("Could not interrupt closing transition");
      expect(reversal.before).toBeGreaterThan(0);
      expect(reversal.before).toBeLessThan(1);
      expect(Math.abs(reversal.after - reversal.before)).toBeLessThan(0.25);
      await expect(surface).toHaveCSS("opacity", "1");
      await page.keyboard.press("Escape");
      await expect(surface).toBeHidden();
      await expect(toggle).toBeFocused();

      await page.emulateMedia({ reducedMotion: "reduce" });
      await toggle.click();
      await expect(surface).toHaveCSS("opacity", "1");
      expect(
        await surface.evaluate((element) => element.getAnimations().length),
      ).toBe(0);
      await page.keyboard.press("Escape");
      await expect(surface).toBeHidden();
    });
  }
}

test("discard confirmation opens as a bottom action sheet on phone and stays centered on wide", async ({
  page,
  isMobile,
}) => {
  await page.goto("/color-recipes");
  await page.getByRole("button", { name: "Add recipe", exact: true }).click();
  const form = page.locator('[data-work-page="color-recipe-form"]');
  await expect(
    form.getByRole("combobox", { name: "Denier", exact: true }),
  ).toBeVisible();
  await expect(
    form.getByRole("combobox", { name: "Color", exact: true }),
  ).toBeVisible();
  await form.getByLabel("Note", { exact: true }).fill("Navy 42");
  await form.getByRole("button", { name: "Cancel", exact: true }).click();

  const sheet = page.getByRole("alertdialog", {
    name: "Discard unsaved changes?",
  });
  await expect(sheet).toBeVisible();
  await expect
    .poll(() => sheet.evaluate((element) => element.getAnimations().length))
    .toBe(0);

  const layout = await sheet.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const cancel = Array.from(element.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Cancel",
    );
    const discard = Array.from(element.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Discard",
    );
    return {
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      top: box.top,
      bottom: box.bottom,
      left: box.left,
      right: box.right,
      radius: parseFloat(getComputedStyle(element).borderBottomLeftRadius),
      cancelRect: cancel?.getBoundingClientRect().toJSON() ?? null,
      discardRect: discard?.getBoundingClientRect().toJSON() ?? null,
    };
  });

  if (isMobile) {
    // Bottom floating island: 12px margin from left, right and bottom edges.
    expect(layout.left).toBeGreaterThanOrEqual(10);
    expect(layout.left).toBeLessThanOrEqual(16);
    expect(layout.viewportWidth - layout.right).toBeGreaterThanOrEqual(10);
    expect(layout.viewportWidth - layout.right).toBeLessThanOrEqual(16);
    expect(layout.viewportHeight - layout.bottom).toBeGreaterThanOrEqual(10);
    expect(layout.viewportHeight - layout.bottom).toBeLessThanOrEqual(16);
    expect(layout.radius).toBeGreaterThanOrEqual(24);
    expect(layout.cancelRect).not.toBeNull();
    expect(layout.discardRect).not.toBeNull();
    if (layout.viewportWidth <= 360) {
      // Narrow phone stacks confirming action above Cancel.
      expect(layout.discardRect!.bottom).toBeLessThanOrEqual(
        layout.cancelRect!.top + 1,
      );
    } else {
      // Standard phone splits Cancel and Discard into one equal-width row.
      expect(
        Math.abs(layout.cancelRect!.top - layout.discardRect!.top),
      ).toBeLessThanOrEqual(2);
      expect(
        Math.abs(layout.cancelRect!.width - layout.discardRect!.width),
      ).toBeLessThanOrEqual(2);
    }
  } else {
    // Wide layout keeps the confirmation centered vertically.
    const center = (layout.top + layout.bottom) / 2;
    expect(Math.abs(center - layout.viewportHeight / 2)).toBeLessThan(20);
  }

  await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(sheet).toHaveCount(0);
});

type LauncherFrame = {
  opacity: string;
  transform: string;
  transitions: Array<{ property: string; duration: number; easing: string }>;
};

/**
 * Watches for the launcher from before the shortcut fires. Its content is a
 * lazy chunk, so the entrance can only be read from outside the popup: the
 * observer runs in the microtask after the popup is inserted, which is the
 * frame the step starts on, and takes one more sample a step later.
 */
async function recordLauncherFrames(page: Page) {
  await page.evaluate(() => {
    const frames: LauncherFrame[] = [];
    (window as Window & { launcherFrames?: LauncherFrame[] }).launcherFrames =
      frames;
    const sample = () => {
      const popup = document.querySelector<HTMLElement>(
        '[data-slot="dialog-content"].page-launcher',
      );
      if (!popup) return;
      const style = getComputedStyle(popup);
      frames.push({
        opacity: style.opacity,
        transform: style.transform,
        transitions: popup.getAnimations().flatMap((animation) =>
          animation instanceof CSSTransition
            ? [
                {
                  property: animation.transitionProperty,
                  duration: Number(
                    animation.effect?.getComputedTiming().duration ?? 0,
                  ),
                  easing: String(animation.effect?.getTiming().easing ?? ""),
                },
              ]
            : [],
        ),
      });
    };
    const observer = new MutationObserver(() => {
      if (frames.length > 0) return;
      if (!document.querySelector('[data-slot="dialog-content"].page-launcher'))
        return;
      sample();
      setTimeout(sample, 100);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
}

async function launcherFrames(page: Page) {
  return page.evaluate(
    () =>
      (window as Window & { launcherFrames?: LauncherFrame[] })
        .launcherFrames ?? [],
  );
}

test("wide search launcher paints one balanced shared field edge", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The wide command palette only.");
  await page.goto("/orders");
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  const input = palette.getByRole("combobox", { name: "Search" });
  await expect(input).toBeFocused();

  // The single focused edge comes from the shared field rules, so the
  // launcher reads as one more field in the app instead of a bare input.
  const tokens = await palette.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.display = "none";
    probe.style.color = "var(--ring)";
    probe.style.borderColor = "var(--input)";
    probe.style.borderRadius = "var(--radius-control)";
    document.body.append(probe);
    const style = getComputedStyle(probe);
    const values = {
      ring: style.color,
      input: style.borderTopColor,
      radius: style.borderTopLeftRadius,
    };
    probe.remove();
    return values;
  });
  const focused = await input.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
      outlineOffset: style.outlineOffset,
      outlineColor: style.outlineColor,
      borderColor: style.borderTopColor,
      borderWidth: style.borderTopWidth,
      borderRadius: style.borderTopLeftRadius,
    };
  });
  expect(focused.outlineStyle).toBe("solid");
  expect(focused.outlineWidth).toBe("2px");
  // The plain 2px outline sits directly over the current resting border. This
  // keeps one balanced edge without a halo or blurred, translucent second tone.
  expect(focused.outlineOffset).toBe("-2px");
  expect(focused.outlineColor).toBe(tokens.ring);
  expect(focused.borderColor).toBe(tokens.ring);
  expect(focused.borderWidth).toBe("1px");
  expect(focused.borderRadius).toBe(tokens.radius);
  await expect(input).toHaveCSS("box-shadow", "none");

  // The header keeps its quiet divider, so the field is the only ring on screen.
  const header = palette.locator(".command-palette-header");
  await expect(header).toHaveCSS("box-shadow", "none");
  expect(
    await header.evaluate(
      (element) => getComputedStyle(element).borderBottomColor,
    ),
  ).not.toBe(tokens.ring);

  // At rest the same box keeps the quiet `--input` edge and no focus edge or
  // shadow of its own.
  await input.press("Tab");
  await expect(
    palette.getByRole("button", { name: "All", exact: true }),
  ).toBeFocused();
  await expect(input).toHaveCSS("outline-style", "none");
  await expect(input).toHaveCSS("box-shadow", "none");
  await expect(input).toHaveCSS("border-top-color", tokens.input);
});

test("the wide search launcher settles in on the dialog step, and lands at once under reduced motion", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The wide command palette only.");
  await page.goto("/orders");
  await recordLauncherFrames(page);
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  await expect(palette).toBeVisible();
  await expect
    .poll(async () => (await launcherFrames(page)).length)
    .toBeGreaterThan(1);
  const frames = await launcherFrames(page);
  const first = frames[0];
  const last = frames.at(-1);
  if (!first || !last) throw new Error("The launcher painted no frames.");
  // The first painted frame is the step's own start: 6px up from a 0.96 scale,
  // carried in by one 200ms opacity and transform transition.
  expect(Number(first.opacity)).toBeLessThan(1);
  const matrix = first.transform.match(
    /^matrix\(([\d.]+), 0, 0, ([\d.]+), 0, ([\d.]+)\)$/,
  );
  if (!matrix)
    throw new Error(`The launcher entered with "${first.transform}"`);
  expect(Number(matrix[1])).toBeGreaterThanOrEqual(0.96);
  expect(Number(matrix[1])).toBeLessThan(1);
  expect(Number(matrix[3])).toBeGreaterThan(0);
  expect(
    first.transitions
      .map(({ property, duration }) => `${property}:${duration}`)
      .sort(),
  ).toEqual(["opacity:200", "transform:200"]);
  for (const { easing } of first.transitions)
    expect(easing).toBe("cubic-bezier(0.32, 0.72, 0, 1)");
  expect(Number(last.opacity)).toBeGreaterThan(Number(first.opacity));
  await expect(palette).toHaveCSS("opacity", "1");

  // Reduced motion lands the same popup at once, in its final state.
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await recordLauncherFrames(page);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette).toBeVisible();
  await expect
    .poll(async () => (await launcherFrames(page)).length)
    .toBeGreaterThan(0);
  const reduced = await launcherFrames(page);
  expect(reduced[0]?.opacity).toBe("1");
  expect(reduced[0]?.transform).toBe("none");
  expect(reduced.flatMap((frame) => frame.transitions)).toEqual([]);
});

type FormDialogFrame = {
  opacity: string;
  transform: string;
  transitions: Array<{ property: string; duration: number; easing: string }>;
};

const FORM_DIALOG = '[data-slot="dialog-content"][data-presentation="form"]';

/**
 * Watches a wide form dialog from before its toggle fires. The popup mounts on
 * the click, so the entrance is only readable from outside it: the observer
 * samples the frame it is inserted on, which is the step's own start.
 */
async function recordFormDialogFrames(page: Page) {
  await page.evaluate((selector) => {
    const frames: FormDialogFrame[] = [];
    (
      window as Window & { formDialogFrames?: FormDialogFrame[] }
    ).formDialogFrames = frames;
    const sample = () => {
      const popup = document.querySelector<HTMLElement>(selector);
      if (!popup) return;
      const style = getComputedStyle(popup);
      frames.push({
        opacity: style.opacity,
        transform: style.transform,
        transitions: popup.getAnimations().flatMap((animation) =>
          animation instanceof CSSTransition
            ? [
                {
                  property: animation.transitionProperty,
                  duration: Number(
                    animation.effect?.getComputedTiming().duration ?? 0,
                  ),
                  easing: String(animation.effect?.getTiming().easing ?? ""),
                },
              ]
            : [],
        ),
      });
    };
    const observer = new MutationObserver(() => {
      if (frames.length > 0) return;
      if (!document.querySelector(selector)) return;
      sample();
      setTimeout(sample, 60);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }, FORM_DIALOG);
}

async function formDialogFrames(page: Page) {
  return page.evaluate(
    () =>
      (window as Window & { formDialogFrames?: FormDialogFrame[] })
        .formDialogFrames ?? [],
  );
}

test("a wide form dialog enters and leaves on the dialog step, not the overlay step", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The wide dialog step only.");
  await page.goto("/tests/ui/fixtures/overlays.html?kind=form");
  await recordFormDialogFrames(page);
  await page.getByTestId("toggle").click();
  const popup = page.locator(FORM_DIALOG);
  await expect(popup).toBeVisible();
  await expect
    .poll(async () => (await formDialogFrames(page)).length)
    .toBeGreaterThan(1);
  const frames = await formDialogFrames(page);
  const first = frames[0];
  if (!first) throw new Error("The form dialog painted no frames.");
  // A wide form dialog is a centered card, so it settles on the dialog step a
  // plain dialog uses: 6px up from a 0.96 scale over 200ms on the surface
  // curve, never the shorter overlay entrance every small popup takes. The
  // start frame states the transform; the transition itself is live on the
  // frame after it, once the popup leaves its starting style.
  const matrix = first.transform.match(
    /^matrix\(([\d.]+), 0, 0, ([\d.]+), 0, ([\d.]+)\)$/,
  );
  if (!matrix)
    throw new Error(`The form dialog entered with "${first.transform}"`);
  expect(Number(matrix[1])).toBeCloseTo(0.96, 2);
  expect(Number(matrix[3])).toBeCloseTo(6, 1);
  const entered = frames.find((frame) => frame.transitions.length > 0);
  if (!entered) throw new Error("The form dialog ran no entrance transition.");
  expect(
    entered.transitions
      .map(({ property, duration }) => `${property}:${duration}`)
      .sort(),
  ).toEqual(["opacity:200", "transform:200"]);
  for (const { easing } of entered.transitions)
    expect(easing).toBe("cubic-bezier(0.32, 0.72, 0, 1)");

  // The entrance is allowed to finish first: a close that interrupts it
  // reverses the running transition, and a reversed transition reports a
  // shorter duration than the token it started with.
  await expect(popup).toHaveCSS("opacity", "1");
  await expect
    .poll(() => popup.evaluate((element) => element.getAnimations().length))
    .toBe(0);

  // Leaving is the shorter dialog exit on the exit curve, so a closing wide
  // dialog never lingers under the scrim for the whole overlay entrance.
  const exit = await page.evaluate(
    (selector) =>
      new Promise<
        Array<{ property: string; duration: number; easing: string }>
      >((resolve, reject) => {
        const target = document.querySelector<HTMLElement>(selector);
        if (!target) {
          reject(new Error("Missing form dialog"));
          return;
        }
        const observer = new MutationObserver(() => {
          if (!target.hasAttribute("data-ending-style")) return;
          observer.disconnect();
          resolve(
            target.getAnimations().flatMap((animation) =>
              animation instanceof CSSTransition
                ? [
                    {
                      property: animation.transitionProperty,
                      duration: Number(
                        animation.effect?.getComputedTiming().duration ?? 0,
                      ),
                      easing: String(
                        animation.effect?.getTiming().easing ?? "",
                      ),
                    },
                  ]
                : [],
            ),
          );
        });
        observer.observe(target, {
          attributes: true,
          attributeFilter: ["data-ending-style"],
        });
        document
          .querySelector<HTMLButtonElement>('[data-testid="toggle"]')
          ?.click();
      }),
    FORM_DIALOG,
  );
  expect(
    exit.map(({ property, duration }) => `${property}:${duration}`).sort(),
  ).toEqual(["opacity:130", "transform:130"]);
  for (const { easing } of exit)
    expect(easing).toBe("cubic-bezier(0.32, 0, 0.67, 0)");
  await expect(popup).toBeHidden();
});
