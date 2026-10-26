import type { Button as ButtonPrimitive } from "@base-ui/react/button";

import { Button } from "@/ui/components/ui/button";
import { DialogClose } from "@/ui/components/ui/dialog";
import { Spinner } from "@/ui/components/ui/spinner";
import { X } from "lucide-react";
import { cn } from "@/ui/lib/cn";

type IconButtonProps = ButtonPrimitive.Props & { loading?: boolean };

const iconButtonClass =
  "size-(--control-h) rounded-full p-0 md:rounded-(--radius-control) [&_svg:not([class*='size-'])]:size-(--icon-size)";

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
