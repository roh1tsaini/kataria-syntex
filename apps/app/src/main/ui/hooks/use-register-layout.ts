import { useLayoutEffect, type RefObject } from "react";

/**
 * Marks the register a heading row belongs to, and the cap that draws the
 * card's top edge over it, so `screens.css` can answer both with an attribute.
 * A `:has()` walk would re-check the register's whole ancestor chain on every
 * virtual window change.
 *
 * One owner writes, owns and clears the attribute.
 */
export function useRegisterLayout(
  ref: RefObject<HTMLElement | null>,
  layout: "table" | "logs" = "table",
) {
  useLayoutEffect(() => {
    const register = ref.current?.closest(".ui-register");
    if (!register) return;
    const before = register.previousElementSibling;
    const marked = before?.classList.contains("register-cap")
      ? [register, before]
      : [register];
    for (const element of marked) element.setAttribute("data-layout", layout);
    return () => {
      for (const element of marked) element.removeAttribute("data-layout");
    };
  }, [ref, layout]);
}
