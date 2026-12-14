import * as React from "react";
import { cn } from "@/ui/lib/utils";
// Cards appear on public skeletons; their shared rules load with the component.
import "./primitives.css";

function Card({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card"
      className={cn(
        "ui-card flex flex-col gap-(--card-spacing) overflow-visible rounded-(--radius-surface) border border-border bg-clip-padding bg-card py-(--card-spacing) text-(length:--text-body) text-card-foreground [--card-spacing:var(--space-grid)] has-[>img:first-child]:pt-0 *:[img:first-child]:rounded-t-[inherit] *:[img:last-child]:rounded-b-[inherit]",
        className,
      )}
      {...props}
    />
  );
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        "group/card-header @container/card-header grid auto-rows-min items-start gap-1 px-(--card-spacing) has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)",
        className,
      )}
      {...props}
    />
  );
}

/**
 * A card heading. The element stays a plain container by default because the
 * sign-in and approval cards render it with `role="heading" aria-level={1}`
 * and hold a ref typed to a `div`; a caller that wants a real heading element
 * in the document outline passes `headingLevel`, and then it renders that tag
 * with the same classes.
 */
function CardTitle({
  className,
  headingLevel = "div",
  ...props
}: React.ComponentProps<"h3"> & {
  headingLevel?: "h2" | "h3" | "h4" | "div";
}) {
  const Tag = headingLevel;
  return (
    <Tag
      data-slot="card-title"
      className={cn(
        "font-heading text-(length:--text-section) leading-(--leading-heading) font-semibold tracking-(--tracking-section)",
        className,
      )}
      {...props}
    />
  );
}

function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-description"
      className={cn(
        "text-(length:--text-body) text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-content"
      className={cn("px-(--card-spacing)", className)}
      {...props}
    />
  );
}

export { Card, CardHeader, CardTitle, CardDescription, CardContent };
