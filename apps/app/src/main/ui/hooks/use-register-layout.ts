import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Marks the register a table renders in, so `screens.css` can answer the
 * frame's presentation with an attribute. A `:has()` walk would re-check the
 * register's whole ancestor chain on every virtual window change.
 *
 * One owner writes, owns and clears the attribute.
 */
export function useRegisterLayout(ref: RefObject<HTMLElement | null>) {
  const marked = useRef<Element | null>(null);
  const clear = useCallback(() => {
    const register = marked.current;
    marked.current = null;
    if (register?.getAttribute("data-layout") === "table") {
      register.removeAttribute("data-layout");
    }
  }, []);
  useLayoutEffect(() => {
    const register = ref.current?.closest(".ui-register") ?? null;
    if (!register) return;
    marked.current = register;
    register.setAttribute("data-layout", "table");
    return clear;
  }, [clear, ref]);
}
