/** What scrolls `node`: a Home column, or the shell's page. */
export function nearestScrollContainer(
  node: Element | null,
): HTMLElement | null {
  return (
    node?.closest<HTMLElement>(
      ".home-lane-scroll, .shell-tab-pane, .shell-scroll",
    ) ?? null
  );
}
