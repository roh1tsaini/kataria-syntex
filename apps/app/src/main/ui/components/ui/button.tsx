import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/ui/lib/utils";
import "./primitives.css";

const buttonVariants = cva(
  "ui-button group/button inline-flex max-w-full shrink-0 items-center justify-center border border-transparent bg-clip-padding text-center text-(length:--text-body) leading-snug font-medium whitespace-normal outline-none select-none disabled:pointer-events-none disabled:opacity-45 disabled:shadow-none aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-(--icon-size)",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-(--shadow-primary) hover:bg-(--primary-hover) active:bg-(--primary-active) active:shadow-(--shadow-control)",
        outline:
          "border-input bg-card text-foreground shadow-(--shadow-control) hover:border-(--input-hover) hover:bg-(--surface-hover) active:border-(--input-hover) active:bg-(--surface-active) active:shadow-none aria-expanded:bg-(--surface-active)",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-(--secondary-hover) active:bg-(--secondary-active) aria-expanded:bg-(--secondary-hover)",
        ghost:
          "text-muted-foreground hover:bg-muted hover:text-foreground active:bg-(--secondary-hover) active:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
        destructive:
          "bg-(--destructive-soft) text-destructive hover:bg-(--destructive-hover) active:bg-(--destructive-active)",
        "destructive-solid":
          "bg-destructive text-(--destructive-foreground) shadow-(--shadow-control) hover:bg-(--destructive-solid-hover) active:bg-(--destructive-solid-active)",
        link: "text-primary underline-offset-4 hover:underline active:opacity-75",
      },
      size: {
        default: "min-h-(--control-h) gap-2 px-4 py-1",
        xs: "min-h-(--control-h-sm) gap-1.5 px-2.5 py-1 text-xs [&_svg:not([class*='size-'])]:size-4",
        sm: "min-h-(--control-h-sm) gap-1.5 px-3 py-1 text-sm [&_svg:not([class*='size-'])]:size-4",
        lg: "min-h-(--control-h-lg) gap-2 px-5 py-1",
        icon: "size-(--control-h)",
        "icon-xs": "size-(--control-h-sm) [&_svg:not([class*='size-'])]:size-4",
        "icon-sm": "size-(--control-h-sm)",
        "icon-lg": "size-(--control-h-lg)",
      },
      shape: {
        default: "rounded-(--radius-full)",
        capsule: "rounded-(--radius-full)",
        control: "rounded-(--radius-control)",
        circle: "rounded-(--radius-full) p-0",
      },
    },
    compoundVariants: [
      {
        variant: "link",
        className: "min-h-0 px-0 py-0 shadow-none",
      },
    ],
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
