/** The shell's scroll container for the current presentation. */
export function nearestScrollContainer(
  node: Element | null,
): HTMLElement | null {
  return node?.closest<HTMLElement>(".shell-tab-pane, .shell-scroll") ?? null;
}
