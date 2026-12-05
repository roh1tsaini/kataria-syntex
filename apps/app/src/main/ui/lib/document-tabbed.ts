import { useLayoutEffect } from "react";

/**
 * Claims of a mounted surface that renders the tabbed content top bar.
 *
 * The wide layout's bar tokens (`--app-bar-h`, `--wc-btn-h`) belong to the
 * document while such a surface is on screen. The shell and the boot skeleton
 * hand that job to each other mid-boot, so the attribute is counted instead of
 * written by each: the last claim going away clears it, and a handoff never
 * drops the attribute between two commits.
 */
let tabbedClaims = 0;

/**
 * Marks the document as rendering a tabbed top bar.
 *
 * `:root:has(.shell-topbar-tabbed)` used to answer the same question, but a
 * `:has()` on the document root re-evaluates against the whole tree on every
 * DOM change. The attribute is that one fact written where the bar mounts, so
 * the first painted frame already carries it.
 */
export function useDocumentTabbed(tabbed: boolean) {
  useLayoutEffect(() => {
    if (!tabbed) return;
    tabbedClaims += 1;
    document.documentElement.setAttribute("data-tabbed", "");
    return () => {
      tabbedClaims -= 1;
      if (tabbedClaims === 0)
        document.documentElement.removeAttribute("data-tabbed");
    };
  }, [tabbed]);
}

/**
 * Claims of a mounted surface that renders the app shell root.
 *
 * Counted for the same reason as the tab bar: the boot skeleton and the shell
 * swap in one commit, so the attribute stays on the document through the
 * handoff and the rules keyed to it never blink off for a frame.
 */
let shellClaims = 0;

/**
 * Marks the document as hosting a mounted app shell.
 *
 * `:root:has(.app-shell-root)` asked the same question, but every `:has()` on
 * the document root invalidates against the whole tree, so each shell DOM
 * mutation re-ran the style engine over the entire document.
 */
export function useDocumentShellMounted(active = true) {
  useLayoutEffect(() => {
    if (!active) return;
    shellClaims += 1;
    document.documentElement.toggleAttribute("data-shell-mounted", true);
    return () => {
      shellClaims -= 1;
      document.documentElement.toggleAttribute(
        "data-shell-mounted",
        shellClaims > 0,
      );
    };
  }, [active]);
}
