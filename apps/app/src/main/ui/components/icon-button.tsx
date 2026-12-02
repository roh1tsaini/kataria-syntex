import type { Button as ButtonPrimitive } from "@base-ui/react/button";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";

import { Button } from "@/ui/components/ui/button";
import { ChevronLeft, PanelLeft, X } from "lucide-react";
import { cn } from "@/ui/lib/cn";

/**
 * Circular button families (design.md "Circular buttons"):
 * - `page`: flat outline circle on the page background (work pages, Settings,
 *   guided setup, scanners). 24px chevron.
 * - `overlay`: soft muted circle on sheets, dialogs and windows. 22px chevron.
 * Phone header circles reuse `page` with the frosted `.mobile-shell-circle`.
 */
export type CircleSurface = "page" | "overlay";

const CIRCLE_SURFACE = {
  page: { variant: "outline", size: "icon", glyph: "size-6" },
  overlay: { variant: "secondary", size: "icon-sm", glyph: "size-5.5" },
} as const;

type CircleButtonProps = Omit<
  ButtonPrimitive.Props,
  "children" | "aria-label"
> & {
  /** Accessible name; also the tooltip unless `title` is given. */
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
  return (
    <Button
      variant={family.variant}
      size={family.size}
      shape="circle"
      aria-label={label}
      title={title ?? label}
      data-circle-surface={surface}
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
  return (
    <Button
      variant={family.variant}
      size={family.size}
      shape="circle"
      aria-label={label}
      title={title ?? label}
      data-circle-surface={surface}
      {...props}
    >
      {/* The cross keeps the default glyph size (capped in small circles by
          primitives.css), not the chevron's larger glyph: its strokes reach
          the corners of the box, so a matching size would look heavier. */}
      <X aria-hidden />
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

/** Dialog corner close: standardized close button wired to dismiss. */
export function DialogIconButton({
  className,
  label = "Close",
  disabled,
}: {
  className?: string;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <DialogPrimitive.Close
      data-slot="dialog-close"
      disabled={disabled}
      render={
        <CloseButton
          label={label}
          className={cn(
            "absolute top-(--overlay-padding) right-(--overlay-padding)",
            className,
          )}
        />
      }
    />
  );
}
