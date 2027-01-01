import { useContext, useLayoutEffect } from "react";
import { useLocation } from "react-router-dom";
import { SECTIONS } from "@/ui/components/nav-config";
import { WorkLayerContext } from "@/ui/lib/work-layer-context";
import { WorkTabIdContext } from "@/ui/lib/tab-work-state";
import { setWorkTabLabel } from "@/ui/lib/work-tab-label";

const PAGES = SECTIONS.flatMap((section) => section.items);

/** The page an opened record, form or settings window belongs to. */
export function headingPlace(
  pathname: string,
  title: string | undefined,
): string {
  const label = PAGES.find((item) => item.to === pathname)?.label ?? "";
  // A title that only repeats its own page needs no place.
  return label === title ? "" : label;
}

/**
 * The place before an open layer's title. The layer on top also names its work
 * tab, so a tab reads `Shah Textiles` or `ORD-2` rather than `Parties`.
 */
export function useLayerHeading(
  title: string | undefined,
  /** Left out while the record loads: the tab keeps what it says. */
  label: string | undefined,
): string {
  const { pathname, search, hash } = useLocation();
  const { top } = useContext(WorkLayerContext);
  const tabId = useContext(WorkTabIdContext);
  useLayoutEffect(() => {
    if (!tabId || !top || !label) return;
    setWorkTabLabel(tabId, `${pathname}${search}${hash}`, label);
  }, [tabId, top, label, pathname, search, hash]);
  return headingPlace(pathname, title);
}
