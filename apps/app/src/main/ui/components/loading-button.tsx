import type { VariantProps } from "class-variance-authority";
import type { Button as ButtonPrimitive } from "@base-ui/react/button";

import { Button, buttonVariants } from "@/ui/components/ui/button";
import { Spinner } from "@/ui/components/ui/spinner";
import { cn } from "@/ui/lib/cn";

type LoadingButtonProps = ButtonPrimitive.Props &
  VariantProps<typeof buttonVariants> & {
    /** Keeps the control's size and accessible name while showing pending work. */
    loading?: boolean;
  };

export function LoadingButton({
  loading = false,
  disabled,
  size = "default",
  variant = "default",
  className,
  children,
  ...props
}: LoadingButtonProps) {
  return (
    <Button
      aria-busy={loading}
      disabled={disabled || loading}
      size={size}
      variant={variant}
      className={cn("relative", className)}
      {...props}
    >
      <span
        className={cn(
          "inline-flex min-w-0 items-center justify-center gap-[inherit]",
          loading && "opacity-0",
        )}
      >
        {children}
      </span>
      {loading && (
        <span
          className="absolute inset-0 flex items-center justify-center"
          aria-hidden="true"
        >
          <Spinner
            className={
              size === "xs" || size === "icon-xs" ? "size-3" : undefined
            }
          />
        </span>
      )}
    </Button>
  );
}
