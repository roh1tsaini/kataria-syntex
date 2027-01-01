import { useLayoutEffect, type RefObject } from "react";
import { pageHasRegister } from "@/ui/components/page-skeletons";
import { setBoolAttr } from "@/ui/lib/document-tabbed";
import {
  getKeyboardInsetState,
  isKeyboardGliding,
  subscribeKeyboardInsetState,
} from "@/ui/lib/keyboard-inset";
import { createLayoutFrame } from "@/ui/lib/layout-frame";

/** The first match in the page that is not hidden, covered or leaving. */
function visibleInPage(container: HTMLElement, selector: string) {
  for (const element of container.querySelectorAll<HTMLElement>(selector))
    if (element.closest("[hidden], [inert], .shell-page-exit") === null)
      return element;
  return null;
}

/** How close to the bottom edge a docked action bar has to sit. */
const WORK_ACTIONS_PINNED_SLACK = 8;

/** Tells the page and the notices how tall the heading row of a whole-page task
 *  is, or that there is none. */
function publishWorkHeading(heading: HTMLElement | null) {
  const page = document.documentElement;
  setBoolAttr(page, "data-work-heading", heading !== null);
  if (heading)
    page.style.setProperty(
      "--work-heading-h",
      `${heading.getBoundingClientRect().height}px`,
    );
  else page.style.removeProperty("--work-heading-h");
}

/**
 * Mirrors the visible page's sticky chrome onto the document: on a phone,
 * whether an action bar is on screen and docked at the bottom edge, and on wide
 * the height of the heading row, which every scroller reads for its clearance.
 * It lives outside the page tree, so page navigation never re-renders `Shell`
 * and no ancestor `:has()` sweep is needed.
 */
export function WorkActionsSync({
  phone,
  rootRef,
  scrollRef,
  href,
  companySwitches,
}: {
  phone: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  href: string;
  companySwitches: number;
}) {
  // Before paint, so a new page never shows one frame of the old bottom bar.
  useLayoutEffect(() => {
    let attachFrame = 0;
    let disconnect: (() => void) | null = null;
    const attach = () => {
      const root = rootRef.current;
      const container = scrollRef.current;
      // An outer Suspense boundary can leave the refs unset on the first pass.
      if (!root || !container) {
        attachFrame = requestAnimationFrame(attach);
        return;
      }
      const stage = container.querySelector(".shell-page-stage") ?? container;
      disconnect = phone
        ? trackPhoneActions(root, container, stage, href)
        : trackWideHeading(container, stage);
    };
    attach();
    return () => {
      cancelAnimationFrame(attachFrame);
      disconnect?.();
    };
  }, [phone, rootRef, scrollRef, href, companySwitches]);
  return null;
}

function trackPhoneActions(
  root: HTMLElement,
  container: HTMLElement,
  stage: Element,
  href: string,
) {
  let bar: HTMLElement | null = null;
  const pinnedFrame = createLayoutFrame(() => {
    // Mid-glide the bar's rect is a passing place; the store reports again once
    // it has landed.
    if (isKeyboardGliding()) return;
    setBoolAttr(
      root,
      "data-work-actions-pinned",
      bar !== null &&
        bar.getBoundingClientRect().bottom >=
          getKeyboardInsetState().visibleBottom - WORK_ACTIONS_PINNED_SLACK,
    );
  });
  const sync = () => {
    bar = visibleInPage(container, ".work-page-actions");
    setBoolAttr(root, "data-work-actions", bar !== null);
    pinnedFrame.schedule();
  };
  setBoolAttr(root, "data-register", pageHasRegister(href));
  sync();
  // A bar that arrives with its record resizes the stage before paint.
  const resize = new ResizeObserver(sync);
  resize.observe(stage);
  container.addEventListener("scroll", pinnedFrame.schedule, {
    passive: true,
  });
  const unsubscribeKeyboard = subscribeKeyboardInsetState(pinnedFrame.schedule);
  return () => {
    resize.disconnect();
    container.removeEventListener("scroll", pinnedFrame.schedule);
    unsubscribeKeyboard();
    pinnedFrame.cancel();
    delete root.dataset.register;
    delete root.dataset.workActions;
    delete root.dataset.workActionsPinned;
  };
}

function trackWideHeading(container: HTMLElement, stage: Element) {
  let heading: HTMLElement | null = null;
  const find = () =>
    visibleInPage(
      container,
      '.work-page-heading[data-work-page-actions="true"]',
    );
  const resize = new ResizeObserver(() => sync());
  const sync = () => {
    const next = find();
    if (next !== heading) {
      if (heading) resize.unobserve(heading);
      heading = next;
      if (heading) resize.observe(heading);
    }
    publishWorkHeading(heading);
  };
  sync();
  resize.observe(stage);
  // A tab's stage has a fixed height, so a heading that mounts inside it, or
  // replaces its loading copy, is found by the insertion instead of a resize.
  const mounts = new MutationObserver(() => {
    if (find() !== heading) sync();
  });
  mounts.observe(stage, { childList: true, subtree: true });
  return () => {
    resize.disconnect();
    mounts.disconnect();
    publishWorkHeading(null);
  };
}

/**
 * States on the shell root which floating controls the phone page has. They
 * portal into two slots that follow the page column, so no rule can select a
 * control and its page together: the page's end room and the primary action's
 * widest state read these attributes instead.
 */
export function PhoneActionSync({
  phone,
  rootRef,
  primaryHost,
  filterHost,
}: {
  phone: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
  primaryHost: HTMLElement | null;
  filterHost: HTMLElement | null;
}) {
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!phone || !root || !primaryHost || !filterHost) return;
    const publish = () => {
      setBoolAttr(root, "data-page-action", primaryHost.childElementCount > 0);
      setBoolAttr(root, "data-filter-action", filterHost.childElementCount > 0);
      setBoolAttr(
        root,
        "data-more-action",
        primaryHost.querySelector(".more-menu-fab") !== null,
      );
    };
    publish();
    const observer = new MutationObserver(publish);
    observer.observe(primaryHost, { childList: true });
    observer.observe(filterHost, { childList: true });
    return () => {
      observer.disconnect();
      delete root.dataset.pageAction;
      delete root.dataset.filterAction;
      delete root.dataset.moreAction;
    };
  }, [phone, rootRef, primaryHost, filterHost]);
  return null;
}
