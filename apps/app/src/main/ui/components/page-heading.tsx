import {
  BoxedNumber,
  HeadingText,
  SLASH,
  type NumberParts,
  type TitleNumber,
} from "@/ui/components/heading-text";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { getMotionTiming, useLiveReducedMotion } from "@/ui/lib/motion";

/** The number the phone header boxes, and the change it offers. */
type HeadingNumber = {
  part: TitleNumber["part"];
  parts: NumberParts;
  label?: string;
  disabled: boolean;
  open?: () => void;
};
type PageHeading = {
  element: HTMLHeadingElement;
  title: string;
  path: string;
  number?: HeadingNumber;
};
/** The context value carries only the title and the levels above it; the element stays internal to
 *  the provider's stack tracking. */
type HeadingTitle = { title: string; path: string; number?: HeadingNumber };
/** Element registration and title updates stay separate: a title change must
 *  never unregister and re-push an already-mounted heading to the top. */
type HeadingRegistry = {
  register: (element: HTMLHeadingElement) => () => void;
  update: (
    element: HTMLHeadingElement,
    title: string,
    path: string,
    number?: HeadingNumber,
  ) => void;
};
const HeadingContext = createContext<HeadingTitle | null>(null);
const RegisterHeadingContext = createContext<HeadingRegistry | null>(null);

export function PageHeadingProvider({ children }: { children: ReactNode }) {
  // Work pages nest inside one shell page; the top of the stack owns the
  // phone header title. Closing a nested page restores its parent's.
  const [stack, setStack] = useState<PageHeading[]>([]);
  const register = useCallback((element: HTMLHeadingElement) => {
    setStack((current) => [
      ...current.filter((heading) => heading.element !== element),
      { element, title: "", path: "" },
    ]);
    return () =>
      setStack((current) =>
        current.filter((heading) => heading.element !== element),
      );
  }, []);
  const update = useCallback(
    (
      element: HTMLHeadingElement,
      title: string,
      path: string,
      number?: HeadingNumber,
    ) => {
      setStack((current) => {
        const index = current.findIndex(
          (heading) => heading.element === element,
        );
        if (
          index < 0 ||
          (current[index].title === title &&
            current[index].path === path &&
            current[index].number === number)
        )
          return current;
        const next = current.slice();
        next[index] = { element, title, path, number };
        return next;
      });
    },
    [],
  );
  const registry = useMemo(() => ({ register, update }), [register, update]);
  const top = stack.at(-1);
  const heading = useMemo<HeadingTitle | null>(
    () =>
      top ? { title: top.title, path: top.path, number: top.number } : null,
    [top],
  );

  return (
    <RegisterHeadingContext.Provider value={registry}>
      <HeadingContext.Provider value={heading}>
        {children}
      </HeadingContext.Provider>
    </RegisterHeadingContext.Provider>
  );
}

/** True when the header action cell contains at least one control visible in
 *  the header itself (excluding the portaled phone FAB marker and, on phone,
 *  fixed boot-skeleton FABs). */
function hasVisibleHeaderAction(
  action: Element | null,
  phone: boolean,
): boolean {
  if (!action) return false;
  const visibleSelector = phone
    ? ":not(.page-primary-action-anchor):not(.page-primary-action):not([hidden])"
    : ":not(.page-primary-action-anchor):not([hidden])";
  for (const child of action.children) {
    if (
      child.hasAttribute("hidden") ||
      child.classList.contains("page-primary-action-anchor") ||
      (phone && child.classList.contains("page-primary-action"))
    ) {
      continue;
    }
    if (
      child.children.length === 0 ||
      child.querySelector(visibleSelector) !== null
    ) {
      return true;
    }
  }
  return false;
}

export function usePageHeading(
  title: string,
  forwardedRef?: Ref<HTMLHeadingElement>,
  path = "",
  titleNumber?: TitleNumber,
) {
  const registry = useContext(RegisterHeadingContext);
  const phone = !useWideLayout();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const part = titleNumber?.part;
  const { head, digits, tail } = titleNumber?.parts ?? {};
  const { label, disabled = false, open } = titleNumber?.edit ?? {};
  const number = useMemo<HeadingNumber | undefined>(
    () =>
      part && digits !== undefined
        ? {
            part,
            parts: { head: head ?? "", digits, tail: tail ?? "" },
            label,
            disabled,
            open,
          }
        : undefined,
    [part, head, digits, tail, label, disabled, open],
  );
  const headingText = useRef({ title, path, number });
  // The header answers its own layout from attributes, never from a `:has()`
  // on the frame, which would re-check the header on every DOM change.
  // `PageHeader` renders the action cell and the description beside this
  // heading, so the heading states what its header holds on every commit.
  useLayoutEffect(() => {
    const header = headingRef.current?.closest<HTMLElement>(".page-header");
    if (!header) return;
    const action = header.querySelector(".page-header-action");
    const update = () => {
      setHeaderFlag(
        header,
        "data-has-action",
        hasVisibleHeaderAction(action, phone),
      );
      setHeaderFlag(
        header,
        "data-has-description",
        header.querySelector(".page-description") !== null,
      );
    };
    update();
    if (!action) return;
    const observer = new MutationObserver(update);
    observer.observe(action, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden", "class"],
    });
    return () => observer.disconnect();
  });
  // The ref callback answers mounting only: `title` is read through a ref and
  // pushed into the existing stack entry by the layout effect below, so a
  // background header renaming itself never steals the header from an open child.
  useLayoutEffect(() => {
    headingText.current = { title, path, number };
    const element = headingRef.current;
    if (element) registry?.update(element, title, path, number);
  }, [title, path, number, registry]);
  return useCallback(
    (element: HTMLHeadingElement | null) => {
      if (!element) return;
      headingRef.current = element;
      const cleanup =
        typeof forwardedRef === "function" ? forwardedRef(element) : undefined;
      if (forwardedRef && typeof forwardedRef !== "function") {
        forwardedRef.current = element;
      }
      const unregister = registry?.register(element);
      registry?.update(
        element,
        headingText.current.title,
        headingText.current.path,
        headingText.current.number,
      );
      return () => {
        headingRef.current = null;
        unregister?.();
        if (cleanup) cleanup();
        else if (typeof forwardedRef === "function") forwardedRef(null);
        else if (forwardedRef) forwardedRef.current = null;
      };
    },
    [forwardedRef, registry],
  );
}

/** Writes one header flag only when it changed, so a repeated commit never
 *  rewrites an attribute the browser already holds. */
function setHeaderFlag(header: HTMLElement, name: string, on: boolean) {
  if (on) {
    if (header.getAttribute(name) !== "true") header.setAttribute(name, "true");
    return;
  }
  if (header.hasAttribute(name)) header.removeAttribute(name);
}

/**
 * The phone header's centered title, under a small line with the levels above
 * it when the page was opened from another. It stays visible whenever the active page
 * registers a title, or when `pinnedTitle` (such as Calculator) takes over. On a
 * title change both labels share one short crossfade, with complementary opacity
 * so the words blend instead of flashing or leaving a blank gap.
 */
export function ScrolledPageTitle({
  active,
  pinnedTitle = null,
}: {
  active: boolean;
  /** A title this page pins on the header while it holds the screen. */
  pinnedTitle?: string | null;
}) {
  const heading = useContext(HeadingContext);
  const reduced = useLiveReducedMotion();

  const pinned = pinnedTitle !== null;
  const title = pinned ? (pinnedTitle ?? "") : (heading?.title ?? "");
  const path = pinned ? "" : (heading?.path ?? "");
  const visible = active && title.length > 0;
  const number = pinned || !visible ? undefined : heading?.number;
  const open = number?.open;

  const [display, setDisplay] = useState<HeadingTitle>({ title, path });
  const [crossfade, setCrossfade] = useState<{
    leaving: HeadingTitle;
    gen: number;
  } | null>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const leavingRef = useRef<HTMLSpanElement>(null);
  const previousRef = useRef({ active, title, path });
  const crossfadeGenRef = useRef(0);
  // A long title truncates on one line in the header; the full words ride
  // the app's own tooltip on hover instead of the browser's native bubble.
  // The label is decorative here: the heading itself names the page.
  const topicTooltip = useTooltip(
    [display.path, display.title].filter(Boolean).join(SLASH) || null,
  );

  useLayoutEffect(() => {
    const previous = previousRef.current;
    previousRef.current = { active, title, path };
    if (
      reduced ||
      !active ||
      !previous.active ||
      !previous.title ||
      !title ||
      (previous.title === title && previous.path === path)
    ) {
      setCrossfade(null);
      setDisplay({ title, path });
      return;
    }
    crossfadeGenRef.current += 1;
    setDisplay({ title, path });
    setCrossfade({
      leaving: { title: previous.title, path: previous.path },
      gen: crossfadeGenRef.current,
    });
  }, [active, title, path, reduced]);

  // One crossfade at a time: a rapid page or Calculator toggle cancels the
  // previous pair and its timer so the header settles on one label. Both labels
  // use the same duration and easing, so their opacity blends to one.
  useLayoutEffect(() => {
    if (!crossfade) return;
    const incoming = labelRef.current;
    const leaving = leavingRef.current;
    const open = getMotionTiming("enter");
    const animations: Animation[] = [];
    if (leaving && open.duration > 0 && typeof leaving.animate === "function") {
      animations.push(
        leaving.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: open.duration,
          easing: open.easing,
          fill: "forwards",
        }),
      );
    }
    if (
      incoming &&
      open.duration > 0 &&
      typeof incoming.animate === "function"
    ) {
      animations.push(
        incoming.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: open.duration,
          easing: open.easing,
          fill: "backwards",
        }),
      );
    }
    const timer = window.setTimeout(
      () =>
        setCrossfade((current) =>
          current?.gen === crossfade.gen ? null : current,
        ),
      open.duration + 16,
    );
    return () => {
      window.clearTimeout(timer);
      for (const animation of animations) animation.cancel();
    };
  }, [crossfade]);

  return (
    <p
      className="shell-page-topic"
      data-visible={visible ? "true" : "false"}
      data-pinned={pinned ? "true" : undefined}
      data-edit={open ? "true" : undefined}
      aria-hidden={open ? undefined : "true"}
      {...topicTooltip}
    >
      {crossfade && (
        <span
          key={crossfade.gen}
          ref={leavingRef}
          className="shell-page-topic-label shell-page-topic-label-leaving"
          aria-hidden="true"
        >
          <TopicWords {...crossfade.leaving} number={number} />
        </span>
      )}
      <span
        ref={labelRef}
        className="shell-page-topic-label"
        aria-hidden="true"
      >
        <TopicWords {...display} number={number} />
      </span>
      {/* The whole title is the target, so the number is easy to hit. */}
      {open && (
        <button
          type="button"
          className="shell-page-topic-edit"
          aria-label={number?.label}
          disabled={number?.disabled}
          onClick={(event) => {
            // A tap may not focus a button, and the popup returns focus here.
            event.currentTarget.focus({ preventScroll: true });
            open();
          }}
        />
      )}
    </p>
  );
}

function TopicWords({ title, path, number }: HeadingTitle) {
  const [head = "", which = ""] = title.split(SLASH);
  const boxed = number && <BoxedNumber parts={number.parts} />;
  return (
    <>
      {path && <span className="shell-page-topic-path">{path}</span>}
      {/* A new name is a new line of text, not the old one sliding over. */}
      <span key={title} className="shell-page-topic-title">
        {number ? (
          // The other words give way first, so the number is never cut.
          <span className="shell-page-topic-number" data-part={number.part}>
            <span>{number.part === "head" ? boxed : head}</span>
            <span className="heading-which">
              {SLASH}
              {number.part === "head" ? which : boxed}
            </span>
          </span>
        ) : (
          <HeadingText text={title} />
        )}
      </span>
    </>
  );
}
