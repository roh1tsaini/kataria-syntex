import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/ui/lib/utils";
import "./primitives.css";

const buttonVariants = cva(
  "ui-button group/button inline-flex max-w-full shrink-0 items-center justify-center rounded-(--radius-control) border border-transparent bg-clip-padding text-center text-sm font-medium whitespace-normal outline-none select-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:pointer-events-none disabled:opacity-45 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-(--primary-hover) active:bg-(--primary-hover)",
        outline:
          "border-input bg-card text-foreground hover:border-border hover:bg-(--surface-hover) active:border-border active:bg-(--surface-hover) aria-expanded:bg-muted",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-(--secondary-hover) active:bg-(--secondary-hover) aria-expanded:bg-(--secondary-hover)",
        ghost:
          "text-muted-foreground hover:bg-muted hover:text-foreground active:bg-muted active:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
        destructive:
          "bg-(--destructive-soft) text-destructive hover:bg-(--destructive-hover) active:bg-(--destructive-hover) focus-visible:border-destructive focus-visible:ring-destructive/20",
        link: "text-primary underline-offset-4 hover:underline active:underline",
      },
      size: {
        default: "min-h-(--control-h) gap-2 px-4 py-1",
        xs: "min-h-(--control-h-sm) gap-1.5 px-2.5 py-1 text-xs",
        sm: "min-h-(--control-h-sm) gap-1.5 px-3 py-1 text-sm",
        lg: "min-h-(--control-h-lg) gap-2 px-5 py-1",
        icon: "size-(--control-h)",
        "icon-xs": "size-(--control-h-sm)",
        "icon-sm": "size-(--control-h-sm)",
        "icon-lg": "size-(--control-h-lg)",
      },
      shape: {
        default: "",
        capsule: "rounded-(--radius-full)",
        circle: "rounded-(--radius-full) p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
      shape: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  shape = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      data-variant={variant}
      data-size={size}
      data-shape={shape}
      className={cn(buttonVariants({ variant, size, shape, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
