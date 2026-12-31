import { useContext, useLayoutEffect } from "react";
import { useLocation } from "react-router-dom";
import { MASTER_LISTS } from "@kataria-syntex/shared/master-kinds";
import { SECTIONS } from "@/ui/components/nav-config";
import { SLASH, titleHead } from "@/ui/components/heading-text";
import { WorkLayerContext } from "@/ui/lib/work-layer-context";
import { WorkTabIdContext } from "@/ui/lib/tab-work-state";
import { setWorkTabLabel } from "@/ui/lib/work-tab-label";

const PAGES = SECTIONS.flatMap((section) => section.items);

/**
 * The levels above an opened record, form or settings window, outermost first:
 * `Masters / Companies` over a company. `within` names a level the address
 * cannot, such as `Challan settings` over one challan type.
 */
export function headingPath(
  address: { pathname: string; search: string },
  title: string | undefined,
  within?: string,
): string {
  const page = PAGES.find((item) => item.to === address.pathname);
  const levels = page ? [page.label] : [];
  if (page?.to === "/masters") {
    const kind = new URLSearchParams(address.search).get("list");
    const list =
      MASTER_LISTS.find((entry) => entry.kind === kind) ?? MASTER_LISTS[0];
    levels.push(list.label);
  }
  if (within) levels.push(within);
  // A title that only repeats its own page adds no level.
  if (levels.at(-1) === title) levels.pop();
  return levels.join(SLASH);
}

/**
 * The path above an open layer's title. The layer on top also names its work
 * tab, so a tab reads `Shah Textiles` or `ORD-2` rather than `Party` or `Order`.
 */
export function useLayerHeading(
  title: string | undefined,
  within?: string,
): string {
  const { pathname, search, hash } = useLocation();
  const { top } = useContext(WorkLayerContext);
  const tabId = useContext(WorkTabIdContext);
  const label = title ? titleHead(title) : "";
  useLayoutEffect(() => {
    if (!tabId || !top || !label || label === "…") return;
    setWorkTabLabel(tabId, `${pathname}${search}${hash}`, label);
  }, [tabId, top, label, pathname, search, hash]);
  return headingPath({ pathname, search }, title, within);
}
