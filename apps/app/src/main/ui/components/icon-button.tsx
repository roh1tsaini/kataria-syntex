import type { Button as ButtonPrimitive } from "@base-ui/react/button";

import { Button } from "@/ui/components/ui/button";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { ChevronLeft, Maximize2, Minimize2, PanelLeft, X } from "lucide-react";
import { cn } from "@/ui/lib/cn";

/**
 * Circular button families (design.md "Circular buttons"):
 * - `page`: flat outline circle on the page background (work pages, Settings,
 *   scanners). 24px chevron.
 * - `overlay`: soft muted circle on sheets, dialogs and windows. 22px chevron.
 * Phone header circles reuse `page` with the solid `.mobile-shell-circle`.
 */
type CircleSurface = "page" | "overlay";

const CIRCLE_SURFACE = {
  page: { variant: "outline", size: "icon", glyph: "size-6" },
  overlay: { variant: "secondary", size: "icon-sm", glyph: "size-5.5" },
} as const;

type CircleButtonProps = Omit<
  ButtonPrimitive.Props,
  "children" | "aria-label"
> & {
  /**
   * Accessible name. It is also the styled tooltip label; a caller that
   * passes its own `title` keeps the browser's tooltip instead.
   */
  label: string;
  surface?: CircleSurface;
};

/** One Back control for every circular chevron in the app. */
export function BackButton({
  label,
  surface = "page",
  title,
  ...props
}: CircleButtonProps) {
  const family = CIRCLE_SURFACE[surface];
  // The styled label replaces the browser's own tooltip, so the native
  // `title` is only kept for a caller that writes its own one.
  const tooltip = useTooltip(title === undefined ? label : null);
  return (
    <Button
      variant={family.variant}
      size={family.size}
      shape="circle"
      aria-label={label}
      title={title}
      data-circle-surface={surface}
      {...tooltip}
      {...props}
    >
      {/* The chevron's visual weight sits right of its box; shift it back. */}
      <ChevronLeft
        className={cn(family.glyph, "-translate-x-px")}
        aria-hidden
      />
    </Button>
  );
}

/** Close control for sheets, dialogs and windows: the overlay circle. */
export function CloseButton({
  label = "Close",
  surface = "overlay",
  title,
  ...props
}: Omit<CircleButtonProps, "label"> & { label?: string }) {
  const family = CIRCLE_SURFACE[surface];
  const tooltip = useTooltip(title === undefined ? label : null);
  return (
    <Button
      variant={family.variant}
      size={family.size}
      shape="circle"
      aria-label={label}
      title={title}
      data-circle-surface={surface}
      {...tooltip}
      {...props}
    >
      {/* The cross keeps the default glyph size (capped in small circles by
          primitives.css), not the chevron's larger glyph: its strokes reach
          the corners of the box, so a matching size would look heavier. */}
      <X aria-hidden />
    </Button>
  );
}

/** Turns a record's window into a full page and back. It stands beside Close in
 *  the window and at the end of the page's heading. */
export function ViewSizeButton({
  expanded,
  ...props
}: Omit<CircleButtonProps, "label" | "surface" | "title"> & {
  expanded: boolean;
}) {
  const label = expanded ? "Collapse to window" : "Expand to full page";
  const surface = expanded ? "page" : "overlay";
  const family = CIRCLE_SURFACE[surface];
  const tooltip = useTooltip(label);
  const Icon = expanded ? Minimize2 : Maximize2;
  return (
    <Button
      variant={family.variant}
      size={family.size}
      shape="circle"
      aria-label={label}
      data-circle-surface={surface}
      {...tooltip}
      {...props}
    >
      <Icon aria-hidden />
    </Button>
  );
}

/**
 * Sidebar toggle glyph: Lucide `panel-left`, with the left panel band filled
 * while the sidebar is open. The band is always in the markup and `shell.css`
 * reveals it from the button's own state, so the phone drawer trigger fills
 * from its `aria-expanded` without re-rendering the shell.
 */
export function SidebarIcon({ open }: { open?: boolean }) {
  return (
    <PanelLeft aria-hidden>
      <path
        className="sidebar-icon-fill"
        data-open={open || undefined}
        d="M5 3h4v18H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"
        fill="currentColor"
        stroke="none"
      />
    </PanelLeft>
  );
}
