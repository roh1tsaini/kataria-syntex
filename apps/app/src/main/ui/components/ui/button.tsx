/**
 * APP ONLY — the business app's button (shadcn/ui Maia geometry, indigo accent).
 * Do NOT copy to apps/web — the website is its own blue brand system.
 */
import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/ui/lib/cn";

const buttonVariants = cva(
  [
    "btn-motion group/button inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-4xl border border-transparent bg-clip-padding text-sm font-medium outline-none select-none touch-44",
    "transition-all focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
    "active:not-aria-[haspopup]:translate-y-px motion-reduce:active:translate-y-0",
    "disabled:pointer-events-none disabled:opacity-50",
    "aria-invalid:border-destructive aria-invalid:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  ],
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground [@media(hover:hover)]:hover:bg-primary/80",
        outline:
          "border-border bg-input/30 [@media(hover:hover)]:hover:bg-input/50 [@media(hover:hover)]:hover:text-foreground",
        secondary:
          "bg-secondary text-secondary-foreground [@media(hover:hover)]:hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]",
        ghost:
          "[@media(hover:hover)]:hover:bg-muted [@media(hover:hover)]:hover:text-foreground dark:[@media(hover:hover)]:hover:bg-muted/50",
        destructive:
          "bg-destructive/10 text-destructive [@media(hover:hover)]:hover:bg-destructive/20 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:[@media(hover:hover)]:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        link: "text-primary underline-offset-4 [@media(hover:hover)]:hover:underline",
      },
      size: {
        default:
          "h-9 px-3 has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5",
        xs: "h-6 gap-1 px-2.5 text-xs has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1 px-3 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        lg: "h-10 gap-1.5 px-4 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
        icon: "size-9",
        "icon-xs": "size-6 [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-8",
        "icon-lg": "size-10",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

interface ButtonProps
  extends
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  /** When true, renders as the child element (e.g. react-router Link). */
  asChild?: boolean;
  /** Disables the button while an action runs; the label stays put and the
   * disabled dim is the progress state (aria-busy). No content swap. */
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      asChild = false,
      loading = false,
      type = "button",
      children,
      disabled,
      ...props
    },
    ref,
  ) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        ref={ref}
        type={type}
        data-slot="button"
        data-variant={variant}
        data-size={size}
        aria-busy={loading || undefined}
        className={cn(buttonVariants({ variant, size, className }))}
        disabled={disabled || loading}
        {...props}
      >
        {children}
      </Comp>
    );
  },
);
Button.displayName = "Button";

/** Joins adjacent icon buttons into one grouped Maia surface. */
export function ButtonGroup({
  vertical = false,
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { vertical?: boolean }) {
  return (
    <div
      data-slot="button-group"
      data-orientation={vertical ? "vertical" : "horizontal"}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-4xl bg-muted/60 p-1",
        "[&>button]:border-0 [&>button]:shadow-none",
        vertical && "flex-col",
        className,
      )}
      {...props}
    />
  );
}

export { buttonVariants };
