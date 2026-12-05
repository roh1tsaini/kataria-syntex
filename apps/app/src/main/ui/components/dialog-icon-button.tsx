import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";

import { CloseButton } from "@/ui/components/icon-button";
import { cn } from "@/ui/lib/cn";

/**
 * Dialog corner close: standardized close button wired to dismiss.
 *
 * Lives apart from `icon-button.tsx` so the icon button families the eager
 * boot shell imports stay free of `@base-ui/react/dialog`: only the lazy
 * overlay chunks that own a dialog pull the primitive in.
 */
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
