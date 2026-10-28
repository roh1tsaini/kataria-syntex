import type { Button as ButtonPrimitive } from "@base-ui/react/button";

import { Button } from "@/ui/components/ui/button";
import { DialogClose } from "@/ui/components/ui/dialog";
import { Spinner } from "@/ui/components/ui/spinner";
import { X } from "lucide-react";
import { cn } from "@/ui/lib/cn";

type IconButtonProps = ButtonPrimitive.Props & {
  loading?: boolean;
  variant?:
    "default" | "outline" | "secondary" | "ghost" | "destructive" | "link";
  size?:
    "default" | "xs" | "sm" | "lg" | "icon" | "icon-xs" | "icon-sm" | "icon-lg";
  shape?: "default" | "capsule" | "circle";
};

const iconButtonClass = "p-0 [&_svg:not([class*='size-'])]:size-4";

export function IconButton({
  loading = false,
  disabled,
  variant = "outline",
  size = "icon",
  shape = "default",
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
      className={cn(iconButtonClass, className)}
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
          variant="ghost"
          size="icon-xs"
          shape="circle"
          className={cn(
            "absolute top-(--overlay-padding) right-(--overlay-padding) text-muted-foreground hover:bg-accent hover:text-foreground",
            className,
          )}
          {...props}
        />
      }
    >
      <X className="size-4" aria-hidden />
      <span className="sr-only">Close</span>
    </DialogClose>
  );
}
