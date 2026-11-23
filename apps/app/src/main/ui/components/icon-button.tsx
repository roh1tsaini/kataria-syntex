import type { VariantProps } from "class-variance-authority";
import type { Button as ButtonPrimitive } from "@base-ui/react/button";

import { Button, buttonVariants } from "@/ui/components/ui/button";
import { DialogClose } from "@/ui/components/ui/dialog";
import { Spinner } from "@/ui/components/ui/spinner";
import { X } from "lucide-react";
import { cn } from "@/ui/lib/cn";

type IconButtonProps = ButtonPrimitive.Props &
  VariantProps<typeof buttonVariants> & {
    loading?: boolean;
  };

export function IconButton({
  loading = false,
  disabled,
  variant = "outline",
  size = "icon",
  shape = "circle",
  className,
  children,
  ...props
}: IconButtonProps) {
  return (
    <Button
      aria-busy={loading}
      disabled={disabled || loading}
      variant={variant}
      size={size}
      shape={shape}
      className={cn("p-0", className)}
      {...props}
    >
      {loading ? (
        <>
          <Spinner />
          <span className="sr-only">{children}</span>
        </>
      ) : (
        children
      )}
    </Button>
  );
}

/** Dialog corner close: standardized close button wired to dismiss. */
export function DialogIconButton({ className, ...props }: IconButtonProps) {
  return (
    <DialogClose
      render={
        <IconButton
          variant="outline"
          size="icon-sm"
          shape="circle"
          className={cn(
            "absolute top-(--overlay-padding) right-(--overlay-padding) text-foreground hover:bg-(--surface-hover)",
            className,
          )}
          {...props}
        />
      }
    >
      <X aria-hidden="true" />
      <span className="sr-only">Close</span>
    </DialogClose>
  );
}
