import { createContext, useContext, useLayoutEffect } from "react";
import { useWideLayout } from "@/ui/hooks/use-form-factor";

export type WorkPageWidth = "form" | "compact" | "standard" | "wide";

export type WorkLayerPlace = {
  /** Nothing is open above this layer. */
  top: boolean;
  /** Another window waits under this one, so closing goes back to it. */
  overWindow: boolean;
  /** Says that this layer covers the whole page. Returns the undo. */
  coverPage: () => () => void;
};

export const WorkLayerContext = createContext<WorkLayerPlace>({
  top: true,
  overWindow: false,
  coverPage: () => () => undefined,
});

/**
 * The PC rule in one place: short work opens as a window over the page it came
 * from, and only wide entry work with a table takes the whole page. A page asks
 * for `form` or `compact` width to be short work. A phone always uses the whole
 * screen. A record view the person expanded takes the page until they collapse it.
 */
export function workPresentation(
  width: WorkPageWidth,
  wide: boolean,
  expanded = false,
): "window" | "page" {
  return wide && !expanded && (width === "form" || width === "compact")
    ? "window"
    : "page";
}

/** The rule for this layout, told to the layer stack behind it. */
export function useWorkPresentation(
  width: WorkPageWidth,
  expanded = false,
): "window" | "page" {
  const presentation = workPresentation(width, useWideLayout(), expanded);
  const { coverPage } = useContext(WorkLayerContext);
  useLayoutEffect(
    () => (presentation === "page" ? coverPage() : undefined),
    [coverPage, presentation],
  );
  return presentation;
}
