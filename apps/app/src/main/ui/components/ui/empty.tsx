import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/ui/lib/cn";

function Empty({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="empty"
      className={cn(
        "flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-(--space-5) rounded-(--radius-surface) px-(--space-6) py-(--space-12) text-center",
        className,
      )}
      {...props}
    />
  );
}

function EmptyHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="empty-header"
      className={cn(
        "flex max-w-md flex-col items-center gap-(--space-1-5)",
        className,
      )}
      {...props}
    />
  );
}

const emptyMediaVariants = cva(
  "mb-(--space-2) flex shrink-0 items-center justify-center [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        icon: "size-14 rounded-full bg-muted text-muted-foreground [&_svg:not([class*='size-'])]:size-(--icon-size) [&_svg]:[stroke-width:var(--icon-stroke)]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function EmptyMedia({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof emptyMediaVariants>) {
  return (
    <div
      data-slot="empty-icon"
      data-variant={variant}
      className={cn(emptyMediaVariants({ variant, className }))}
      {...props}
    />
  );
}

function EmptyTitle({
  level = 2,
  className,
  ...props
}: React.ComponentProps<"h2"> & { level?: 1 | 2 | 3 }) {
  const Tag = level === 1 ? "h1" : level === 3 ? "h3" : "h2";
  return (
    <Tag
      data-slot="empty-title"
      className={cn(
        "font-heading text-(length:--text-section) leading-(--leading-heading) font-semibold tracking-(--tracking-section) text-foreground",
        className,
      )}
      {...props}
    />
  );
}

function EmptyDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="empty-description"
      className={cn(
        "max-w-[46ch] text-(length:--text-body) leading-relaxed text-muted-foreground [&>a]:underline [&>a]:underline-offset-4 [&>a]:hover:text-primary",
        className,
      )}
      {...props}
    />
  );
}

function EmptyContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="empty-content"
      // One measure for the whole empty state: the content column and the
      // description both read at 46 characters, and neither opts into
      // `text-balance`, which re-wrapped long help sentences differently at
      // every width.
      className={cn(
        "flex w-full max-w-[46ch] min-w-0 flex-col items-center gap-(--space-3) text-(length:--text-body)",
        className,
      )}
      {...props}
    />
  );
}

export {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
  EmptyContent,
  EmptyMedia,
};
