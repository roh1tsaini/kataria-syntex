import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Marks the register a layout renders in, so `screens.css` and
 * `register-board.css` can answer the frame's presentation with an attribute.
 * A `:has()` walk would re-check the register's whole ancestor chain on every
 * virtual window change.
 *
 * Every layout that renders inside a register calls this, its loading skeleton
 * included, so the frame resets the same way before and after data arrives. One
 * owner writes, owns and clears the attribute, so a table-to-board swap cannot
 * strip the other layout's mark.
 */
export function useRegisterLayout(
  ref: RefObject<HTMLElement | null>,
  layout: "board" | "table",
) {
  const marked = useRef<Element | null>(null);
  const clear = useCallback(() => {
    const register = marked.current;
    marked.current = null;
    if (register?.getAttribute("data-layout") === layout) {
      register.removeAttribute("data-layout");
    }
  }, [layout]);
  useLayoutEffect(() => {
    const register = ref.current?.closest(".ui-register") ?? null;
    if (!register) return;
    marked.current = register;
    register.setAttribute("data-layout", layout);
    return clear;
  }, [clear, layout, ref]);
}
