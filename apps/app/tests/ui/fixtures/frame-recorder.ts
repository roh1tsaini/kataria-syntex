import type { Page } from "@playwright/test";

/**
 * Records what a person sees, frame by frame, while a screen changes, and
 * names every way it can look unsteady. A screenshot or a "keeps still" check
 * only sees the first and the last frame; a flicker lives in between.
 */
export type Part = {
  words: string;
  x: number;
  y: number;
  /** Drawn inside a loading frame, not by the loaded page. */
  loading: boolean;
  /** Part of a record in a list. Two lists can hold the same record. */
  row: boolean;
};
export type Frame = {
  at: number;
  parts: Part[];
  skeletons: number;
  /** Lowest opacity any page or popup is painted with. */
  opacity: number;
};
export type Unsteady = {
  kind:
    | "blank"
    | "faded"
    | "blink"
    | "wrong content"
    | "moved"
    | "second loading frame";
  detail: string;
};

type Recorder = { start: () => void; stop: () => Frame[] };

export async function installFrameRecorder(page: Page) {
  await page.addInitScript(() => {
    const PARTS =
      "h1, h2, h3, h4, button, a[href], th, label, dt, dd, legend, [role='tab'], [role='columnheader'], [role='combobox'], input, .number-title, .section-chip, .register-result-count, .register-status-line";
    // Chrome that stands outside the page, and notices that come and go by design.
    const OUTSIDE =
      ".shell-sidebar, .shell-topbar, .toast-viewport, .toast-slot, .shell-page-exit, [data-leaving], .shell-header, .shell-nav-drawer";
    const seen = (node: Element) => {
      const box = node.getBoundingClientRect();
      return (
        box.width > 2 &&
        box.height > 2 &&
        box.bottom > 0 &&
        box.top < window.innerHeight * 0.9 &&
        box.right > 0 &&
        box.left < window.innerWidth &&
        node.checkVisibility({ visibilityProperty: true })
      );
    };
    const wordsOf = (node: Element) => {
      // What a person sees: a control with no words on it is its shape alone.
      if (node instanceof HTMLInputElement && node.type === "checkbox")
        return "tick box";
      const text =
        node instanceof HTMLInputElement
          ? node.placeholder || "field"
          : node.textContent?.trim() ||
            // A count or a value still on its way has no words yet.
            (node.matches("button, a") ? "icon" : "");
      // A weight or a count is a figure as a whole, its unit included, and a
      // heading kept for screen readers alone is not seen at all.
      if (/^[\d.,\s\u2007]*(kg|cones?|box(es)?)$/.test(text)) return "";
      if (node.children.length === 1 && node.children[0]?.matches(".sr-only"))
        return node.matches("button, a") ? "icon" : "";
      // Figures change when data lands; the words around them may not.
      const words = text
        // The number after a title is a value too.
        .replace(node.querySelector(".heading-number")?.textContent ?? "", "")
        .replace(/[\d.,…\u2007▼]+/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 60);
      return words || (node instanceof HTMLInputElement ? "field" : "");
    };
    const opacityOf = () => {
      let lowest = 1;
      for (const node of document.querySelectorAll(
        ".shell-page-frame, .work-page-host, .shell-tab-pane, .shell-page-stage",
      )) {
        if (!seen(node) || node.closest(".shell-page-exit")) continue;
        lowest = Math.min(lowest, Number(getComputedStyle(node).opacity));
      }
      return lowest;
    };
    let frames: Frame[] = [];
    let running = 0;
    let last = "";
    const sample = () => {
      const parts: Part[] = [];
      let skeletons = 0;
      for (const node of document.querySelectorAll(".ui-skeleton"))
        if (
          !node.closest(OUTSIDE) &&
          seen(node) &&
          Number(getComputedStyle(node).opacity) > 0.4
        )
          skeletons += 1;
      for (const node of document.querySelectorAll(PARTS)) {
        if (node.closest(OUTSIDE) || !seen(node)) continue;
        const words = wordsOf(node);
        if (!words) continue;
        const box = node.getBoundingClientRect();
        parts.push({
          words,
          x: Math.round(box.left),
          y: Math.round(box.top),
          loading:
            node.closest("[role='status'][aria-label^='Loading']") !== null,
          row: node.closest("[data-index]") !== null,
        });
      }
      const opacity = opacityOf();
      const key = JSON.stringify([parts, skeletons, opacity.toFixed(2)]);
      if (key === last) return;
      last = key;
      frames.push({ at: performance.now(), parts, skeletons, opacity });
    };
    const loop = () => {
      sample();
      running = requestAnimationFrame(loop);
    };
    const recorder: Recorder = {
      start() {
        cancelAnimationFrame(running);
        frames = [];
        last = "";
        loop();
      },
      stop() {
        sample();
        cancelAnimationFrame(running);
        frames.push({ ...frames[frames.length - 1]!, at: performance.now() });
        return frames;
      },
    };
    Object.defineProperty(window, "__frames", { value: recorder });
    // A page load records itself from its first frame.
    recorder.start();
  });
}

type RecorderWindow = Window & { __frames: Recorder };

export const startFrames = (page: Page) =>
  page.evaluate(() => (window as unknown as RecorderWindow).__frames.start());

/** Waits until the screen has held one frame and no skeleton, then reads. */
export async function settledFrames(page: Page): Promise<Frame[]> {
  await page.waitForFunction(
    () =>
      ![...document.querySelectorAll(".ui-skeleton")].some((node) =>
        node.checkVisibility({ visibilityProperty: true }),
      ),
    undefined,
    { timeout: 15_000 },
  );
  await page.waitForTimeout(450);
  return page.evaluate(() =>
    (window as unknown as RecorderWindow).__frames.stop(),
  );
}

/** A page change rises 4px, so only a longer way counts as a jump. */
const MOVE_PX = 6;
const count = (frame: Frame) => {
  const found = new Map<string, Part[]>();
  for (const part of frame.parts)
    found.set(part.words, [...(found.get(part.words) ?? []), part]);
  return found;
};

/**
 * `from: "nothing"` is a page load, where the first frames may be empty. With
 * `unknown`, this device has never held the list, so its length may still push
 * what stands under it, once. Nothing may ever move sideways.
 * `from: "screen"` is a change from one screen to another.
 */
export function unsteadyIn(
  frames: readonly Frame[],
  { from, unknown = false }: { from: "nothing" | "screen"; unknown?: boolean },
): Unsteady[] {
  const found: Unsteady[] = [];
  const add = (kind: Unsteady["kind"], detail: string) => {
    if (!found.some((item) => item.kind === kind && item.detail === detail))
      found.push({ kind, detail });
  };
  const first = frames[0];
  const last = frames[frames.length - 1];
  if (!first || !last) return found;
  const begun = first.at;
  const shown = (index: number) =>
    (frames[index + 1]?.at ?? last.at) - frames[index]!.at;
  const start = frames.findIndex((frame) => frame.parts.length > 0);
  const finals = count(last);
  const firsts = count(first);

  // Runs of loading frames, each named by the parts it draws.
  let shape = "";
  let shapes = 0;
  let loadingFrom = -1;
  frames.forEach((frame, index) => {
    const when = `${Math.round(frame.at - begun)}ms, for ${Math.round(shown(index))}ms`;
    if (frame.parts.length === 0 && (from === "screen" || index > start))
      add("blank", `nothing on the page at ${when}`);
    if (frame.opacity < 0.75)
      add("faded", `opacity ${frame.opacity.toFixed(2)}`);
    if (frame.skeletons > 0) {
      if (loadingFrom < 0) loadingFrom = index;
      const next = frame.parts
        .map((part) => part.words)
        .sort()
        .join("|");
      if (next !== shape) {
        shapes += 1;
        if (shapes > 1) {
          const before = new Set(shape.split("|"));
          const after = new Set(next.split("|"));
          const gone = [...before].filter((words) => !after.has(words));
          const came = [...after].filter((words) => !before.has(words));
          if (gone.length > 0 && came.length > 0)
            add(
              "second loading frame",
              `at ${when}: lost ${gone.slice(0, 4).join(", ")}; gained ${came.slice(0, 4).join(", ")}`,
            );
        }
        shape = next;
      }
    } else if (loadingFrom >= 0) {
      loadingFrom = -1;
    }
  });

  const between = frames.slice(Math.max(start, 0), -1);
  const reported = new Set<string>();
  between.forEach((frame) => {
    const here = count(frame);
    for (const [words, parts] of here) {
      const end = finals.get(words);
      const old = from === "screen" ? firsts.get(words) : undefined;
      // A device that never held the list cannot know that it is empty.
      const guess = unknown && parts.every((part) => part.loading);
      if (!end && !old && !guess && !reported.has(words)) {
        reported.add(words);
        add("wrong content", `${words} came and went`);
      }
      // The loading frame promises a place; the loaded page has to keep it.
      // Icons all go by one name, so which one moved cannot be told.
      if (
        end &&
        words !== "icon" &&
        frame.skeletons > 0 &&
        end.length === parts.length
      )
        parts.forEach((part, index) => {
          const now = end[index]!;
          if (
            (Math.abs(now.x - part.x) > MOVE_PX ||
              (!unknown && Math.abs(now.y - part.y) > MOVE_PX)) &&
            !reported.has(`${words}@`)
          ) {
            reported.add(`${words}@`);
            add("moved", `${words}: ${part.x},${part.y} to ${now.x},${now.y}`);
          }
        });
    }
  });
  // A part of both screens that vanished on the way.
  if (from === "screen")
    for (const words of finals.keys()) {
      if (!firsts.has(words)) continue;
      if (finals.get(words)?.every((part) => part.row)) continue;
      const gone = between.find((frame) => !count(frame).has(words));
      if (gone) add("blink", `${words} left and came back`);
    }
  return found;
}
