"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const WIDE_QUERY = "(min-width: 768px)";

/**
 * The phone layout is a switch between two panels, so the paper's off-screen
 * state has to be real markup and not only a breakpoint class: an inert paper
 * must leave the tab order and the accessibility tree on phones, and stay
 * visible on wide.
 */
export function useWideLayout(): boolean {
  const [wide, setWide] = useState(
    () =>
      typeof window !== "undefined" && window.matchMedia(WIDE_QUERY).matches,
  );
  useEffect(() => {
    const query = window.matchMedia(WIDE_QUERY);
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}

export type CopyState = "idle" | "copied" | "failed";

/** Copies the page address; "Copied" shows for 2 seconds, a failure note for 4. */
export function useCopyLink() {
  const [state, setState] = useState<CopyState>("idle");

  useEffect(() => {
    if (state === "idle") return;
    const timer = window.setTimeout(
      () => setState("idle"),
      state === "copied" ? 2000 : 4000,
    );
    return () => window.clearTimeout(timer);
  }, [state]);

  const copyLink = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setState("copied");
    } catch {
      setState("failed");
    }
  }, []);

  return { state, copyLink };
}

/**
 * True once `target` has scrolled up under the sticky site header, so the
 * document toolbar can bring its compact Copy link and Print buttons along.
 */
export function useScrolledPast<T extends Element>() {
  const target = useRef<T>(null);
  const [past, setPast] = useState(false);
  useEffect(() => {
    const element = target.current;
    if (!element) return;
    const header =
      Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue(
          "--header-h",
        ),
      ) || 60;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        setPast(!entry.isIntersecting && entry.boundingClientRect.top < header);
      },
      { rootMargin: `-${header}px 0px 0px 0px` },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { target, past };
}
