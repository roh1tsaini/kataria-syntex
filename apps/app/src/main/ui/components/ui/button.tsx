import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/ui/lib/utils";
import "./primitives.css";

const buttonVariants = cva(
  "ui-button group/button inline-flex max-w-full shrink-0 items-center justify-center border border-transparent bg-clip-padding text-center text-(length:--text-body) leading-snug font-medium whitespace-normal outline-none select-none disabled:pointer-events-none disabled:opacity-45 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-(--icon-size)",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-(--primary-hover) active:bg-(--primary-active) aria-expanded:bg-(--primary-active)",
        outline:
          "border-(--button-border) bg-card text-foreground hover:border-(--button-border-hover) hover:bg-(--surface-hover) active:border-(--button-border-hover) active:bg-(--surface-active) aria-expanded:border-(--button-border-hover) aria-expanded:bg-(--surface-active)",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-(--secondary-hover) active:bg-(--secondary-active) aria-expanded:bg-(--secondary-active)",
        ghost:
          "text-muted-foreground hover:bg-(--quiet-hover) hover:text-foreground active:bg-(--quiet-active) active:text-foreground aria-expanded:bg-(--quiet-active) aria-expanded:text-foreground",
        destructive:
          "bg-(--destructive-soft) text-destructive hover:bg-(--destructive-hover) active:bg-(--destructive-active)",
        "destructive-outline":
          "border-(--destructive-edge) bg-card text-destructive hover:border-(--destructive-edge-hover) hover:bg-(--destructive-soft) active:border-(--destructive-edge-hover) active:bg-(--destructive-hover) aria-expanded:bg-(--destructive-soft)",
        "destructive-solid":
          "bg-destructive text-(--destructive-foreground) hover:bg-(--destructive-solid-hover) active:bg-(--destructive-solid-active)",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "min-h-(--control-h) gap-2 px-4 py-1",
        xs: "min-h-(--control-h-sm) gap-1.5 px-2.5 py-1 text-(length:--text-control-sm)",
        sm: "min-h-(--control-h-sm) gap-1.5 px-3 py-1 text-(length:--text-control-sm)",
        lg: "min-h-(--control-h-lg) gap-2 px-5 py-1",
        icon: "size-(--control-h)",
        "icon-xs": "size-(--control-h-sm)",
        "icon-sm": "size-(--control-h-sm)",
      },
      shape: {
        default: "rounded-(--radius-capsule)",
        capsule: "rounded-(--radius-capsule)",
        control: "rounded-(--radius-control)",
        circle: "rounded-(--radius-full) p-0",
      },
    },
    compoundVariants: [
      {
        variant: "link",
        className: "min-h-0 px-0 py-0",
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

/** The same look for a real link, which must keep its link role. */
function buttonClass(options: VariantProps<typeof buttonVariants>): string {
  // Merged, so the variant's own border and fill win over the shared base.
  return cn(buttonVariants(options));
}

export { Button, buttonClass };
