import * as React from "react";

import { cn } from "@/ui/lib/utils";
import "./primitives.css";

/* The handle moves the block axis only: a pulled textarea can grow taller in
   its column and never wider, so it cannot push a grid track out of line. */
function Textarea({
  className,
  required,
  "aria-required": ariaRequired,
  ...props
}: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      required={required}
      aria-required={ariaRequired ?? (required ? "true" : undefined)}
      className={cn(
        "min-h-[calc(var(--control-h)*2)] w-full min-w-0 resize-y rounded-(--radius-control) border border-input bg-clip-padding bg-card px-(--control-px) py-2 text-(length:--text-body) leading-normal text-foreground outline-none placeholder:text-muted-foreground hover:border-(--input-hover) disabled:pointer-events-none disabled:bg-muted disabled:opacity-45 aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
