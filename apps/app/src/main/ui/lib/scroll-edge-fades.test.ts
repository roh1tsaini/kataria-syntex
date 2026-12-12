import { afterEach, beforeAll, describe, expect, test } from "bun:test";

/**
 * The shared fade pass is driven by the two observers and one layout frame, so
 * these checks stand those three in with fakes and drive the pass by hand:
 * mount, content change, resize and cleanup. The module reads no document
 * scope, which the fakes enforce by leaving `document` and `document.body`
 * absent (any sweep would throw).
 */

const restoreGlobals: (() => void)[] = [];

function setGlobal(name: string, value: unknown) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true });
  restoreGlobals.push(() => {
    if (original) Object.defineProperty(globalThis, name, original);
    else Reflect.deleteProperty(globalThis, name);
  });
}

/** The smallest element the pass reads: boxes, classes, style, attributes. */
class FakeElement {
  readonly style = {
    values: new Map<string, string>(),
    setProperty: (name: string, value: string) => {
      this.style.values.set(name, value);
    },
    removeProperty: (name: string) => {
      this.style.values.delete(name);
    },
  };

  readonly attributes = new Map<string, string>();
  readonly classes = new Set<string>();
  children: FakeElement[] = [];
  isConnected = true;
  clientWidth = 240;
  clientHeight = 120;
  offsetWidth = 240;
  offsetHeight = 120;
  scrollWidth = 240;
  scrollHeight = 1200;

  constructor(...classes: string[]) {
    for (const name of classes) this.classes.add(name);
  }

  get classList() {
    return { contains: (name: string) => this.classes.has(name) };
  }

  get firstElementChild() {
    return this.children[0] ?? null;
  }

  get lastElementChild() {
    return this.children[this.children.length - 1] ?? null;
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
}

type Observation = { target: FakeElement; options?: MutationObserverInit };

class FakeResizeObserver {
  static current: FakeResizeObserver | null = null;
  readonly targets = new Set<FakeElement>();

  constructor(readonly callback: (entries: { target: unknown }[]) => void) {
    FakeResizeObserver.current = this;
  }

  observe(target: FakeElement) {
    this.targets.add(target);
  }

  unobserve(target: FakeElement) {
    this.targets.delete(target);
  }

  disconnect() {
    this.targets.clear();
  }

  fire(targets: readonly FakeElement[]) {
    this.callback(targets.map((target) => ({ target })));
  }
}

class FakeMutationObserver {
  static current: FakeMutationObserver | null = null;
  readonly observations: Observation[] = [];

  constructor(readonly callback: (records: { target: unknown }[]) => void) {
    FakeMutationObserver.current = this;
  }

  observe(target: FakeElement, options?: MutationObserverInit) {
    this.observations.push({ target, options });
  }

  disconnect() {
    this.observations.length = 0;
  }

  fire(targets: readonly FakeElement[]) {
    this.callback(targets.map((target) => ({ target })));
  }
}

let frames: FrameRequestCallback[] = [];

function flush() {
  const pending = frames;
  frames = [];
  for (const callback of pending) callback(0);
}

beforeAll(async () => {
  setGlobal("HTMLElement", FakeElement);
  setGlobal("ResizeObserver", FakeResizeObserver);
  setGlobal("MutationObserver", FakeMutationObserver);
  setGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  setGlobal("cancelAnimationFrame", (id: number) => {
    frames = frames.filter((_, index) => index + 1 !== id);
  });
  // The module's observers are created once for the whole app, so every test
  // below shares this one loaded copy.
  await import("./scroll-edge-fades");
});

afterEach(() => {
  frames = [];
});

async function attach(element: FakeElement) {
  const { attachScrollEdgeFade } = await import("./scroll-edge-fades");
  return attachScrollEdgeFade(element as unknown as HTMLElement);
}

function resize() {
  const observer = FakeResizeObserver.current;
  if (!observer) throw new Error("the shared resize observer is missing");
  return observer;
}

function mutations() {
  const observer = FakeMutationObserver.current;
  if (!observer) throw new Error("the shared child-list observer is missing");
  return observer;
}

describe("attachScrollEdgeFade", () => {
  test("states an overflowing container and its scrollbar strip", async () => {
    const element = new FakeElement("scroll-edge-fade-y");
    element.offsetWidth = 256;
    element.children = [new FakeElement(), new FakeElement()];
    const release = await attach(element);
    flush();

    expect(element.getAttribute("data-scroll-fade")).toBeNull();
    expect(element.style.values.get("--scroll-fade-scrollbar-inline")).toBe(
      "16px",
    );
    // One container box and its two outer edges: never a box per row.
    expect(resize().targets.size).toBe(3);
    expect(mutations().observations).toEqual([
      { target: element, options: { childList: true } },
    ]);
    release();
  });

  test("marks a fitted container and clears the mark when content grows", async () => {
    const element = new FakeElement("scroll-edge-fade-y");
    element.scrollHeight = 120;
    const release = await attach(element);
    flush();
    expect(element.getAttribute("data-scroll-fade")).toBe("none");
    expect(element.style.values.size).toBe(0);

    // A row mounts and the content now overflows: the child-list pass states
    // it before the next paint, so the fade returns.
    element.scrollHeight = 1200;
    mutations().fire([element]);
    flush();
    expect(element.getAttribute("data-scroll-fade")).toBeNull();
    release();
  });

  test("follows a container that shrinks until it fits", async () => {
    const element = new FakeElement("scroll-edge-fade-y");
    const release = await attach(element);
    flush();
    expect(element.getAttribute("data-scroll-fade")).toBeNull();

    element.offsetHeight = 1200;
    element.clientHeight = 1200;
    resize().fire([element]);
    flush();
    expect(element.getAttribute("data-scroll-fade")).toBe("none");
    release();
  });

  test("answers an axis class the component adds later", async () => {
    const element = new FakeElement();
    const release = await attach(element);
    flush();
    expect(element.getAttribute("data-scroll-fade")).toBeNull();

    element.classes.add("scroll-edge-fade-x");
    element.scrollWidth = 240;
    element.clientWidth = 240;
    mutations().fire([element]);
    flush();
    expect(element.getAttribute("data-scroll-fade")).toBe("none");
    release();
  });

  test("releases the observers, the marker and the strip on cleanup", async () => {
    const element = new FakeElement("scroll-edge-fade-y");
    element.scrollHeight = 120;
    const release = await attach(element);
    flush();
    expect(element.getAttribute("data-scroll-fade")).toBe("none");

    release();
    expect(resize().targets.size).toBe(0);
    expect(mutations().observations).toEqual([]);
    expect(element.getAttribute("data-scroll-fade")).toBeNull();

    // A released element is not re-stated by a late observer delivery.
    element.scrollHeight = 1200;
    resize().fire([element]);
    flush();
    expect(element.getAttribute("data-scroll-fade")).toBeNull();
  });

  test("mounts again after a release", async () => {
    const first = new FakeElement("scroll-edge-fade-y");
    const release = await attach(first);
    flush();
    release();

    const second = new FakeElement("scroll-edge-fade-y");
    second.scrollHeight = 120;
    const releaseAgain = await attach(second);
    flush();
    expect(second.getAttribute("data-scroll-fade")).toBe("none");
    expect(resize().targets.has(second as unknown as FakeElement)).toBe(true);
    releaseAgain();
    expect(resize().targets.size).toBe(0);
  });

  test("drops a container the page removed before its cleanup ran", async () => {
    const element = new FakeElement("scroll-edge-fade-y");
    const release = await attach(element);
    flush();

    element.isConnected = false;
    resize().fire([element]);
    flush();
    expect(resize().targets.size).toBe(0);
    // The returned release stays safe to call twice.
    release();
    expect(mutations().observations).toEqual([]);
  });
});
