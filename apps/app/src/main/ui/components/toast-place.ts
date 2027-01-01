/**
 * Where the notices stand on a PC: the top middle of the page, in the empty
 * part of its first row. `toast.css` turns the numbers into a transform.
 */

/** A popup's heading row stands in front of any page's first row. */
const POPUP_ROWS =
  '.master-dialog-header, .settings-dialog-header, [data-slot="dialog-header"]';
/** A main page's first row moves the notices aside only as far as it must. */
const CHIPS = ".section-chips";
/** Search, filters and the main button, under the chips or in their place. */
const TOOLS = ".register-tools";
const MAIN_ROWS = `.home-greeting, ${CHIPS}, ${TOOLS}`;
const PAGE_ROWS = `.work-page-heading, .home-greeting, ${CHIPS}`;
/** Free room kept between a card and the words or buttons beside it. */
const ROOM = 12;
/** What a card needs at the normal text size for its tile and a few words on a
 *  line. Narrower than this it goes without its tile (`data-tight`). */
const LEAST = 192;
/** How far down a card may reach where no heading row reaches further. */
const REACH = 96;

type Gap = { left: number; right: number };

function visible(selector: string) {
  return [...document.querySelectorAll<HTMLElement>(selector)].filter(
    (element) =>
      element.closest("[hidden], [inert], .shell-page-exit") === null &&
      element.getClientRects().length > 0,
  );
}

/** The widest empty stretch of the row, and the stretch from Back to the first
 *  button, which holds only the title. With `under`, the stretch has to be empty
 *  in the row below it too. */
function readRow(row: HTMLElement, top: number, under?: HTMLElement) {
  const reached = (box: DOMRect) =>
    box.width > 1 && box.bottom > top && box.top < top + REACH;
  // A number that can be changed is part of the title.
  const controls = "button, a, input";
  const buttons = [
    ...row.querySelectorAll(controls),
    ...(under?.querySelectorAll(controls) ?? []),
  ]
    .filter((control) => control.closest("h1, h2") === null)
    .map((control) => control.getBoundingClientRect())
    .filter(reached);
  const words: DOMRect[] = [];
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (walker.nextNode()) {
    range.selectNodeContents(walker.currentNode);
    const box = range.getBoundingClientRect();
    if (reached(box)) words.push(box);
  }

  const { left, right, bottom } = row.getBoundingClientRect();
  let gap: Gap = { left, right: left };
  let from = left;
  const taken = [...buttons, ...words].sort((a, b) => a.left - b.left);
  for (const box of [...taken, { left: right, right }]) {
    if (box.left - from > gap.right - gap.left)
      gap = { left: from, right: box.left };
    from = Math.max(from, box.right);
  }

  const start = Math.min(...words.map((box) => box.left));
  const before = buttons.filter((box) => box.left < start);
  const after = buttons.filter((box) => box.left >= start);
  const title: Gap = {
    left: Math.max(left, ...before.map((box) => box.right)),
    right: Math.min(right, ...after.map((box) => box.left)),
  };
  return { gap, title, bottom, empty: taken.length === 0 };
}

const roomIn = (gap: Gap) => gap.right - gap.left - 2 * ROOM;

/** The page's own width moves for a fifth of a second; the place waits for it. */
const SETTLE_DELAY = 100;

/**
 * Places the notices now, and again only when the page changes: another
 * heading row, a popup, a resize, the sidebar or the calculator. `update` is
 * for a new notice: it moves the stack only when that notice does not fit.
 */
export function keepToastPlace(region: HTMLElement) {
  let last = "";
  let limit = Infinity;

  const write = (middle: number, width: number) => {
    const x = Math.round(middle - width / 2);
    region.style.setProperty("--toast-x", `${x}px`);
    region.style.setProperty("--toast-room", `${Math.floor(width)}px`);
  };
  const fits = () => {
    const card = region.querySelector<HTMLElement>(
      ".toast-slot:not([data-closing]) .toast-card",
    );
    return !card || region.offsetTop + card.offsetHeight <= limit;
  };

  const update = () => {
    const style = getComputedStyle(region);
    const scale = Number.parseFloat(style.getPropertyValue("--text-scale"));
    const least = LEAST * (scale || 1);
    const widest = Number.parseFloat(style.getPropertyValue("--toast-w"));
    const top = Number.parseFloat(style.top);
    const page = visible(".shell-scroll")[0]?.getBoundingClientRect();
    const middle = page ? page.left + page.width / 2 : innerWidth / 2;
    const popup = visible(POPUP_ROWS).at(-1);
    // The tools hold the chips too, so they are a page's first row without them.
    const under = visible(TOOLS)[0];
    const row = popup ?? visible(PAGE_ROWS)[0] ?? under;
    const read = row && readRow(row, top);

    const now = JSON.stringify([middle, least, read, under !== undefined]);
    if (now === last && fits()) return;
    last = now;
    limit = Infinity;
    region.toggleAttribute("data-tight", false);
    if (!row || !read || read.empty) return write(middle, widest);

    const main = row.matches(MAIN_ROWS);
    const tools = main && row !== under ? under : undefined;
    const { gap, title } = read;
    const width = Math.min(widest, roomIn(gap));
    if (width >= least) {
      const start = gap.left + ROOM + width / 2;
      const end = gap.right - ROOM - width / 2;
      const nearest = Math.min(Math.max(middle, start), end);
      const between = (gap.left + gap.right) / 2;
      write(nearest === middle || main ? nearest : between, width);
      // A card that reaches the tools under the chips looks for a place that is
      // free in both rows, and keeps this one when there is none.
      if (tools) {
        const bar = tools.querySelector(".register-toolbar") ?? tools;
        limit = bar.getBoundingClientRect().top;
        if (fits()) return;
        const both = readRow(row, top, tools).gap;
        const room = Math.min(widest, roomIn(both));
        if (room >= least) {
          const from = both.left + ROOM + room / 2;
          const to = both.right - ROOM - room / 2;
          write(Math.min(Math.max(middle, from), to), room);
        }
        limit = Infinity;
        return;
      }
      // A full width card is as low as it gets anywhere, and chips are pressed,
      // so neither is traded for a place over the words.
      if (width === widest || row.matches(CHIPS)) return;
      limit = Math.max(read.bottom, top + REACH);
      if (fits()) return;
      limit = Infinity;
    }
    // Over the last chips, so the first one and the tools stay free.
    if (row.matches(CHIPS)) {
      const { right } = row.getBoundingClientRect();
      const chip = row.firstElementChild?.getBoundingClientRect().right ?? 0;
      const room = Math.min(widest, right - chip - ROOM);
      if (room >= least) return write(right - room / 2, room);
    }
    if (main) return write(middle, widest);
    // Over the title, which is only read, and never over a button or a field.
    const over = Math.min(widest, roomIn(title));
    region.toggleAttribute("data-tight", over < least);
    write(title.right - ROOM - over / 2, over);
  };

  update();
  // The first place is a cut. Later ones move, once this one has been applied.
  region.getBoundingClientRect();
  region.dataset.placed = "";

  let timer: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    clearTimeout(timer);
    timer = setTimeout(update, SETTLE_DELAY);
  };
  const resize = new ResizeObserver(settle);
  resize.observe(visible(".shell-scroll")[0] ?? document.documentElement);
  window.addEventListener("resize", settle);
  // A new heading row or popup is cleared before it is painted. The calculator
  // changing sides moves the page without changing its width.
  const change = new MutationObserver(update);
  change.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-work-heading", "data-calculator-right"],
  });
  change.observe(document.body, { childList: true });
  const stop = () => {
    clearTimeout(timer);
    resize.disconnect();
    window.removeEventListener("resize", settle);
    change.disconnect();
  };
  return { update, stop };
}
