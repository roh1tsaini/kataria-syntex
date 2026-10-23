import type { VariantProps } from "class-variance-authority";

import type { Button as ButtonPrimitive } from "@base-ui/react/button";

import { Button, buttonVariants } from "@/ui/components/ui/button";
import { Spinner } from "@/ui/components/ui/spinner";

type LoadingButtonProps = ButtonPrimitive.Props &
  VariantProps<typeof buttonVariants> & {
    /** Disables the control, marks it aria-busy, and puts a spinner before the label. */
    loading?: boolean;
  };

/**
 * App-level Button with an owned pending state. Lives outside components/ui
 * so the shadcn registry file stays stock and survives `shadcn add
 * --overwrite`.
 */
export function LoadingButton({
  loading = false,
  disabled,
  size = "default",
  variant = "default",
  children,
  ...props
}: LoadingButtonProps) {
  return (
    <Button
      aria-busy={loading}
      disabled={disabled || loading}
      size={size}
      variant={variant}
      {...props}
    >
      {loading && (
        <Spinner
          className={size === "xs" || size === "icon-xs" ? "size-3" : undefined}
        />
      )}
      {children}
    </Button>
  );
}
