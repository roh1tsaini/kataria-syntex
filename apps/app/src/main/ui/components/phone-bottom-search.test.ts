import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";
import {
  barCssPhase,
  barIsMounted,
  createPhonePageSearchStore,
  isAnchorVisible,
  isSearchActive,
  reducePhoneSearch,
  visiblePageSearch,
  type PhonePageSearchConfig,
  type PhoneSearchPhase,
} from "./phone-bottom-search";

const here = import.meta.dirname;
if (!here) throw new Error("This test needs import.meta.dirname.");

const readSource = (file: string) => readFileSync(join(here, file), "utf8");

function config(
  overrides: Partial<PhonePageSearchConfig> = {},
): PhonePageSearchConfig {
  return {
    value: "",
    onChange: () => {},
    label: "Search packing",
    placeholder: "Lot, party or box",
    ...overrides,
  };
}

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

test("a hidden, inert or exiting ancestor takes the claim away", () => {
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
/* Claim selection                                                      */
/* ------------------------------------------------------------------ */

test("the newest page on screen wins the circle", () => {
  const claims = [
    { id: "register", visible: false },
    { id: "quality-stock", visible: true },
    { id: "psa", visible: false },
  ];
  expect(visiblePageSearch(claims)?.id).toBe("quality-stock");
  expect(visiblePageSearch([])).toBeNull();
  // Nothing on screen means the circle falls back to whole-app search.
  expect(visiblePageSearch([{ visible: false }])).toBeNull();
});

test("registration, updates and release drive one shell snapshot", () => {
  const store = createPhonePageSearchStore();
  const seen: string[] = [];
  store.subscribe(() => seen.push(store.getSnapshot()?.label ?? "none"));
  expect(store.getSnapshot()).toBeNull();

  const register = Symbol("raw-material");
  store.claim(register, config({ value: "lot" }), false);
  // A register mounted behind a work page never shows its circle.
  expect(store.getSnapshot()).toBeNull();
  expect(seen).toEqual([]);

  store.update(register, config({ value: "lot" }), true);
  expect(store.getSnapshot()).toMatchObject({
    value: "lot",
    label: "Search packing",
    placeholder: "Lot, party or box",
    disabled: false,
  });
  expect(seen).toEqual(["Search packing"]);

  // Typing republishes the claim once and never clears it.
  store.update(register, config({ value: "lot 44" }), true);
  expect(store.getSnapshot()?.value).toBe("lot 44");
  expect(seen).toHaveLength(2);

  // The same values again notify nobody, so the bar cannot re-render for
  // renders that changed nothing.
  store.update(register, config({ value: "lot 44" }), true);
  expect(seen).toHaveLength(2);

  store.release(register);
  expect(store.getSnapshot()).toBeNull();
  expect(seen.at(-1)).toBe("none");
});

test("a page change hands the claim over, and release restores the page behind", () => {
  const store = createPhonePageSearchStore();
  const register = Symbol("raw-material");
  const qualityStock = Symbol("quality-stock");
  store.claim(register, config({ label: "Search raw material entries" }), true);
  store.claim(qualityStock, config({ label: "Search quality stock" }), false);
  expect(store.getSnapshot()?.label).toBe("Search raw material entries");

  // Opening the work page hides the register and reveals the new page.
  store.update(
    register,
    config({ label: "Search raw material entries" }),
    false,
  );
  store.update(qualityStock, config({ label: "Search quality stock" }), true);
  expect(store.getSnapshot()?.label).toBe("Search quality stock");

  // Back returns to the register with its own retained text.
  store.release(qualityStock);
  store.update(
    register,
    config({ label: "Search raw material entries", value: "lot 7" }),
    true,
  );
  expect(store.getSnapshot()).toMatchObject({
    label: "Search raw material entries",
    value: "lot 7",
  });
});

test("the bar's own edits reach the winning register only", () => {
  const edits: string[] = [];
  const store = createPhonePageSearchStore();
  store.claim(
    Symbol("hidden"),
    config({ onChange: (value) => edits.push(`hidden:${value}`) }),
    false,
  );
  store.claim(
    Symbol("visible"),
    config({ onChange: (value) => edits.push(`visible:${value}`) }),
    true,
  );
  store.change("box 12");
  expect(edits).toEqual(["visible:box 12"]);
  expect(store.getSnapshot()?.value).toBe("");
});

/* ------------------------------------------------------------------ */
/* Active query and the bar's own phases                                */
/* ------------------------------------------------------------------ */

test("an active page filter is what the circle shows", () => {
  expect(isSearchActive("")).toBe(false);
  expect(isSearchActive("   ")).toBe(false);
  expect(isSearchActive("lot")).toBe(true);
  expect(isSearchActive("  lot 44 ")).toBe(true);
});

function assertPhase(
  phase: PhoneSearchPhase,
  event: Parameters<typeof reducePhoneSearch>[1],
  expected: PhoneSearchPhase,
  clear = false,
) {
  expect(reducePhoneSearch(phase, event)).toEqual({
    phase: expected,
    clear,
  });
}

test("the tap opens the circle-sized frame before the pill expands", () => {
  assertPhase("closed", { type: "tap" }, "opening");
  assertPhase("opening", { type: "opened" }, "open");
  assertPhase("open", { type: "tap" }, "open");
  assertPhase("closing", { type: "opened" }, "closing");
  expect(barIsMounted("closed")).toBe(false);
  expect(barIsMounted("opening")).toBe(true);
  expect(barCssPhase("opening")).toBe("closed");
  expect(barCssPhase("open")).toBe("open");
  expect(barCssPhase("closing")).toBe("closed");
});

test("Enter keeps a filter that found something and folds an empty field", () => {
  assertPhase("open", { type: "submit", value: "lot 44" }, "open");
  assertPhase("open", { type: "submit", value: "   " }, "closing");
  assertPhase("open", { type: "submit", value: "" }, "closing");
  // A settled bar ignores a stray Enter, so it never reopens or re-closes.
  assertPhase("closed", { type: "submit", value: "" }, "closed");
});

test("the detached X and Escape clear the search before folding away", () => {
  assertPhase("open", { type: "cancel" }, "closing", true);
  assertPhase("opening", { type: "cancel" }, "closing", true);
  assertPhase("closing", { type: "cancel" }, "closing", true);
  assertPhase("closed", { type: "cancel" }, "closed", true);
});

test("a hidden register folds the bar away and keeps the register's text", () => {
  assertPhase("open", { type: "dismiss" }, "closing", false);
  assertPhase("opening", { type: "dismiss" }, "closing", false);
  assertPhase("closing", { type: "dismiss" }, "closing", false);
  assertPhase("closed", { type: "dismiss" }, "closed", false);
  // The collapse ends only after the collapse itself, never before it.
  assertPhase("closing", { type: "collapsed" }, "closed");
  assertPhase("open", { type: "collapsed" }, "open");
});

/* ------------------------------------------------------------------ */
/* Markup contracts the phone search shares with its neighbours          */
/* ------------------------------------------------------------------ */

test("the bottom search keeps the hooks and labels neighbours rely on", () => {
  const source = readSource("phone-bottom-search.tsx");
  // The shell host, the circle and the page bar are addressed by class from
  // app-shell, keyboard-inset and the phone search CSS.
  expect(source).toContain('className="mobile-search-host"');
  expect(source).toContain(
    'className="mobile-shell-circle mobile-search-circle"',
  );
  expect(source).toContain('className="phone-page-search-bar"');
  expect(source).toContain('className="phone-search-exit mobile-shell-circle"');
  // Accessible names: the register's own label with a claim, plain Search
  // without one, and one clear cancel for the detached circle.
  expect(source).toContain('aria-label={claim?.label ?? "Search"}');
  expect(source).toContain('aria-label="Cancel search"');
  expect(source).toContain("data-active={isSearchActive(");
  expect(source).toContain('enterKeyHint="search"');
  // The shell host reports its own expansion so the primary action can step
  // back instead of colliding with the bar.
  expect(source).toContain("data-search-open={mounted");
  // The bar paints the claim it opened on, never whichever claim wins while
  // the pill is folding away, so an exit never flashes the next page's words.
  expect(source).toContain("const shown = owned ? claim : heldRef.current;");
  expect(source).toContain("value={shown.value}");
});

test("the phone register chrome claims the circle from the first frame", () => {
  const chrome = readSource("register-chrome.tsx");
  const controls = readSource("register-controls.tsx");
  for (const source of [chrome, controls]) {
    expect(source).toContain("<PhonePageSearchAnchor");
  }
  // A loading register holds the circle in its disabled state, so the loaded
  // toolbar never moves it.
  const pending = chrome.slice(
    chrome.indexOf("export function PendingRegisterToolbar"),
  );
  expect(pending).toContain("disabled");
});
