import * as React from "react";

import { cn } from "@/ui/lib/utils";
import "./primitives.css";

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "min-h-[calc(var(--control-h)*2)] w-full min-w-0 resize-y rounded-(--radius-control) border border-input bg-card px-(--control-px) py-2 shadow-(--shadow-control) text-base leading-normal text-foreground outline-none placeholder:text-muted-foreground hover:border-(--input-hover) disabled:pointer-events-none disabled:bg-muted disabled:opacity-45 disabled:shadow-none aria-invalid:border-destructive md:text-sm",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
