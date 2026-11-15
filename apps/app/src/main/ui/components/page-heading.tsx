import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";

type PageHeading = { element: HTMLHeadingElement; title: string };
const HeadingContext = createContext<PageHeading | null>(null);
const RegisterHeadingContext = createContext<
  ((heading: PageHeading) => () => void) | null
>(null);

export function PageHeadingProvider({ children }: { children: ReactNode }) {
  // Work pages nest inside one shell page; the top of the stack owns the
  // floating phone title. Closing a nested page restores its parent's.
  const [stack, setStack] = useState<PageHeading[]>([]);
  const register = useCallback((next: PageHeading) => {
    setStack((current) => [...current.filter((h) => h !== next), next]);
    return () =>
      setStack((current) => current.filter((heading) => heading !== next));
  }, []);
  const heading = stack.at(-1) ?? null;

  return (
    <RegisterHeadingContext.Provider value={register}>
      <HeadingContext.Provider value={heading}>
        {children}
      </HeadingContext.Provider>
    </RegisterHeadingContext.Provider>
  );
}

export function usePageHeading(
  title: string,
  forwardedRef?: Ref<HTMLHeadingElement>,
) {
  const register = useContext(RegisterHeadingContext);
  return useCallback(
    (element: HTMLHeadingElement | null) => {
      if (!element) return;
      const cleanup =
        typeof forwardedRef === "function" ? forwardedRef(element) : undefined;
      if (forwardedRef && typeof forwardedRef !== "function") {
        forwardedRef.current = element;
      }
      const unregister = register?.({ element, title });
      return () => {
        unregister?.();
        if (cleanup) cleanup();
        else if (typeof forwardedRef === "function") forwardedRef(null);
        else if (forwardedRef) forwardedRef.current = null;
      };
    },
    [forwardedRef, register, title],
  );
}

export function ScrolledPageTitle({
  active,
  floating = false,
  parentTitle,
}: {
  active: boolean;
  floating?: boolean;
  parentTitle?: string;
}) {
  const heading = useContext(HeadingContext);
  const topicRef = useRef<HTMLParagraphElement>(null);
  const [state, setState] = useState<{
    heading: PageHeading;
    collapsed: boolean;
  } | null>(null);

  useEffect(() => {
    if (!active || !heading) return;
    const root = heading.element.closest(".shell-scroll");
    const bar = topicRef.current?.closest("header");
    if (!root || !bar) return;

    let observer: IntersectionObserver | undefined;
    const observeHeading = () => {
      observer?.disconnect();
      // The phone controls float inside the scroll area; the wide bar is outside it.
      const inset = floating ? bar.getBoundingClientRect().height : 0;
      observer = new IntersectionObserver(
        ([entry]) => {
          if (!entry) return;
          setState({
            heading,
            collapsed:
              !entry.isIntersecting &&
              entry.boundingClientRect.bottom <=
                (entry.rootBounds?.top ?? root.getBoundingClientRect().top),
          });
        },
        { root, rootMargin: `-${inset}px 0px 0px 0px` },
      );
      observer.observe(heading.element);
    };

    observeHeading();
    const resize = new ResizeObserver(observeHeading);
    resize.observe(bar);
    return () => {
      observer?.disconnect();
      resize.disconnect();
    };
  }, [active, floating, heading]);

  const visible = active && state?.heading === heading && state?.collapsed;
  return (
    <p
      ref={topicRef}
      className="shell-page-topic"
      data-visible={visible ? "true" : "false"}
      aria-hidden="true"
      title={heading?.title}
    >
      {!floating && parentTitle && parentTitle !== heading?.title && (
        <>
          <span className="shell-page-topic-parent">{parentTitle}</span>
          <span className="shell-page-topic-separator">/</span>
        </>
      )}
      <span className="shell-page-topic-label">{heading?.title}</span>
    </p>
  );
}
