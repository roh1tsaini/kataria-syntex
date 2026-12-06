import * as React from "react";

import { cn } from "@/ui/lib/utils";
import "./primitives.css";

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
        "min-h-[calc(var(--control-h)*2)] w-full min-w-0 resize-none rounded-(--radius-control) border border-input bg-clip-padding bg-card px-(--control-px) py-2 text-(length:--text-body) leading-normal text-foreground outline-none placeholder:text-muted-foreground hover:border-(--input-hover) disabled:pointer-events-none disabled:bg-muted disabled:opacity-45 aria-invalid:border-destructive md:resize-y",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
