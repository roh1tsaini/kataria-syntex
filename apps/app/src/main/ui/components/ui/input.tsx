import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/ui/lib/cn";

/** One control recipe for every text input, picker trigger and search field. */
export const inputVariants = cva(
  [
    "w-full min-w-0 rounded-4xl border border-input bg-input/30 px-3 py-1 text-base text-foreground transition-colors outline-none touch-44 md:text-sm",
    "placeholder:text-muted-foreground",
    "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
    "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
    "aria-invalid:border-destructive aria-invalid:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
  ],
  {
    variants: {
      size: {
        default: "h-9",
        sm: "h-8 text-sm",
        lg: "h-10",
      },
    },
    defaultVariants: { size: "default" },
  },
);

type InputProps = React.ComponentProps<"input"> &
  VariantProps<typeof inputVariants>;

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, size, ...props }, ref) => (
    <input
      type={type}
      ref={ref}
      data-slot="input"
      className={cn(inputVariants({ size, className }))}
      {...props}
    />
  ),
);
Input.displayName = "Input";

export { Input };
