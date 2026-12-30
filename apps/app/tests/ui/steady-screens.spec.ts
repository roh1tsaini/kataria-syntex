import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/app";
import {
  installFrameRecorder,
  settledFrames,
  startFrames,
  unsteadyIn,
  type Unsteady,
} from "./fixtures/frame-recorder";

/**
 * No screen flickers. Every change a person makes in a normal day is recorded
 * frame by frame, with animations on and answers that take real time, and the
 * recording may hold no blank page, no blink, no content of another screen, no
 * jump and no loading frame that is not the screen it stands for.
 */
test.use({ contextOptions: { reducedMotion: "no-preference" } });

/** About what a phone on a good connection waits for one answer. */
const ANSWER_MS = 250;

const PAGES = [
  ["Home", "/"],
  ["Orders", "/orders"],
  ["Job work", "/job-work"],
  ["Challans", "/challans"],
  ["Tracker", "/tracker"],
  ["Masters", "/masters"],
  ["Color recipes", "/color-recipes"],
  ["Recycle bin", "/recycle-bin"],
  ["Logs", "/logs"],
  ["Users", "/users"],
] as const;

const DEEP = [
  ["Orders list", "/orders?view=orders"],
  ["Parties", "/masters?list=party"],
  ["Deniers", "/masters?list=quality"],
  ["Colors", "/masters?list=color"],
  ["Tare items", "/masters?list=tare_item"],
  ["Tracker by worker", "/tracker?tab=workers"],
  ["New order", "/orders?task=new"],
  ["New delivery challan", "/challans?task=new"],
  ["New job work challan", "/challans?task=new&type=job_work"],
  ["Challan types", "/challans?task=types"],
  ["Settings", "/settings"],
  ["Connected devices", "/settings?section=devices"],
] as const;

async function slowAnswers(page: Page) {
  await page.route("**/api/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, ANSWER_MS));
    await route.fallback();
  });
}

/** Opens a page from the sidebar, or from the phone menu. */
async function goTo(page: Page, name: string, isMobile: boolean) {
  if (isMobile)
    await page.getByRole("button", { name: "Open navigation" }).click();
  const link = page
    .getByRole("navigation")
    .getByRole("link", { name, exact: true })
    .last();
  await expect(link).toBeVisible();
  if (isMobile) await page.waitForTimeout(300);
  await startFrames(page);
  await link.click();
}

const steady = (name: string, found: Unsteady[]) =>
  expect
    .soft(
      found.map(({ kind, detail }) => `${kind}: ${detail}`),
      name,
    )
    .toEqual([]);

test.beforeEach(async ({ page }) => {
  await slowAnswers(page);
  await installFrameRecorder(page);
});

for (const [name, path] of [...PAGES, ...DEEP])
  test(`${name} loads as itself`, async ({ page }) => {
    await page.goto(path);
    steady(
      `${name}, first visit`,
      unsteadyIn(await settledFrames(page), { from: "nothing", unknown: true }),
    );
    await page.reload();
    steady(
      `${name}, reload`,
      unsteadyIn(await settledFrames(page), { from: "nothing" }),
    );
  });

test("moving between pages never flickers", async ({ page, isMobile }) => {
  await page.goto("/");
  await settledFrames(page);
  // Straight away, before anything could load ahead, and then again.
  for (const round of ["first", "second"])
    for (const [name] of [...PAGES.slice(1), PAGES[0]]) {
      await goTo(page, name, isMobile);
      steady(
        `to ${name}, ${round} time`,
        unsteadyIn(await settledFrames(page), { from: "screen" }),
      );
    }
});

const STEPS: {
  name: string;
  path: string;
  steps: [string, (page: Page, isMobile: boolean) => Promise<unknown>][];
}[] = [
  {
    name: "Orders",
    path: "/orders",
    steps: [
      [
        "open a new order",
        (page) =>
          page.getByRole("button", { name: "New order", exact: true }).click(),
      ],
      ["back to the list", (page) => page.goBack()],
    ],
  },
  {
    name: "Challans",
    path: "/challans",
    steps: [
      [
        "open a challan",
        (page) =>
          page.getByRole("button", { name: /^Details for DC1-1/ }).click(),
      ],
      [
        "edit it",
        (page) =>
          // Pressed where it stands: a scroll to it would be the test's own.
          page
            .getByRole("button", { name: "Edit challan", exact: true })
            .evaluate((button: HTMLElement) => button.click()),
      ],
      ["back to the challan", (page) => page.goBack()],
      ["back to the list", (page) => page.goBack()],
      [
        "open a job work challan",
        async (page) => {
          // Another chip is another list, so it loads before the frames count.
          await page
            .getByRole("group", { name: "Challan lists" })
            .getByRole("button", { name: /^Job Work Challan\b/ })
            .click();
          await settledFrames(page);
          await startFrames(page);
          await page
            .getByRole("button", { name: /^Details for JW1-1/ })
            .click();
        },
      ],
      ["back to the list again", (page) => page.goBack()],
      [
        "start a new challan",
        (page) =>
          page
            .getByRole("button", { name: "New challan", exact: true })
            .click(),
      ],
      ["back from the new challan", (page) => page.goBack()],
    ],
  },
  {
    name: "Job work",
    path: "/job-work",
    steps: [
      [
        "start a new challan",
        (page) =>
          page
            .getByRole("button", { name: "New challan", exact: true })
            .click(),
      ],
      ["back", (page) => page.goBack()],
    ],
  },
  {
    name: "Masters",
    path: "/masters",
    steps: [
      [
        "to Parties",
        (page) =>
          page.getByRole("link", { name: "Parties", exact: true }).click(),
      ],
      [
        "to Colors",
        (page) =>
          page.getByRole("link", { name: "Colors", exact: true }).click(),
      ],
      ["back to Parties", (page) => page.goBack()],
      [
        "add a party",
        (page) =>
          page.getByRole("button", { name: "Add party", exact: true }).click(),
      ],
      ["close it", (page) => page.keyboard.press("Escape")],
    ],
  },
];

for (const { name, path, steps } of STEPS)
  test(`${name}: opening and closing work never flickers`, async ({
    page,
    isMobile,
  }) => {
    await page.goto(path);
    await settledFrames(page);
    for (const [step, act] of steps) {
      await startFrames(page);
      await act(page, isMobile);
      steady(
        `${name}: ${step}`,
        unsteadyIn(await settledFrames(page), { from: "screen" }),
      );
    }
  });
