import type { Button as ButtonPrimitive } from "@base-ui/react/button";

import { Button } from "@/ui/components/ui/button";
import { DialogClose } from "@/ui/components/ui/dialog";
import { Spinner } from "@/ui/components/ui/spinner";
import { X } from "lucide-react";
import { cn } from "@/ui/lib/cn";

type IconButtonProps = ButtonPrimitive.Props & {
  /** Disables the control, marks it aria-busy, and puts a spinner before the icon. */
  loading?: boolean;
};

/**
 * The one icon-only tap control (design.md Section 2.6): a 44px circle with a
 * single token skin — border + soft input fill + ink glyph — identical on every
 * shell and in both themes. The registry Button stays stock; the circle lives
 * here. Azure variant and size are locked; a call site only ever adds ink,
 * position or elevation classes.
 */
const iconButtonClass =
  "icon-button-glass size-11 rounded-full p-0 [&_svg:not([class*='size-'])]:size-5";

export function IconButton({
  loading = false,
  disabled,
  className,
  children,
  ...props
}: IconButtonProps) {
  return (
    <Button
      aria-busy={loading}
      disabled={disabled || loading}
      variant="outline"
      size="icon"
      className={cn(iconButtonClass, className)}
      {...props}
    >
      {loading && <Spinner />}
      {children}
    </Button>
  );
}

/** Dialog corner close: the same circle carrying the X, wired to dismiss. */
export function DialogIconButton({ className, ...props }: IconButtonProps) {
  return (
    <DialogClose
      render={
        <IconButton
          className={cn("absolute top-4 right-4", className)}
          {...props}
        />
      }
    >
      <X aria-hidden />
      <span className="sr-only">Close</span>
    </DialogClose>
  );
}
