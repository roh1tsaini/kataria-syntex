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
  focusableWhenDisabled,
  size = "default",
  variant = "default",
  className,
  children,
  onClick,
  ...props
}: LoadingButtonProps) {
  const loadingOnly = loading && !disabled;
  return (
    <Button
      aria-busy={loading}
      disabled={disabled || loading}
      focusableWhenDisabled={loadingOnly || focusableWhenDisabled}
      size={size}
      variant={variant}
      className={cn("relative", className)}
      onClick={(event) => {
        if (loading || disabled) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
      {...props}
    >
      <span
        className={cn(
          "ui-loading-button-label inline-flex min-w-0 items-center justify-center gap-[inherit]",
          loading && "opacity-0",
        )}
      >
        {children}
      </span>
      {loading && (
        <span
          className="ui-loading-button-spinner absolute inset-0 flex items-center justify-center"
          aria-hidden="true"
        >
          <Spinner
            className={
              size === "xs" || size === "icon-xs"
                ? "size-(--icon-size-sm)"
                : undefined
            }
          />
        </span>
      )}
    </Button>
  );
}
