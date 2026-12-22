import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";
import {
  isAnchorVisible,
  routeHasFilterControl,
  routeSearchFilter,
} from "./phone-bottom-search";
import { patchSearchState, startingSearch } from "./choice-page";

const here = import.meta.dirname;
if (!here) throw new Error("This test needs import.meta.dirname.");

const readSource = (file: string) => readFileSync(join(here, file), "utf8");

/* ------------------------------------------------------------------ */
/* Anchor occlusion                                                     */
/* ------------------------------------------------------------------ */

type FakeLayer = { hidden?: boolean; inert?: boolean; pageExit?: boolean };

/**
 * The one DOM shape `isAnchorVisible` walks: an anchor inside the given layers,
 * with `.shell-main` ending the climb. Each node owns a single stand-in element
 * because the detector compares ancestors by identity.
 */
class FakeNode {
  hidden: boolean;
  inert: boolean;
  readonly classes: Set<string>;
  parent: FakeNode | null = null;
  stop: FakeNode | null = null;
  readonly dom: HTMLElement;

  constructor(layer: FakeLayer = {}) {
    this.hidden = layer.hidden ?? false;
    this.inert = layer.inert ?? false;
    this.classes = new Set(layer.pageExit ? ["shell-page-exit"] : []);
    const node = this;
    this.dom = {
      get hidden() {
        return node.hidden;
      },
      hasAttribute: (name: string) => name === "inert" && node.inert,
      classList: { contains: (name: string) => node.classes.has(name) },
      get parentElement() {
        return node.parent ? node.parent.dom : null;
      },
      closest: (selector: string) =>
        selector === ".shell-main" && node.stop ? node.stop.dom : null,
    } as unknown as HTMLElement;
  }
}

/** An anchor below the given layers, outermost first, inside `.shell-main`. */
function anchorScene(layers: FakeLayer[]): HTMLElement {
  const main = new FakeNode();
  let parent = main;
  for (const layer of layers) {
    const node = new FakeNode(layer);
    node.parent = parent;
    parent = node;
  }
  const anchor = new FakeNode();
  anchor.parent = parent;
  anchor.stop = main;
  return anchor.dom;
}

test("an anchor on the page in front is visible", () => {
  expect(isAnchorVisible(anchorScene([]))).toBe(true);
  expect(isAnchorVisible(anchorScene([{}, {}]))).toBe(true);
});

test("a hidden, inert or exiting ancestor takes the anchor away", () => {
  // A background `work-page-host`, an inactive work layer and a transition
  // ghost clone each mark their own subtree, at any depth.
  expect(isAnchorVisible(anchorScene([{ hidden: true }]))).toBe(false);
  expect(isAnchorVisible(anchorScene([{}, { inert: true }]))).toBe(false);
  expect(isAnchorVisible(anchorScene([{ pageExit: true }]))).toBe(false);
  expect(
    isAnchorVisible(anchorScene([{ hidden: false }, { inert: false }])),
  ).toBe(true);
});

/* ------------------------------------------------------------------ */
/* Where the Search page starts                                         */
/* ------------------------------------------------------------------ */

test("a workspace route opens the Search page on its own category", () => {
  expect(routeSearchFilter("/orders")).toBe("orders");
  expect(routeSearchFilter("/orders/KS-1")).toBe("orders");
  expect(routeSearchFilter("/packing")).toBe("packing");
  expect(routeSearchFilter("/packing/KS-2")).toBe("packing");
  expect(routeSearchFilter("/challans")).toBe("challans");
  expect(routeSearchFilter("/challans/9")).toBe("challans");
  expect(routeSearchFilter("/masters")).toBe("masters");
  expect(routeSearchFilter("/masters/parties")).toBe("masters");
  expect(routeSearchFilter("/settings")).toBe("settings");
  expect(routeSearchFilter("/settings/account")).toBe("settings");
});

test("every other route starts on All", () => {
  // Home and the bin hold no records of one category, so narrowing the
  // page there would only hide matches. `/devices` forwards to Settings,
  // whose own route seeds the settings chip.
  for (const pathname of ["/", "/recycle-bin", "/whatsapp", ""])
    expect(routeSearchFilter(pathname)).toBe("all");
  // A trailing slash still names the same page.
  expect(routeSearchFilter("/orders/")).toBe("orders");
  expect(routeSearchFilter("/")).toBe("all");
  // A lookalike segment is not the area itself.
  expect(routeSearchFilter("/orders-archive")).toBe("all");
  expect(routeSearchFilter("/mastersheet")).toBe("all");
  // Color recipes keeps no filter chip of its own, so its route starts on All.
  expect(routeSearchFilter("/color-recipes")).toBe("all");
  expect(routeSearchFilter("/color-recipes/shades")).toBe("all");
});

test("only screens with a register Filter control show the Search Filter circle", () => {
  for (const pathname of [
    "/orders",
    "/orders/KS-1",
    "/packing",
    "/job-work",
    "/challans",
    "/analysis",
    "/recycle-bin",
  ])
    expect(routeHasFilterControl(pathname)).toBe(true);
  // Color recipes and Masters only sort, so their Search row keeps the pill
  // and Close circle with no dead Filter button. Home, Settings and the
  // lookalike segments have no register filter either.
  for (const pathname of [
    "/color-recipes",
    "/color-recipes/shades",
    "/masters",
    "/masters/parties",
    "/settings",
    "/settings/account",
    "/",
    "",
    "/orders-archive",
    "/mastersheet",
  ])
    expect(routeHasFilterControl(pathname)).toBe(false);
});

/* ------------------------------------------------------------------ */
/* Search state across one session                                      */
/* ------------------------------------------------------------------ */

/** The scope's own store before any session has written to it. */
const NO_SESSION = { id: "", ...startingSearch(false) };

test("a fresh route-seeded session keeps its category as the person types", () => {
  // Opening Search from Orders seeds Orders. The first keystroke must not
  // fall back to All, or the page would silently widen under the words.
  const seed = startingSearch(true, "orders");
  expect(seed.filter).toBe("orders");
  expect(seed.highlighted).toBe(-1);
  const typed = patchSearchState(
    NO_SESSION,
    "choice-1",
    { query: "KS-1048" },
    seed,
  );
  expect(typed).toEqual({
    id: "choice-1",
    query: "KS-1048",
    filter: "orders",
    highlighted: -1,
  });
  // The next keystroke of the same session starts from what is stored.
  const more = patchSearchState(typed, "choice-1", { query: "KS-1048A" });
  expect(more.filter).toBe("orders");
  expect(more.query).toBe("KS-1048A");
});

test("one session keeps its words, chip and highlight across a resize", () => {
  // A window that crosses the breakpoint remounts the shell but not the scope,
  // so the stored session survives and a phone-side starting point never
  // overwrites the chip the wide palette was using.
  const wide = {
    id: "choice-2",
    ...startingSearch(false, "settings"),
    query: "Text size",
    highlighted: 3,
  };
  expect(patchSearchState(wide, "choice-2", { highlighted: 0 })).toEqual({
    ...wide,
    highlighted: 0,
  });
  // A different session is the only thing that starts from its own seed.
  expect(
    patchSearchState(wide, "choice-3", { query: "a" }, startingSearch(true)),
  ).toEqual({ id: "choice-3", query: "a", filter: "all", highlighted: -1 });
});

test("a wide starting point highlights the first row, a phone one does not", () => {
  expect(startingSearch(false, "orders")).toEqual({
    query: "",
    filter: "orders",
    highlighted: 0,
  });
  // The default seed is All with the first row ready for Enter.
  expect(patchSearchState(NO_SESSION, "choice-4", {})).toEqual({
    id: "choice-4",
    query: "",
    filter: "all",
    highlighted: 0,
  });
});

/* ------------------------------------------------------------------ */
/* Markup contracts the shell and its neighbours rely on                 */
/* ------------------------------------------------------------------ */

test("the bottom search keeps the hooks and labels neighbours rely on", () => {
  const source = readSource("phone-bottom-search.tsx");
  // The shell host and the circle are addressed by class from app-shell,
  // keyboard-inset and the phone search CSS.
  expect(source).toContain('className="mobile-search-host"');
  expect(source).toContain(
    'className="mobile-shell-circle mobile-search-circle"',
  );
  // One control, one name: the circle always opens the Search page.
  expect(source).toContain('aria-label="Search"');
  expect(source).toContain(
    "openSearch(circleRef.current, routeSearchFilter(location.pathname))",
  );
  // The page underneath is inert while the Search page owns the screen.
  expect(source).toContain("inert={occluded}");
  expect(source).toContain("data-occluded={occluded");
  // The dead page-filter bar leaves nothing behind.
  expect(source).not.toContain("phone-page-search-bar");
  expect(source).not.toContain("PhonePageSearchAnchor");
});

test("no page keeps an inline register field on phone any more", () => {
  for (const file of [
    "register-controls.tsx",
    "register-chrome.tsx",
    "process-overview.tsx",
    "page-skeletons.tsx",
  ]) {
    expect(readSource(file)).not.toContain("PhonePageSearchAnchor");
  }
});
