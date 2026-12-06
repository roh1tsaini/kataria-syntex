import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/ui/lib/utils";
import "./primitives.css";

const badgeVariants = cva(
  "group/badge inline-flex min-h-5 w-fit max-w-full shrink-0 items-center justify-center gap-1 rounded-(--radius-full) border border-transparent bg-clip-padding px-2 py-0.5 text-(length:--text-meta) leading-tight font-medium whitespace-normal wrap-anywhere has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive [&>svg]:pointer-events-none [&>svg]:size-3! [&>svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-accent text-accent-foreground [a]:hover:bg-(--secondary-hover)",
        secondary:
          "bg-secondary text-secondary-foreground [a]:hover:bg-(--secondary-hover)",
        destructive:
          "bg-(--destructive-soft) text-destructive [a]:hover:bg-(--destructive-hover)",
        warning: "bg-(--warning-soft) text-warning",
        success: "bg-(--success-soft) text-success",
        info: "bg-muted text-secondary-foreground",
        outline:
          "border-border text-foreground [a]:hover:bg-muted [a]:hover:text-muted-foreground",
        ghost: "hover:bg-muted hover:text-muted-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Badge({
  className,
  variant = "default",
  render,
  ...props
}: useRender.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(
      {
        className: cn(badgeVariants({ variant }), className),
      },
      props,
    ),
    render,
    state: {
      slot: "badge",
      variant,
    },
  });
}

export { Badge };
