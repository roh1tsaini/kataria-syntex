import { useLayoutEffect } from "react";

/**
 * Document-level facts that CSS reads as attributes on the root, because a
 * `:root:has()` rule would re-check the whole document on every DOM change.
 *
 * Claims are counted: the boot frame and the loaded shell hand a fact to each
 * other in one commit, and the attribute must not blink off between them.
 */
const claims = new Map<string, number>();

function useDocumentFlag(name: string, on: boolean) {
  useLayoutEffect(() => {
    if (!on) return;
    const claim = (change: 1 | -1) => {
      const count = (claims.get(name) ?? 0) + change;
      claims.set(name, count);
      document.documentElement.toggleAttribute(name, count > 0);
    };
    claim(1);
    return () => claim(-1);
  }, [name, on]);
}

/** The page has the tabbed top bar, which sets the wide bar tokens. */
export const useDocumentTabbed = (tabbed: boolean) =>
  useDocumentFlag("data-tabbed", tabbed);

/** An app shell, loaded or booting, owns the window's drag surfaces. */
export const useDocumentShellMounted = (active = true) =>
  useDocumentFlag("data-shell-mounted", active);

/** Writes a `"true"` flag attribute only when it changes. */
export function setBoolAttr(
  element: HTMLElement | null,
  name: string,
  on: boolean,
) {
  if (!element || element.hasAttribute(name) === on) return;
  if (on) element.setAttribute(name, "true");
  else element.removeAttribute(name);
}
